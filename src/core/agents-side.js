'use strict';
// A session's sub-agent files (no `vscode` import): `<project>/<session id>/subagents/agent-<id>.jsonl` (the agent's own records, a
// "sidechain") and `agent-<id>.meta.json` (`agentType`, `description`, `toolUseId`, ...). Both are READ-ONLY here. `SideFiles` keeps a small
// summary per agent, read incrementally (O(new bytes); every fold is idempotent, so a line read twice changes nothing); `readDetail` and
// `readTranscript` read one file on demand for the detail view and the inline transcript. Space: O(agents + tool calls per agent ids).
// The files hold untrusted text: every string that is shown goes through visible-text.js.
const fs = require('fs');
const path = require('path');
const { readLines, openRegular, mapLimit } = require('./util');
const { toolKind, describeFull, contentText, toolRows } = require('./transcript-items');
const { visibleText, visibleLine, visibleInput, visibleInputLine } = require('./visible-text');
const { MainLedger, BLOB_PREFIX, stampOf } = require('./agents-ledger');
const { bytesBefore } = require('./call-tracker');

const FILE_NAME = /^agent-([A-Za-z0-9_-]{1,128})\.jsonl$/;
const META_MAX_BYTES = 65536;
const HEAD_BYTES = 256;
/** Characters of a last-action or call target line kept (a display bound; the whole file stays in the editor tab). */
const LINE_CHARS = 400;
/** Characters of one text item of the inline transcript; "Show the full text" is the editor tab. */
const ITEM_CHARS = 4000;
/** Files looked at (`lstat`) at once: a session can have hundreds of agents. */
const STATS_AT_ONCE = 16;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : '');
const stamp = (doc) => (typeof doc.timestamp === 'string' ? Date.parse(doc.timestamp) : NaN);
const blocksOf = (doc) => {
  const c = isObject(doc.message) ? doc.message.content : undefined;
  if (typeof c === 'string') return [{ type: 'text', text: c }];
  return Array.isArray(c) ? c.filter(isObject) : [];
};

/** The folder of a session's sub-agent files, from the session's jsonl path and id. */
const sideDirOf = (file, sessionId) => path.join(path.dirname(file), sessionId, 'subagents');

/** One tool call as a line: the kind (read, edit, run, ...) and its target (file, command, pattern, ...). O(input). */
function callLine(block) {
  const input = isObject(block.input) ? block.input : {};
  const kind = toolKind(str(block.name));
  const file = str(input.file_path) || str(input.notebook_path) || str(input.path);
  const target = ['read', 'edit', 'write'].includes(kind) && file ? file : describeFull(str(block.name), input, kind) || str(block.name);
  return { kind, target: visibleInputLine(target).slice(0, LINE_CHARS) };
}

/** The text a user record carries (a prompt), hidden blocks cut. */
const promptOf = (doc) => contentText(isObject(doc.message) ? doc.message.content : '').text;

class SideFiles {
  /** `dir`: the sub-agent folder (it may not exist). `open`: a test seam (resolves an `openRegular` handle). */
  constructor({ dir, open = openRegular }) {
    this.dir = dir;
    this.open = open;
    /** By agent id: `{ id, file, meta, offset, tools:Set, ctx, firstAt, lastAt, last, spawned:Set, mtime }`. */
    this.agents = new Map();
  }

  /**
   * Read the folder and every changed file once; resolves to the summaries. A missing folder is an empty list. Only regular files are
   * this session's agents: the CLI links the files of an earlier session's agents into the folder of the session that continues it.
   */
  async update() {
    let names;
    try {
      names = (await fs.promises.readdir(this.dir, { withFileTypes: true })).filter((d) => d.isFile()).map((d) => d.name);
    } catch {
      this.agents.clear();
      return this.agents;
    }
    const wanted = names.map((n) => [n, FILE_NAME.exec(n)]).filter(([, m]) => m);
    const present = new Set(wanted.map(([, m]) => m[1]));
    for (const id of this.agents.keys()) if (!present.has(id)) this.agents.delete(id);
    // Only a file that was written since it was read is opened again: an unchanged one costs one `lstat`.
    const files = wanted.map(([name, m]) => ({ id: m[1], file: path.join(this.dir, name) }));
    const stamps = await mapLimit(files, STATS_AT_ONCE, ({ file }) => stampOf(file));
    for (const [i, { id, file }] of files.entries()) {
      const known = this.agents.get(id);
      if (!known || stamps[i] === undefined || known.stamp !== stamps[i]) await this.refresh(id, file, stamps[i]);
    }
    return this.agents;
  }

