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
const NOTE_BLOCK = /<task-notification>([\s\S]{0,6000}?)<\/task-notification>/g;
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

/** The notifications in the raw text of one record: `{ taskId, toolUseId?, outputFile?, status, summary?, tokens?, tools?, ms? }`. O(length). */
function notificationsOf(text) {
  const out = [];
  for (const [, body] of text.matchAll(NOTE_BLOCK)) {
    const found = Object.fromEntries(Object.entries(TAGS).map(([k, re]) => [k, (re.exec(body) || [])[1]]));
    const taskId = idOf(found.id);
    if (!taskId || !found.status) continue;
    const note = { taskId, status: found.status.trim() };
    if (idOf(found.use)) note.toolUseId = found.use;
    if (found.file) note.outputFile = found.file;
    if (found.summary) note.summary = found.summary;
    for (const [name, re] of FIGURES) {
      const m = re.exec(body);
      if (m) note[name] = Number(m[1]);
    }
    out.push(note);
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
    const call = line.includes('"name":"Agent"') || line.includes('"name":"Task"') || line.includes('"run_in_background"');
    const result = line.includes('"toolUseResult"') && (line.includes('"agentId"') || line.includes('"backgroundTaskId"') || line.includes('"totalToolUseCount"'));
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
    if (result && doc.type === 'user' && isObject(doc.toolUseResult)) this.takeResults(doc);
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
    const extra = doc.toolUseResult;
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
