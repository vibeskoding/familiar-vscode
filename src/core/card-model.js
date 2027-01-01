'use strict';
// The card model (no `vscode` import): what a request becomes (a permission, question, plan or raw card), the lifecycle of
// FC-CRD-09 as a small state machine, and the page's view of a card. Everything here is data in, data out; the host (src/vscode/
// panel-cards.js) wires it to the spool and the page. Complexity: O(size of the request) to build a card, O(cards) for a lookup in a
// store, and a store keeps at most `maxHistory` resolved cards besides the pending ones.
const os = require('os');
const nodePath = require('path');
const text = require('./text');
const hook = require('./hook-protocol');
const risk = require('./card-risk');
const logic = require('./card-logic');
const permissionRules = require('./permission-rules');
const { copy } = require('./card-copy');
const { WAIT_SECONDS } = require('./hook-settings');
const { dirParts } = require('./header-dir');
const { visibleInputLine } = require('./visible-text');
const { planKey } = require('./plan-review');

/**
 * A request whose input text is longer than this is drawn as a large card: the head and the tail of the text, how many characters are
 * not shown, and Deny at once; Allow waits until the whole text was opened in the editor (AR-6). The bound is the page's drawing cost, not
 * a limit on the request: the whole request stays on the host and in the editor.
 */
const MAX_INPUT_CHARS = 200000;
const LARGE_HEAD_CHARS = 6000;
const LARGE_TAIL_CHARS = 2000;
/** The answers that grant something; a large card keeps them off until its full text was opened. */
const GRANTS = Object.freeze(['once', 'session', 'always', 'approve', 'auto', 'answer']);
const MAX_HISTORY = 20;
const SUBJECT_CHARS = 80;
const TITLE_CHARS = 120;
const PREVIEW_LINES = 60;
const PREVIEW_LINE_CHARS = 300;
const MAX_QUESTIONS = 4;
const MAX_OPTIONS = 12;
const QUESTION_CHARS = 1000;
const LABEL_CHARS = 200;
const DESCRIPTION_CHARS = 500;
const HEADER_CHARS = 100;
const MAX_MULTI_EDITS = 50;
const STEP = /^\s*(?:\d{1,3}[.)])\s+\S/;

const PENDING_STATES = Object.freeze(['pending', 'sending', 'notSent', 'checking', 'unconfirmed']);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const lines = (value) => value.split(/\r\n|\r|\n/);
/** `value` as a one-line label of a card: cut at `max`, every hidden or controlling character shown as a token, none dropped. */
const oneLine = (value, max) => text.cleanDisplay(visibleInputLine(value), max);

/** Milliseconds since the epoch in a card id (the hook's start time). */
const idMs = (id) => Number(id.split('-')[0].slice(0, -6));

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

/** The head and the tail of `value` with the count of characters between them, when it is longer than the display budget. O(budget). */
function headTail(value) {
  if (value.length <= LARGE_HEAD_CHARS + LARGE_TAIL_CHARS) return { shown: value, hidden: 0 };
  const hidden = value.length - LARGE_HEAD_CHARS - LARGE_TAIL_CHARS;
  return { shown: `${value.slice(0, LARGE_HEAD_CHARS)}\n…\n${value.slice(-LARGE_TAIL_CHARS)}`, hidden };
}

/** The characters of a request's input, counted without building a second copy for the common small case. */
const inputChars = (toolInput) => JSON.stringify(toolInput).length;

/** `folder` as the card shows it: `~/…` under the home folder, as the header does. */
function folderLabel(folder, home) {
  const parts = dirParts(folder, { home });
  return parts ? `${parts.parent}${parts.name}` : folder;
}

/**
 * `{ title, input, fields, preview?, meta?, partial?, risks, edit, large? }` of a permission request. A request longer than MAX_INPUT_CHARS is
 * drawn as its head and tail (`large: { hidden }`), with the hidden fields left to the editor.
 */
