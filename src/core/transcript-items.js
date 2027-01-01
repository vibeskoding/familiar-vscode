'use strict';
// From parsed transcript records to the plain objects the chat panel draws (no `vscode` import): one item per entry of the index.
// Everything here is a pure function of the records it is given. A user or assistant record it cannot read never throws: the item becomes an
// "unsupported item" (FC-TRN-24; the CLI's own bookkeeping records are not drawn at all, see the allow-list in transcript-index.js). Messages, summaries and plans are whole (the page draws a long one in parts);
// the inputs and outputs of tools are capped, and the full text is a separate request (`fullResult`).
//
// Item shapes (`k`): user, assistant, tools (a group of rows), compact, shell, notice, plugin (a line a plugin logged), error, unsupported, large. Every item has `i` (its index)
// and `id` (the uuid a bookmark keeps) when it has one. Complexity: O(bytes of the records of the item).
const path = require('path');
const diffsnip = require('./diffsnip');
const { E } = require('./transcript-index');
const { shellRecord } = require('./shell-record');
const { taskIdOf, END_STATE } = require('./task-notes');
const notice = require('./notice');
const { splitImageMentions } = require('./message-images');
const { resultImageSources } = require('./transcript-images');
const { contentOf } = require('./queued-command');
const { visibleText, visibleLine, visibleInput, visibleInputLine } = require('./visible-text');
const { fromTodoWrite, STATE_OF } = require('./todo-list');
const { isFeedback, planKey } = require('./plan-review');

/** Characters of a command, an input value or a command's output sent with a row; the full text is a request. */
const MAX_FIELD = 4000;
const MAX_DESC = 300;
const MAX_THINK_MS = 3600000;
/** Records of one tools entry that are parsed and drawn as full rows; the calls after them are stubs (kind and file only), at most MAX_STUBS. */
const MAX_ENTRY_RECORDS = 200;
const MAX_STUBS = 3000;


const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : '');
const cap = (text, max) => (text.length > max ? { text: text.slice(0, max), cut: true } : { text, cut: false });

/** The kind label key of a tool by name (the keys are `tool.kind.*`): read, edit, write, run, search, fetch, agent, message, plan, other. */
const KIND_OF_TOOL = Object.freeze({
  Read: 'read', Edit: 'edit', MultiEdit: 'edit', NotebookEdit: 'edit', Write: 'write', Bash: 'run', BashOutput: 'run', KillShell: 'run',
  Grep: 'search', Glob: 'search', LS: 'search', WebSearch: 'search', ToolSearch: 'search', WebFetch: 'fetch', Task: 'agent', Agent: 'agent', SendMessage: 'message', ExitPlanMode: 'plan',
  TodoWrite: 'todo', TaskCreate: 'todo', TaskUpdate: 'todo', TaskList: 'todo', TaskGet: 'todo',
});
const toolKind = (name) => (Object.prototype.hasOwnProperty.call(KIND_OF_TOOL, name) ? KIND_OF_TOOL[name] : 'other');

/** Plain text of message content: a string, or the text blocks of an array, with the hidden blocks of notice.js cut out; `images` counts image blocks. */
function contentText(content) {
  if (typeof content === 'string') return { text: notice.stripHidden(content), images: 0 };
  if (!Array.isArray(content)) return { text: '', images: 0 };
  let images = 0;
  const texts = [];
  for (const block of content) {
    if (!isObject(block)) continue;
    if (block.type === 'text' && typeof block.text === 'string') {
      const text = notice.stripHidden(block.text);
      if (text) texts.push(text);
    } else if (block.type === 'image') images += 1;
  }
  return { text: texts.join('\n\n'), images };
}

/** The content blocks of a record's message, as an array (a string content is one text block). */
function blocksOf(doc) {
  const content = isObject(doc) && isObject(doc.message) ? doc.message.content : undefined;
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return Array.isArray(content) ? content.filter(isObject) : [];
}

/** `{ text, notes }` of a tool result block (a string or text blocks), as notice.js `splitResult` draws it. */
function resultParts(block) {
  const c = block && block.content;
  if (typeof c === 'string') return notice.splitResult(c);
  return notice.splitResult(Array.isArray(c) ? c.filter((x) => isObject(x) && typeof x.text === 'string').map((x) => x.text).join('\n') : '');
}

/** Text of a tool result block. */
const resultText = (block) => resultParts(block).text;

const lineCount = (text) => (text ? text.split('\n').length - (text.endsWith('\n') ? 1 : 0) : 0);