  async refresh(id, file, stamp) {
    let entry = this.agents.get(id);
    if (!entry) {
      entry = { id, file, meta: undefined, offset: 0, size: 0, ...empty(file) };
      this.agents.set(id, entry);
      entry.meta = await readMeta(path.join(this.dir, `agent-${id}.meta.json`));
    }
    let size;
    let head;
    let same;
    try {
      const handle = await this.open(file);
      try {
        size = (await handle.stat()).size;
        const buf = Buffer.alloc(Math.min(HEAD_BYTES, size));
        await handle.read(buf, 0, buf.length, 0);
        head = buf.toString('latin1');
        same = size >= entry.offset && entry.mark.equals(await bytesBefore(handle, entry.offset));
      } finally {
        await handle.close();
      }
    } catch {
      return;
    }
    if (!same || (entry.offset > 0 && !head.startsWith(entry.head))) Object.assign(entry, { offset: 0, ...empty(file) });
    if (entry.offset === 0) entry.head = head;
    entry.size = size;
    if (size === entry.offset) {
      entry.stamp = stamp;
      return;
    }
    const state = {};
    for await (const line of readLines(file, { start: entry.offset, state, skipPrefix: BLOB_PREFIX })) {
      fold(entry, line);
      entry.shells.take(line);
    }
    entry.offset = state.offset;
    const after = await this.open(file);
    try {
      entry.mark = await bytesBefore(after, entry.offset);
    } finally {
      await after.close();
    }
    entry.stamp = stamp;
  }
}

/** The summary of a file nothing was read from; `shells` collects the agent's own background commands. */
const empty = (file) => ({
  tools: new Set(), ctx: undefined, model: undefined, firstAt: NaN, lastAt: NaN, last: undefined, spawned: new Set(),
  shells: new MainLedger({ file, side: true }),
  // The first bytes, and those before `offset`: another file of the same agent begins the same way, so the head alone cannot tell.
  head: '', mark: Buffer.alloc(0), stamp: undefined,
});

/** Fold one line into a summary: first and last time, the tool calls (a set of ids), the context size, the last action, the calls that started other agents. */
function fold(entry, line) {
  const at = /"timestamp":"([^"]{1,40})"/.exec(line);
  if (at) {
    const ms = Date.parse(at[1]);
    if (Number.isFinite(ms)) {
      if (!Number.isFinite(entry.firstAt) || ms < entry.firstAt) entry.firstAt = ms;
      if (!Number.isFinite(entry.lastAt) || ms > entry.lastAt) entry.lastAt = ms;
    }
  }
  if (!line.includes('"type":"assistant"')) return;
  let doc;
  try {
    doc = JSON.parse(line);
  } catch {
    return;
  }
  if (!isObject(doc) || doc.type !== 'assistant') return;
  if (isObject(doc.message) && str(doc.message.model) && doc.message.model !== '<synthetic>') entry.model = doc.message.model.slice(0, 80);
  const usage = isObject(doc.message) && isObject(doc.message.usage) ? doc.message.usage : undefined;
  if (usage) {
    const n = (k) => (Number.isFinite(usage[k]) ? usage[k] : 0);
    entry.ctx = n('input_tokens') + n('cache_creation_input_tokens') + n('cache_read_input_tokens') + n('output_tokens');
  }
  for (const block of blocksOf(doc)) {
    if (block.type === 'tool_use' && str(block.id)) {
      entry.tools.add(block.id);
      if (block.name === 'Agent' || block.name === 'Task') entry.spawned.add(block.id);
      const { kind, target } = callLine(block);
      entry.last = { kind, text: target };
    } else if (block.type === 'text' && str(block.text).trim()) {
      entry.last = { kind: 'text', text: visibleLine(block.text.trim().split('\n')[0]).slice(0, LINE_CHARS) };
    }
  }
}

async function readMeta(file) {
  try {
    const handle = await openRegular(file);
    try {
      const { size } = await handle.stat();
      if (size > META_MAX_BYTES) return {};
      const buf = Buffer.alloc(size);
      await handle.read(buf, 0, size, 0);
      const meta = JSON.parse(buf.toString('utf8'));
      return isObject(meta) ? { agentType: str(meta.agentType), description: str(meta.description), name: str(meta.name), toolUseId: str(meta.toolUseId) } : {};
    } finally {
      await handle.close();
    }
  } catch {
    return {};
  }
}

/** The tool a background agent hands its report back with. */
const HANDBACK = 'SubagentHandback';

/**
 * The detail of one agent file: `{ prompt, report, reportAt, total }`. The prompt is the first user record; the report is the agent's last
 * text (its final answer once it has ended), or the message it handed back with `SubagentHandback` (a background agent of CLI 2.1.348 ends with that
 * call and no text); `total` counts its other tool calls. Streams the file once; O(bytes) time, O(prompt + report) space.
 */
