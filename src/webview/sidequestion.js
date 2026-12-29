'use strict';
// Familiar chat panel, webview side: the side question popup (the CLI's /btw; contract FC-SQ-01 to 08, LC-160 to LC-168). It is bundled
// with the transcript page so an answer is drawn by the same Markdown renderer and styles as a reply. It talks to the host only through
// the typed `sq.*` messages (src/core/sq-protocol.js): the host owns the exchanges, the session and the process that answers; this file
// draws the one `sq.state` message it is sent and sends back a question or a button press. Every string reaches the page as text; the one
// use of markup is the output of the closed-list Markdown renderer (raw HTML in an answer is shown as text, no image is loaded).
// A hidden tab rebuilds the page: the popup is then closed and the host holds every exchange. The host keeps every exchange; the popup draws the newest, 5 earlier ones, and 5 more each time "older questions" is pressed, so drawing is O(shown).
const { COPY: REPORT } = require('../core/report-copy');
const { h, markup } = require('./dom');
const { closeButton } = require('./glyph');
const { svg } = require('../core/panel-icons');
const { use } = require('../core/composer-icons');
const { codeNodes, lineNodes } = require('./own-words');
const { ownInParts } = require('./long-text');

/** Earlier exchanges shown dimmed above the current one, and how many more each press of the older-questions button adds (FC-SQ-03, FC-CGP-06). */
const EARLIER_SHOWN = 5;
const EXAMPLE_KEYS = Object.freeze(['sq.ex1', 'sq.ex2', 'sq.ex3']);
const COPIED_MS = 1500;
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex="0"]';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** `text` as Markdown quote lines. O(length). */
function quoteLines(text) {
  return text.split('\n').map((line) => `> ${line}`).join('\n');
}

