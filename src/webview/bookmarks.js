'use strict';
// Familiar chat panel, webview side: the body of the Bookmarks pane (epic E7; FC-BMK-03 to 16). It is bundled with the transcript page
// so the full reply is drawn by the same Markdown renderer and the same styles as the transcript. It talks to the host only through the
// typed `bookmarks.*` messages (src/core/panel-bookmarks-protocol.js): it never holds a session id or an entry id, a row is named by
// its `ref`. Every string reaches the page as text; the one use of markup is the output of the closed-list Markdown renderer.
// The pane asks for its rows when it opens (the header script announces that with a `familiar:pane` event), keeps nothing the user
// would miss (a hidden tab rebuilds it), and shows every row, so rebuilding the list on each message is O(n) for n bookmarks.
const { h, markup } = require('./dom');
const { svg } = require('../core/panel-icons');
const { UNDO_MS } = require('../core/panel-bookmarks-protocol');
const { safeUrl } = require('../core/panel-links');
const model = require('./bookmarks-model');
const { jump: footnoteJump } = require('./footnotes');

const COPIED_MS = 1500;
const LOADING_MARK = '\u2026';
/** A removal's focus move is made only when the host confirms it within this time of the click. */
const FOCUS_WINDOW_MS = 3000;

/**
 * Build the pane body inside `#pane-body`. `t(key, vars)` is the page's copy lookup, `renderMarkdown(source)` the closed-list Markdown
 * renderer, `decorate(node, key)` colours the code blocks of a drawn reply. Resolves to a small handle for tests and the transcript page.
 */
