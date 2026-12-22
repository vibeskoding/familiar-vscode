'use strict';
// What a session's main transcript says about its sub-agents and background commands (no `vscode` import): the calls that started them
// (an Agent or Task call, a Bash call with `run_in_background`), the launch and result records, and the `<task-notification>` records
// that end them. Read incrementally: each `update()` reads only the bytes added since the last one (O(new bytes)); every record
// is folded in by overwrite, so reading a line twice (an unfinished last line) changes nothing. Space: O(calls + notifications).
// A line is parsed only when a cheap substring test says it can matter. A rewrite or shrink of the file starts over.
// **[UNVERIFIED]** the usage figures of a notification (`subagent_tokens`, `tool_uses`, `duration_ms`) are the shape of CLI 2.1.353.
const fs = require('fs');
const { readLines, openRegular } = require('./util');

const HEAD_BYTES = 256;
const TASK_ID = /^[A-Za-z0-9_-]{1,128}$/;
const tag = (name) => new RegExp(`<${name}>([^<]{1,2000})</${name}>`);
const TAGS = { id: tag('task-id'), use: tag('tool-use-id'), file: tag('output-file'), status: tag('status'), summary: tag('summary') };
const FIGURES = [['tokens', /(?:subagent_tokens|total_tokens)\D{1,4}(\d{1,12})/], ['tools', /tool_uses\D{1,4}(\d{1,9})/], ['ms', /duration_ms\D{1,4}(\d{1,12})/]];
/** Statuses after which a task no longer runs, and the state each gives; any other status keeps it running. */
const END_STATE = Object.freeze({ completed: 'done', failed: 'failed', killed: 'stopped', stopped: 'stopped' });

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : '');
const num = (v) => (Number.isFinite(v) && v >= 0 ? v : undefined);
const idOf = (v) => (typeof v === 'string' && TASK_ID.test(v) ? v : undefined);
const timeOf = (doc) => (typeof doc.timestamp === 'string' ? Date.parse(doc.timestamp) : NaN);
const blocksOf = (doc) => (isObject(doc.message) && Array.isArray(doc.message.content) ? doc.message.content.filter(isObject) : []);

/** Characters from the start of a notification block that hold its identity (id, call, file, status, summary); the usage figures sit at its end. */
const NOTE_HEAD_CHARS = 3000;
const NOTE_TAIL_CHARS = 800;

/**
 * The notifications in the raw text of one record: `{ taskId, toolUseId?, outputFile?, status, summary?, tokens?, tools?, ms? }`. A block is
 * read from its opening tag to its closing tag whatever its length (the agent's whole report sits between them, often over 6,000
 * characters: a size-bounded pattern missed those and left the agent "running" for ever); only the first NOTE_HEAD_CHARS and the last
 * NOTE_TAIL_CHARS of a block are examined. O(length).
 */
function notificationsOf(text) {
  const out = [];
  for (let from = 0; ;) {
    const open = text.indexOf('<task-notification>', from);
    if (open < 0) break;
    const close = text.indexOf('</task-notification>', open);
    const end = close < 0 ? Math.min(text.length, open + NOTE_HEAD_CHARS + NOTE_TAIL_CHARS) : close;
    from = end + 1;
    const head = text.slice(open, Math.min(end, open + NOTE_HEAD_CHARS));
    const tail = text.slice(Math.max(open, end - NOTE_TAIL_CHARS), end);
    const found = Object.fromEntries(Object.entries(TAGS).map(([k, re]) => [k, (re.exec(head) || [])[1]]));
    // One block can name several tasks that share one status ("3 background agents didn't finish before the previous session ended").
    const ids = [...head.matchAll(/<task-id>([^<]{1,200})<\/task-id>/g)].map((m) => idOf(m[1])).filter(Boolean);
    if (!ids.length || !found.status) continue;
    for (const taskId of ids) {
      const note = { taskId, status: found.status.trim() };
      if (ids.length === 1 && idOf(found.use)) note.toolUseId = found.use;
      if (found.file && ids.length === 1) note.outputFile = found.file;
      if (found.summary) note.summary = found.summary;
      if (ids.length === 1) {
        for (const [name, re] of FIGURES) {
          const m = re.exec(tail);
          if (m) note[name] = Number(m[1]);
        }
      }
      out.push(note);
    }
  }
  return out;
}

class MainLedger {
  /** `file`: the session's jsonl. */
  constructor({ file }) {
    this.file = file;
    this.reset();
  }

