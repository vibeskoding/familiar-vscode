'use strict';
// The script of the plan review tab (host: vscode/panel-plan.js). The host sends `{ type: 'show', session, key, plan, original?, comments,
// review, status, route, busy, rev, edit, state, autoMode, outcome, feedback }` each time the plan, its comments or its card change. It has
// the plan card's words and answers: approve, say what should change and keep planning (Enter sends, Shift+Enter is a new line), and "Edit
// plan"; an approval names the text on screen by `rev`. The plan is drawn by the chat page's
// Markdown renderer (a closed list of tags). A comment is made on selected text, or on the paragraph in focus by keyboard; the commented text
// is painted with the CSS Highlight API, so the drawn plan is never edited. Every string of the host reaches the page as text.
// Complexity: O(text nodes of the plan) per selection, O(comments * text) to place the highlights after a change.
const { h, markup } = require('./dom');
const { createRenderer } = require('./markdown');
const { createCodeBlocks } = require('./code-block');
const { watchCodeSize } = require('./code-size');
const { createCopier } = require('./copy-feedback');
const { createLinkCopy } = require('./link-copy');
const { createCopyMenu } = require('./copy-menu');
const { createBlockCopy } = require('./block-copy');
const { markdownInto } = require('./long-text');

const NOTE_DELAY_MS = 300;
const BLOCKS = 'h1,h2,h3,h4,h5,h6,p,li,pre,tr';
// A card's source is the same words as its preview: a comment quotes the preview.
const SKIPPED = 'button, .table-actions, .doc-source';

const api = acquireVsCodeApi();
const copy = JSON.parse(document.getElementById('dgv-copy').textContent);
const t = (key, vars = {}) => String(copy[key] || '').replace(/\{(\w+)\}/g, (whole, name) => (name in vars ? String(vars[name]) : whole));
// The plan is what the person approves: drawn verbatim (markdown-verbatim.js).
const renderMarkdown = createRenderer(t, { verbatim: true });
const root = document.getElementById('dgv');
// The plan's code blocks: Wrap and Show more work as in the chat, and code is sized to the text as there. Both last as long as the page.
const page = new AbortController();
createCodeBlocks({ post: (type, body) => post(type, body), t }).listen(page.signal);

const state = { data: undefined, drawn: '', drawnText: '', nodes: [], starts: [], full: '', ranges: new Map(), box: undefined, noteTimer: undefined };
const post = (type, body = {}) => api.postMessage({ type, key: state.data && state.data.key, ...body });
const button = (label, onClick, cls = 'dgv-button') => {
  const el = h('button', { type: 'button', class: cls, text: label });
  el.addEventListener('click', onClick);
  return el;
};

const doc = h('div', { class: 'md pln-doc', role: 'document', 'aria-label': t('pln.doc') });
const list = h('ol', { class: 'pln-list' });
const listTitle = h('h2', { class: 'pln-list-title', id: 'pln-list-title' });
const empty = h('p', { class: 'pln-hint', text: t('pln.none') });
const side = h('aside', { class: 'pln-side', 'aria-labelledby': 'pln-list-title' }, listTitle, empty, list);
const pop = h('button', { type: 'button', class: 'dgv-button pln-pop', text: t('pln.comment'), title: t('pln.comment.on'), hidden: true });
const body = h('div', { class: 'pln-body' }, h('main', { class: 'pln-main' }, doc), side);

const status = h('p', { class: 'pln-status', role: 'status' });
const note = h('textarea', { class: 'pln-input pln-note', rows: '2', placeholder: t('pln.note'), 'aria-label': t('pln.note') });
const message = h('pre', { class: 'pln-message', tabindex: '0' });
const preview = h('details', { class: 'pln-preview' }, h('summary', { text: t('pln.preview') }), message);
const tooLong = h('p', { class: 'pln-warning', text: t('pln.toolong') });
const send = button(t('pln.send'), () => answer(hasFeedback() ? 'feedback' : 'revise'));
const approve = button(t('pln.approve'), () => answer('approve'), 'dgv-button pln-primary');
const auto = button(t('pln.auto'), () => answer('auto'));
const terminal = button(t('pln.open.terminal'), () => post('terminal'));
const edit = button(t('pln.plan.edit'), () => post('plan.edit'));
const changed = h('p', { class: 'pln-state', role: 'status' });
const sentTitle = h('h2', { class: 'pln-list-title', text: t('pln.sent') });
const sentText = h('pre', { class: 'pln-message' });
const sent = h('section', { class: 'pln-sent' }, sentTitle, sentText);
const actions = h('div', { class: 'pln-actions' }, approve, auto, edit, terminal);
const change = h('div', { class: 'pln-change' }, note, send);
const footer = h('footer', { class: 'pln-footer' }, status, changed, sent, preview, tooLong, actions, change);
root.append(body, footer, pop);

