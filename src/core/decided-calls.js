'use strict';
// Was the call of an approval request decided already, by someone else than this card (no `vscode` import)? When another PermissionRequest hook
// answers, or the user answers in the terminal, the CLI neither ends our waiting hook nor tells it (measured on CLI 2.1.357, 2026-12-26,
// docs/chat-panel/spikes/decided-elsewhere.md), so the answer is read from what the CLI writes about the call itself:
//   call-started              transcript, main thread only, readable about 12 ms after the call began to run: { toolUseId, name, input }
//   hook_permission_decision  attachment { toolUseID, decision }; in a sub-agent's file it is written only when the call ends
//   tool_result               the call is over (answered, refused or run)
//   a shell of the session    a sub-agent's Bash call that runs: a child process of the CLI whose text is `eval '<command>'`
// The request carries no call id, so a call is matched by tool and input, and an identical earlier call must never settle a request that still
// asks: evidence counts from the start of the request on. Another hook can be a little faster than ours starts; evidence up to EARLY_MS
// before the request counts only when it cannot belong to an earlier identical request. The session's `busy` status is no evidence: a
// background sub-agent's open request leaves it so. Whatever cannot be read or matched settles nothing: the card stays.
// Cost of a look: O(appended bytes + records in the window of WINDOW_BYTES); for a sub-agent's Bash call also one `ps` at most every PS_EVERY_MS.
// Memory: one window per watched request, freed by `forget`.
const { RecordTail } = require('./record-tail');
const { blocksOf, fingerprint } = require('./pending-call');
const { OpenCalls } = require('./open-calls');
const { sideDirOf } = require('./agents-side');
const { idMs } = require('./card-model');
const { SessionFiles } = require('./terminal-waiting');
const host = require('./host');

/** The end of a transcript that is looked at: a request is about a call written a moment ago. */
const WINDOW_BYTES = 262144;
/** Another hook of the same prompt decides at most this long before ours has started. */
const EARLY_MS = 1000;
/** Two hooks of ONE prompt start this close together. */
const TWIN_MS = 100;
const PS_EVERY_MS = 400;
const PS_TIMEOUT_MS = 2000;
/** `ps` gives the age of a process in whole seconds. */
const AGE_SLACK_MS = 1500;
const BY = Object.freeze({ hook: 'hook', person: 'person' });

const msOf = (record) => (typeof record.timestamp === 'string' ? Date.parse(record.timestamp) : NaN);

/** The facts of one record about calls: `{ id, what: 'use' | 'started' | 'hook' | 'result', at, name?, input? }`. O(blocks). */
function factsOf(record, side) {
  if (!record || typeof record !== 'object') return [];
  const at = msOf(record);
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
    /** Request id to `{ tail, print, calls: Map(call id -> is it a call like the request's) }`. */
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
    const found = this.settledBy(id, watch, facts);
    if (found) return found;
    return request.agentId && await this.runs(id, request) ? { by: BY.person } : {};
  }

  /** What settles request `id`, as `look` answers, or undefined. O(facts). */
  settledBy(id, { calls, print }, facts) {
    for (const { id: callId, name, input } of facts) {
      if (typeof name === 'string' && !calls.has(callId)) calls.set(callId, fingerprint(name, input || {}) === print);
    }
    const mine = facts.filter((fact) => fact.what !== 'use' && calls.get(fact.id) === true && this.counts(id, fact));
    const best = mine.find((fact) => fact.what === 'hook') || mine[0];
    return best && { by: best.what === 'hook' ? BY.hook : BY.person, callId: best.id };
  }

  /** True when `fact` is about the call of request `id`, not about an earlier identical one. O(kept requests) for a fact from before the request. */
  counts(id, fact) {
    const since = idMs(id);
    if (fact.at >= since) return true;
    if (!(fact.at >= since - EARLY_MS) || fact.what === 'result') return false;
    const own = this.asked.get(id);
    if (!own) return false;
    return this.asked.alike(id).every((other) => {
      const twin = other.agentId === own.agentId && Math.abs(other.since - since) <= TWIN_MS;
      return twin || other.since > since || (other.callId !== undefined && other.callId !== fact.id);
    });
  }

  /** True once a call like the request's was seen in its file: the file then tells how it ends. */
  knows(id) {
    const watch = this.watched.get(id);
    return Boolean(watch) && [...watch.calls.values()].includes(true);
  }

  /**
   * True when the sub-agent's Bash call of request `id` runs now: a shell of the session's process that started after the request, with exactly
   * its command. An identical request of another thread that was open meanwhile makes the shell ambiguous: then false.
   */
  async runs(id, request) {
    const { command } = request.toolInput;
    if (request.toolName !== 'Bash' || typeof command !== 'string' || !command.trim()) return false;
    const since = idMs(id);
    const rival = this.asked.alike(id).some((other) => other.agentId !== request.agentId && !(other.settledAt < since));
    if (rival) return false;
    const pids = new Set((await this.files.filesOf(request.sessionId)).map((file) => file.pid));
    if (!pids.size) return false;
    const wanted = shellText(command);
    const { at, output } = await this.snapshot();
    return childrenOf(output, pids).some((row) => row.age <= at - since + AGE_SLACK_MS && row.args.includes(wanted));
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

module.exports = { DecidedCalls, BY, EARLY_MS, TWIN_MS, factsOf, shellText, ageMs, childrenOf };