function permissionBody(request, folders, home) {
  const { toolName, toolInput } = request;
  const target = risk.targetOf(toolName, toolInput);
  const command = risk.rawCommand(toolName, toolInput);
  const edit = hook.EDIT_TOOLS.includes(toolName) && target !== undefined;
  let input = command !== undefined ? command : target !== undefined ? target : JSON.stringify(toolInput, null, 2);
  let fields = command !== undefined || target !== undefined ? hiddenFields(toolName, toolInput) : [];
  const total = inputChars(toolInput);
  let large;
  if (total > MAX_INPUT_CHARS) {
    const cutInput = headTail(input);
    input = cutInput.shown;
    fields = fields.map((f) => ({ name: f.name, value: headTail(f.value).shown }));
    large = { hidden: 0 };
  }
  const body = { input, fields, large };
  if (command !== undefined) body.title = copy('card.cmd.title');
  else if (edit) {
    const preview = editPreview(toolName, toolInput);
    body.title = copy('card.edit.title', { file: oneLine(nodePath.basename(target), TITLE_CHARS) || target });
    body.preview = { rows: preview.rows, more: preview.more };
    body.partial = preview.partial;
    body.meta = { file: oneLine(nodePath.basename(target), TITLE_CHARS), folder: oneLine(folderLabel(nodePath.dirname(target), home), TITLE_CHARS), added: copy('card.edit.added', { n: preview.added }) };
  } else body.title = copy('card.tool.title', { tool: oneLine(toolName, 60) });
  body.risks = risk.risks({ toolName, toolInput, cwd: request.cwd, folders });
  body.edit = edit;
  if (large) {
    const previewChars = body.preview ? body.preview.rows.reduce((n, r) => n + r.text.length, 0) : 0;
    large.hidden = Math.max(1, total - input.length - fields.reduce((n, f) => n + f.value.length, 0) - previewChars);
  }
  return body;
}

/**
 * The whole request as plain text for an editor tab: the tool, then every field of its input in full (a string as it is, anything else as
 * indented JSON). Hidden and control characters are written out (`visibleText`). O(size of the input).
 */
function requestDocument(toolName, toolInput) {
  const out = [visibleText(toolName), ''];
  for (const [name, value] of Object.entries(toolInput)) out.push(`--- ${visibleText(name)}\n${visibleText(typeof value === 'string' ? value : JSON.stringify(value, null, 2))}\n`);
  return out.join('\n');
}

/** `always` is the CLI's own proposal of the request, or undefined: its choice is never the first one, so it is never the selected row. */
const optionsOf = (edit, always) => [
  { key: 'once', label: copy('card.opt.once') },
  ...(edit ? [{ key: 'session', label: copy('card.opt.session') }] : []),
  ...(always ? [{ key: 'always', label: permissionRules.describe(always) }] : []),
  { key: 'no', label: copy('card.opt.no') },
  { key: 'tell', label: copy('card.opt.tell') },
];

const RAW_OPTIONS = Object.freeze([{ key: 'no', label: copy('card.opt.no') }, { key: 'tell', label: copy('card.opt.tell') }]);

/**
 * A card from a request: `{ id, sessionId, kind, toolName, request, state: 'pending', large, t, subject, view }`. `view` is the part of the
 * card that never changes (what the page draws while the card is open); `folders` are the session's folders, for the risk hints. A long
 * request is a large card (`large: { hidden }`): head and tail, Deny at once, and no grant until the full text was opened (`item.opened`).
 * A request that does not fit its form (a malformed question or plan) is a raw card: the text it sent, and only Deny.
 */
function build({ id, request, folders = [], home = os.homedir() }) {
  const kind = hook.kindOf(request.toolName);
  const card = { id, sessionId: request.sessionId, kind, toolName: request.toolName, request, state: 'pending', outcome: undefined, client: undefined, t: idMs(id), large: undefined, opened: false, view: undefined, subject: '' };
  const raw = () => {
    const shown = headTail(JSON.stringify(request.toolInput, null, 2));
    card.kind = 'permission';
    card.subject = oneLine(request.toolName, SUBJECT_CHARS);
    card.large = shown.hidden ? { hidden: shown.hidden } : undefined;
    card.view = { title: copy('card.raw.title'), input: shown.shown, fields: [], partial: false, canOpen: true, risks: [], options: RAW_OPTIONS };
    return card;
  };
  if (kind === 'permission') {
    const body = permissionBody(request, folders, home);
    card.large = body.large;
    card.subject = oneLine(body.input, SUBJECT_CHARS);
    card.view = { title: body.title, input: body.input, fields: body.fields, preview: body.preview, meta: body.meta, partial: body.partial === true, canOpen: body.edit || body.large !== undefined, risks: body.risks.map((r) => copy(`card.risk.${r}`)), options: optionsOf(body.edit, request.always) };
    return card;
  }
  if (kind === 'question') {
    const questions = normalizeQuestions(request.toolInput);
    if (!questions) return raw();
    card.questions = questions;
    card.subject = oneLine(questions[0].question, SUBJECT_CHARS);
    card.view = { title: oneLine(questions[0].header || questions[0].question, TITLE_CHARS), questions };
    return card;
  }
  const plan = typeof request.toolInput.plan === 'string' ? request.toolInput.plan : '';
  if (!plan) return raw();
  card.view = {};
  setPlan(card, plan);
  return card;
}

/**
 * The text a plan card shows: the one asked about, or the plan file's after an edit. A plan past MAX_INPUT_CHARS shows its head and tail and
 * is a large card until this text was opened in full. O(length).
 */
