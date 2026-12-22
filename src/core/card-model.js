'use strict';
// The card model (no `vscode` import): what a request becomes (a permission, question, plan or needs-terminal card), the lifecycle of
// FC-CRD-09 as a small state machine, and the page's view of a card. Everything here is data in, data out; the host (src/vscode/
// panel-cards.js) wires it to the spool and the page. Complexity: O(size of the request) to build a card, O(cards) for a lookup in a
// store, and a store keeps at most `maxHistory` resolved cards besides the pending ones.
const nodePath = require('path');
const text = require('./text');
const hook = require('./hook-protocol');
const risk = require('./card-risk');
const logic = require('./card-logic');
const { copy } = require('./card-copy');

/** A request whose input text is longer than this is not drawn (it would never be cut): the terminal dialog answers it instead. */
const MAX_INPUT_CHARS = 200000;
const MAX_HISTORY = 20;
const SUBJECT_CHARS = 80;
const TITLE_CHARS = 120;
const PREVIEW_LINES = 60;
const PREVIEW_LINE_CHARS = 300;
const PLAN_LINES = 12;
const MAX_QUESTIONS = 4;
const MAX_OPTIONS = 12;
const QUESTION_CHARS = 1000;
const LABEL_CHARS = 200;
const DESCRIPTION_CHARS = 500;
const HEADER_CHARS = 100;
const MAX_MULTI_EDITS = 50;
const STEP = /^\s*(?:\d{1,3}[.)])\s+\S/;

const PENDING_STATES = Object.freeze(['pending', 'sending', 'notSent']);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const lines = (value) => value.split(/\r\n|\r|\n/);

/** Milliseconds since the epoch in a card id (the hook's start time). */
const idMs = (id) => Math.floor(Number(id.split('-')[0]) / 1e6);

/** The questions of an AskUserQuestion request as `[{ question, header, multi, options: [{ label, description }] }]`, or undefined when they do not fit. */
function normalizeQuestions(toolInput) {
  const list = toolInput.questions;
  if (!Array.isArray(list) || !list.length || list.length > MAX_QUESTIONS) return undefined;
  const out = [];
  for (const raw of list) {
    if (!isObject(raw) || typeof raw.question !== 'string' || !raw.question || raw.question.length > QUESTION_CHARS) return undefined;
    if (!Array.isArray(raw.options) || !raw.options.length || raw.options.length > MAX_OPTIONS) return undefined;
    const options = [];
    for (const option of raw.options) {
      if (!isObject(option) || typeof option.label !== 'string' || !option.label || option.label.length > LABEL_CHARS) return undefined;
      const description = typeof option.description === 'string' && option.description.length <= DESCRIPTION_CHARS ? option.description : '';
      options.push({ label: option.label, description });
    }
    const header = typeof raw.header === 'string' && raw.header.length <= HEADER_CHARS ? raw.header : '';
    out.push({ question: raw.question, header, multi: raw.multiSelect === true, options });
  }
  return new Set(out.map((q) => q.question)).size === out.length ? out : undefined;
}

/** The number of numbered steps in a plan, or undefined when the plan has no countable list. */
function countSteps(plan) {
  const n = lines(plan).filter((line) => STEP.test(line)).length;
  return n > 0 ? n : undefined;
}

const cut = (line) => (line.length > PREVIEW_LINE_CHARS ? `${line.slice(0, PREVIEW_LINE_CHARS)}…` : line);

/** The top level keys of each tool's input that the card's input line and preview show in full, when their value is a string. */
const SHOWN_STRINGS = Object.freeze({
  Bash: ['command'], PowerShell: ['command'], Read: ['file_path'], Write: ['file_path', 'content'], Edit: ['file_path', 'old_string', 'new_string'], MultiEdit: ['file_path'], NotebookEdit: ['notebook_path', 'new_source'],
});
const isPlainEdit = (e) => isObject(e) && typeof e.old_string === 'string' && typeof e.new_string === 'string' && Object.keys(e).every((k) => k === 'old_string' || k === 'new_string');

/**
 * Every `tool_input` field that the input line and the preview do not show, as `[{ name, value }]` with the value verbatim (a string as it is,
 * anything else as indented JSON). The user must see all of what they allow: a flag such as `run_in_background`, `replace_all` or a
 * `description` is never left out. O(size of the input).
 */