const hasFeedback = () => Boolean(state.data) && (state.data.comments.length > 0 || note.value.trim() !== '');

/** The message "Send feedback" carries, from the parts the host gave and the note as typed (core/plan-review.js `feedbackMessage`). */
function messageOf() {
  const { base, header, noteHeader } = state.data.review;
  const extra = note.value.trim();
  if (!extra) return base;
  return `${base || header}\n\n${noteHeader}${extra}`;
}

function flushNote() {
  clearTimeout(state.noteTimer);
  if (state.data && note.value !== state.data.review.note) post('note', { note: note.value });
}

function answer(choice) {
  flushNote();
  for (const el of [send, approve, auto]) el.disabled = true;
  status.textContent = t('pln.sending');
  post('answer', { choice, rev: state.data.rev });
}

function syncFooter() {
  const { status: standing, route, busy, outcome, feedback, review, autoMode } = state.data;
  const pending = standing === 'pending';
  const hook = pending && route === 'hook';
  const answerable = pending && route !== 'terminal' && route !== 'read';
  note.hidden = !hook;
  preview.hidden = !hook || !hasFeedback();
  message.textContent = messageOf();
  tooLong.hidden = !hook || !review.tooLong;
  send.hidden = !answerable;
  send.textContent = t(hook && hasFeedback() ? 'pln.send' : 'pln.revise');
  send.disabled = Boolean(busy) || (hook && Boolean(review.tooLong));
  approve.hidden = !hook;
  auto.textContent = t({ acceptEdits: 'pln.autoEdits', bypassPermissions: 'pln.autoBypass' }[autoMode] || 'pln.auto');
  auto.hidden = !hook;
  approve.disabled = auto.disabled = Boolean(busy);
  edit.hidden = !(hook && state.data.edit);
  edit.disabled = Boolean(busy);
  changed.hidden = !(pending && state.data.state);
  changed.textContent = changed.hidden ? '' : t(`pln.state.${state.data.state}`);
  terminal.hidden = !(pending && (route === 'waiting' || route === 'read' || ['unsafe', 'stuck'].includes(state.data.state)));
  sent.hidden = !feedback;
  sentText.textContent = feedback || '';
  if (hook) status.textContent = t(busy ? 'pln.sending' : 'pln.waiting');
  else if (pending) status.textContent = t(`pln.route.${route}`);
  else status.textContent = standing === 'done' ? outcome : t('pln.route.none');
}

// ---------- the text of the drawn plan ----------

