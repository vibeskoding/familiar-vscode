'use strict';
// Familiar chat panel, webview side: the decision digest's footer chip and dialog (docs/chat-panel/design/decision-digest.md sections 5.2, 5.3, 7,
// 8). The chip is in the composer's status row (`#cmp-digest`, markup from composer-html.js); its count comes from the host's `digest.counts`.
// The dialog (the Agents popup's shell: layer, dialog, head, scroll, close cross) lists every item of the session in three sections, newest first,
// and is built on the first open, so a page that never opens it pays no DOM. It sends no text: a click posts `{ key, optionIndex }` and the host
// builds `{id}: {label}` or `undo #{n}` itself (the same path as the inline card), so a compromised page cannot send a string of its own.
// Live: the host pushes `digest.items` while the dialog is open. Rows never move under the pointer: an arrival waits behind the "N new" bar
// (DialogModel), a state change patches the row where it is. Rows are drawn SECTION_PAGE (50) per section, "Show more" adds a page; nothing is
// dropped. One shared timer (30 s) refreshes the ages while the dialog is open and is cleared on close. Time: O(rows drawn) per update.
const { h, markup } = require('./dom');
const { svg } = require('../core/panel-icons');
const { createModal } = require('./modal');
const { createRowKit, DOUBLE_CLICK_MS } = require('./digest-row');
const view = require('../core/digest-view');
const { pluralKey } = require('../core/digest-copy');

const AGE_TICK_MS = 30000;
/** The polite announcement of a rising count waits this long and is sent at most once in this time. */
const ANNOUNCE_MS = 1000;
const ARROWS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

