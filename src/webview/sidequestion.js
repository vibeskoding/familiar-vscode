'use strict';
// Familiar chat panel, webview side: the side question popup (the CLI's /btw; contract FC-SQ-01 to 08, LC-160 to LC-168). It is bundled
// with the transcript page so an answer is drawn by the same Markdown renderer and styles as a reply. It talks to the host only through
// the typed `sq.*` messages (src/core/sq-protocol.js): the host owns the exchanges, the session and the process that answers; this file
// draws the one `sq.state` message it is sent and sends back a question or a button press. Every string reaches the page as text; the one
// use of markup is the output of the closed-list Markdown renderer (raw HTML in an answer is shown as text, no image is loaded).
// A hidden tab rebuilds the page: the popup is then closed and the host holds every exchange. Drawing is O(exchanges), at most 20.
const { h, markup } = require('./dom');
const { svg } = require('../core/panel-icons');
const { use } = require('../core/composer-icons');
const { safeUrl } = require('../core/panel-links');
const { MAX_EXCHANGES, MAX_QUESTION_CHARS } = require('../core/side-question');

/** Earlier exchanges shown dimmed above the current one (FC-SQ-03). */
const EARLIER_SHOWN = 5;
const EXAMPLE_KEYS = Object.freeze(['sq.ex1', 'sq.ex2', 'sq.ex3']);
const COPIED_MS = 1500;
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex="0"]';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** `text` as Markdown quote lines. O(length). */
function quoteLines(text) {
  return text.split('\n').map((line) => `> ${line}`).join('\n');
}

/**
 * `context` cut (at a character, with an ellipsis) until the question made of it and `typed` fits MAX_QUESTION_CHARS, so a long selection is
 * still asked about instead of being refused. O(length) per round, a round at least halves nothing but always shrinks: at most `over` rounds
 * in the worst case, in practice two.
 */
function fitContext(context, typed) {
  const make = (c) => (typed ? `${quoteLines(c)}\n\n${typed}` : c);
  const size = (text) => Array.from(text).length;
  let text = context;
  let over = size(make(text)) - MAX_QUESTION_CHARS;
  while (over > 0) {
    const chars = Array.from(text);
    if (chars.length <= over + 1) return '';
    text = `${chars.slice(0, chars.length - over - 1).join('').trimEnd()}…`;
    over = size(make(text)) - MAX_QUESTION_CHARS;
  }
  return text;
}

/** True when `text` trimmed has more than MAX_QUESTION_CHARS Unicode characters. O(min(length, limit)). */
function tooLong(text) {
  let count = 0;
  for (const unused of text.trim()) {
    count += 1;
    if (count > MAX_QUESTION_CHARS) return true;
  }
  return false;
}

/** The exchange list of an `sq.state` message cleaned, or undefined when the message does not fit. */
function cleanState(msg) {
  if (!Array.isArray(msg.items) || msg.items.length > MAX_EXCHANGES || typeof msg.open !== 'boolean') return undefined;
  const items = [];
  for (const x of msg.items) {
    if (!isObject(x) || !Number.isInteger(x.id) || typeof x.q !== 'string') return undefined;
    if (!(x.a === null || typeof x.a === 'string') || !(x.err === null || typeof x.err === 'string')) return undefined;
    items.push({ id: x.id, q: x.q, a: x.a, err: x.err });
  }
  const pending = isObject(msg.pending) && Number.isInteger(msg.pending.id) && typeof msg.pending.q === 'string' ? { id: msg.pending.id, q: msg.pending.q } : null;
  return { open: msg.open, items, pending, reason: msg.reason === 'readonly' || msg.reason === 'offline' ? msg.reason : null, undo: msg.undo === true };
}

/**
 * Build the popup inside `#sq`. `t(key, vars)` is the page's copy lookup, `renderMarkdown(source)` the closed-list Markdown renderer,
 * `decorate(node, key)` colours the code blocks of a drawn answer. Resolves to a small handle (`apply`, `state`) for tests, or undefined when
 * the page has no mount.
 */