/** The text nodes of the plan that a comment can quote, where each begins, and their joined text. */
function indexText() {
  const walker = document.createTreeWalker(doc, NodeFilter.SHOW_TEXT, { acceptNode: (node) => (node.parentElement.closest(SKIPPED) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  state.nodes = [];
  state.starts = [];
  const parts = [];
  let length = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    state.nodes.push(node);
    state.starts.push(length);
    parts.push(node.data);
    length += node.data.length;
  }
  state.full = parts.join('');
}

/** `{ start, quote }` of what `range` selects of the plan, without outer blank space, or undefined. */
function quoteOf(range) {
  let start;
  let end = 0;
  state.nodes.forEach((node, i) => {
    if (!range.intersectsNode(node)) return;
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.data.length;
    if (to <= from) return;
    if (start === undefined) start = state.starts[i] + from;
    end = state.starts[i] + to;
  });
  if (start === undefined) return undefined;
  const raw = state.full.slice(start, end);
  const quote = raw.trim();
  return quote ? { start: start + raw.indexOf(quote), quote } : undefined;
}

/** The index of the node that holds character `at` (binary search). */
function nodeAt(at) {
  let low = 0;
  let high = state.starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (state.starts[mid] <= at) low = mid;
    else high = mid - 1;
  }
  return low;
}

/** The range of a comment's quote: where it began, else its first occurrence; undefined when the text is not there. */
function rangeOf({ start, quote }) {
  const at = state.full.startsWith(quote, start) ? start : state.full.indexOf(quote);
  if (at < 0 || !state.nodes.length) return undefined;
  const range = document.createRange();
  const first = nodeAt(at);
  const last = nodeAt(at + quote.length - 1);
  range.setStart(state.nodes[first], at - state.starts[first]);
  range.setEnd(state.nodes[last], at + quote.length - state.starts[last]);
  return range;
}

function paint() {
  state.ranges = new Map(state.data.comments.map((c) => [c.id, rangeOf(c)]).filter(([, range]) => range));
  if (!window.CSS || !CSS.highlights) return;
  CSS.highlights.set('plan-comment', new Highlight(...state.ranges.values()));
}

// ---------- the comment box ----------

function closeBox(focus) {
  if (!state.box) return;
  const { element, from } = state.box;
  state.box = undefined;
  element.remove();
  if (window.CSS && CSS.highlights) CSS.highlights.delete('plan-draft');
  if (focus && from && from.isConnected) from.focus();
}

/** The box under `anchor` (a range or an element) to write a new comment, or to edit one (`comment`). */
function openBox({ anchor, quote, comment, from }) {
  closeBox(false);
  pop.hidden = true;
  const input = h('textarea', { class: 'pln-input', rows: '3', 'aria-label': t('pln.comment.label'), placeholder: t('pln.comment.label') });
  input.value = comment ? comment.text : '';
  const save = () => {
    if (!input.value.trim()) return;
    if (comment) post('edit', { id: comment.id, text: input.value });
    else post('add', { ...quote, text: input.value });
    window.getSelection().removeAllRanges();
    closeBox(true);
  };
  const element = h('div', { class: 'pln-box', role: 'dialog', 'aria-label': t('pln.comment') }, input,
    h('div', { class: 'pln-actions' }, button(t('pln.save'), save, 'dgv-button pln-primary'), button(t('pln.cancel'), () => closeBox(true))));
  element.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeBox(true);
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      save();
    }
  });
  state.box = { element, from };
  body.append(element);
  place(element, anchor.getBoundingClientRect());
  if (!comment && anchor instanceof Range && window.CSS && CSS.highlights) CSS.highlights.set('plan-draft', new Highlight(anchor));
  input.focus({ preventScroll: true });
  element.scrollIntoView({ block: 'nearest' });
}

/** Put `element` (a child of the scrolled body) just under `rect`, kept inside the body's width. */
function place(element, rect) {
  const frame = body.getBoundingClientRect();
  const left = Math.max(0, Math.min(rect.left - frame.left, body.clientWidth - element.offsetWidth));
  element.style.left = `${left}px`;
  element.style.top = `${rect.bottom - frame.top + body.scrollTop}px`;
}

/** The selected text of the plan as `{ range, quote }`, or undefined. */
function selected() {
  const selection = window.getSelection();
  if (!selection.rangeCount || selection.isCollapsed) return undefined;
  const range = selection.getRangeAt(0);
  if (!doc.contains(range.commonAncestorContainer)) return undefined;
  const quote = quoteOf(range);
  return quote && { range: range.cloneRange(), quote };
}

function offer() {
  const found = !state.box && selected();
  pop.hidden = !found;
  if (found) {
    body.append(pop);
    place(pop, found.range.getBoundingClientRect());
  }
}

function commentOnSelection(from) {
  const found = selected();
  if (found) openBox({ anchor: found.range, quote: found.quote, from });
}

pop.addEventListener('mousedown', (event) => event.preventDefault());
pop.addEventListener('click', () => commentOnSelection(blocks()[0]));
document.addEventListener('selectionchange', () => requestAnimationFrame(offer));

// ---------- keyboard: one tab stop for the plan, arrows between its paragraphs ----------

const blocks = () => [...doc.querySelectorAll(BLOCKS)].filter((el) => !el.querySelector(BLOCKS));

function focusBlock(all, at) {
  const next = all[Math.max(0, Math.min(at, all.length - 1))];
  if (!next) return;
  for (const el of all) el.tabIndex = el === next ? 0 : -1;
  next.focus();
}