function hiddenFields(toolName, toolInput) {
  const shown = new Set((SHOWN_STRINGS[toolName] || []).filter((k) => typeof toolInput[k] === 'string'));
  if (toolName === 'MultiEdit' && Array.isArray(toolInput.edits) && toolInput.edits.every(isPlainEdit)) shown.add('edits');
  return Object.keys(toolInput).filter((k) => !shown.has(k)).map((name) => ({ name, value: typeof toolInput[name] === 'string' ? toolInput[name] : JSON.stringify(toolInput[name], null, 2) }));
}

/** `value` with each hidden or control character written as `⟦U+XXXX⟧` (a tab stays a tab), so no character in a document is invisible. O(length). */
const visibleText = (value) => logic.segments(value).map((p) => (p.chip === '0009' ? '\t' : p.chip ? `⟦U+${p.chip}⟧` : p.text)).join('');

/** A short preview of what an edit tool writes: the new text as added lines (and the old text of an edit as removed lines), and the count of added lines. */
function editPreview(toolName, toolInput) {
  const parts = [];
  if (toolName === 'Write' && typeof toolInput.content === 'string') parts.push({ add: toolInput.content });
  else if (toolName === 'Edit') parts.push({ del: toolInput.old_string, add: toolInput.new_string });
  else if (toolName === 'MultiEdit' && Array.isArray(toolInput.edits)) {
    for (const e of toolInput.edits.slice(0, MAX_MULTI_EDITS)) if (isObject(e)) parts.push({ del: e.old_string, add: e.new_string });
  } else if (toolName === 'NotebookEdit' && typeof toolInput.new_source === 'string') parts.push({ add: toolInput.new_source });
  const rows = [];
  let added = 0;
  let more = 0;
  let partial = toolName === 'MultiEdit' && Array.isArray(toolInput.edits) && toolInput.edits.length > MAX_MULTI_EDITS;
  for (const part of parts) {
    for (const [kind, value] of [['-', part.del], ['+', part.add]]) {
      if (typeof value !== 'string' || !value) continue;
      for (const line of lines(value.replace(/\r?\n$/, ''))) {
        if (kind === '+') added += 1;
        if (line.length > PREVIEW_LINE_CHARS) partial = true;
        if (rows.length < PREVIEW_LINES) rows.push({ k: kind, text: cut(line) });
        else more += 1;
      }
    }
  }
  return { rows, more, added, partial: partial || more > 0 };
}

/**
 * The whole change of an edit request as plain text for an editor tab: the file, then every old and new text in full, then every other
 * field (nothing is cut). Hidden and control characters are written out (`visibleText`). O(size of the input).
 */
function editDocument(toolName, toolInput) {
  const target = risk.targetOf(toolName, toolInput);
  const text = (value) => (typeof value === 'string' ? visibleText(value) : '');
  const pair = (label, e) => `--- ${label}: replace\n${text(e.old_string)}\n--- with\n${text(e.new_string)}\n`;
  const out = [`${toolName} ${text(target)}`, ''];
  if (toolName === 'Write') out.push(text(toolInput.content));
  else if (toolName === 'Edit') out.push(pair('edit', toolInput));
  else if (toolName === 'MultiEdit' && Array.isArray(toolInput.edits)) {
    toolInput.edits.forEach((e, i) => out.push(isObject(e) ? pair(`edit ${i + 1} of ${toolInput.edits.length}`, e) : `--- edit ${i + 1}: ${visibleText(JSON.stringify(e))}\n`));
  } else if (toolName === 'NotebookEdit') out.push(text(toolInput.new_source));
  for (const field of hiddenFields(toolName, toolInput)) out.push(`\n--- ${visibleText(field.name)}\n${visibleText(field.value)}`);
  return out.join('\n');
}

/** `{ title, input, fields, preview?, meta?, partial?, risks, edit }` of a permission request, or undefined when it is too large to draw. */
function permissionBody(request, folders) {
  const { toolName, toolInput } = request;
  const target = risk.targetOf(toolName, toolInput);
  const command = risk.rawCommand(toolName, toolInput);
  const edit = hook.EDIT_TOOLS.includes(toolName) && target !== undefined;
  const input = command !== undefined ? command : target !== undefined ? target : JSON.stringify(toolInput, null, 2);
  const fields = command !== undefined || target !== undefined ? hiddenFields(toolName, toolInput) : [];
  if (input.length + fields.reduce((n, f) => n + f.name.length + f.value.length, 0) > MAX_INPUT_CHARS) return undefined;
  const body = { input, fields };
  if (command !== undefined) body.title = copy('card.cmd.title');
  else if (edit) {
    const preview = editPreview(toolName, toolInput);
    body.title = copy('card.edit.title', { file: text.cleanDisplay(nodePath.basename(target), TITLE_CHARS) || target });
    body.preview = { rows: preview.rows, more: preview.more };
    body.partial = preview.partial;
    body.meta = { file: text.cleanDisplay(nodePath.basename(target), TITLE_CHARS), folder: text.cleanDisplay(nodePath.dirname(target), TITLE_CHARS), added: copy('card.edit.added', { n: preview.added }) };
  } else body.title = copy('card.tool.title', { tool: text.cleanDisplay(toolName, 60) });
  body.risks = risk.risks({ toolName, toolInput, cwd: request.cwd, folders });
  body.edit = edit;
  return body;
}