/** The exchange list of an `sq.state` message cleaned, or undefined when the message does not fit. */
function cleanState(msg) {
  if (!Array.isArray(msg.items) || typeof msg.open !== 'boolean') return undefined;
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
 * `long` draws a long question in parts (long-text.js), `decorate(node, key)` colours the code blocks of a drawn answer. Resolves to a small handle (`apply`, `state`) for tests, or undefined when
 * the page has no mount.
 */
function mountSideQuestion({ panel, t: lookup, copier, renderMarkdown, long, decorate = () => undefined }) {
  const root = document.getElementById('sq');
  if (!root || !panel) return undefined;
  const { post } = panel;
  /** The copy lookup; before the strings arrive an unknown key gives nothing, never the raw key. */
  const t = (key, vars) => {
    const text = lookup(key, vars);
    return text === key ? '' : text;
  };

  const ui = { open: false, items: [], pending: null, reason: null, undo: false, expanded: null, earlierShown: EARLIER_SHOWN, lastKey: '', context: '', opener: null, copied: null, copiedTimer: undefined };

  const title = h('h2', { class: 'ui-title sq-title', id: 'sq-title' });
  const clear = h('button', { type: 'button', class: 'ui-icon-button sq-icon', 'data-act': 'clear' });
  if (panel.ensureIcon) panel.ensureIcon('trash');
  markup(clear, use('trash'));
  const close = closeButton({ label: t('sq.close'), cls: 'sq-icon', 'data-act': 'close' });
  const head = h('div', { class: 'sq-head' }, title, h('div', { class: 'sq-head-actions' }, clear, close));
  const body = h('div', { class: 'sq-body', tabindex: '0' });
  const reason = h('p', { class: 'sq-reason', hidden: true });
  const undoText = h('span', { class: 'sq-undo-text' });
  const undoButton = h('button', { type: 'button', class: 'mini-button sq-link', 'data-act': 'undo' });
  const undoBar = h('div', { class: 'sq-undo', role: 'status', hidden: true }, undoText, undoButton);
  const contextText = h('p', { class: 'sq-context-text' });
  const contextBox = h('div', { class: 'sq-context', hidden: true }, contextText);
  const field = h('input', { type: 'text', class: 'sq-input', autocomplete: 'off', spellcheck: 'false' });
  // The unsent question survives a rebuilt page (a hidden tab drops it).
  const unsent = (panel.api?.getState() || {}).sqDraft;
  if (typeof unsent === 'string') field.value = unsent;
  const keepField = () => panel.remember?.({ sqDraft: field.value });
  const ask = h('button', { type: 'button', class: 'ui-btn ui-btn-primary sq-ask', 'data-act': 'ask' });
  const fieldRow = h('div', { class: 'sq-field' }, field, ask);
  const live = h('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  const frame = h('div', { class: 'sq-frame', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sq-title', tabindex: '-1' }, head, body, reason, undoBar, contextBox, fieldRow);
  root.append(frame);
  // The announcement lives beside the popup, not in it: an answer that arrives after the popup was closed is still announced.
  root.after(live);

  const earlierCount = () => Math.max(0, ui.items.length - (ui.pending ? 0 : 1) - ui.earlierShown);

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
    return typed ? `${quoteLines(ui.context)}\n\n${typed}` : ui.context;
  }

  function askState() {
    const text = composed();
    const blank = !text.trim();
    const label = ui.pending ? t('sq.wait') : t('sq.ask');
    setEnabled(ask, !ui.pending && !ui.reason && !blank, label);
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
    const retry = h('button', { type: 'button', class: 'mini-button sq-link', 'data-act': 'retry', 'data-id': String(item.id), text: t('trn.retry') });
    retry.setAttribute('aria-disabled', String(ui.reason === 'offline' || ui.reason === 'readonly'));
    const glyph = h('span', { class: 'sq-error-glyph' });
    markup(glyph, svg('error'));
    return h('div', { class: 'sq-error', role: 'group' }, glyph, h('span', { class: 'sq-error-text', text: t('sq.error', { reason: item.err }) }), retry,
      h('button', { type: 'button', class: 'mini-button report-link', 'data-report': 'side-question', 'data-report-code': 'sq.failed', 'aria-label': REPORT.reportLabel }));
  }

  function noteRow(item) {
    const copy = h('button', { type: 'button', class: 'ui-icon-button sq-icon', 'data-act': 'copy', 'data-id': String(item.id) });
    markup(copy, svg(ui.copied === item.id ? 'check' : 'copy'));
    if (ui.copied === item.id) copy.dataset.state = 'ok';
    const label = ui.copied === item.id ? t('sq.copied') : t('sq.copy');
    copy.setAttribute('aria-label', label);
    copy.title = label;
    return h('div', { class: 'sq-note-row' }, h('span', { class: 'sq-note', text: ui.copied === item.id ? t('sq.copied') : t('sq.note') }), copy);
  }

  /** The question as it was asked, its code drawn as in a message. */
  function questionNode(item) {
    const node = h('div', { class: 'sq-question' }, ownInParts(item.q, { long, key: `sq-${item.id}`, root: body, draw: (part, continues) => codeNodes(part, { t, continues }) }));
    decorate(node, `sq-${item.id}:q`);
    return node;
  }

  function currentNode(item) {
    const wrap = h('section', { class: 'sq-current' }, questionNode(item));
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
    const button = h('button', { type: 'button', class: 'sq-earlier ui-hit', 'data-act': 'earlier', 'data-id': String(item.id), 'aria-expanded': String(open), 'aria-label': t('sq.earlier.aria', { q: item.q }) }, lineNodes(item.q));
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
    const earlier = all.slice(0, -1).slice(-ui.earlierShown);
    const older = earlierCount();
    if (older > 0) body.append(h('button', { type: 'button', class: 'mini-button sq-older sq-link', 'data-act': 'older', text: t('sq.older', { n: older }) }));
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
    if (!ui.items.length) ui.earlierShown = EARLIER_SHOWN;
    if (asked && !ui.pending && ui.items.some((x) => x.id === asked.id && x.err === null) && field.value.trim() === asked.q) {
      field.value = '';
      keepField();
    }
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
    copy: (target) => {
      const id = Number(target.dataset.id);
      // The check at once; the failure when the host's answer says the clipboard refused.
      copier.request(target, () => post('sq.copy', { id }), (ok) => {
        if (ok) return;
        ui.copied = null;
        render();
        const button = frame.querySelector(`[data-act="copy"][data-id="${id}"]`);
        if (button) copier.show(button, false);
      });
      flashCopied(id);
    },
    retry: (target) => { if (target.getAttribute('aria-disabled') !== 'true') post('sq.retry', { id: Number(target.dataset.id) }); },
    example: (target) => { field.value = target.textContent; keepField(); askState(); field.focus(); },
    older: () => { ui.earlierShown += EARLIER_SHOWN; render(); },
    earlier: (target) => { const id = Number(target.dataset.id); ui.expanded = ui.expanded === id ? null : id; render(); },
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
    const target = event.target.closest('[data-act]');
    if (!target || !frame.contains(target)) return;
    const act = actions[target.dataset.act];
    if (act) act(target);
  });

  field.addEventListener('input', () => { keepField(); askState(); });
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

module.exports = { mountSideQuestion, cleanState, EARLIER_SHOWN };
