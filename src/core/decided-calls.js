'use strict';
// Was the call of an approval request decided already, by someone else than this card (no `vscode` import)? When another PermissionRequest hook
// answers, or the user answers in the terminal, the CLI neither ends our waiting hook nor tells it (measured on CLI 2.1.357, 2026-12-26,
// docs/chat-panel/spikes/decided-elsewhere.md), so the answer is read from what the CLI writes about the call itself:
//   call-started              transcript, main thread only, readable about 12 ms after the call began to run: { toolUseId, name, input }
//   hook_permission_decision  attachment { toolUseID, decision }; in a sub-agent's file it is written only when the call ends
//   tool_result               the call is over (answered, refused or run)
//   a shell of the session    a sub-agent's Bash call that runs: a child process of the CLI whose text is `eval '<command>'`
// The request carries no call id (this CLI; one that does is taken at its word), so a call is matched by tool and input, and an open
// request is never settled by the evidence of an equal one: a call that ended before the request was asked is no evidence, and when more than one
// equal call or request could explain what was seen, nothing is settled (`callOf`). The session's `busy` status is no evidence: a
// background sub-agent's open request leaves it so. Whatever cannot be read, matched or told apart settles nothing: the card stays.
// Cost of a look: O(appended bytes + records in the window of WINDOW_BYTES); for a sub-agent's Bash call also one `ps`, less often the longer the request is open (`psWait`).
// Memory: one window per watched request, freed by `forget`.
const { RecordTail } = require('./record-tail');
const { blocksOf, fingerprint } = require('./pending-call');
const { OpenCalls } = require('./open-calls');
const { sideDirOf } = require('./agents-side');
const { idMs } = require('./card-model');
const { TWIN_MS } = require('./hook-asked');
const { SessionFiles } = require('./terminal-waiting');
const host = require('./host');

/** The end of a transcript that is looked at: a request is about a call written a moment ago. */
const WINDOW_BYTES = 262144;
/** Another hook of the same prompt decides at most this long before ours has started. */
const EARLY_MS = 1000;
/** Evidence that is not certain by itself waits this long: by then an equal request asked at the same time, or the end of an earlier call, is seen too. */
const GRACE_MS = 300;
/**
 * Two requests that started together are two hooks of ONE prompt, or two equal calls. A call is written at most 0.6 s after it was made (measured), so
 * when the file still shows one this long after it first did, they are one prompt.
 */
const TWIN_GRACE_MS = 800;
const PS_EVERY_MS = GRACE_MS;
const PS_MAX_WAIT_MS = 30000;
/** The wait before the next `ps` for a request that is `age` old: half its age, so an open request costs O(log age) of them until the cap. */
const psWait = (age) => Math.min(PS_MAX_WAIT_MS, Math.max(PS_EVERY_MS, age / 2));
const PS_TIMEOUT_MS = 2000;
/** Our hook can start this much after the shell of its own call; `ps` gives an age in whole seconds, cut off. */
const AGE_SLACK_MS = 1500;
const PS_ROUNDING_MS = 1000;
/** A shell starts at most this long after its request was settled. */
const SHELL_START_MS = 500;
const BY = Object.freeze({ hook: 'hook', person: 'person' });

const msOf = (record) => (typeof record.timestamp === 'string' ? Date.parse(record.timestamp) : NaN);

/** The facts of one record about calls: `{ id, what: 'use' | 'started' | 'hook' | 'result', at, name?, input? }`. O(blocks). */
function factsOf(record, side) {
  if (!record || typeof record !== 'object') return [];
  const at = msOf(record);
  if (!Number.isFinite(at)) return [];
  if (record.resultOf) return [{ id: record.resultOf, what: 'result', at }];
  if (record.type === 'call-started') return [{ id: record.toolUseId, what: 'started', at, name: record.name, input: record.input }];
  const { attachment } = record;
  if (record.type === 'attachment' && attachment && attachment.type === 'hook_permission_decision' && attachment.hookEvent === 'PermissionRequest') {
    return [{ id: attachment.toolUseID, what: 'hook', at }];
  }
  return blocksOf(record, side).flatMap((block) => {
    if (block.type === 'tool_use') return [{ id: block.id, what: 'use', at, name: block.name, input: block.input }];
    return block.type === 'tool_result' ? [{ id: block.tool_use_id, what: 'result', at }] : [];
  });
}