const optionsOf = (edit) => [
  { key: 'once', label: copy('card.opt.once') },
  ...(edit ? [{ key: 'session', label: copy('card.opt.session') }] : []),
  { key: 'no', label: copy('card.opt.no') },
  { key: 'tell', label: copy('card.opt.tell') },
];

/**
 * A card from a request: `{ id, sessionId, kind, toolName, request, state: 'pending', terminalOnly, t, subject, view }`. `view` is the part
 * of the card that never changes (what the page draws while the card is open); `folders` are the session's folders, for the risk hints.
 * A request that cannot be drawn (too large, a malformed question) becomes a `terminalOnly` card: the host cancels the wait and the
 * terminal dialog answers it.
 */
function build({ id, request, folders = [] }) {
  const kind = hook.kindOf(request.toolName);
  const card = { id, sessionId: request.sessionId, kind, toolName: request.toolName, request, state: 'pending', outcome: undefined, client: undefined, t: idMs(id), terminalOnly: false, view: undefined, subject: '' };
  const fallback = (why = 'card.term.only') => ({ ...card, terminalOnly: true, view: { title: copy(why) }, subject: text.cleanDisplay(request.toolName, SUBJECT_CHARS) });
  if (kind === 'permission') {
    const body = permissionBody(request, folders);
    if (!body) return fallback('card.too.large');
    card.subject = text.cleanDisplay(body.input, SUBJECT_CHARS);
    card.view = { title: body.title, input: body.input, fields: body.fields, preview: body.preview, meta: body.meta, partial: body.partial === true, canOpen: body.edit, risks: body.risks.map((r) => copy(`card.risk.${r}`)), options: optionsOf(body.edit) };
    return card;
  }
  if (kind === 'question') {
    const questions = normalizeQuestions(request.toolInput);
    if (!questions) return fallback();
    card.questions = questions;
    card.subject = text.cleanDisplay(questions[0].question, SUBJECT_CHARS);
    card.view = { title: text.cleanDisplay(questions[0].header || questions[0].question, TITLE_CHARS), questions };
    return card;
  }
  const plan = typeof request.toolInput.plan === 'string' ? request.toolInput.plan : '';
  if (!plan) return fallback();
  if (plan.length > MAX_INPUT_CHARS) return fallback('card.too.large');
  const steps = countSteps(plan);
  const all = lines(plan);
  const title = steps === undefined ? copy('card.plan.title') : `${copy('card.plan.title')} · ${copy('card.plan.steps', { n: steps })}`;
  card.subject = text.cleanDisplay(all.find((l) => l.trim()) || '', SUBJECT_CHARS);
  card.view = { title, plan: { rows: all.slice(0, PLAN_LINES), more: Math.max(0, all.length - PLAN_LINES) } };
  return card;
}

const OUTCOME_COPY = Object.freeze({
  once: 'card.state.once', session: 'card.state.session', no: 'card.state.no', tell: 'card.state.tell', skip: 'card.state.no',
  answer: 'card.state.answer', approve: 'card.state.plan.ok', revise: 'card.state.plan.revise',
});

/** The collapsed line's words for a state: the outcome of an answer, "Answered on {client}", or "Expired"; undefined while the card is open. */
function outcomeText(card) {
  if (card.state === 'answered') return copy(OUTCOME_COPY[card.outcome] || 'card.state.answer');
  if (card.state === 'elsewhere') return copy('card.state.elsewhere', { client: card.client });
  if (card.state === 'expired') return copy('card.state.expired');
  return undefined;
}

/** The message form of a card: plain data the page draws, with every string already filled in. The stored request stays on the host. */
function present(card) {
  const out = { id: card.id, kind: card.kind, toolName: card.toolName, state: card.state, t: card.t, subject: card.subject, terminalOnly: card.terminalOnly, ...card.view };
  const line = outcomeText(card);
  if (line) out.outcome = line;
  if (card.resolvedAt) out.resolvedAt = card.resolvedAt;
  return out;
}

