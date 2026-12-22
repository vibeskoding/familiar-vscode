'use strict';
// Familiar chat panel, webview side: the decision digest's header button and popover (docs/chat-panel/design/decision-digest.md sections 5.2, 5.3, 7, 8;
// the owner moved the entry from the footer to the header, 2026-12-22). The button is `#decisions` in the header, right of the approvals shield, hidden
// until the host counts an item, with a count badge while questions wait; its count comes from the host's `digest.counts`. The popover lies under the
// button like the task list's (absolute in the header, clamped inside the panel, at most 70 % of the panel's height with an inner scroll), lists every item
// of the session in three sections, newest first, and is built on the first open, so a page that never opens it pays no DOM. It sends no text: a click
// posts `{ key, rev, option }` and the host builds `{id}: {label}` or `undo #{n}` itself (the same path as the inline card).
// Live: the host pushes `digest.items` while it is open. Rows never move under the pointer: an arrival waits behind the "N new" button (DialogModel), a
// state change patches the row where it is. Rows are drawn SECTION_PAGE (50) per section, "Show more" adds a page; nothing is dropped. One shared timer
// (30 s) refreshes the ages while it is open. Time: O(rows drawn) per update.
const { h, markup } = require('./dom');
const { svg } = require('../core/panel-icons');
const { createRowKit, newRowUi } = require('./digest-row');
const view = require('../core/digest-view');
const { words: queryWords, foldLoose } = require('../core/chat-fold');
const { pluralKey } = require('../core/digest-copy');

const AGE_TICK_MS = 30000;
/** The CSS highlight of the searched words. */
const HIT = 'familiar-dgs-hit';
/** The polite announcement of a rising count waits this long and is sent at most once in this time. */
const ANNOUNCE_MS = 1000;