function mountSideQuestion({ panel, t: lookup, renderMarkdown, decorate = () => undefined }) {
  const root = document.getElementById('sq');
  if (!root || !panel) return undefined;
  const { post } = panel;
  /** The copy lookup; before the strings arrive an unknown key gives nothing, never the raw key. */
  const t = (key, vars) => {
    const text = lookup(key, vars);
    return text === key ? '' : text;
  };

  const ui = { open: false, items: [], pending: null, reason: null, undo: false, expanded: null, lastKey: '', context: '', opener: null, copied: null, copiedTimer: undefined };

  const title = h('h2', { class: 'sq-title', id: 'sq-title' });
  const clear = h('button', { type: 'button', class: 'sq-icon', 'data-act': 'clear' });
  markup(clear, use('trash'));
  const close = h('button', { type: 'button', class: 'sq-icon', 'data-act': 'close' });
  markup(close, svg('close'));
  const head = h('div', { class: 'sq-head' }, title, h('div', { class: 'sq-head-actions' }, clear, close));
  const body = h('div', { class: 'sq-body', tabindex: '0' });
  const reason = h('p', { class: 'sq-reason', hidden: true });
  const undoText = h('span', { class: 'sq-undo-text' });
  const undoButton = h('button', { type: 'button', class: 'sq-link', 'data-act': 'undo' });
  const undoBar = h('div', { class: 'sq-undo', role: 'status', hidden: true }, undoText, undoButton);
  const limit = h('p', { class: 'sq-limit', role: 'status', hidden: true });
  const contextText = h('p', { class: 'sq-context-text' });
  const contextBox = h('div', { class: 'sq-context', hidden: true }, contextText);
  const field = h('input', { type: 'text', class: 'sq-input', autocomplete: 'off', spellcheck: 'false' });
  const ask = h('button', { type: 'button', class: 'sq-ask', 'data-act': 'ask' });
  const fieldRow = h('div', { class: 'sq-field' }, field, ask);
  const live = h('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  const frame = h('div', { class: 'sq-frame', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sq-title', tabindex: '-1' }, head, body, reason, undoBar, limit, contextBox, fieldRow);
  root.append(frame);
  // The announcement lives beside the popup, not in it: an answer that arrives after the popup was closed is still announced.
  root.after(live);

  const earlierCount = () => Math.max(0, ui.items.length - (ui.pending ? 0 : 1) - EARLIER_SHOWN);

  function announce(kind) {
    live.textContent = '';
    const text = t(kind === 'ok' ? 'sq.announce.ok' : 'sq.announce.fail');
    setTimeout(() => { live.textContent = text; }, 50);
  }

  /** A button the page can switch off: `aria-disabled` keeps it focusable and its tooltip readable. */
  function setEnabled(button, on, label) {
    button.setAttribute('aria-disabled', String(!on));
    button.setAttribute('aria-label', label);
    button.title = label;
  }

  /** What is asked: the quoted selection and then the typed question; with no question the selection itself is the question. */
  function composed() {
    const typed = field.value.trim();
    if (!ui.context) return typed;
    const context = fitContext(ui.context, typed);
    if (!typed) return context;
    return context ? `${quoteLines(context)}\n\n${typed}` : typed;
  }

  function askState() {
    const text = composed();
    const long = tooLong(text);
    const blank = !text.trim();
    limit.hidden = !long;
    limit.textContent = long ? t('sq.tooLong') : '';
    const label = ui.pending ? t('sq.wait') : t('sq.ask');
    setEnabled(ask, !ui.pending && !ui.reason && !blank && !long, label);
    ask.textContent = t('sq.ask');
  }

  function answerNode(item, key) {
    if (item.err !== null) return null;
    const node = h('div', { class: 'md', role: 'article' });
    markup(node, renderMarkdown(item.a || ''));
    decorate(node, key);
    return node;
  }

  function errorRow(item) {
    const retry = h('button', { type: 'button', class: 'sq-link', 'data-act': 'retry', 'data-id': String(item.id), text: t('trn.retry') });
    retry.setAttribute('aria-disabled', String(ui.reason === 'offline' || ui.reason === 'readonly'));
    const glyph = h('span', { class: 'sq-error-glyph' });
    markup(glyph, svg('error'));
    return h('div', { class: 'sq-error', role: 'group' }, glyph, h('span', { class: 'sq-error-text', text: t('sq.error', { reason: item.err }) }), retry);
  }

  function noteRow(item) {
    const copy = h('button', { type: 'button', class: 'sq-icon', 'data-act': 'copy', 'data-id': String(item.id) });
    markup(copy, svg('copy'));
    const label = ui.copied === item.id ? t('sq.copied') : t('sq.copy');
    copy.setAttribute('aria-label', label);
    copy.title = label;
    return h('div', { class: 'sq-note-row' }, h('span', { class: 'sq-note', text: ui.copied === item.id ? t('sq.copied') : t('sq.note') }), copy);
  }

  function currentNode(item) {
    const wrap = h('section', { class: 'sq-current' }, h('p', { class: 'sq-question', text: item.q }));
    if (item.pending) {
      wrap.append(h('div', { class: 'sq-asking', role: 'status' }, h('span', { class: 'dots' }, h('i'), h('i'), h('i')), h('span', { text: t('sq.asking') })));
    } else if (item.err !== null) {
      wrap.append(errorRow(item));
    } else {
      wrap.append(h('div', { class: 'sq-answer' }, answerNode(item, `sq-${item.id}`)), noteRow(item));
    }
    return wrap;
  }

  function earlierNode(item) {
    const open = ui.expanded === item.id;
    const button = h('button', { type: 'button', class: 'sq-earlier', 'data-act': 'earlier', 'data-id': String(item.id), 'aria-expanded': String(open), 'aria-label': t('sq.earlier.aria', { q: item.q }), text: item.q });
    const wrap = h('div', { class: 'sq-earlier-item' }, button);
    if (open) wrap.append(h('div', { class: 'sq-earlier-answer' }, item.err !== null ? errorRow(item) : answerNode(item, `sq-${item.id}`)));
    return wrap;
  }

  function drawEmpty() {
    const examples = EXAMPLE_KEYS.map((key) => h('button', { type: 'button', class: 'sq-example', 'data-act': 'example', text: t(key) }));
    body.append(h('p', { class: 'sq-empty', text: t('sq.empty') }), h('div', { class: 'sq-examples' }, examples));
  }

  function drawExchanges() {
    const all = ui.pending ? [...ui.items, { ...ui.pending, a: null, err: null, pending: true }] : ui.items;
    const current = all[all.length - 1];
    const earlier = all.slice(0, -1).slice(-EARLIER_SHOWN);
    const older = earlierCount();
    if (older > 0) body.append(h('p', { class: 'sq-older', text: t('sq.older', { n: older }) }));
    if (earlier.length) body.append(h('div', { class: 'sq-earlier-list' }, earlier.map(earlierNode)));
    body.append(currentNode(current));
  }

  function render() {
    root.hidden = !ui.open;
    title.textContent = t('sq.title');
    frame.setAttribute('aria-label', t('sq.title'));
    setEnabled(clear, ui.items.length > 0, t('sq.clear'));
    setEnabled(close, true, t('sq.close'));
    const before = body.scrollTop;
    body.replaceChildren();
    if (!ui.items.length && !ui.pending) drawEmpty();
    else drawExchanges();
    const last = ui.pending ? `p${ui.pending.id}` : ui.items.length ? `i${ui.items[ui.items.length - 1].id}` : '';
    body.scrollTop = last !== ui.lastKey ? body.scrollHeight : before;
    ui.lastKey = last;
    reason.hidden = !ui.reason;
    reason.textContent = ui.reason ? t(ui.reason === 'readonly' ? 'sq.readonly' : 'sq.offline') : '';
    undoBar.hidden = !ui.undo;
    undoText.textContent = ui.undo ? t('sq.cleared') : '';
    undoButton.textContent = t('sq.undo');
    field.placeholder = t('sq.placeholder');
    field.setAttribute('aria-label', t('sq.placeholder'));
    field.disabled = Boolean(ui.reason);
    askState();
  }

  function show(wasOpen) {
    if (ui.open && !wasOpen) {
      ui.opener = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
      if (!field.disabled) field.focus();
      else frame.focus();
    } else if (!ui.open && wasOpen) {
      const target = ui.opener;
      ui.opener = null;
      if (target && target.isConnected && typeof target.focus === 'function') target.focus();
    }
  }

  function apply(msg) {
    const next = cleanState(msg);
    if (!next) return;
    const wasOpen = ui.open;
    const asked = ui.pending;
    Object.assign(ui, next);
    if (asked && !ui.pending && ui.items.some((x) => x.id === asked.id && x.err === null) && field.value.trim() === asked.q) field.value = '';
    if (ui.expanded !== null && !ui.items.some((x) => x.id === ui.expanded)) ui.expanded = null;
    render();
    show(wasOpen);
    if (msg.announce === 'ok' || msg.announce === 'fail') announce(msg.announce);
  }

  function closePopup() {
    if (!ui.open) return;
    ui.open = false;
    ui.context = '';
    renderContext();
    root.hidden = true;
    post('sq.close');
    show(true);
  }

  function submit() {
    if (ask.getAttribute('aria-disabled') === 'true') return;
    post('sq.ask', { text: composed() });
    ui.context = '';
    renderContext();
  }

  function renderContext() {
    contextBox.hidden = !ui.context;
    contextText.textContent = ui.context;
    askState();
  }

  /** Open the popup on the selected text as quoted context (the selection toolbar): the reader types a question about it, or asks at once. */
  function openWith(text) {
    ui.context = String(text).trim();
    const wasOpen = ui.open;
    ui.open = true;
    render();
    renderContext();
    show(wasOpen);
    if (!field.disabled) field.focus();
    post('sq.open');
  }

  function flashCopied(id) {
    ui.copied = id;
    clearTimeout(ui.copiedTimer);
    ui.copiedTimer = setTimeout(() => { ui.copied = null; render(); }, COPIED_MS);
    render();
  }

  const actions = {
    ask: submit,
    close: closePopup,
    clear: () => { if (clear.getAttribute('aria-disabled') !== 'true') post('sq.clear'); },
    undo: () => post('sq.undo'),
    copy: (target) => { post('sq.copy', { id: Number(target.dataset.id) }); flashCopied(Number(target.dataset.id)); },
    retry: (target) => { if (target.getAttribute('aria-disabled') !== 'true') post('sq.retry', { id: Number(target.dataset.id) }); },
    example: (target) => { field.value = target.textContent; askState(); field.focus(); },
    earlier: (target) => { const id = Number(target.dataset.id); ui.expanded = ui.expanded === id ? null : id; render(); },
    'code-copy': (target) => post('transcript.clip', { text: target.closest('figure').querySelector('code').textContent }),
    'table-copy': (target) => post('transcript.clip', { text: target.closest('.table').dataset.md }),
    'table-more': (target) => {
      const open = target.getAttribute('aria-expanded') !== 'true';
      const tbody = target.closest('.table').querySelector('tbody');
      if (open && !tbody.querySelector('tr.extra') && target.dataset.more) {
        const holder = document.createElement('tbody');
        markup(holder, target.dataset.more);
        tbody.append(...holder.children);
      }
      target.setAttribute('aria-expanded', String(open));
      target.textContent = t(open ? 'tbl.showLess' : 'tbl.showAll', { n: target.dataset.rows });
      tbody.querySelectorAll('tr.extra').forEach((row) => { row.hidden = !open; });
    },
  };

  frame.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-url]');
    if (link) {
      event.preventDefault();
      const url = safeUrl(link.dataset.url);
      if (url) post('transcript.link', { url });
      return;
    }
    const target = event.target.closest('[data-act]');
    if (!target || !frame.contains(target)) return;
    const act = actions[target.dataset.act];
    if (act) act(target);
  });

  field.addEventListener('input', askState);
  field.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    submit();
  });

  // Esc closes and Tab stays inside the popup (FC-SQ-08).
  frame.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closePopup();
      return;
    }
    if (event.key !== 'Tab') return;
    const stops = [...frame.querySelectorAll(FOCUSABLE)].filter((node) => !node.hidden && !node.closest('[hidden]'));
    if (!stops.length) return;
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === frame)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  // A click outside the popup closes it (the popup has no scrim, so the click also does what it was aimed at).
  document.addEventListener('pointerdown', (event) => {
    if (ui.open && !frame.contains(event.target)) closePopup();
  }, true);

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (isObject(msg) && msg.v === panel.protocol && msg.type === 'sq.state') apply(msg);
  });

  render();
  root.hidden = true;
  return { apply, openWith, state: ui, field, frame };
}

module.exports = { mountSideQuestion, cleanState, tooLong, EARLIER_SHOWN };