  reset() {
    this.offset = 0;
    this.head = '';
    /** The time of the last prompt a person typed in the main conversation (the start of the turn in progress), or NaN. */
    this.lastPromptAt = NaN;
    /** Calls by tool_use id: `{ id, kind: 'agent' | 'command', label, task, prompt, command, bg, at, agentId?, taskId?, output?, ended?, error?, tally? }`. */
    this.calls = new Map();
    /** Notifications by task id, the latest wins; `noteByUse` finds one by the tool call it names. */
    this.notes = new Map();
    this.noteByUse = new Map();
  }

  /** Read what was added; resolves to true when anything changed size. A missing file leaves an empty ledger. */
  async update() {
    let size;
    let head;
    try {
      const handle = await openRegular(this.file);
      try {
        size = (await handle.stat()).size;
        const buf = Buffer.alloc(Math.min(HEAD_BYTES, size));
        await handle.read(buf, 0, buf.length, 0);
        head = buf.toString('latin1');
      } finally {
        await handle.close();
      }
    } catch {
      this.reset();
      return false;
    }
    if (size < this.offset || (this.offset > 0 && !head.startsWith(this.head))) this.reset();
    if (this.offset === 0) this.head = head;
    if (size === this.offset) return false;
    const state = {};
    for await (const line of readLines(this.file, { start: this.offset, state })) this.take(line);
    this.offset = state.offset;
    return true;
  }

  take(line) {
    if (line.includes('"type":"user"') && !line.includes('"tool_use_id"') && !line.includes('<task-notification>') && !line.includes('"isSidechain":true') && !line.includes('"isMeta":true')) {
      const at = /"timestamp":"([^"]{1,40})"/.exec(line);
      if (at && Number.isFinite(Date.parse(at[1]))) this.lastPromptAt = Date.parse(at[1]);
    }
    const call = line.includes('"name":"Agent"') || line.includes('"name":"Task"') || line.includes('"run_in_background"');
    // A result with an error (a spawn the CLI refused, a call that failed) may carry no `toolUseResult` at all; it still ends its call.
    const result = (line.includes('"toolUseResult"') && (line.includes('"agentId"') || line.includes('"backgroundTaskId"') || line.includes('"totalToolUseCount"'))) || (line.includes('"is_error":true') && line.includes('"tool_use_id"'));
    const note = line.includes('<task-notification>');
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
    }
    if (doc.isSidechain === true) return;
    if (call && doc.type === 'assistant') this.takeCalls(doc);
    if (result && doc.type === 'user') this.takeResults(doc);
  }

  takeCalls(doc) {
    for (const block of blocksOf(doc)) {
      if (block.type !== 'tool_use' || !idOf(block.id) || !isObject(block.input)) continue;
      const input = block.input;
      if (block.name === 'Agent' || block.name === 'Task') {
        this.calls.set(block.id, {
          id: block.id, kind: 'agent', label: str(input.subagent_type) || str(input.name) || 'agent', task: str(input.description), prompt: str(input.prompt),
          bg: input.run_in_background === true, at: timeOf(doc),
        });
      } else if (block.name === 'Bash' && input.run_in_background === true) {
        this.calls.set(block.id, { id: block.id, kind: 'command', label: '', task: str(input.description), command: str(input.command), bg: true, at: timeOf(doc) });
      }
    }
  }

  takeResults(doc) {
    const extra = isObject(doc.toolUseResult) ? doc.toolUseResult : {};
    const at = timeOf(doc);
    for (const block of blocksOf(doc)) {
      if (block.type !== 'tool_result') continue;
      const call = this.calls.get(block.tool_use_id);
      if (!call) continue;
      const taskId = idOf(extra.backgroundTaskId) || (extra.isAsync === true ? idOf(extra.agentId) : undefined);
      if (idOf(extra.agentId)) call.agentId = extra.agentId;
      if (taskId) {
        call.taskId = taskId;
        call.bg = true;
        call.output = str(extra.backgroundOutputPath) || str(extra.outputFile) || call.output;
      } else {
        call.ended = at;
        call.error = block.is_error === true;
      }
      const tally = { tokens: num(extra.totalTokens), tools: num(extra.totalToolUseCount), ms: num(extra.totalDurationMs) };
      if (Object.values(tally).some((v) => v !== undefined)) call.tally = tally;
    }
  }

  /** The notification that concerns `call`, by task id or by the tool call it names. */
  noteOf(call) {
    return (call.taskId && this.notes.get(call.taskId)) || this.noteByUse.get(call.id);
  }
}

module.exports = { MainLedger, notificationsOf, END_STATE };
