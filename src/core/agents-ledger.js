'use strict';
// What a transcript says about its sub-agents and background commands (no `vscode` import): the calls that started them (an Agent or
// Task call; a Bash call with `run_in_background`, or one the CLI moved to the background later, or a Monitor, both known only from their
// result), the launch and result records, and what ends them: a `<task-notification>`, a successful `TaskStop`, which writes none, or for a
// Monitor its expiry notice at or after its deadline (`expiryOf`; a Monitor's notices carry no `<status>`).
// The same class reads the main transcript and, with `side`, one sub-agent's file (background commands only there). Read incrementally: each `update()` reads only the bytes added since the last one (O(new bytes)); every record
// is folded in by overwrite, so reading a line twice (an unfinished last line) changes nothing. A file whose size and times did not change
// is not opened (one `lstat`), and a logged API request (most of the bytes of a sub-agent's file) is passed over undecoded. Space: O(calls + notifications).
// A line is parsed only when a cheap substring test says it can matter. A rewrite or shrink of the file starts over.
// **[UNVERIFIED]** the usage figures of a notification (`subagent_tokens`, `tool_uses`, `duration_ms`) are the shape of CLI 2.1.353.
const fs = require('fs');
const { readLines, openRegular } = require('./util');
const { bytesBefore } = require('./call-tracker');
const { notificationsOf: parseNotes, monitorExpiriesOf, END_STATE } = require('./task-notes');

const HEAD_BYTES = 256;
/** How a logged API request starts: the conversation again in one huge line, which names no call and no result. */
const BLOB_START = '{"type":"api-request-blob"';
const BLOB_PREFIX = Buffer.from(BLOB_START);
/** Characters of a background command kept (the row shows 600; the CLI's output file holds the run). */
const COMMAND_CHARS = 2000;
const TOOL_RESULT_ID = /"tool_use_id":"([A-Za-z0-9_-]{1,128})"/g;
const TASK_ID = /^[A-Za-z0-9_-]{1,128}$/;
/** A Monitor's expiry notice may be logged this long before its start + `timeoutMs` (the call record precedes the timer's start; seen 0.05-0.12 s before the launch record's time + `timeoutMs`). */
const EXPIRY_SLACK_MS = 2000;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : '');
const num = (v) => (Number.isFinite(v) && v >= 0 ? v : undefined);
const idOf = (v) => (typeof v === 'string' && TASK_ID.test(v) ? v : undefined);
const timeOf = (doc) => (typeof doc.timestamp === 'string' ? Date.parse(doc.timestamp) : NaN);
const blocksOf = (doc) => (isObject(doc.message) && Array.isArray(doc.message.content) ? doc.message.content.filter(isObject) : []);

/** What tells an untouched file from a written one, without opening it; undefined when there is no plain file. One `lstat`. */
async function stampOf(file) {
  const st = await fs.promises.lstat(file).catch(() => undefined);
  return st && st.isFile() ? `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}` : undefined;
}

class MainLedger {
  /** `file`: the session's jsonl, or a sub-agent's own file with `side: true`. */
  /** `open`: a test seam (resolves an `openRegular` handle). */
  constructor({ file, side = false, open = openRegular }) {
    this.file = file;
    this.side = side;
    this.open = open;
    this.reset();
  }

  reset() {
    this.stamp = undefined;
    this.offset = 0;
    this.head = '';
    /** The bytes before `offset`: another file of the same session begins the same way, so the head alone cannot tell. */
    this.mark = Buffer.alloc(0);
    /** The time of the last prompt a person typed in the main conversation (the start of the turn in progress), or NaN. */
    this.lastPromptAt = NaN;
    /** Calls by tool_use id: `{ id, kind: 'agent' | 'command', label, task, prompt, command, bg, at, agentId?, taskId?, output?, ended?, error?, tally? }`. */
    this.calls = new Map();
    /** Notifications by task id, the latest wins; `noteByUse` finds one by the tool call it names. */
    this.notes = new Map();
    this.noteByUse = new Map();
    /** Bash and Monitor calls still without a result, by tool_use id: one becomes a command only when its result names a task. */
    this.shells = new Map();
    /** Task ids a `TaskStop` call stopped. */
    this.stopped = new Set();
    /** Task id -> time of the latest Monitor expiry notice for it (no proof on its own, see `expiryOf`). */
    this.expiries = new Map();
  }