/** `{ open(), close(), isOpen() }`; `t` is the page's copy lookup (an unknown key gives nothing, never the raw key). */
function mountDigest({ panel, t: lookup }) {
  const root = document.getElementById('panel');
  if (!root || !panel) return undefined;
  const { post } = panel;
  const locale = navigator.language || 'en';
  const t = (key, vars) => {
    const text = lookup(key, vars);
    return text === key ? '' : text;
  };

  const chip = document.getElementById('cmp-digest');
  const ui = {
    open: false, loaded: false, counts: { waiting: 0, decided: 0 }, announced: undefined, announceTimer: undefined, ageTimer: undefined,
    picks: new Map(), expanded: new Set(), limits: new Map(), rove: new Map(), clicked: new Map(), advance: undefined, armed: undefined,
    sections: { waiting: view.SECTION_PAGE, decided: view.SECTION_PAGE, earlier: view.SECTION_PAGE }, wantFocus: false,
  };
  const model = new view.DialogModel();
  const kit = createRowKit({ t, locale, ui });
  /** Entries by key: `{ item, ... }` from the row kit. */
  const entries = new Map();
  let dom;
  let modal;
  let polite;
  let assertive;

  // ---------- the chip ----------

  /** The status row shows when any of its parts shows (composer.js decides the others; the chip may be the only one). */
  function syncStatusRow() {
    const status = document.getElementById('cmp-status');
    if (status) status.hidden = [...status.querySelectorAll('.cmp-stat, .cmp-ctxtext')].every((node) => node.hidden);
  }

  function renderChip() {
    if (!chip) return;
    const state = view.chipState(ui.counts);
    chip.hidden = state.hidden;
    chip.dataset.kind = state.kind;
    if (!state.hidden) {
      const waiting = state.kind === 'waiting';
      const text = t(waiting ? 'digest.chip.waiting' : 'digest.chip.decided', { n: state.n });
      const label = t(pluralKey(waiting ? 'digest.chip.aria' : 'digest.chip.aria.decided', state.n, locale), { n: state.n });
      chip.querySelector('.cmp-stat-text').textContent = text;
      chip.querySelector('.dgs-count').textContent = String(state.n);
      chip.setAttribute('aria-label', label);
      chip.title = label;
    }
    syncStatusRow();
  }

  // ---------- announcements (polite, only for the contract's events) ----------

  const region = (live) => {
    const node = h('div', { class: 'sr-only', role: live === 'assertive' ? 'alert' : 'status', 'aria-live': live });
    document.body.append(node);
    return node;
  };

  /** "{n} decisions waiting", debounced: the count rose; written once per ANNOUNCE_MS with the newest count. */
  function scheduleAnnounce() {
    if (ui.announceTimer !== undefined) return;
    ui.announceTimer = setTimeout(() => {
      ui.announceTimer = undefined;
      if (!polite) polite = region('polite');
      const n = ui.counts.waiting;
      if (n > 0) polite.textContent = t(pluralKey('digest.live', n, locale), { n });
    }, ANNOUNCE_MS);
  }

  function announceFailed() {
    if (!assertive) assertive = region('assertive');
    assertive.textContent = '';
    assertive.textContent = t('digest.live.failed');
  }

  // ---------- building the dialog (once, on the first open) ----------

  const sectionTitle = { waiting: 'digest.sec.waiting', decided: 'digest.sec.decided', earlier: 'digest.sec.earlier' };

  function build() {
    const title = h('h2', { class: 'agt-title', id: 'digest-title', text: t('digest.title') });
    const summary = h('p', { class: 'dgs-summary-line', id: 'digest-summary' });
    const close = h('button', { type: 'button', class: 'icon-button agt-close', 'aria-label': t('digest.close'), title: t('digest.close') }, markup(h('span', { class: 'glyph', 'aria-hidden': 'true' }), svg('close')));
    // The "N new" bar sits in the header's own row, beside the title block, so showing it moves no row (AC-9); it follows the close cross in the tab order.
    const bar = h('button', { type: 'button', class: 'dgs-new', 'data-act': 'show-new', hidden: true });
    const head = h('div', { class: 'agt-head dgs-head-bar' }, h('div', { class: 'dgs-titles' }, title, summary), close, bar);
    const empty = h('div', { class: 'dgs-empty', hidden: true }, h('p', { class: 'dgs-empty-title', text: t('digest.empty.title') }), h('p', { class: 'dgs-muted', text: t('digest.empty.body') }));
    const loading = h('p', { class: 'dgs-loading', role: 'status', text: t('digest.loading') });
    const parts = {};
    const blocks = view.SECTIONS.map((name) => {
      const heading = h('h2', { class: 'agt-section dgs-section', text: '' });
      const list = h('div', { class: 'dgs-list', role: 'list', 'aria-label': t(sectionTitle[name]) });
      const more = h('button', { type: 'button', class: 'dgs-link', 'data-act': 'more-items', 'data-section': name, hidden: true });
      const block = h('section', { class: 'dgs-block', 'data-section': name, hidden: true }, heading, list, more);
      parts[name] = { block, heading, list, more };
      return block;
    });
    const scroll = h('div', { class: 'agt-scroll dgs-scroll' }, loading, empty, blocks);
    const dialog = h('div', { class: 'agt-dialog dgs-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'digest-title', 'aria-describedby': 'digest-summary', tabindex: '-1' }, head, scroll);
    const layer = h('div', { class: 'agt-layer dgs-layer', hidden: true }, dialog);
    root.append(layer);
    dom = { layer, dialog, summary, close, bar, empty, loading, scroll, parts };
    modal = createModal({
      root, layer, dialog, fallback: () => (chip && !chip.hidden ? chip : document.getElementById('cmp-text')),
      onHide: () => {
        ui.open = false;
        stopAges();
        post('digest.open', { open: false });
      },
    });
    close.addEventListener('click', () => modal.hide());
    dialog.addEventListener('click', onClick);
    scroll.addEventListener('keydown', onKey);
    scroll.addEventListener('focusin', onFocusIn);
    scroll.addEventListener('pointerover', onPointerOver);
  }

  // ---------- drawing ----------

  /** Make `container` hold exactly the `wanted` nodes, in order, moving only what is out of place. O(nodes). */
  function place(container, wanted) {
    let cursor = container.firstChild;
    for (const node of wanted) {
      if (node === cursor) cursor = cursor.nextSibling;
      else container.insertBefore(node, cursor);
    }
    while (cursor) {
      const next = cursor.nextSibling;
      cursor.remove();
      cursor = next;
    }
  }

  function renderSummary() {
    const { waiting, decided } = model.summary();
    const text = waiting === 0 ? t('digest.summary.none', { decided }) : t(pluralKey('digest.summary', waiting, locale), { waiting, decided });
    if (dom.summary.textContent !== text) dom.summary.textContent = text;
  }

  function renderBar() {
    dom.bar.hidden = model.pending === 0;
    if (model.pending > 0) dom.bar.textContent = t('digest.new', { n: model.pending });
  }

  /** Draw the shown rows: each section's first page of rows, reconciled by key (a row node is patched, never rebuilt when nothing changed). */
  function renderAll() {
    const now = Date.now();
    const groups = view.bySection(model.shown);
    const keep = new Set();
    for (const name of view.SECTIONS) {
      const part = dom.parts[name];
      const { shown, more } = view.page(groups[name], ui.sections[name]);
      const nodes = shown.map((row) => {
        let entry = entries.get(row.key);
        if (!entry) {
          entry = kit.make(row);
          entries.set(row.key, entry);
        }
        keep.add(row.key);
        kit.patch(entry, row, now);
        return entry.item;
      });
      place(part.list, nodes);
      part.block.hidden = groups[name].length === 0;
      part.heading.textContent = `${t(sectionTitle[name])} (${groups[name].length})`;
      part.more.hidden = more === 0;
      if (more > 0) part.more.textContent = t('digest.more.items', { n: Math.min(view.SECTION_PAGE, more) });
    }
    for (const key of [...entries.keys()]) if (!keep.has(key)) entries.delete(key);
    dom.loading.hidden = ui.loaded;
    dom.empty.hidden = !ui.loaded || model.shown.length > 0;
    renderSummary();
    renderBar();
  }

  function patchRows(rows) {
    const now = Date.now();
    for (const row of rows) {
      const entry = entries.get(row.key);
      if (entry) kit.patch(entry, row, now);
    }
    renderSummary();
    renderBar();
  }

  function startAges() {
    if (ui.ageTimer === undefined) {
      ui.ageTimer = setInterval(() => {
        const now = Date.now();
        for (const [key, entry] of entries) {
          const row = model.index.get(key);
          if (row) kit.patch(entry, row, now);
        }
      }, AGE_TICK_MS);
    }
  }

  function stopAges() {
    if (ui.ageTimer !== undefined) clearInterval(ui.ageTimer);
    ui.ageTimer = undefined;
  }

  // ---------- focus ----------

  const tabStop = (item) => item && (item.querySelector('[data-act="opt"][tabindex="0"], [data-act="other"][tabindex="0"]') || item.querySelector('.dgs-btn, .dgs-summary') || item);

  const WITH_FOCUS = (row) => row.state === 'open' || row.state === 'failed';

  /** The first open question's option set, else the first row, else the close cross. */
  function focusFirst() {
    const open = model.shown.find((r) => r.section === 'waiting' && WITH_FOCUS(r));
    const entry = open ? entries.get(open.key) : model.shown.length ? entries.get(model.shown[0].key) : undefined;
    (entry ? tabStop(entry.item) : dom.close).focus();
  }

  /** After a keyboard answer the focus moves to the next open question, so the list can be cleared without hunting; never into the composer. */
  function advanceFrom(key) {
    const item = entries.get(key) && entries.get(key).item;
    if (!item) return;
    const all = [...dom.scroll.querySelectorAll('.dgs-item')];
    const next = all.slice(all.indexOf(item) + 1).find((node) => node.dataset.state === 'open' && node.dataset.kind === 'question');
    if (next) tabStop(next).focus();
  }

  // ---------- events ----------

  const rowOf = (node) => {
    const item = node.closest && node.closest('.dgs-item');
    return item ? { item, row: model.index.get(item.dataset.key) } : {};
  };

  function sendAnswer(row, index, event) {
    const now = Date.now();
    if (now - (ui.clicked.get(row.key) || 0) < DOUBLE_CLICK_MS) return;
    ui.clicked.set(row.key, now);
    ui.picks.set(row.key, index);
    ui.rove.set(row.key, index);
    if (event.detail === 0) ui.advance = row.key;
    post('digest.answer', { key: row.key, option: index, ...(event.shiftKey ? { mode: 'draft' } : {}) });
  }

  function onClick(event) {
    const target = event.target.closest('[data-act]');
    if (!target) return;
    const act = target.dataset.act;
    if (act === 'show-new') {
      model.reset(model.latest);
      renderAll();
      focusFirst();
      return;
    }
    if (act === 'more-items') {
      const name = target.dataset.section;
      ui.sections[name] = view.nextLimit(ui.sections[name], view.SECTION_PAGE, model.shown.length);
      renderAll();
      return;
    }
    const { row } = rowOf(target);
    if (!row) return;
    if (act === 'expand') {
      ui.expanded.has(row.key) ? ui.expanded.delete(row.key) : ui.expanded.add(row.key);
      kit.patch(entries.get(row.key), row, Date.now());
      return;
    }
    if (act === 'text-toggle') {
      const id = `${row.key}:text`;
      ui.expanded.has(id) ? ui.expanded.delete(id) : ui.expanded.add(id);
      kit.patch(entries.get(row.key), row, Date.now());
      return;
    }
    if (act === 'more-options') {
      ui.limits.set(row.key, (ui.limits.get(row.key) || view.OPTION_PAGE) + view.OPTION_PAGE);
      kit.patch(entries.get(row.key), row, Date.now());
      return;
    }
    if (row.frozen) return;
    onAction(act, target, row, event);
  }

  function onAction(act, target, row, event) {
    if (act === 'opt') {
      // A disabled option still takes Shift+Click: putting the text in the composer never sends.
      if (row.state === 'sending' || (!row.canSend && !event.shiftKey)) return;
      sendAnswer(row, Number(target.dataset.i), event);
    } else if (act === 'draft') {
      const option = view.draftOption(row);
      if (option !== undefined) post('digest.answer', { key: row.key, option, mode: 'draft' });
    } else if (act === 'other') {
      post('digest.other', { key: row.key });
      closeToComposer();
    } else if (act === 'undo') {
      ui.armed = row.key;
      post('digest.undo.arm', { key: row.key });
    } else if (act === 'undo-cancel') {
      post('digest.undo.cancel', { key: row.key });
      ui.armed = `${row.key}:back`;
    } else if (act === 'undo-send') {
      post('digest.undo.send', { key: row.key });
    } else if (act === 'seen') {
      post('digest.seen', { key: row.key });
    } else if (act === 'retry') {
      post('digest.retry', { key: row.key });
    }
  }

  function onKey(event) {
    const { row } = rowOf(event.target);
    if (!row) return;
    // Esc on an armed undo cancels the arming (and keeps the dialog open); the focus goes back to Undo.
    if (event.key === 'Escape' && row.state === 'armed') {
      event.preventDefault();
      event.stopPropagation();
      post('digest.undo.cancel', { key: row.key });
      ui.armed = `${row.key}:back`;
      return;
    }
    if (!ARROWS.has(event.key) || !event.target.closest('.dgs-options')) return;
    const group = event.target.closest('.dgs-options');
    const buttons = [...group.querySelectorAll('[data-act="opt"], [data-act="other"]')];
    const at = buttons.indexOf(event.target);
    if (at === -1) return;
    const last = buttons.length - 1;
    const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? last : Math.max(0, Math.min(last, at + (forward ? 1 : -1)));
    event.preventDefault();
    for (const button of buttons) button.tabIndex = button === buttons[next] ? 0 : -1;
    ui.rove.set(row.key, buttons[next].dataset.act === 'other' ? view.optionsPage(row, ui.limits.get(row.key) || view.OPTION_PAGE).shown.length : Number(buttons[next].dataset.i));
    buttons[next].focus();
    kit.showSends(entries.get(row.key), row, buttons[next].dataset.act === 'opt' ? Number(buttons[next].dataset.i) : undefined);
  }

  function onFocusIn(event) {
    const { row } = rowOf(event.target);
    if (!row) return;
    const target = event.target.closest('[data-act="opt"]');
    kit.showSends(entries.get(row.key), row, target ? Number(target.dataset.i) : undefined);
  }

  function onPointerOver(event) {
    const target = event.target.closest && event.target.closest('[data-act="opt"]');
    if (!target) return;
    const { row } = rowOf(target);
    if (row) kit.showSends(entries.get(row.key), row, Number(target.dataset.i));
  }

  /** "Something else...": close the dialog and put the user in the composer (the host inserts the quote and leaves the draft's text above it). */
  function closeToComposer() {
    modal.hide();
    const box = document.getElementById('cmp-text');
    if (box) box.focus();
  }

  // ---------- messages ----------

  /** After a state change: the focus the user's last action asked for (the next question, Send of an armed undo, Undo after Cancel). */
  function followFocus(changedRows) {
    if (ui.advance) {
      const row = model.index.get(ui.advance);
      if (row && row.state !== 'open') {
        const key = ui.advance;
        ui.advance = undefined;
        advanceFrom(key);
      }
    }
    if (ui.armed) {
      const back = ui.armed.endsWith(':back');
      const key = back ? ui.armed.slice(0, -5) : ui.armed;
      const row = model.index.get(key);
      const entry = entries.get(key);
      if (row && entry && ((!back && row.state === 'armed') || (back && row.state !== 'armed'))) {
        ui.armed = undefined;
        const control = entry.item.querySelector(back ? '[data-fid="undo"]' : '[data-fid="undo-send"]');
        if (control) control.focus();
      }
    }
    if (changedRows.some((row) => row.state === 'failed')) announceFailed();
  }

  function onItems(msg) {
    if (!dom || !ui.open) return;
    if (!ui.loaded) {
      ui.loaded = true;
      model.reset(msg.rows);
      renderAll();
      if (ui.wantFocus) {
        ui.wantFocus = false;
        focusFirst();
      }
      return;
    }
    // An empty dialog has no row to move: the first arrivals are drawn at once; otherwise they wait behind the "N new" bar.
    if (model.shown.length === 0 && msg.rows.length > 0) {
      model.reset(msg.rows);
      renderAll();
      return;
    }
    const changed = model.update(msg.rows);
    patchRows(changed);
    followFocus(changed);
  }

  function onCounts(msg) {
    const previous = ui.announced;
    ui.counts = { waiting: msg.waiting, decided: msg.decided };
    ui.announced = msg.waiting;
    renderChip();
    if (view.shouldAnnounce(previous, msg.waiting)) scheduleAnnounce();
  }

  const handlers = { 'digest.counts': onCounts, 'digest.items': onItems, 'digest.show': () => openDialog() };

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object' || msg.v !== panel.protocol || !Object.prototype.hasOwnProperty.call(handlers, msg.type)) return;
    handlers[msg.type](msg);
  });

  // ---------- opening and closing ----------

  function openDialog() {
    if (ui.open) return;
    if (!dom) build();
    ui.open = true;
    ui.loaded = false;
    ui.wantFocus = true;
    ui.sections = { waiting: view.SECTION_PAGE, decided: view.SECTION_PAGE, earlier: view.SECTION_PAGE };
    model.reset([]);
    renderAll();
    modal.show();
    dom.dialog.focus();
    startAges();
    post('digest.open', { open: true });
  }

  function closeDialog() {
    if (ui.open) modal.hide();
  }

  if (chip) chip.addEventListener('click', () => openDialog());
  // The Bookmarks pane opens from the header, which is inert while the dialog is open; a programmatic open still closes the dialog.
  window.addEventListener('familiar:pane', (event) => {
    if (event.detail && event.detail.open) closeDialog();
  });
  window.addEventListener('pagehide', () => {
    stopAges();
    clearTimeout(ui.announceTimer);
  });

  return { open: openDialog, close: closeDialog, isOpen: () => ui.open };
}

module.exports = { mountDigest };