function setPlan(card, plan) {
  const steps = countSteps(plan);
  const shown = plan.length > MAX_INPUT_CHARS ? headTail(plan) : { shown: plan, hidden: 0 };
  const title = steps === undefined ? copy('card.plan.title') : `${copy('card.plan.title')} · ${copy('card.plan.steps', { n: steps })}`;
  card.planText = plan;
  card.planRev = planKey(plan);
  card.large = shown.hidden ? { hidden: shown.hidden } : undefined;
  card.opened = false;
  card.subject = oneLine(lines(plan).find((l) => l.trim()) || '', SUBJECT_CHARS);
  card.view = { ...card.view, title, plan: { text: shown.shown } };
}

/** The plan of a card as the page draws it: its text, the mark of that text (an approval names it), and what the host knows of the plan's file. */
function planView(card) {
  const out = { ...card.view.plan, rev: card.planRev };
  // Edit opens the file the CLI will read, so only a card that still answers through the CLI's hook offers it.
  if (card.planEdit && card.source === undefined) out.edit = true;
  if (card.planSource) out.source = card.planSource;
  if (card.planNote) out.note = card.planNote;
  return out;
}

/** True when `choice` of `card` grants something that the user could not read in full: a large card whose full text was not opened yet. */
const grantLocked = (card, choice) => card.large !== undefined && !card.opened && GRANTS.includes(choice);

const OUTCOME_COPY = Object.freeze({
  once: 'card.state.once', session: 'card.state.session', always: 'card.state.always', no: 'card.state.no', tell: 'card.state.tell', skip: 'card.state.no',
  answer: 'card.state.answer', approve: 'card.state.plan.ok', auto: 'card.state.plan.auto', autoEdits: 'card.state.plan.autoEdits', autoBypass: 'card.state.plan.autoBypass', revise: 'card.state.plan.revise', feedback: 'card.state.plan.feedback',
});

/**
 * Why a card expired, as the host saw it: `timeout` (the hook's wait ran out), `stopped` (the asker's turn stopped or was interrupted), `changed`
 * (the request file was replaced or gone when the answer was written, so nothing was written) or `unknown` (any other end). Only these are named.
 */
const EXPIRY_CAUSES = Object.freeze(['timeout', 'stopped', 'changed', 'unknown']);
const SECONDS_PER_MINUTE = 60;

/** The one line under "Expired" that says why; a cause the host did not record reads as unknown. */
function expiryText(card) {
  const cause = EXPIRY_CAUSES.includes(card.expiry) ? card.expiry : 'unknown';
  return copy(`card.expired.${cause}`, { minutes: Math.round(WAIT_SECONDS / SECONDS_PER_MINUTE) });
}

/** The collapsed line's words for a state: the outcome of an answer, "Answered on {client}", or "Expired"; undefined while the card is open. */
function outcomeText(card) {
  if (card.state === 'answered') return copy(OUTCOME_COPY[card.outcome] || 'card.state.answer');
  if (card.state === 'elsewhere') return copy('card.state.elsewhere', { client: card.client });
  if (card.state === 'expired') return copy('card.state.expired');
  if (card.state === 'stale') return copy('card.state.stale');
  if (card.state === 'gone') return copy('card.state.gone');
  return undefined;
}

/**
 * A card with no single request: what the session has open, in full, one block per call headed by the agent that made it. It offers nothing.
 */
function notice({ id, sessionId, calls }) {
  const input = calls.map((c) => `${c.agent ? `${copy('card.asker', { name: oneLine(c.agent, TITLE_CHARS) })}\n` : ''}${oneLine(c.name, TITLE_CHARS)}: ${visibleText(risk.rawCommand(c.name, c.input) || JSON.stringify(c.input, null, 2))}`).join('\n\n');
  const view = { title: copy('card.wait.title'), input: input || undefined, fields: [], partial: false, canOpen: false, risks: [] };
  return { id, sessionId, kind: 'notice', toolName: '', request: { sessionId, toolName: '', toolInput: {} }, state: 'pending', t: idMs(id), large: undefined, opened: false, view, subject: copy('card.wait.title') };
}