  /** Read what was added; resolves to true when anything changed size. A missing file leaves an empty ledger. */
  async update() {
    // Taken before the read: what is written meanwhile gives another stamp at the next call.
    const stamp = await stampOf(this.file);
    if (stamp !== undefined && stamp === this.stamp) return false;
    let size;
    let head;
    let same;
    try {
      const handle = await this.open(this.file);
      try {
        size = (await handle.stat()).size;
        const buf = Buffer.alloc(Math.min(HEAD_BYTES, size));
        await handle.read(buf, 0, buf.length, 0);
        head = buf.toString('latin1');
        same = size >= this.offset && this.mark.equals(await bytesBefore(handle, this.offset));
      } finally {
        await handle.close();
      }
    } catch {
      this.reset();
      return false;
    }
    if (!same || (this.offset > 0 && !head.startsWith(this.head))) this.reset();
    if (this.offset === 0) this.head = head;
    if (size === this.offset) {
      this.stamp = stamp;
      return false;
    }
    const state = {};
    for await (const line of readLines(this.file, { start: this.offset, state, skipPrefix: BLOB_PREFIX })) this.take(line);
    this.offset = state.offset;
    const after = await this.open(this.file);
    try {
      this.mark = await bytesBefore(after, this.offset);
    } finally {
      await after.close();
    }
    this.stamp = stamp;
    return true;
  }

  /** Fold one line. A line can be hundreds of kilobytes and every test scans it: each mark is looked for once, and only where it can matter. */
  take(line) {
    const extra = line.includes('"toolUseResult"');
    const assistant = line.includes('"type":"assistant"');
    const note = line.includes('<task-notification>');
    // A sub-agent's file is mostly prompts and logged requests: only a line that can name one of its commands goes on.
    if (this.side && !extra && !assistant && !note) return;
    // A sub-agent's file also logs whole API requests: the conversation again, inside one huge line.
    if (line.startsWith(BLOB_START)) return;
    if (!this.side && line.includes('"type":"user"') && !line.includes('"tool_use_id"') && !note && !line.includes('"isSidechain":true') && !line.includes('"isMeta":true')) {
      const at = /"timestamp":"([^"]{1,40})"/.exec(line);
      if (at && Number.isFinite(Date.parse(at[1]))) this.lastPromptAt = Date.parse(at[1]);
    }
    const call = assistant && (line.includes('"name":"Agent"') || line.includes('"name":"Task"') || line.includes('"name":"Bash"') || line.includes('"name":"Monitor"'));
    const launched = (extra || this.shells.size > 0) && (line.includes('"backgroundTaskId"') || line.includes('"taskId"') || line.includes('"task_type"'));
    // A result with an error (a spawn the CLI refused, a call that failed) may carry no `toolUseResult` at all; it still ends its call.
    const result = (extra && (launched || line.includes('"agentId"') || line.includes('"totalToolUseCount"'))) || (!assistant && line.includes('"is_error":true') && line.includes('"tool_use_id"'));
    if (!launched) this.settle(line);
    if (!call && !result && !note) return;
    let doc;
    try {
      doc = JSON.parse(line);
    } catch {
      return;
    }
    if (!isObject(doc)) return;
    if (note) {
      for (const n of notificationsOf(line)) {
        const kept = { ...n, at: timeOf(doc) };
        this.notes.set(n.taskId, kept);
        if (n.toolUseId) this.noteByUse.set(n.toolUseId, kept);
      }
      const at = timeOf(doc);
      if (Number.isFinite(at)) for (const id of monitorExpiriesOf(line)) this.expiries.set(id, Math.max(at, this.expiries.get(id) ?? at));
    }
    if (doc.isSidechain === true && !this.side) return;
    if (call && doc.type === 'assistant') this.takeCalls(doc);
    if (result && doc.type === 'user') this.takeResults(doc);
  }

  /** A result that launched nothing: its Bash call ran in the foreground, so it is forgotten (without parsing the line). O(length). */
  settle(line) {
    if (!this.shells.size || !line.includes('"tool_result"')) return;
    for (const found of line.matchAll(TOOL_RESULT_ID)) this.shells.delete(found[1]);
  }

  takeCalls(doc) {
    for (const block of blocksOf(doc)) {
      if (block.type !== 'tool_use' || !idOf(block.id) || !isObject(block.input)) continue;
      const input = block.input;
      if ((block.name === 'Agent' || block.name === 'Task') && !this.side) {
        this.calls.set(block.id, {
          id: block.id, kind: 'agent', label: str(input.subagent_type) || str(input.name) || 'agent', task: str(input.description), prompt: str(input.prompt),
          bg: input.run_in_background === true, at: timeOf(doc),
        });
      } else if (block.name === 'Bash' || block.name === 'Monitor') {
        const command = {
          id: block.id, kind: 'command', label: '', task: str(input.description), command: str(input.command).slice(0, COMMAND_CHARS), bg: true, at: timeOf(doc),
          monitor: block.name === 'Monitor',
        };
        if (block.name === 'Bash' && input.run_in_background === true) this.calls.set(block.id, command);
        else if (!this.calls.has(block.id)) this.shells.set(block.id, command);
      }
    }
  }

  takeResults(doc) {
    const extra = isObject(doc.toolUseResult) ? doc.toolUseResult : {};
    const at = timeOf(doc);
    for (const block of blocksOf(doc)) {
      if (block.type !== 'tool_result') continue;
      // `TaskStop` answers `{ task_id, task_type, ... }`; it writes no notification for the task it ended.
      if (str(extra.task_type) && idOf(extra.task_id) && block.is_error !== true) this.stopped.add(extra.task_id);
      const call = this.calls.get(block.tool_use_id) || this.launchedShell(block.tool_use_id, extra);
      if (!call) continue;
      const taskId = idOf(extra.backgroundTaskId) || (call.kind === 'command' ? idOf(extra.taskId) : undefined) || (extra.isAsync === true ? idOf(extra.agentId) : undefined);
      if (idOf(extra.agentId)) call.agentId = extra.agentId;
      if (taskId) {
        call.taskId = taskId;
        call.bg = true;
        call.output = str(extra.backgroundOutputPath) || str(extra.outputFile) || call.output;
        // A Monitor that is not persistent ends at its deadline: `{ taskId, timeoutMs, persistent: false }` (CLI 2.1.3xx).
        if (call.monitor && extra.persistent === false && num(extra.timeoutMs) > 0) call.expiresAfter = extra.timeoutMs;
      } else {
        call.ended = at;
        call.error = block.is_error === true;
      }
      const tally = { tokens: num(extra.totalTokens), tools: num(extra.totalToolUseCount), ms: num(extra.totalDurationMs) };
      if (Object.values(tally).some((v) => v !== undefined)) call.tally = tally;
    }
  }

  /** The waiting Bash or Monitor call `id` when its result names a task: from now on a background command. */
  launchedShell(id, extra) {
    const shell = this.shells.get(id);
    this.shells.delete(id);
    if (!shell || !(idOf(extra.backgroundTaskId) || idOf(extra.taskId))) return undefined;
    this.calls.set(id, shell);
    return shell;
  }

  /** The notification that concerns `call`, by task id or by the tool call it names. */
  noteOf(call) {
    return (call.taskId && this.notes.get(call.taskId)) || this.noteByUse.get(call.id);
  }
}