/** `{ open(), close(), isOpen() }`; `t` is the page's copy lookup (an unknown key gives nothing, never the raw key). */
function mountDigest({ panel, t: lookup, renderMarkdown }) {
  const root = document.getElementById('panel');
  if (!root || !panel) return undefined;
  const { post } = panel;
  const locale = navigator.language || 'en';
  const t = (key, vars) => {
    const text = lookup(key, vars);
    return text === key ? '' : text;
  };

  const button = document.getElementById('decisions');
  const header = document.getElementById('header');
  const ui = {
    ...newRowUi(), open: false, enabled: true, loaded: false, scanning: false, counts: { waiting: 0, decided: 0 }, announced: undefined, announceTimer: undefined, ageTimer: undefined,
    sections: { waiting: view.SECTION_PAGE, decided: view.SECTION_PAGE, earlier: view.SECTION_PAGE }, wantFocus: false,
  };
  const model = new view.DialogModel();
  let marking;
  // Fits run one per row: the marks are made once after them.
  const onFit = () => {
    if (marking !== undefined || !ui.words.length) return;
    marking = requestAnimationFrame(() => {
      marking = undefined;
      highlight();
    });
  };
  const kit = createRowKit({ t, locale, ui, renderMarkdown, onFit });
  /** Entries by key: `{ item, ... }` from the row kit. */
  const entries = new Map();
  let dom;
  let polite;
  let assertive;

  // ---------- the header button ----------

  /** Show or hide the button, its badge (the waiting count, a number: not colour alone) and its name, which is also its tooltip. */
  function renderButton() {
    if (!button) return;
    const state = view.chipState(ui.counts);
    button.hidden = state.hidden && !ui.open;
    button.dataset.state = state.kind;
    const badge = button.querySelector('.dec-badge');
    badge.hidden = state.waiting === 0;
    badge.textContent = state.waiting === 0 ? '' : String(state.waiting);
    const label = state.waiting === 0 ? t('digest.header.none', { decided: state.decided }) : t('digest.header', { waiting: state.waiting, decided: state.decided });
    button.setAttribute('aria-label', label);
    button.title = label;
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

  /** The shared rule of the header popovers (panel.js). */
  function placePop() {
    if (dom) window.familiarPanel.placePopover(dom.pop, button);
  }

  function build() {
    const title = h('h2', { class: 'dgs-pop-title', id: 'digest-title', text: t('digest.title') });
    const summary = h('p', { class: 'dgs-summary-line', id: 'digest-summary' });
    const close = h('button', { type: 'button', class: 'icon-button dgs-close', 'aria-label': t('digest.close'), title: t('digest.close') }, markup(h('span', { class: 'glyph', 'aria-hidden': 'true' }), svg('close')));
    // The "N new" button sits in the head's own row, so showing it moves no row (AC-9); it follows the close cross in the tab order.
    const bar = h('button', { type: 'button', class: 'dgs-new', 'data-act': 'show-new', hidden: true });
    const head = h('div', { class: 'dgs-pop-head' }, title, summary, close, bar);
    const empty = h('div', { class: 'dgs-empty', hidden: true }, h('p', { class: 'dgs-empty-title', text: t('digest.empty.title') }), h('p', { class: 'dgs-muted', text: t('digest.empty.body') }));
    const loading = h('p', { class: 'dgs-loading', role: 'status', text: t('digest.loading') });
    const parts = {};
    const blocks = view.SECTIONS.map((name) => {
      const heading = h('h2', { class: 'dgs-section', text: '' });
      const list = h('div', { class: 'dgs-list', role: 'list', 'aria-label': t(sectionTitle[name]) });
      const more = h('button', { type: 'button', class: 'mini-button dgs-link', 'data-act': 'more-items', 'data-section': name, hidden: true });
      const block = h('section', { class: 'dgs-block', 'data-section': name, hidden: true }, heading, list, more);
      parts[name] = { block, heading, list, more };
      return block;
    });
    const query = h('input', { type: 'search', class: 'dgs-query', 'aria-label': t('digest.search'), placeholder: t('digest.search') });
    const found = h('span', { class: 'dgs-found', role: 'status' });
    const search = h('div', { class: 'dgs-search', hidden: true }, query, found);
    const none = h('p', { class: 'dgs-empty', text: t('digest.search.none'), hidden: true });
    const scroll = h('div', { class: 'dgs-scroll' }, loading, empty, none, blocks);
    const pop = h('div', { class: 'dgs-pop', id: 'digest-pop', role: 'dialog', 'aria-labelledby': 'digest-title', 'aria-describedby': 'digest-summary', tabindex: '-1', hidden: true }, head, search, scroll);
    header.append(pop);
    dom = { pop, summary, close, bar, empty, loading, scroll, parts, search, query, found, none };
    query.addEventListener('input', () => applySearch(query.value));
    if (button) button.setAttribute('aria-controls', 'digest-pop');
    // The row that takes the focus on open draws no ring until the keyboard is used (a ring after a click or on open is noise).
    pop.addEventListener('keydown', (event) => {
      pop.dataset.keys = '';
      if (event.key === 'Escape') {
        event.preventDefault();
        // The first press clears a search, the next closes.
        if (query.value) {
          query.value = '';
          applySearch('');
          query.focus();
        } else closeDialog(true);
      }
    });
    pop.addEventListener('pointerdown', () => { delete pop.dataset.keys; });
    // Focus that leaves for another control closes it. A patch that rebuilds the focused row blurs it for a moment and puts the focus back in the same
    // task, so the test waits one tick and looks at where the focus is.
    pop.addEventListener('focusout', () => {
      setTimeout(() => {
        const at = document.activeElement;
        if (ui.open && at && at !== document.body && !pop.contains(at) && at !== button) closeDialog(false);
      }, 0);
    });
    close.addEventListener('click', () => closeDialog(true));
    pop.addEventListener('click', onDialogClick);
    kit.bind(scroll, {
      post, resolve, onOther: closeToComposer,
      rerender: (row) => {
        kit.patch(entries.get(row.key), row, Date.now());
        highlight();
      },
    });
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
    const text = ui.scanning ? t('digest.loading') : waiting === 0 ? t('digest.summary.none', { decided }) : t(pluralKey('digest.summary', waiting, locale), { waiting, decided });
    if (dom.summary.textContent !== text) dom.summary.textContent = text;
  }

  function renderBar() {
    dom.bar.hidden = model.pending === 0;
    if (model.pending > 0) dom.bar.textContent = t('digest.new', { n: model.pending });
  }

  /** Draw the shown rows: each section's first page of rows, reconciled by key (a row node is patched, never rebuilt when nothing changed). */
  function renderAll() {
    const now = Date.now();
    // The search covers every row, drawn or not: it filters before the pages.
    const rows = ui.words.length ? model.shown.filter((row) => view.matchesRow(row, ui.words)) : model.shown;
    const groups = view.bySection(rows);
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
    renderSearch(rows.length);
    renderStatus();
    renderSummary();
    renderBar();
  }

  function renderSearch(matching) {
    dom.search.hidden = model.shown.length === 0;
    const text = ui.words.length ? t('digest.search.found', { n: matching, total: model.shown.length }) : '';
    if (dom.found.textContent !== text) dom.found.textContent = text;
    dom.none.hidden = !(ui.words.length && matching === 0);
  }

  /** Mark the searched words in the rows drawn (the CSS highlight API: no node is changed). O(text drawn x words). */
  function highlight() {
    if (!window.CSS || !CSS.highlights || typeof Highlight !== 'function') return;
    CSS.highlights.delete(HIT);
    if (!ui.open || !ui.words.length) return;
    const ranges = [];
    for (const part of dom.scroll.querySelectorAll('.dgs-id, .dgs-text, .dgs-line, .dgs-summary-text')) {
      const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const folded = foldLoose(node.data);
        for (const word of ui.words) {
          for (let at = folded.indexOf(word); at >= 0; at = folded.indexOf(word, at + word.length)) {
            const range = document.createRange();
            range.setStart(node, at);
            range.setEnd(node, at + word.length);
            ranges.push(range);
          }
        }
      }
    }
    if (ranges.length) CSS.highlights.set(HIT, new Highlight(...ranges));
  }

  function applySearch(value) {
    ui.words = queryWords(value);
    renderAll();
    for (const entry of entries.values()) kit.fit(entry);
    highlight();
    if (ui.words.length) dom.scroll.scrollTop = 0;
  }

  /** "Reading the session" while the first scan runs and nothing is shown yet; the empty text only once the scan is over. */
  function renderStatus() {
    const empty = model.shown.length === 0;
    dom.loading.hidden = !(empty && (!ui.loaded || ui.scanning));
    dom.empty.hidden = !(empty && ui.loaded && !ui.scanning);
  }

  function patchRows(rows) {
    const now = Date.now();
    for (const row of rows) {
      const entry = entries.get(row.key);
      if (entry) kit.patch(entry, row, now);
    }
    renderSummary();
    renderBar();
    if (ui.words.length) highlight();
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
    // The row itself, not a button: a key still held when the dialog opens must not press the recommended answer (a fresh press is needed).
    (entry ? entry.item : dom.close).focus();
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

  /** The row and entry of the `.dgs-item` that holds `node`. */
  const resolve = (node) => {
    const item = node.closest && node.closest('.dgs-item');
    const row = item ? model.index.get(item.dataset.key) : undefined;
    return row ? { row, entry: entries.get(row.key) } : {};
  };

  /** Dialog-only actions: the "N new" bar and the section pages. Row actions are the row kit's (digest-row.js `bind`). */
  function onDialogClick(event) {
    const target = event.target.closest('[data-act="show-new"], [data-act="more-items"]');
    if (!target) return;
    if (target.dataset.act === 'show-new') {
      model.reset(model.latest);
      renderAll();
      focusFirst();
      return;
    }
    const name = target.dataset.section;
    ui.sections[name] = view.nextLimit(ui.sections[name], view.SECTION_PAGE, model.shown.length);
    renderAll();
    highlight();
  }

  /** "Something else..." and every put-in-the-composer: the dialog closes (it makes the composer inert) and the box takes the focus. */
  function closeToComposer() {
    closeDialog(false);
    const box = document.getElementById('cmp-text');
    if (box) box.focus();
  }

  // ---------- messages ----------

  /** After a state change: a keyboard answer moves the focus to the next open question; a send that failed is announced once, assertively. */
  function followFocus(changedRows) {
    if (ui.advance) {
      const row = model.index.get(ui.advance);
      if (row && row.state !== 'open') {
        const key = ui.advance;
        ui.advance = undefined;
        advanceFrom(key);
      }
    }
    if (changedRows.some((row) => row.state === 'failed')) announceFailed();
  }

  function onItems(msg) {
    if (!dom || !ui.open) return;
    ui.scanning = msg.scanning === true;
    if (!ui.loaded) {
      ui.loaded = true;
      model.reset(msg.rows);
      renderAll();
      highlight();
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
    renderStatus();
  }

  function onCounts(msg) {
    const previous = ui.announced;
    ui.enabled = msg.enabled !== false;
    ui.counts = ui.enabled ? { waiting: msg.waiting, decided: msg.decided } : { waiting: 0, decided: 0 };
    ui.announced = msg.waiting;
    if (ui.open && dom) {
      ui.scanning = msg.scanning === true;
      renderSummary();
      renderStatus();
    }
    renderButton();
    if (!ui.enabled) closeDialog(false);
    else if (view.shouldAnnounce(previous, msg.waiting)) scheduleAnnounce();
  }

  // The host inserts text into the composer for a Shift answer, an Undo and "Something else...": the dialog must be closed for the box to take the focus.
  const handlers = { 'digest.counts': onCounts, 'digest.items': onItems, 'digest.show': () => openDialog(), 'composer.insert': () => { if (ui.open) closeToComposer(); } };

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object' || msg.v !== panel.protocol || !Object.prototype.hasOwnProperty.call(handlers, msg.type)) return;
    handlers[msg.type](msg);
  });

  // ---------- opening and closing ----------

  let watcher;

  function openDialog() {
    if (ui.open) return;
    if (!dom) build();
    window.familiarPanel.opened(popup);
    ui.open = true;
    delete dom.pop.dataset.keys;
    ui.loaded = false;
    ui.wantFocus = true;
    ui.sections = { waiting: view.SECTION_PAGE, decided: view.SECTION_PAGE, earlier: view.SECTION_PAGE };
    ui.scanning = false;
    ui.words = [];
    dom.query.value = '';
    model.reset([]);
    renderAll();
    dom.pop.hidden = false;
    renderButton();
    if (button) button.setAttribute('aria-expanded', 'true');
    placePop();
    watcher = new ResizeObserver(placePop);
    watcher.observe(root);
    dom.pop.focus();
    startAges();
    post('digest.open', { open: true });
  }

  const popup = { isOpen: () => ui.open, close: () => closeDialog(false), contains: (node) => dom.pop.contains(node) || Boolean(button && button.contains(node)) };

  /** Close the popover; the focus goes back to the button when `restoreFocus` (Esc, the close cross) and when it is still there. */
  function closeDialog(restoreFocus) {
    if (!ui.open) return;
    ui.open = false;
    dom.pop.hidden = true;
    ui.words = [];
    highlight();
    if (watcher) watcher.disconnect();
    watcher = undefined;
    stopAges();
    renderButton();
    if (button) button.setAttribute('aria-expanded', 'false');
    post('digest.open', { open: false });
    if (restoreFocus) (button && !button.hidden ? button : document.getElementById('cmp-text') || document.body).focus();
  }

  if (button) button.addEventListener('click', () => (ui.open ? closeDialog(true) : openDialog()));
  document.addEventListener('pointerdown', (event) => {
    if (ui.open && event.target instanceof Node && !dom.pop.contains(event.target) && !(button && button.contains(event.target))) closeDialog(false);
  });
  // The Bookmarks pane covers the area under the header: opening it closes the popover.
  window.addEventListener('familiar:pane', (event) => {
    if (event.detail && event.detail.open) closeDialog(false);
  });
  window.addEventListener('pagehide', () => {
    stopAges();
    clearTimeout(ui.announceTimer);
  });

  const api = { open: openDialog, close: () => closeDialog(true), isOpen: () => ui.open };
  // The inline card's "Open all" opens the dialog on the first waiting item.
  window.familiarDigest = Object.freeze({ open: openDialog });
  return api;
}

module.exports = { mountDigest };