/** The message form of a card: plain data the page draws, with every string already filled in. The stored request stays on the host. */
function present(card) {
  const out = { id: card.id, kind: card.kind, toolName: card.toolName, state: card.state, t: card.t, subject: card.subject, ...card.view };
  if (out.plan) out.plan = planView(card);
  if (card.agent) out.asker = copy('card.asker', { name: oneLine(card.agent, TITLE_CHARS) });
  // A screen of the CLI may be open: the card offers to close it (the host looks at it before any key).
  if (card.screen) out.screen = true;
  if (card.source === 'waiting') Object.assign(out, { source: 'waiting', keys: card.keys, srcLine: copy(card.why ? `card.why.${card.why}` : card.unverified ? 'card.src.unverified' : 'card.src.waiting') });
  // The dialog's own "don't ask again" row, word for word; a row that names no place is headed by where the CLI saves it.
  if (out.source === 'waiting' && card.keys.includes('always')) out.always = card.always.local ? `${copy('card.always.local')}\n${card.always.label}` : card.always.label;
  // R4: a prompt that waits in a session Familiar cannot answer. No keys, no button: the card only says where it waits.
  if (card.source === 'terminal') Object.assign(out, { source: 'terminal', keys: [], srcLine: copy('card.terminal.waiting') });
  if (card.large) {
    out.large = { hidden: card.large.hidden, text: copy('card.large.hidden', { n: card.large.hidden }), locked: !card.opened };
  }
  const line = outcomeText(card);
  if (line) out.outcome = line;
  if (card.state === 'expired') out.expiry = expiryText(card);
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
  sending: ['pending', 'notSent', 'unconfirmed'],
  notSent: ['sending'],
  pending: ['checking', 'notSent'], // from notSent: a plan approval whose retry must ask the plan's file again
  checking: ['pending', 'unconfirmed', 'sending'],
  unconfirmed: ['sending', 'checking'],
  answered: ['pending', 'sending', 'notSent', 'unconfirmed'],
  elsewhere: ['pending', 'sending', 'notSent'],
  expired: ['pending', 'sending', 'notSent', 'unconfirmed'],
  // A card of the key route (source 'waiting') whose prompt is no longer open: `stale` (gone, nobody's answer seen) or `gone` (its call has a result).
  stale: ['pending', 'checking', 'sending', 'notSent', 'unconfirmed'],
  gone: ['pending', 'checking', 'sending', 'notSent', 'unconfirmed'],
  // A closed card that leaves no row (see `close`): it is removed from the store and the page.
  dropped: ['pending', 'checking', 'sending', 'notSent', 'unconfirmed'],
});

/** Waits that are not a permission request or a question: a TUI dialog, or a wait this build does not know. */
const NO_REQUEST = Object.freeze(['dialog', 'unknown']);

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

  /** Cards waiting for an answer here (pending, sending or not sent), oldest first. */
  pending() {
    return this.all().filter((c) => PENDING_STATES.includes(c.state));
  }

  /** How many cards wait for an answer here; O(cards), no sort (the header button and the tab badge read it at every change). */
  pendingCount() {
    let n = 0;
    for (const c of this.cards.values()) if (PENDING_STATES.includes(c.state)) n += 1;
    return n;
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

  /** Card `id` expired for `cause` (one of EXPIRY_CAUSES; anything else is recorded as unknown). */
  expired(id, cause) {
    return this.move(id, 'expired', { expiry: EXPIRY_CAUSES.includes(cause) ? cause : 'unknown' });
  }

  stale(id) {
    return this.move(id, 'stale');
  }

  /**
   * The prompt of card `id` closed without an answer from here: `state` (`stale` or `gone`) stays as a row only when the card showed one
   * permission request or question. A notice names no request, and a card of a dialog or an unknown wait (`prompt: false`) was none: it is
   * removed, so such waits never add rows. Returns the card (state `dropped` when removed), or undefined when it was closed already.
   */
  close(id, state) {
    const found = this.cards.get(id);
    const row = found && found.kind !== 'notice' && found.prompt !== false;
    const moved = this.move(id, row ? state : 'dropped');
    if (moved && !row) this.cards.delete(id);
    return moved;
  }

  /** Card `id` was never a question for the user (another hook decided it): it leaves no row. Returns the card (state `dropped`), or undefined when it was closed already. */
  drop(id) {
    const moved = this.move(id, 'dropped');
    if (moved) this.cards.delete(id);
    return moved;
  }

  gone(id) {
    return this.move(id, 'gone');
  }

  /** The oldest card still pending (not sending) for `tool` of the same asker (`agentId`, undefined for the main thread) that began before `beforeMs`. */
  oldestOpen(tool, beforeMs, agentId) {
    return this.all().find((c) => c.state === 'pending' && c.toolName === tool && c.request.agentId === agentId && c.t <= beforeMs);
  }
}

module.exports = {
  NO_REQUEST, notice, setPlan, MAX_INPUT_CHARS, PENDING_STATES, GRANTS, idMs, headTail, requestDocument, grantLocked, normalizeQuestions, countSteps, editPreview, hiddenFields, editDocument, visibleText, build, present, outcomeText, expiryText, EXPIRY_CAUSES, questionAnswers, parsePicks, outcomeOf, CardStore,
};