/**
 * When Monitor `call` (a ledger call) ended by its own expiry: the time of the latest expiry notice for its task in `expiries` (`expiriesOf`)
 * when that is at or after its deadline (call time + `timeoutMs`, less EXPIRY_SLACK_MS), else undefined. A notice before the deadline proves
 * nothing (the watched command can print the same line), and a persistent Monitor, one without a deadline or without a time never expires here. O(1).
 */
function expiryOf(call, expiries) {
  if (!call || !call.monitor || !call.taskId || !Number.isFinite(call.expiresAfter) || !Number.isFinite(call.at)) return undefined;
  const at = expiries.get(call.taskId);
  return Number.isFinite(at) && at >= call.at + call.expiresAfter - EXPIRY_SLACK_MS ? at : undefined;
}

/** The expiry notices of several ledgers (the main transcript and the sub-agents' files: a notice can be in either), latest per task. O(notices). */
function expiriesOf(ledgers) {
  const out = new Map();
  for (const ledger of ledgers) for (const [id, at] of (ledger && ledger.expiries) || []) out.set(id, Math.max(at, out.get(id) ?? at));
  return out;
}

/** The task ids of the commands of `ledger` that ended by their own expiry. O(calls). */
function expiredTasks(ledger, expiries) {
  return [...ledger.calls.values()].filter((call) => expiryOf(call, expiries) !== undefined).map((call) => call.taskId);
}

/** The notifications of one record's raw text, with the call, the file and the summary: `{ taskId, status, toolUseId?, outputFile?, summary?, tokens?, tools?, ms? }`. */
const notificationsOf = (text) => parseNotes(text, { detail: true }).map(({ id, ...rest }) => ({ taskId: id, ...rest }));

module.exports = { MainLedger, notificationsOf, expiryOf, expiriesOf, expiredTasks, END_STATE, BLOB_PREFIX, stampOf, EXPIRY_SLACK_MS };