/** The one-line description of a tool call, from its input (never the full input). */
function describeFull(name, input, kind) {
  const i = isObject(input) ? input : {};
  const first = (...keys) => keys.map((k) => str(i[k])).find(Boolean) || '';
  let text;
  if (kind === 'run') text = first('description', 'command');
  else if (kind === 'search') text = [first('pattern', 'query', 'path'), i.pattern && i.path ? str(i.path) : ''].filter(Boolean).join(' in ');
  else if (kind === 'fetch') text = first('url');
  else if (kind === 'agent') text = [first('subagent_type', 'name'), first('description', 'prompt')].filter(Boolean).join(': ');
  else if (kind === 'message') text = first('summary', 'type');
  else if (kind === 'todo') text = name === 'TaskCreate' ? first('subject') : name === 'TaskUpdate' ? first('subject') || `#${str(i.taskId)}` : '';
  else text = kind === 'other' ? name : '';
  return text.replace(/\s+/g, ' ').trim();
}

/** The one-line description of a tool call, cut at MAX_DESC (the whole line is `fullPart(.., 'desc')`). */
const describe = (name, input, kind) => describeFull(name, input, kind).slice(0, MAX_DESC);

/** `{ name, path, dir }` of a file path the tool input names, or undefined. */
function fileOf(input, cwd) {
  const p = isObject(input) ? str(input.file_path) || str(input.notebook_path) || str(input.path) : '';
  if (!p) return undefined;
  // On Windows the CLI writes a path with either separator.
  const below = cwd && p.startsWith(cwd) && (p[cwd.length] === '/' || p[cwd.length] === path.sep);
  const rel = below ? p.slice(cwd.length + 1) : p;
  // The name, the shown path and the path text are what the user reads: hidden and bidirectional characters are made visible. The real
  // path stays on the object but is not enumerable, so it never leaves the host (the click is resolved here from the transcript).
  const file = { name: visibleInputLine(path.basename(p)), path: visibleInputLine(p), shown: visibleInputLine(rel) };
  Object.defineProperty(file, 'raw', { value: p, enumerable: false });
  return file;
}

/** The text range of a read: `lines a-b`, from the `offset` and `limit` of the input. */
function readRange(input) {
  if (!isObject(input) || !Number.isInteger(input.offset) || input.offset < 1) return undefined;
  const to = Number.isInteger(input.limit) && input.limit > 0 ? input.offset + input.limit - 1 : undefined;
  return { from: input.offset, to };
}