/** How `ps` shows a command: a line break or tab as a space. */
const flat = (text) => text.replace(/[\n\t]/g, ' ');
/** The part of the CLI's shell process that names the command it runs. The closing quote is followed by a space, so a longer command never matches. */
const shellText = (command) => flat(`eval '${command.replace(/'/g, '\'"\'"\'')}' `);

/** `[[dd-]hh:]mm:ss` in ms, or NaN. */
function ageMs(etime) {
  const m = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(etime);
  if (!m) return NaN;
  const [days, hours, minutes, seconds] = m.slice(1).map((part) => Number(part || 0));
  return (((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000;
}

/** The rows of `ps -o ppid=,etime=,args=` that are children of `pids`: `{ age, args }`. O(output). */
function childrenOf(output, pids) {
  const rows = [];
  for (const line of output.split('\n')) {
    const m = /^\s*(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (m && pids.has(Number(m[1]))) rows.push({ age: ageMs(m[2]), args: m[3] });
  }
  return rows;
}

class DecidedCalls {
  /**
   * `asked` is the HookAsked of the window (what was asked, when, and which call settled it). `locate(sessionId, cwd)` resolves the
   * session's transcript. Seams: `files` (SessionFiles, for the session's process), `run`, `now`.
   */
  constructor({ configDir, asked, locate, files = new SessionFiles(configDir), run = host.run, now = Date.now }) {
    this.asked = asked;
    this.locate = locate;
    this.files = files;
    this.run = run;
    this.now = now;
    this.open = new OpenCalls({ locate });
    /** Request id to `{ tail, print, calls: Map(call id -> the call, or undefined when it is not like the request's), psAt, shellAt }`. */
    this.watched = new Map();
    this.processes = undefined;
  }

  /** The file that records the calls of the request's thread, or undefined: the session's transcript or its sub-agent's own file. */
  async fileOf(request) {
    const main = await this.locate(request.sessionId, request.cwd);
    if (!main || !request.agentId) return main;
    const found = (await this.open.files(sideDirOf(main, request.sessionId), {})).find((f) => f.agentId === request.agentId);
    return found && found.file;
  }

  /**
   * One look at request `id`: `{ by, callId? }` when its call was decided elsewhere (`hook`: another hook decided; `person`: it was answered in the
   * terminal, or runs and the file does not say who allowed it), `{ blind: true }` when there is no file to look at, else `{}`. Rejects when a read fails.
   */
  async look(id, request) {
    let watch = this.watched.get(id);
    if (!watch) {
      const file = await this.fileOf(request);
      if (!file) return { blind: true };
      watch = { tail: new RecordTail(file, { windowBytes: WINDOW_BYTES }), print: fingerprint(request.toolName, request.toolInput), calls: new Map() };
      this.watched.set(id, watch);
    }
    const facts = (await watch.tail.read()).flatMap((record) => factsOf(record, Boolean(request.agentId)));
    for (const fact of facts) this.note(watch, request, fact);
    const call = this.callOf(id, watch, request);
    if (call) return { by: call.hook ? BY.hook : BY.person, callId: call.id };
    return request.agentId && await this.runs(id, watch, request) ? { by: BY.person } : {};
  }

  /** Keep what `fact` says about a call like the request's: the one it names, else one with its tool and input. The same fact twice changes nothing. */
  note({ calls, print }, { toolUseId }, { id, what, at, name, input }) {
    if (!calls.has(id)) {
      if (toolUseId === undefined && typeof name !== 'string') return;
      const like = toolUseId === undefined ? fingerprint(name, input || {}) === print : id === toolUseId;
      calls.set(id, like ? { id } : undefined);
    }
    const call = calls.get(id);
    if (!call) return;
    if (what === 'use') Object.assign(call, { usedAt: at, seenAt: call.seenAt === undefined ? this.now() : call.seenAt });
    else if (what === 'result') call.ended = at;
    else call.began = Math.min(at, call.began === undefined ? at : call.began);
    if (what === 'hook') call.hook = true;
  }

  /** The calls like the request's, in the order of the file. */
  likeOf({ calls }) {
    return [...calls.values()].filter(Boolean);
  }

  /**
   * The decided call request `id` is about, or undefined. A call may be the request's when it was made before the request was asked and had not ended
   * by then; a request may explain a call by the same measure. Only one call that may be this request's, and no other request that may explain
   * it, settles anything; in doubt the card stays. O(calls + kept requests).
   */
  callOf(id, watch, request) {
    const calls = this.likeOf(watch);
    if (request.toolUseId !== undefined) return calls.find((call) => call.began !== undefined || call.ended !== undefined);
    const since = idMs(id);
    const isTwin = (other) => Math.abs(other.since - since) <= TWIN_MS;
    const others = this.asked.equalTo(id);
    const taken = new Set(others.filter((other) => !isTwin(other)).map((other) => other.callId));
    const mine = calls.filter((call) => !taken.has(call.id) && !(call.ended <= since) && !(call.usedAt > since) && !(call.began < since - EARLY_MS));
    if (mine.length !== 1) return undefined;
    const [call] = mine;
    const decided = call.began === undefined ? call.ended : call.began;
    if (decided === undefined) return undefined;
    if (others.some(isTwin) && !this.alone(call)) return undefined;
    const explains = (other) => other.callId === undefined && !isTwin(other) && !(call.usedAt > other.since) && !(call.ended <= other.since) && other.since - EARLY_MS <= decided;
    if (others.some(explains)) return undefined;
    const certain = call.usedAt !== undefined && decided >= since;
    return certain || this.now() - Math.max(since, decided) >= GRACE_MS ? call : undefined;
  }

  /** True when no equal call made at the same time as `call` can still be missing from the file. */
  alone(call) {
    return call.seenAt !== undefined && this.now() - call.seenAt >= TWIN_GRACE_MS;
  }

  /** True once a call like the request's was seen in its file: the file then tells how it ends. */
  knows(id) {
    const watch = this.watched.get(id);
    return Boolean(watch) && this.likeOf(watch).length > 0;
  }

  /**
   * True when the sub-agent's Bash call of request `id` runs now: a shell of the session's process that started after the request, with exactly
   * its command. The shell does not say whose it is: with another request for the same command that was not settled well before this one, or without
   * exactly one open call like it in the agent's file, it proves nothing. It counts when it is seen again GRACE_MS later: by then the request it may belong to is seen too.
   */
  async runs(id, watch, request) {
    const { command } = request.toolInput;
    if (request.toolName !== 'Bash' || typeof command !== 'string' || !command.trim()) return false;
    const since = idMs(id);
    const now = this.now();
    if (now < watch.psAt) return false;
    if (this.ambiguous(id, watch, since)) return false;
    const pids = new Set((await this.files.filesOf(request.sessionId)).map((file) => file.pid));
    if (!pids.size) return false;
    watch.psAt = now + psWait(now - since);
    const wanted = shellText(command);
    const { at, output } = await this.snapshot();
    const seen = childrenOf(output, pids).some((row) => row.age <= at - since + AGE_SLACK_MS && row.args.includes(wanted));
    if (!seen) watch.shellAt = undefined;
    else {
      if (watch.shellAt === undefined) watch.shellAt = at;
      watch.psAt = at + GRACE_MS;
    }
    return seen && at - watch.shellAt >= GRACE_MS && !this.ambiguous(id, watch, since);
  }

  /** True when a shell with request `id`'s command could be another request's or another call's. */
  ambiguous(id, watch, since) {
    const own = this.asked.get(id);
    const open = this.likeOf(watch).filter((call) => call.ended === undefined);
    if (!own || open.length !== 1) return true;
    const isTwin = (other) => other.agentId === own.agentId && other.fingerprint === own.fingerprint && Math.abs(other.since - since) <= TWIN_MS;
    return this.asked.sameCommand(id).some((other) => (isTwin(other) ? !this.alone(open[0]) : !(other.settledAt < since - AGE_SLACK_MS - PS_ROUNDING_MS - SHELL_START_MS)));
  }

  /** The process list, shared by every request that looks within PS_EVERY_MS. */
  snapshot() {
    const at = this.now();
    if (!this.processes || at - this.processes.at >= PS_EVERY_MS) {
      const taken = this.run('ps', ['-ww', '-A', '-o', 'ppid=,etime=,args='], { timeoutMs: PS_TIMEOUT_MS }).then((output) => ({ at, output }));
      this.processes = { at, taken };
    }
    return this.processes.taken;
  }

  forget(id) {
    this.watched.delete(id);
    if (!this.watched.size) this.processes = undefined;
  }
}

module.exports = { DecidedCalls, BY, EARLY_MS, GRACE_MS, TWIN_GRACE_MS, psWait, shellText, ageMs, childrenOf };