/** The answers map of a question card from the page's picks (one bit mask per question) and free texts, or undefined when they do not fit the questions. */
function questionAnswers(card, picks, others) {
  const { questions } = card;
  if (!Array.isArray(questions) || !Array.isArray(picks) || picks.length !== questions.length || !Array.isArray(others) || others.length !== questions.length) return undefined;
  const answers = {};
  for (let i = 0; i < questions.length; i += 1) {
    const { question, multi, options } = questions[i];
    const mask = picks[i];
    if (!Number.isInteger(mask) || mask < 0 || mask >= 2 ** options.length) return undefined;
    const labels = options.filter((_, bit) => (mask >> bit) & 1).map((o) => o.label);
    const other = typeof others[i] === 'string' ? hook.cleanNote(others[i], '') : '';
    if (other) labels.push(other);
    if (!labels.length || (!multi && labels.length > 1)) return undefined;
    answers[question] = labels.join(', ');
  }
  return answers;
}

/** The page's `picks` ("3,0") and `others` (a JSON array of strings) as arrays, or undefined. Both are untrusted text and bounded. */
function parsePicks(picks, others) {
  if (typeof picks !== 'string' || !/^\d{1,5}(,\d{1,5}){0,3}$/.test(picks)) return undefined;
  let list;
  try {
    list = JSON.parse(typeof others === 'string' ? others : '[]');
  } catch {
    return undefined;
  }
  return Array.isArray(list) && list.length <= MAX_QUESTIONS ? { picks: picks.split(',').map(Number), others: list } : undefined;
}

/** What the host stores for an answer that was written: its outcome key (see OUTCOME_COPY). */
const outcomeOf = (kind, answer) => (kind === 'question' ? (answer.skip === true ? 'skip' : 'answer') : answer.choice);

const MOVES = Object.freeze({
  sending: ['pending', 'notSent'],
  notSent: ['sending'],
  answered: ['pending', 'sending', 'notSent'],
  elsewhere: ['pending', 'sending', 'notSent'],
  expired: ['pending', 'sending', 'notSent'],
});

/** The cards of one session. A resolved card never becomes pending again (FC-CRD-09). */
class CardStore {
  constructor({ now = Date.now, maxHistory = MAX_HISTORY } = {}) {
    this.now = now;
    this.maxHistory = maxHistory;
    this.cards = new Map();
  }

  /** Add a card; the oldest resolved card goes when more than `maxHistory` are resolved. */
  add(card) {
    this.cards.set(card.id, card);
    const resolved = [...this.cards.values()].filter((c) => !PENDING_STATES.includes(c.state));
    for (const old of resolved.slice(0, Math.max(0, resolved.length - this.maxHistory))) this.cards.delete(old.id);
    return card;
  }

  get(id) {
    return this.cards.get(id);
  }

  /** Cards in the order they were made. */
  all() {
    return [...this.cards.values()].sort((a, b) => a.t - b.t);
  }

  /** Cards waiting for an answer here (pending, sending or not sent), oldest first; a terminal-only card counts too. */
  pending() {
    return this.all().filter((c) => PENDING_STATES.includes(c.state));
  }

  /** Move card `id` to `state`; returns the card, or undefined when the move is not allowed (a resolved card stays as it is). */
  move(id, state, patch = {}) {
    const card = this.cards.get(id);
    if (!card || !MOVES[state] || !MOVES[state].includes(card.state)) return undefined;
    Object.assign(card, patch, { state });
    if (!PENDING_STATES.includes(state)) card.resolvedAt = this.now();
    return card;
  }

  answered(id, outcome) {
    return this.move(id, 'answered', { outcome });
  }

  elsewhere(id, client) {
    return this.move(id, 'elsewhere', { client });
  }

  expired(id) {
    return this.move(id, 'expired');
  }

  /** The oldest card still pending (not sending) for `tool` that began before `beforeMs`. */
  oldestOpen(tool, beforeMs) {
    return this.all().find((c) => c.state === 'pending' && c.toolName === tool && c.t <= beforeMs);
  }
}

module.exports = {
  MAX_INPUT_CHARS, PENDING_STATES, idMs, normalizeQuestions, countSteps, editPreview, hiddenFields, editDocument, visibleText, build, present, outcomeText, questionAnswers, parsePicks, outcomeOf, CardStore,
};