function mountBookmarks({ panel, t: lookup, renderMarkdown, decorate = () => undefined }) {
  /** The copy lookup; before the strings arrive (with `transcript.init`) an unknown key gives nothing, never the raw key. */
  const t = (key, vars) => {
    const text = lookup(key, vars);
    return text === key ? '' : text;
  };
  const body = document.getElementById('pane-body');
  const pane = document.getElementById('pane');
  if (!body || !pane || !panel) return undefined;
  const { post } = panel;

  const ui = { open: false, scope: 'this', rows: [], total: 0, loaded: false, selected: null, detail: null, rev: 0, removedAt: undefined, undoTimer: undefined, copiedTimer: undefined };
  const nodes = new Map();

  const live = h('div', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  const segs = {
    this: h('button', { type: 'button', class: 'bm-seg', role: 'radio', 'data-scope': 'this' }),
    all: h('button', { type: 'button', class: 'bm-seg', role: 'radio', 'data-scope': 'all' }),
  };
  const scopeBar = h('div', { class: 'bm-scope', role: 'radiogroup' }, segs.this, segs.all);
  const list = h('div', { class: 'bm-list', role: 'listbox' });
  const empty = h('div', { class: 'bm-empty', role: 'status', hidden: true });
  const show = h('button', { type: 'button', class: 'bm-show' });
  const toggle = h('button', { type: 'button', class: 'icon-button bookmark on bm-toggle', 'aria-pressed': 'true' }, markup(h('span', { class: 'glyph', 'aria-hidden': 'true' }), svg('bookmark')));
  const actions = h('div', { class: 'bm-actions' }, show, toggle);
  const detail = h('div', { class: 'bm-detail', tabindex: '0', role: 'region' });
  const detailWrap = h('div', { class: 'bm-detail-wrap', hidden: true }, actions, detail);
  const undoText = h('span', { class: 'bm-undo-text' });
  const undoButton = h('button', { type: 'button', class: 'link-button bm-undo-button' });
  const undoBar = h('div', { class: 'bm-undo', role: 'status', hidden: true }, undoText, undoButton);
  body.append(scopeBar, h('div', { class: 'bm-main' }, list, empty, detailWrap), undoBar, live);

  const selectedRow = () => ui.rows.find((r) => r.ref === ui.selected);

  function relabel() {
    segs.this.textContent = t('bm.scope.this');
    segs.all.textContent = t('bm.scope.all');
    scopeBar.setAttribute('aria-label', t('bm.scope.aria'));
    list.setAttribute('aria-label', t(ui.scope === 'all' ? 'bm.list.aria.all' : 'bm.list.aria'));
    show.textContent = t('bm.show');
    toggle.setAttribute('aria-label', t('bm.remove'));
    toggle.title = t('bm.remove');
    detail.setAttribute('aria-label', t('bm.detail.aria'));
    undoText.textContent = t('bm.removed');
    undoButton.textContent = t('bm.undo');
    renderEmpty();
  }

  /** Draw everything again with the copy now known (the strings arrive with `transcript.init`, after the pane may already have rows). */
  function rerender() {
    paintScope();
    relabel();
    renderList();
    renderDetail();
  }

  /** After a removal the focus goes to the row that took its place, else to the scope toggle (the list is empty: its state is read out). */
  function focusAfterRemoval() {
    const node = nodes.get(ui.selected);
    if (node) node.focus({ preventScroll: true });
    else segs[ui.scope].focus();
  }

  function paintScope() {
    for (const [scope, seg] of Object.entries(segs)) {
      const on = scope === ui.scope;
      seg.setAttribute('aria-checked', String(on));
      seg.tabIndex = on ? 0 : -1;
    }
    list.setAttribute('aria-label', t(ui.scope === 'all' ? 'bm.list.aria.all' : 'bm.list.aria'));
    list.classList.toggle('two', ui.scope === 'all');
  }

  function renderEmpty() {
    const kind = ui.loaded ? model.emptyKind(ui.scope, ui.rows.length, ui.total) : 'none';
    empty.hidden = kind === 'none';
    empty.replaceChildren();
    if (kind === 'none') return;
    if (kind === 'scope') {
      empty.append(h('p', { class: 'bm-empty-title', text: t('bm.empty.scope') }), h('button', { type: 'button', class: 'bm-show-all', text: t('bm.showAll') }));
      return;
    }
    empty.append(h('p', { class: 'bm-empty-title', text: t('bm.empty') }), h('p', { class: 'bm-empty-hint', text: t('bm.empty.hint') }));
  }

  function paintRowText(row, node) {
    const first = node.querySelector('.bm-first');
    const gone = row.state === 'gone' || row.state === 'nosession';
    first.textContent = model.rowText(row, t) || LOADING_MARK;
    node.classList.toggle('pending', row.state === 'pending');
    node.classList.toggle('gone', gone);
    node.classList.toggle('dead', row.state === 'nosession');
    node.setAttribute('aria-disabled', String(row.state === 'nosession'));
  }

  function buildRow(row) {
    const first = h('span', { class: 'bm-first' });
    const node = ui.scope === 'all'
      ? h('div', { class: 'bm-row two', role: 'option', tabindex: '-1', 'data-ref': row.ref }, first, h('span', { class: 'bm-meta' }, h('span', { class: 'bm-title', text: row.title }), h('span', { class: 'bm-time', text: ` \u00b7 ${row.time}` })))
      : h('div', { class: 'bm-row', role: 'option', tabindex: '-1', 'data-ref': row.ref }, first, h('span', { class: 'bm-time', text: row.time }));
    paintRowText(row, node);
    return node;
  }

  function renderList() {
    nodes.clear();
    const kids = ui.rows.map((row) => {
      const node = buildRow(row);
      nodes.set(row.ref, node);
      return node;
    });
    list.replaceChildren(...kids);
    list.hidden = ui.rows.length === 0;
    paintSelection();
    renderEmpty();
  }

  function paintSelection() {
    for (const [ref, node] of nodes) {
      const on = ref === ui.selected;
      node.setAttribute('aria-selected', String(on));
      node.tabIndex = on ? 0 : -1;
      node.classList.toggle('selected', on);
    }
    const row = selectedRow();
    detailWrap.hidden = !row;
    show.setAttribute('aria-disabled', String(!model.canShow(row)));
  }

  function renderDetail() {
    detail.replaceChildren();
    const row = selectedRow();
    if (!row) return;
    if (row.state === 'nosession') {
      detail.append(h('p', { class: 'bm-note', text: t('bm.gone.session') }));
      return;
    }
    if (row.state === 'gone') {
      detail.append(h('p', { class: 'bm-note', text: t('bm.gone.reply') }));
      return;
    }
    const current = ui.detail && ui.detail.ref === row.ref ? ui.detail : undefined;
    if (!current) {
      detail.append(h('p', { class: 'bm-note', text: t('st.loading') }));
      return;
    }
    if (current.state !== 'ok') {
      detail.append(h('p', { class: 'bm-note', text: t(current.state === 'nosession' ? 'bm.gone.session' : 'bm.gone.reply') }));
      return;
    }
    const md = h('div', { class: 'md', role: 'article', 'aria-label': t('trn.reply.aria') });
    markup(md, renderMarkdown(current.md));
    decorate(md, `bm:${row.ref}`);
    detail.append(md);
    if (current.cut) detail.append(h('p', { class: 'bm-note', text: t('bm.cut') }));
  }

  function select(ref, { focus = false } = {}) {
    if (!ui.rows.some((r) => r.ref === ref)) return;
    const changed = ref !== ui.selected;
    ui.selected = ref;
    paintSelection();
    const node = nodes.get(ref);
    if (node) {
      node.scrollIntoView({ block: 'nearest' });
      if (focus) node.focus({ preventScroll: true });
    }
    if (changed) detail.scrollTop = 0;
    renderDetail();
    const row = selectedRow();
    if (changed && row && row.state !== 'nosession' && row.state !== 'gone') post('bookmarks.detail', { ref });
  }

  function request() {
    post('bookmarks.list', { scope: ui.scope });
  }

  function setScope(scope, { focus = false } = {}) {
    if (scope === ui.scope && ui.loaded) return;
    ui.scope = scope;
    ui.rows = [];
    ui.loaded = false;
    ui.selected = null;
    ui.detail = null;
    paintScope();
    renderList();
    renderDetail();
    if (focus) segs[scope].focus();
    request();
  }

  // ---------- undo ----------

  function hideUndo() {
    if (ui.undoTimer !== undefined) clearTimeout(ui.undoTimer);
    ui.undoTimer = undefined;
    undoBar.hidden = true;
    undoBar.dataset.token = '';
  }

  function showUndo(token) {
    hideUndo();
    undoBar.dataset.token = token;
    undoBar.hidden = false;
    live.textContent = t('bm.undo.aria');
    ui.undoTimer = setTimeout(hideUndo, UNDO_MS);
  }

  undoButton.addEventListener('click', () => {
    const token = undoBar.dataset.token;
    if (!token) return;
    hideUndo();
    post('bookmarks.undo', { token });
  });

  // ---------- messages from the host ----------

  const handlers = {
    'bookmarks.rows'(msg) {
      if (!ui.open || msg.scope !== ui.scope) return;
      const previous = ui.selected;
      const previousIndex = ui.rows.findIndex((r) => r.ref === previous);
      ui.rev = msg.rev;
      ui.rows = model.carryOver(ui.rows, msg.rows);
      ui.total = msg.total;
      ui.loaded = true;
      renderList();
      const next = model.selectAfter(ui.rows, previous, previousIndex);
      if (next === null) {
        ui.selected = null;
        renderDetail();
      } else {
        select(next);
      }
    },
    'bookmarks.first'(msg) {
      if (!ui.open || msg.scope !== ui.scope || msg.rev !== ui.rev) return;
      ui.rows = model.mergeFirst(ui.rows, msg.items);
      for (const item of msg.items) {
        const node = nodes.get(item.ref);
        const row = ui.rows.find((r) => r.ref === item.ref);
        if (node && row) paintRowText(row, node);
      }
      paintSelection();
      renderDetail();
    },
    'bookmarks.text'(msg) {
      if (msg.ref !== ui.selected) return;
      ui.detail = { ref: msg.ref, state: msg.state, md: msg.md, cut: msg.cut };
      renderDetail();
    },
    'bookmarks.removed'(msg) {
      if (!ui.open) return;
      showUndo(msg.token);
      if (ui.removedAt !== undefined && Date.now() - ui.removedAt < FOCUS_WINDOW_MS) focusAfterRemoval();
      ui.removedAt = undefined;
    },
  };

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object' || msg.v !== panel.protocol || typeof msg.type !== 'string') return;
    if (msg.type === 'transcript.init') {
      rerender();
      return;
    }
    if (Object.prototype.hasOwnProperty.call(handlers, msg.type)) handlers[msg.type](msg);
  });

  window.addEventListener('familiar:pane', (event) => {
    const open = Boolean(event.detail && event.detail.open);
    if (open === ui.open) return;
    ui.open = open;
    if (!open) {
      hideUndo();
      return;
    }
    ui.scope = 'this';
    ui.rows = [];
    ui.loaded = false;
    ui.selected = null;
    ui.detail = null;
    rerender();
    request();
  });

  // ---------- input ----------

  for (const [scope, seg] of Object.entries(segs)) seg.addEventListener('click', () => setScope(scope));
  scopeBar.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    setScope(ui.scope === 'this' ? 'all' : 'this', { focus: true });
  });

  list.addEventListener('click', (event) => {
    const node = event.target.closest('.bm-row');
    if (node) select(node.dataset.ref);
  });
  list.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    select(model.moveSelection(ui.rows, ui.selected, event.key), { focus: true });
  });

  empty.addEventListener('click', (event) => {
    if (event.target.closest('.bm-show-all')) setScope('all', { focus: true });
  });

  /** True when the pane covers the chat area (a panel narrower than 640 px, FC-BMK-11): the reply to show would be hidden behind it. */
  const covers = () => getComputedStyle(pane).position === 'absolute';

  show.addEventListener('click', () => {
    if (show.getAttribute('aria-disabled') === 'true' || !ui.selected) return;
    post('bookmarks.show', { ref: ui.selected });
    if (ui.scope === 'this' && covers()) document.getElementById('pane-close').click();
  });
  toggle.addEventListener('click', () => {
    if (!ui.selected) return;
    ui.removedAt = Date.now();
    post('bookmarks.remove', { ref: ui.selected });
  });

  detail.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-url]');
    if (link) {
      event.preventDefault();
      const url = safeUrl(link.dataset.url);
      if (url) post('transcript.link', { url });
      return;
    }
    const note = event.target.closest('a[data-fn], a[data-fn-back]');
    if (note) {
      event.preventDefault();
      footnoteJump(note);
      return;
    }
    const target = event.target.closest('[data-act]');
    if (!target) return;
    const act = target.dataset.act;
    if (act === 'code-copy') {
      post('transcript.clip', { text: target.closest('figure').querySelector('code').textContent });
      flash(target, 'trn.copied');
    } else if (act === 'table-copy') {
      post('transcript.clip', { text: target.closest('.table').dataset.md });
      flash(target, 'trn.copied');
    } else if (act === 'table-more') {
      const open = target.getAttribute('aria-expanded') !== 'true';
      target.setAttribute('aria-expanded', String(open));
      target.textContent = t(open ? 'tbl.showLess' : 'tbl.showAll', { n: target.dataset.rows });
      target.closest('.table').querySelectorAll('tr.extra').forEach((row) => { row.hidden = !open; });
    }
  });

  /** Say "Copied" on a button for a moment (a label change the screen reader reads, then back). */
  function flash(button, key) {
    const label = button.querySelector('span');
    const previous = label ? label.textContent : button.getAttribute('aria-label');
    const set = (text) => {
      if (label) label.textContent = text;
      else {
        button.setAttribute('aria-label', text);
        button.title = text;
      }
    };
    set(t(key));
    if (ui.copiedTimer !== undefined) clearTimeout(ui.copiedTimer);
    ui.copiedTimer = setTimeout(() => set(previous), COPIED_MS);
  }

  window.addEventListener('pagehide', () => {
    hideUndo();
    if (ui.copiedTimer !== undefined) clearTimeout(ui.copiedTimer);
  });

  paintScope();
  relabel();
  return Object.freeze({ ui, select, setScope });
}

module.exports = { mountBookmarks };