async function readDetail(file) {
  let prompt;
  let report;
  let reportAt;
  const seen = new Set();
  for await (const line of readLines(file, { skipPrefix: BLOB_PREFIX })) {
    const wantsPrompt = prompt === undefined && line.includes('"type":"user"');
    if (!wantsPrompt && !line.includes('"type":"assistant"')) continue;
    let doc;
    try {
      doc = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isObject(doc)) continue;
    if (doc.type === 'user' && prompt === undefined && doc.isMeta !== true) {
      const text = promptOf(doc);
      if (text) prompt = visibleInput(text);
    }
    if (doc.type !== 'assistant') continue;
    for (const block of blocksOf(doc)) {
      const handed = block.type === 'tool_use' && block.name === HANDBACK;
      if (block.type === 'tool_use' && !handed) seen.add(block.id);
      const text = handed ? str(isObject(block.input) ? block.input.message : '') : block.type === 'text' ? str(block.text) : '';
      if (text.trim()) {
        report = text.trim();
        reportAt = stamp(doc);
      }
    }
  }
  return { prompt, report: report === undefined ? undefined : visibleText(report), reportAt: Number.isFinite(reportAt) ? reportAt : undefined, total: seen.size };
}

/**
 * A page of the agent's tool calls as the main transcript draws them (the rows of `transcript-items.toolRows`): the calls with index in
 * `[from, from + count)` (the last `count` when `from` is undefined). Two streaming passes, the second keeps only the records of the
 * page: O(bytes) time, O(calls ids + page) space. Resolves `{ rows, total, from }`.
 */
async function readTrace(file, { cwd, from, count }) {
  const order = [];
  for await (const line of readLines(file, { skipPrefix: BLOB_PREFIX })) {
    if (!line.includes('"tool_use"') || !line.includes('"type":"assistant"')) continue;
    try {
      const doc = JSON.parse(line);
      if (isObject(doc) && doc.type === 'assistant') for (const block of blocksOf(doc)) if (block.type === 'tool_use' && str(block.id)) order.push(block.id);
    } catch {
      // A line that is not JSON holds no call.
    }
  }
  const start = from === undefined ? Math.max(0, order.length - count) : Math.min(from, order.length);
  const wanted = new Set(order.slice(start, start + count));
  const docs = [];
  if (wanted.size) {
    for await (const line of readLines(file)) {
      if (!line.includes('"tool_use') ) continue;
      let doc;
      try {
        doc = JSON.parse(line);
      } catch {
        continue;
      }
      if (!isObject(doc) || !blocksOf(doc).some((b) => (b.type === 'tool_use' && wanted.has(b.id)) || (b.type === 'tool_result' && wanted.has(b.tool_use_id)))) continue;
      docs.push({ doc, time: stamp(doc), nextTime: undefined });
    }
  }
  docs.forEach((d, i) => { d.nextTime = i + 1 < docs.length ? docs[i + 1].time : undefined; });
  const rows = toolRows(docs, { cwd: str(cwd) }).filter((r) => r.kind !== 'think');
  return { rows, total: order.length, from: start };
}

/**
 * The inline transcript of one agent file as items `{ k: 'user' | 'text' | 'call', text, kind?, state?, cut? }`, in file order: the prompt,
 * the agent's text, and each tool call with its result state. Returns the items from index `from` (the last `count` when `from` is undefined)
 * and the total. Streams the file once; O(bytes) time, O(items) space (one short record per item).
 */
async function readTranscript(file, { from, count }) {
  const items = [];
  const byCall = new Map();
  for await (const line of readLines(file)) {
    if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
    let doc;
    try {
      doc = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isObject(doc) || doc.isMeta === true) continue;
    if (doc.type === 'user') takeUser(doc, items, byCall);
    else if (doc.type === 'assistant') takeAssistant(doc, items, byCall);
  }
  const start = from === undefined ? Math.max(0, items.length - count) : Math.min(from, items.length);
  return { items: items.slice(start, start + count), total: items.length, from: start };
}

function takeUser(doc, items, byCall) {
  const content = isObject(doc.message) ? doc.message.content : undefined;
  if (Array.isArray(content)) {
    for (const block of content) {
      if (isObject(block) && block.type === 'tool_result' && byCall.has(block.tool_use_id)) byCall.get(block.tool_use_id).state = block.is_error === true ? 'failed' : 'done';
    }
  }
  const text = promptOf(doc);
  if (text && !items.some((i) => i.k === 'user')) items.push(shown('user', text));
}

function takeAssistant(doc, items, byCall) {
  for (const block of blocksOf(doc)) {
    if (block.type === 'text' && str(block.text).trim()) items.push(shown('text', block.text.trim()));
    else if (block.type === 'tool_use' && str(block.id) && !byCall.has(block.id)) {
      const { kind, target } = callLine(block);
      const item = { k: 'call', text: target, kind, state: 'pending' };
      byCall.set(block.id, item);
      items.push(item);
    }
  }
}

function shown(k, text) {
  const cut = text.length > ITEM_CHARS;
  const visible = k === 'user' ? visibleInput : visibleText;
  return { k, text: visible(cut ? text.slice(0, ITEM_CHARS) : text), ...(cut ? { cut: true } : {}) };
}

module.exports = { readMeta, SideFiles, sideDirOf, readDetail, readTrace, readTranscript, callLine, FILE_NAME };