doc.addEventListener('keydown', (event) => {
  const all = blocks();
  const at = all.indexOf(document.activeElement);
  const moves = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 };
  if (event.key in moves && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    focusBlock(all, moves[event.key]);
  } else if (event.key === 'Enter' && at >= 0 && !event.target.closest('a, button')) {
    event.preventDefault();
    if (selected()) {
      commentOnSelection(all[at]);
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(all[at]);
    const quote = quoteOf(range);
    if (quote) openBox({ anchor: range, quote, from: all[at] });
  }
});

const copier = createCopier({ t, clip: (text) => post('clip', { text }) });
createLinkCopy({ t, copier, root }).listen(new AbortController().signal);
/** The buttons the Markdown renderer draws in the plan: copy a code block or a table. */
const handlers = {
  ...createBlockCopy({ t, copier, menu: createCopyMenu(), renderMarkdown }).actions,
};

doc.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-act]');
  if (button && handlers[button.dataset.act]) {
    handlers[button.dataset.act](button);
    return;
  }
  const link = event.target.closest('a');
  if (!link) return;
  event.preventDefault();
  if (link.dataset.url) post('link', { url: link.dataset.url });
});

// ---------- the list of comments ----------

function showInPlan(comment) {
  const range = state.ranges.get(comment.id);
  if (!range) return;
  range.startContainer.parentElement.scrollIntoView({ block: 'center' });
  window.getSelection().removeAllRanges();
  window.getSelection().addRange(range.cloneRange());
  pop.hidden = true;
}

function itemOf(comment) {
  const item = h('li', { class: 'pln-item', 'data-id': comment.id }, h('blockquote', { class: 'pln-quote', text: comment.quote }), h('p', { class: 'pln-text', text: comment.text }));
  const edit = button(t('pln.edit'), () => openBox({ anchor: item, comment, from: edit }));
  const remove = button(t('pln.delete'), () => {
    const next = item.nextElementSibling || item.previousElementSibling;
    state.after = next ? next.dataset.id : '';
    post('delete', { id: comment.id });
  });
  item.append(h('div', { class: 'pln-actions' }, button(t('pln.show'), () => showInPlan(comment)), edit, remove));
  return item;
}

function drawList() {
  const { comments } = state.data;
  const focused = document.activeElement && document.activeElement.closest && document.activeElement.closest('.pln-item');
  const keep = state.after !== undefined ? state.after : focused && focused.dataset.id;
  state.after = undefined;
  const ordered = [...comments].sort((a, b) => a.start - b.start);
  list.replaceChildren(...ordered.map(itemOf));
  listTitle.textContent = t('pln.comments', { n: comments.length });
  empty.hidden = comments.length > 0;
  if (keep === undefined || keep === null || keep === false) return;
  const target = [...list.children].find((li) => li.dataset.id === keep);
  if (target) target.querySelector('button').focus();
  else if (keep === '') focusBlock(blocks(), 0);
}

function show(msg) {
  state.data = msg;
  // Another plan, or the same one edited: it is drawn again.
  const fresh = state.drawn !== msg.key;
  if (fresh || state.drawnText !== msg.plan) {
    state.drawn = msg.key;
    state.drawnText = msg.plan;
    closeBox(false);
    pop.hidden = true;
    markdownInto(doc, msg.plan, { render: renderMarkdown });
    blocks().forEach((el, i) => { el.tabIndex = i ? -1 : 0; });
    indexText();
    body.scrollTop = 0;
  }
  if (fresh || document.activeElement !== note) note.value = msg.review.note;
  api.setState({ session: msg.session, plan: msg.plan, ...(msg.original ? { original: msg.original } : {}) });
  drawList();
  paint();
  syncFooter();
}

note.addEventListener('input', () => {
  clearTimeout(state.noteTimer);
  state.noteTimer = setTimeout(flushNote, NOTE_DELAY_MS);
  syncFooter();
});
note.addEventListener('blur', flushNote);
note.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  if (!send.hidden && !send.disabled && hasFeedback()) answer('feedback');
});

window.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'show') show(event.data);
  if (event.data && event.data.type === 'clipped') copier.done(event.data.ok);
});
api.postMessage({ type: 'ready' });
