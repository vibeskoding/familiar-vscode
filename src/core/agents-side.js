'use strict';
// A session's sub-agent files (no `vscode` import): `<project>/<session id>/subagents/agent-<id>.jsonl` (the agent's own records, a
// "sidechain") and `agent-<id>.meta.json` (`agentType`, `description`, `toolUseId`, ...). Both are READ-ONLY here. `SideFiles` keeps a small
// summary per agent, read incrementally (O(new bytes); every fold is idempotent, so a line read twice changes nothing); `readDetail` and
// `readTranscript` read one file on demand for the detail view and the inline transcript. Space: O(agents + tool calls per agent ids).
// The files hold untrusted text: every string that is shown goes through visible-text.js.
const fs = require('fs');
const path = require('path');
const { readLines, openRegular } = require('./util');
const { toolKind, describeFull, contentText } = require('./transcript-items');
const { visibleLine, visibleText } = require('./visible-text');

const FILE_NAME = /^agent-([A-Za-z0-9_-]{1,128})\.jsonl$/;
const META_MAX_BYTES = 65536;
/** Characters of a last-action or call target line kept (a display bound; the whole file stays in the editor tab). */
const LINE_CHARS = 400;
/** Characters of one text item of the inline transcript; "Show the full text" is the editor tab. */
const ITEM_CHARS = 4000;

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
  return { kind, target: visibleLine(target).slice(0, LINE_CHARS) };
}

/** The text a user record carries (a prompt), hidden blocks cut. */
const promptOf = (doc) => contentText(isObject(doc.message) ? doc.message.content : '').text;

class SideFiles {
  /** `dir`: the sub-agent folder (it may not exist). */
  constructor({ dir }) {
    this.dir = dir;
    /** By agent id: `{ id, file, meta, offset, tools:Set, ctx, firstAt, lastAt, last, spawned:Set, mtime }`. */
    this.agents = new Map();
  }

  /** Read the folder and every changed file once; resolves to the summaries. A missing folder is an empty list. */
  async update() {
    let names;
    try {
      names = await fs.promises.readdir(this.dir);
    } catch {
      this.agents.clear();
      return this.agents;
    }
    const wanted = names.map((n) => [n, FILE_NAME.exec(n)]).filter(([, m]) => m);
    const present = new Set(wanted.map(([, m]) => m[1]));
    for (const id of this.agents.keys()) if (!present.has(id)) this.agents.delete(id);
    for (const [name, m] of wanted) await this.refresh(m[1], path.join(this.dir, name));
    return this.agents;
  }

  async refresh(id, file) {
    let entry = this.agents.get(id);
    if (!entry) {
      entry = { id, file, meta: undefined, offset: 0, tools: new Set(), ctx: undefined, firstAt: NaN, lastAt: NaN, last: undefined, spawned: new Set(), size: 0 };
      this.agents.set(id, entry);
      entry.meta = await readMeta(path.join(this.dir, `agent-${id}.meta.json`));
    }
    let size;
    try {
      const handle = await openRegular(file);
      try {
        size = (await handle.stat()).size;
      } finally {
        await handle.close();
      }
    } catch {
      return;
    }
    if (size < entry.offset) Object.assign(entry, { offset: 0, tools: new Set(), ctx: undefined, firstAt: NaN, lastAt: NaN, last: undefined, spawned: new Set() });
    entry.size = size;
    if (size === entry.offset) return;
    const state = {};
    for await (const line of readLines(file, { start: entry.offset, state })) fold(entry, line);
    entry.offset = state.offset;
  }
}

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

/**
 * The detail of one agent file: `{ prompt, calls, total }` (`calls` the last `max` tool calls in order, `total` all of them). The prompt is
 * the first user record. Streams the file once; O(bytes) time, O(max) space.
 */
async function readDetail(file, { max }) {
  let prompt;
  const calls = [];
  let total = 0;
  const seen = new Set();
  for await (const line of readLines(file)) {
    const user = line.includes('"type":"user"') && prompt === undefined;
    if (!user && !line.includes('"tool_use"')) continue;
    let doc;
    try {
      doc = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isObject(doc)) continue;
    if (doc.type === 'user' && prompt === undefined && doc.isMeta !== true) {
      const text = promptOf(doc);
      if (text) prompt = visibleText(text);
    }
    if (doc.type !== 'assistant') continue;
    for (const block of blocksOf(doc)) {
      if (block.type !== 'tool_use' || seen.has(block.id)) continue;
      seen.add(block.id);
      total += 1;
      calls.push(callLine(block));
      if (calls.length > max) calls.shift();
    }
  }
  return { prompt, calls, total };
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
  return { k, text: visibleText(cut ? text.slice(0, ITEM_CHARS) : text), ...(cut ? { cut: true } : {}) };
}

/** The whole agent file as readable plain text for the read-only editor tab: prompt, text and calls, each separated by a blank line. O(bytes). */
async function readText(file) {
  const out = [];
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
    if (doc.type === 'user') {
      const text = promptOf(doc);
      if (text && !out.length) out.push(`Prompt:\n${visibleText(text)}`);
    } else if (doc.type === 'assistant') {
      for (const block of blocksOf(doc)) {
        if (block.type === 'text' && str(block.text).trim()) out.push(visibleText(block.text.trim()));
        else if (block.type === 'tool_use' && !byCall.has(block.id)) {
          byCall.set(block.id, true);
          const { kind, target } = callLine(block);
          out.push(`> ${kind}: ${target}`);
        }
      }
    }
  }
  return `${out.join('\n\n')}\n`;
}

module.exports = { SideFiles, sideDirOf, readDetail, readTranscript, readText, callLine, FILE_NAME };