const HOOK_RE = /^([A-Za-z]+(?::[^\s]+)?) hook[^:\n]*:\s*(?:"[^"\n]*":\s*)?([\s\S]*)$/;
/** The CLI's own sentence, and only as the start of the result: a command that ran and failed may print the same words (its result starts with its exit code). */
const REJECTED_RE = /^The user doesn't want to proceed with this tool use\b/;
const INTERRUPTED_RE = /^\[Request interrupted by user/i;

/**
 * Whether a failed result is a refusal and why. **[UNVERIFIED]** the wording the CLI writes for a hook's refusal is matched from
 * observed transcripts of our own machine, not from a published contract: a result that starts with a hook event name and "hook"
 * is blocked (with the hook's text), one that says the user interrupted is stopped, one that starts with the CLI's sentence for a call the user declined is stopped and `rejected` (it
 * never ran), any other error is failed.
 */
function failure(text) {
  const hook = HOOK_RE.exec(text.trim());
  if (hook) return { state: 'blocked', event: hook[1], text: hook[2].trim() };
  if (REJECTED_RE.test(text.trim())) return { state: 'stopped', rejected: true };
  if (INTERRUPTED_RE.test(text.trim())) return { state: 'stopped' };
  return { state: 'failed' };
}

/** The kinds whose row names a file. */
const FILE_KINDS = new Set(['read', 'edit', 'write']);

/** Rows of one tool call: the row for `block` (a tool_use block) with its result (`res`: `{ block, extra }`) when there is one. */
function toolRow(block, res, ctx) {
  const name = str(block.name);
  const kind = toolKind(name);
  const input = isObject(block.input) ? block.input : {};
  const row = { id: str(block.id).slice(0, 80), kind, state: 'pending', desc: describe(name, input, kind) };
  if (describeFull(name, input, kind).length > MAX_DESC) row.descCut = true;
  const file = FILE_KINDS.has(kind) ? fileOf(input, ctx.cwd) : undefined;
  if (file) row.file = file;
  if (kind === 'read') {
    const r = readRange(input);
    if (r) row.range = r;
    row.desc = '';
  }
  const parts = res ? resultParts(res.block) : { text: '', notes: [] };
  const text = parts.text;
  if (parts.notes.length) row.notes = parts.notes.map((n) => ({ tag: n.tag, text: n.text, cut: false }));
  const extra = res && isObject(res.extra) ? res.extra : {};
  if (res) {
    row.state = 'done';
    if (res.block.is_error === true) Object.assign(row, failureRow(row, text));
    const pics = resultImageSources(res.block).length;
    if (pics) row.pics = pics;
  }
  if (row.state === 'failed' && FILE_KINDS.has(kind)) fileFailure(row, text);
  else if (kind === 'run') commandBody(row, input, text, res, extra);
  else if (kind === 'edit') editBody(row, input, extra);
  else if (kind === 'write') writeBody(row, input);
  else if (kind === 'search' || kind === 'fetch') resultBody(row, text, res);
  else if (kind === 'agent') agentTally(row, extra, res);
  else if (kind === 'message') messageBody(row, input, res);
  else if (kind === 'plan') planBody(row, input, res);
  else if (kind === 'todo') todoBody(row, name, input);
  else if (kind === 'other') toolBody(row, input, text, res);
  if (row.hook) row.open = true;
  if (res && res.block.is_error === true) {
    // A call that failed, was blocked or was declined changed nothing.
    delete row.add;
    delete row.del;
  }
  if (kind === 'run' || kind === 'agent') backgroundState(row, input, extra, res, ctx);
  return cleanRow(row);
}

/**
 * A call that went to the background (it asked for it, or its launch result names a task) lives on after its own result: its state is the
 * latest `<task-notification>` status of its task. No notification yet, or one that is not final, leaves it `pending` (the page shows it
 * running while the session works); the tally of an agent comes from the notification's usage when the launch result had none. O(1).
 */
function backgroundState(row, input, extra, res, ctx) {
  const task = taskIdOf(extra);
  if (!task && input.run_in_background !== true) return;
  row.bg = true;
  if (!task) return;
  row.task = task;
  delete row.lines;
  const note = ctx.tasks && ctx.tasks.get(task);
  const end = note ? END_STATE[note.status] : undefined;
  row.state = end || 'pending';
  if (row.kind === 'agent' && note && end && !Object.keys(row.tally || {}).length) {
    const { tokens, tools, ms } = note;
    row.tally = { ...(tokens === undefined ? {} : { tokens }), ...(tools === undefined ? {} : { tools }), ...(ms === undefined ? {} : { ms }) };
  }
}

/** Every text of a row that the user reads is made unable to mislead (visible-text.js). O(row). */
function cleanRow(row) {
  // What the call was asked for (`visibleInput`) and what came back (`visibleText`).
  row.desc = visibleInputLine(row.desc);
  const body = row.body;
  if (row.hook) {
    row.hook.text = visibleText(row.hook.text);
    row.hook.event = visibleLine(row.hook.event);
  }
  if (row.notes) for (const n of row.notes) n.text = visibleText(n.text);
  if (body && body.t === 'cmd') {
    body.cmd = visibleInput(body.cmd);
    if (body.out !== undefined) body.out = visibleText(body.out);
    if (body.err !== undefined) body.err = visibleText(body.err);
  } else if (body && body.t === 'out') {
    body.out = visibleText(body.out);
  } else if (body && body.t === 'kv') {
    for (const r of body.rows) {
      r.k = visibleInputLine(r.k);
      r.v = visibleInput(r.v);
    }
    if (body.out !== undefined) body.out = visibleText(body.out);
  } else if (body && body.t === 'msg') {
    body.to = visibleInputLine(body.to);
    body.text = visibleInput(body.text);
    if (body.reply !== undefined) body.reply = visibleLine(body.reply);
  } else if (body && body.t === 'plan') {
    // As written: the page draws it verbatim, which shows the tokens itself, and Copy takes the characters.
    body.md = body.md.replace(/\r\n/g, '\n');
    if (row.feedback) row.feedback = visibleText(row.feedback);
  } else if (body && body.t === 'diff') {
    for (const r of body.rows) r.text = visibleInputLine(r.text);
  }
  return row;
}

/**
 * The plan of an ExitPlanMode call (FC-CRD-04): the whole Markdown text, like a reply, and the outcome once the call has a result: `approved`, or
 * `rejected` when the result is an error (the user kept planning), `failed` when the CLI refused the call itself. No result: still waiting. An approved plan shows the text the CLI went on
 * with (`edited` when it is not the one asked about); `use` is how the host finds how it was answered (core/card-outcomes.js).
 */
function planBody(row, input, res) {
  const asked = str(input.plan);
  const ran = res && ranPlan(res.block, res.extra);
  row.body = { t: 'plan', md: ran || asked, use: { call: row.id, plan: planKey(asked) } };
  row.open = true;
  if (ran && ran !== asked) row.edited = true;
  if (res) Object.assign(row, planOutcome(res.block));
}

/** The plan an approval went on with, when the result names one (the CLI's `toolUseResult.plan`); an edited one differs from the input. */
function ranPlan(result, extra) {
  return result.is_error !== true && isObject(extra) && typeof extra.plan === 'string' && extra.plan ? extra.plan : undefined;
}

/** `planOutcome` and the approved text of the result of call `id` among `docs`, or undefined when there is none. O(blocks). */
function planResult(docs, id) {
  for (const doc of docs) {
    for (const block of blocksOf(doc)) {
      if (block.type === 'tool_result' && block.tool_use_id === id) return { ...planOutcome(block), ran: ranPlan(block, doc.toolUseResult), at: timeOf(doc) };
    }
  }
  return undefined;
}

/** The times of a plan's call and result on its `use`, when the records have them: which answer was about this call. */
function timePlan(use, from, to) {
  if (from) use.from = from;
  if (to) use.to = to;
}

const timeOf = (doc) => (doc && typeof doc.timestamp === 'string' && Date.parse(doc.timestamp)) || undefined;

/** The wrapper the CLI puts on a call it refused itself ("You are not in plan mode", an input it could not read): nobody was asked about it. */
const CLI_REFUSAL_RE = /^<tool_use_error>/;

/** How the review ended: `approved`, `rejected` with the user's feedback when the reason of the refusal is one Familiar sent, or `failed` when the CLI refused the call before asking. */
function planOutcome(result) {
  if (result.is_error !== true) return { outcome: 'approved' };
  const reason = Array.isArray(result.content) ? result.content.map((b) => str(b && b.text)).join('\n') : str(result.content);
  if (CLI_REFUSAL_RE.test(reason.trim())) return { outcome: 'failed' };
  return { outcome: 'rejected', ...(isFeedback(reason) ? { feedback: reason } : {}) };
}

/** The newest ExitPlanMode call among `docs` (in order), as `{ text, use, outcome?, feedback?, edited? }` (as a plan row has them), or undefined. O(blocks). */
function planOf(docs) {
  let call;
  let asked;
  let at;
  for (const doc of docs) {
    for (const block of blocksOf(doc)) {
      if (block.type === 'tool_use' && block.name === 'ExitPlanMode' && isObject(block.input) && str(block.input.plan)) {
        [call, asked, at] = [block.id, block.input.plan, timeOf(doc)];
      }
    }
  }
  if (asked === undefined) return undefined;
  const { ran, at: to, ...outcome } = planResult(docs, call) || {};
  const use = { call: str(call).slice(0, 80), plan: planKey(asked), ...(at ? { from: at } : {}), ...(to ? { to } : {}) };
  return { text: ran || asked, use, ...outcome, ...(ran && ran !== asked ? { edited: true } : {}) };
}

function failureRow(row, text) {
  const f = failure(text);
  const out = { state: f.state, ...(f.rejected ? { rejected: true } : {}) };
  if (f.state === 'blocked') out.hook = { event: f.event, text: f.text.slice(0, MAX_FIELD), cut: f.text.length > MAX_FIELD };
  return out;
}

/** A Bash result that failed starts with "Exit code N" and then the output (the CLI's own wording, matched from our own transcripts). */
const EXIT_RE = /^Exit code (-?\d+)(?:\n|$)/;

/**
 * The body of a command: the command, then its standard output and, when the record carries it apart, its standard error, and the exit
 * code of a failed run (`exit`; zero is the normal case and is not shown). A blocked call has the hook text instead of output.
 */
function commandBody(row, input, text, res, extra) {
  const cmd = cap(str(input.command), MAX_FIELD);
  const body = { t: 'cmd', cmd: cmd.text, cmdCut: cmd.cut };
  if (res) {
    let shown = text;
    const exit = res.block.is_error === true ? EXIT_RE.exec(text) : null;
    if (exit) {
      body.exit = Number(exit[1]);
      shown = text.slice(exit[0].length);
    }
    const split = isObject(extra) && typeof extra.stdout === 'string' && typeof extra.stderr === 'string' && extra.stderr !== '' && !row.hook;
    if (split) {
      const err = cap(extra.stderr, MAX_FIELD);
      body.err = err.text;
      body.errCut = err.cut;
      shown = extra.stdout;
    }
    const out = cap(row.hook ? '' : shown, MAX_FIELD);
    body.out = out.text;
    body.outCut = out.cut;
    body.lines = lineCount(text);
    if (body.lines && row.state === 'done') row.lines = body.lines;
  }
  row.body = body;
  row.open = row.state === 'blocked';
}

/** The result of a search or a page fetch (Grep, Glob, WebFetch, WebSearch): the text as a folded output block; a search also counts its lines. */
function resultBody(row, text, res) {
  if (!res || row.state === 'pending' || row.hook) return;
  if (row.kind === 'search' && row.state === 'done') row.lines = lineCount(text);
  if (!text.trim()) return;
  const out = cap(text, MAX_FIELD);
  row.body = { t: 'out', out: out.text, outCut: out.cut };
}

/** Input fields of a call of a tool we have no kind for (an MCP tool): `k` and `v` as text, at most MAX_KV_ROWS, each value cut at MAX_KV_VALUE. */
const MAX_KV_ROWS = 24;
const MAX_KV_VALUE = 500;

function kvValue(v) {
  const text = typeof v === 'string' ? v : JSON.stringify(v);
  return text === undefined ? '' : text.slice(0, MAX_KV_VALUE) + (text.length > MAX_KV_VALUE ? '\u2026' : '');
}

/** The generic body of any other tool: its input as key and value rows, then its result text. */
function toolBody(row, input, text, res) {
  const rows = Object.keys(input).slice(0, MAX_KV_ROWS).map((k) => ({ k: k.slice(0, 80), v: kvValue(input[k]) }));
  const body = { t: 'kv', rows };
  if (res && !row.hook && text.trim()) {
    const out = cap(text, MAX_FIELD);
    body.out = out.text;
    body.outCut = out.cut;
  }
  if (rows.length || body.out !== undefined) row.body = body;
}

/** A read, edit or write that failed: the reason, open, instead of a change that was never made. */
function fileFailure(row, text) {
  if (!text.trim()) return;
  const out = cap(text, MAX_FIELD);
  row.body = { t: 'out', out: out.text, outCut: out.cut };
  row.open = true;
}

function editBody(row, input, extra) {
  const edits = Array.isArray(input.edits) ? input.edits.map((e) => ({ old: str(e && e.old_string), new: str(e && e.new_string) })) : [{ old: str(input.old_string), new: str(input.new_string) }];
  const snip = diffsnip.snippet({ patch: extra.structuredPatch, edits });
  row.add = snip.added;
  row.del = snip.removed;
  row.body = { t: 'diff', rows: snip.rows, more: snip.more };
  row.open = true;
}

function writeBody(row, input) {
  const snip = diffsnip.writePreview(str(input.content));
  row.add = snip.added;
  row.body = { t: 'diff', rows: snip.rows, more: snip.more };
}

function agentTally(row, extra, res) {
  if (!res) return;
  const tally = {};
  if (Number.isFinite(extra.totalTokens)) tally.tokens = extra.totalTokens;
  if (Number.isFinite(extra.totalToolUseCount)) tally.tools = extra.totalToolUseCount;
  if (Number.isFinite(extra.totalDurationMs)) tally.ms = extra.totalDurationMs;
  row.tally = tally;
  if (typeof extra.agentId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(extra.agentId)) row.agentId = extra.agentId;
}

/**
 * The row of a task-list call: a `TodoWrite` shows the list it wrote (the state of each task), the current task as its line; a `TaskUpdate`
 * carries the new state of its task (`todo`); a `TaskCreate` its subject.
 */
function todoBody(row, name, input) {
  if (name === 'TodoWrite') {
    const list = fromTodoWrite(input);
    const now = list.find((t) => t.state === 'active') || list.find((t) => t.state === 'pending') || list[list.length - 1];
    row.desc = now ? now.text : '';
    row.body = { t: 'todo', items: list.map(({ text, active, state }) => ({ text, active, state })) };
    row.todo = { done: list.filter((t) => t.state === 'done').length, total: list.length };
  } else if (name === 'TaskUpdate') {
    const state = input.status === 'deleted' ? 'deleted' : STATE_OF[input.status];
    if (state) row.todo = { state };
  }
}

function messageBody(row, input, res) {
  const text = cap(str(input.message) || str(input.content), MAX_FIELD);
  const reply = res ? resultText(res.block).split('\n').find((l) => l.trim()) : undefined;
  row.body = { t: 'msg', to: str(input.to || input.recipient).slice(0, 120), text: text.text, textCut: text.cut, ...(reply ? { reply: reply.trim().slice(0, MAX_DESC) } : {}) };
  row.open = true;
  row.queued = Boolean(res) && row.state === 'done';
}

/** Rows of a tools entry from its parsed records. O(blocks). */
function toolRows(docs, ctx, { limit = docs.length, base = 0 } = {}) {
  const results = new Map();
  for (const { doc } of docs) {
    for (const block of blocksOf(doc)) {
      if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') results.set(block.tool_use_id, { block, extra: doc.toolUseResult, at: timeOf(doc) });
    }
  }
  const rows = [];
  // Rows come from the first `limit` records only (the ones after them are read to find results); `ri` is the row's place among all the
  // blocks of the group, which is how the page names it when it asks for its full text or its file.
  docs.slice(0, limit).forEach(({ doc, time, nextTime }) => {
    for (const block of blocksOf(doc)) {
      let row;
      if (block.type === 'tool_use' || block.type === 'server_tool_use' || block.type === 'mcp_tool_use') row = toolRow(block, results.get(block.id), ctx);
      else if (block.type === 'thinking' || block.type === 'redacted_thinking') row = thinkRow(time, nextTime);
      if (row && row.body && row.body.t === 'plan') timePlan(row.body.use, time, (results.get(block.id) || {}).at);
      if (row) rows.push({ ...row, ri: base + rows.length });
    }
  });
  // A result too large to parse (over the render cap) belongs to the first call still without one.
  for (const { big, size, rec } of docs) {
    const open = big ? rows.find((r) => r.state === 'pending') : undefined;
    if (open) Object.assign(open, { state: 'done', big: size, bigRec: rec });
  }
  return rows;
}

function thinkRow(time, nextTime) {
  const ms = time && nextTime && nextTime > time && nextTime - time <= MAX_THINK_MS ? nextTime - time : undefined;
  return { kind: 'think', state: 'done', ...(ms === undefined ? {} : { ms }) };
}

/**
 * The item of entry `entry` (`{ kind, last }`) at index `i`. `docs` are its records in file order: `{ doc, size, big, time, nextTime }`
 * with `doc` null for a record that was too large or not JSON. `id` is the bookmark id of the entry. `ctx` is `{ cwd, typeName }`.
 */
function buildItem(i, entry, docs, id, ctx = {}) {
  const base = { i, ...(id ? { id } : {}) };
  const first = docs[0] || {};
  if (entry.kind !== E.TOOLS && docs.some((d) => d.big)) return { ...base, k: 'large', size: docs.reduce((n, d) => n + d.size, 0), rec: docs.find((d) => d.big).rec, ...(entry.kind === E.USER ? { prompt: true, ts: first.time } : {}) };
  if (!first.doc && entry.kind !== E.TOOLS) return { ...base, k: 'unsupported', type: str(ctx.typeName) || '?' };
  if (entry.kind === E.PLUGIN) return pluginItem(i, first);
  if (entry.kind === E.USER) return interruptItem(base, first) || promptItem(base, first);
  if (entry.kind === E.ASSISTANT || entry.kind === E.LARGE) return replyItem(base, entry, first);
  if (entry.kind === E.NOTICE) return noticeItem(base, first);
  if (entry.kind === E.ERROR) return { ...base, k: 'error', text: assistantText(first.doc).slice(0, MAX_DESC), ...(first.doc.error === 'authentication_failed' ? { signIn: true } : {}) };
  if (entry.kind === E.COMPACT) return { ...base, k: 'compact', ...compaction(docs) };
  if (entry.kind === E.SHELL) return shellItem(base, docs) || promptItem(base, first);
  if (entry.kind === E.TOOLS) return { ...base, k: 'tools', ts: first.time, ...groupRows(docs, ctx) };
  return { ...base, k: 'unsupported', type: str(ctx.typeName) || '?' };
}

/** True for a block of a prompt the page can show: a text block with a string, or an image. */
const showable = (block) => isObject(block) && (block.type === 'image' || (block.type === 'text' && typeof block.text === 'string'));

/** `{ unread: type }` when a prompt also holds a block that cannot be shown (a document): the page says so under the bubble. O(blocks). */
function unreadOf(doc) {
  const content = contentOf(doc);
  const index = Array.isArray(content) ? content.findIndex((block) => !showable(block)) : -1;
  if (index < 0) return {};
  const block = content[index];
  return { unread: isObject(block) && typeof block.type === 'string' ? visibleLine(block.type) : 'user' };
}

/** A prompt, or an unsupported item (FC-TRN-24) when its record holds no words, picture or file to draw: never an empty bubble. */
function promptItem(base, first) {
  const prompt = userText(first.doc);
  if (prompt.text.trim() || prompt.images || prompt.files) return { ...base, k: 'user', ts: first.time, ...prompt, ...unreadOf(first.doc) };
  const unknown = blocksOf(first.doc).find((b) => typeof b.type === 'string' && b.type !== 'text');
  return { ...base, k: 'unsupported', type: unknown ? visibleLine(unknown.type) : 'user' };
}

/** A reply, or an unsupported item when its record holds no text at all (a blank text is not indexed, see transcript-index.js). */
function replyItem(base, entry, first) {
  if (!blocksOf(first.doc).some((b) => b.type === 'text' && typeof b.text === 'string')) return { ...base, k: 'unsupported', type: 'assistant' };
  return { ...base, k: 'assistant', ts: first.time, last: entry.last, md: assistantText(first.doc) };
}

/** Rows of a group: full rows for the parsed records, then stubs for the calls the index saw but the host did not parse (`ctx.stubs`). */
function groupRows(docs, ctx) {
  const stubs = Array.isArray(ctx.stubs) ? ctx.stubs : [];
  const rows = toolRows(docs, ctx);
  if (stubs.length) for (const row of rows) if (row.state === 'pending') row.state = 'done';
  for (const s of stubs.slice(0, MAX_STUBS)) {
    const row = { kind: toolKind(s.name), state: 'done', stub: true };
    if (s.path) row.file = { name: visibleInputLine(path.basename(s.path)), path: visibleInputLine(s.path), shown: visibleInputLine(s.path) };
    rows.push(row);
  }
  return { rows, more: Math.max(0, stubs.length - MAX_STUBS), recs: ctx.recsTotal, parsed: ctx.parsed };
}

/** The command and output of a `!` shell command, from its records `[input, output]` (either may be missing). Null when neither is a shell record. */
function shellItem(base, docs) {
  let command;
  let output;
  for (const { doc } of docs) {
    const record = shellRecord(isObject(doc) && isObject(doc.message) ? doc.message.content : undefined);
    if (record && record.kind === 'input' && command === undefined) command = record.command;
    else if (record && record.kind === 'output' && output === undefined) output = record;
  }
  if (command === undefined && output === undefined) return null;
  const cmd = cap(visibleInput(command === undefined ? '' : command), MAX_FIELD);
  const out = cap(visibleText(output ? output.stdout : ''), MAX_FIELD);
  const err = cap(visibleText(output ? output.stderr : ''), MAX_FIELD);
  return {
    ...base, k: 'shell', ts: (docs[0] || {}).time, command: cmd.text, cmdCut: cmd.cut, pending: output === undefined,
    stdout: out.text, stdoutCut: out.cut, stdoutLines: lineCount(output ? output.stdout : ''), stderr: err.text, stderrCut: err.cut, stderrLines: lineCount(output ? output.stderr : ''),
  };
}

/** A system-injected user record as one compact line: the variant, the status word, the summary and the collapsible detail (notice.js). */
function noticeItem(base, first) {
  const text = contentText(isObject(first.doc.message) ? first.doc.message.content : undefined).text;
  const parsed = notice.parseNotice(text, notice.variantOf(notice.outerTag(text)) || 'output');
  return {
    ...base, k: 'notice', ts: first.time, variant: parsed.variant, status: visibleLine(parsed.status), summary: visibleLine(parsed.summary),
    detail: visibleText(parsed.detail), name: visibleLine(parsed.name),
  };
}

/** A plugin's line: the plugin's name and its words on one line, hidden characters shown. No `id`: nothing is bookmarked or rewound by it. */
function pluginItem(i, first) {
  const { name, text } = notice.pluginLine(first.doc);
  return { i, k: 'plugin', ts: first.time, name, text: visibleLine(text).trim() };
}

/** A prompt: the text without the `@path` lines that name its pictures, and the picture count (image blocks, then those lines). Never the bytes. */
function userText(doc) {
  const { text, images } = contentText(contentOf(doc));
  const split = splitImageMentions(text);
  return { text: split.text, images: images + split.names.length, ...(split.files.length ? { files: split.files } : {}) };
}

/** The marker the CLI writes as a user record when a turn is stopped (Esc), with or without "for tool use": the whole text, nothing else. */
const INTERRUPT_MARKER_RE = /^\[Request interrupted by user(?: for tool use)?\]$/;

/** The muted "Interrupted" item for a stop marker (FC-CRD-08 family), or undefined for any other prompt. */
function interruptItem(base, first) {
  const { text, images } = userText(first.doc);
  return INTERRUPT_MARKER_RE.test(str(text).trim()) && !images ? { ...base, k: 'interrupted', ts: first.time, ...unreadOf(first.doc) } : undefined;
}

function assistantText(doc) {
  return blocksOf(doc).filter((b) => b.type === 'text').map((b) => str(b.text)).join('\n\n');
}

/** The compaction divider: figures from the boundary record (`compactMetadata`), the summary text from the record after it. */
function compaction(docs) {
  const meta = isObject(docs[0].doc.compactMetadata) ? docs[0].doc.compactMetadata : {};
  const summary = docs[1] && docs[1].doc ? contentText(isObject(docs[1].doc.message) ? docs[1].doc.message.content : undefined).text : '';
  const num = (v) => (Number.isInteger(v) && v >= 0 ? v : undefined);
  const uuid = str(docs[0].doc.uuid);
  const out = { auto: meta.trigger === 'auto', ...(uuid ? { boundary: uuid } : {}), ...(docs[0].time ? { ts: docs[0].time } : {}), summary };
  if (num(meta.preTokens) !== undefined) out.before = meta.preTokens;
  if (num(meta.postTokens) !== undefined) out.after = meta.postTokens;
  return out;
}

/** The full stdout (row 0) or stderr (row 1) of a shell entry, made visible; undefined when there is none. */
function fullShell(docs, rowIndex) {
  for (const { doc } of docs) {
    const record = shellRecord(isObject(doc) && isObject(doc.message) ? doc.message.content : undefined);
    if (record && record.kind === 'output') return visibleText(rowIndex === 0 ? record.stdout : rowIndex === 1 ? record.stderr : '');
  }
  return undefined;
}

/** The complete text of the reply or message of an entry (what Copy takes), not capped. */
function fullText(entryKind, docs) {
  const first = docs[0] && docs[0].doc;
  if (!first) return '';
  return entryKind === E.USER ? contentText(contentOf(first)).text : assistantText(first);
}

/**
 * The complete text of row `rowIndex` of the group whose records are `docs`, or undefined: the result text, without the "Exit code" line of a
 * failed run; with `part` `err` the standard error, and with `part` `out` the standard output alone when the record carries both apart.
 */
function fullResult(docs, rowIndex, ctx = {}, part = 'out') {
  const rows = toolRows(docs, ctx);
  const row = rows[rowIndex];
  if (!row || !row.id) return undefined;
  for (const { doc } of docs) {
    for (const block of blocksOf(doc)) {
      if (block.type !== 'tool_result' || block.tool_use_id !== row.id) continue;
      const extra = isObject(doc.toolUseResult) ? doc.toolUseResult : {};
      const apart = typeof extra.stdout === 'string' && typeof extra.stderr === 'string' && extra.stderr !== '';
      if (part === 'err') return apart ? visibleText(extra.stderr) : undefined;
      if (apart) return visibleText(extra.stdout);
      const text = resultText(block);
      const exit = block.is_error === true ? EXIT_RE.exec(text) : null;
      return visibleText(exit ? text.slice(exit[0].length) : text);
    }
  }
  return undefined;
}

/**
 * The whole text of one cut field of the first tool call in `docs`, made visible (all but a plan): `msg` (the body of a message to another
 * agent), `hook` (the text a hook returned when it blocked the call), `desc` (the one-line description) or `plan`. Undefined when there is none.
 */
function fullPart(docs, part) {
  for (const { doc } of docs) {
    for (const block of blocksOf(doc)) {
      if (block.type !== 'tool_use' || !isObject(block.input)) continue;
      if (part === 'msg') return visibleInput(str(block.input.message) || str(block.input.content));
      // As written, like `latestPlan`: the plan is drawn verbatim and known by its text.
      if (part === 'plan') return (planResult(docs.map((d) => d.doc), block.id) || {}).ran || str(block.input.plan);
      if (part === 'desc') return visibleInputLine(describeFull(str(block.name), block.input, toolKind(str(block.name))));
      if (part === 'hook') {
        for (const { doc: later } of docs) {
          for (const b of blocksOf(later)) if (b.type === 'tool_result' && b.tool_use_id === block.id) {
            const f = failure(resultText(b));
            return f.state === 'blocked' ? visibleText(f.text) : undefined;
          }
        }
        return undefined;
      }
      return undefined;
    }
  }
  return undefined;
}

/** The complete command of the first tool call in `docs`, made visible; undefined when there is none. */
function fullCommand(docs) {
  for (const { doc } of docs) for (const block of blocksOf(doc)) if (block.type === 'tool_use' && isObject(block.input)) return visibleInput(str(block.input.command));
  return undefined;
}

module.exports = { planOf, describeFull, toolRows, fullCommand, fullPart, buildItem, fullText, fullResult, fullShell, MAX_ENTRY_RECORDS, MAX_STUBS, contentText, toolKind, failure, MAX_FIELD };
