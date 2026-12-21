'use strict';
// Familiar chat panel, webview side: header and Bookmarks pane. Talks to the extension host only through the typed, versioned
// messages of src/core/panel-protocol.js; the version comes from the page (`data-protocol`). It never builds markup from a
// message: every string reaches the page as text (textContent, title, aria-label).
(function panel() {
  const api = acquireVsCodeApi();
  const PROTOCOL = Number(document.body.dataset.protocol);
  const byId = (id) => document.getElementById(id);
  const el = {
    panel: byId('panel'), title: byId('title'), pill: byId('pill'), added: byId('pill-added'), removed: byId('pill-removed'),
    bookmark: byId('bookmark'), history: byId('history'), addDir: byId('add-dir'), newChat: byId('new-chat'),
    pane: byId('pane'), paneClose: byId('pane-close'),
  };
  // What the host put there at init (and VS Code hands back after a reload); the host validates it again.
  let state = api.getState() || {};

  const post = (type, payload) => api.postMessage({ ...payload, v: PROTOCOL, type });

  function remember(change) {
    state = { ...state, ...change };
    api.setState(state);
  }

  function setLabel(button, text) {
    button.setAttribute('aria-label', text);
    button.title = text;
  }

  function showPane(open) {
    el.panel.dataset.pane = open ? 'open' : 'closed';
    el.pane.hidden = !open;
    el.bookmark.setAttribute('aria-pressed', String(open));
    setLabel(el.bookmark, open ? el.bookmark.dataset.labelOn : el.bookmark.dataset.label);
  }

  function togglePane(open) {
    showPane(open);
    remember({ bookmarksOpen: open });
    post('bookmarks.toggle', { open });
  }

  function showDiff(diff) {
    el.pill.hidden = !diff;
    if (!diff) return;
    el.added.textContent = diff.added;
    el.removed.textContent = diff.removed || '';
    el.removed.hidden = !diff.removed;
    el.pill.classList.toggle('off', diff.off === true);
    el.pill.title = diff.tip;
    el.pill.setAttribute('aria-label', diff.aria);
  }

  function showTitle(text) {
    el.title.textContent = text;
    el.title.title = text;
    remember({ title: text });
  }

  function showCanAddDir(can) {
    el.addDir.setAttribute('aria-disabled', String(!can));
    setLabel(el.addDir, can ? el.addDir.dataset.label : el.addDir.dataset.labelOff);
  }

  const handlers = {
    init(msg) {
      state = msg.state;
      api.setState(state);
      showTitle(state.title);
      showPane(state.bookmarksOpen === true);
      showDiff(msg.diff);
      showCanAddDir(msg.canAddDir === true);
    },
    diff: (msg) => showDiff(msg.diff),
    title: (msg) => showTitle(msg.title),
    canAddDir: (msg) => showCanAddDir(msg.value === true),
  };

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== 'object' || msg.v !== PROTOCOL || !Object.prototype.hasOwnProperty.call(handlers, msg.type)) return;
    handlers[msg.type](msg);
  });

  el.pill.addEventListener('click', () => post('diff.open'));
  el.bookmark.addEventListener('click', () => togglePane(el.panel.dataset.pane !== 'open'));
  el.history.addEventListener('click', () => post('history.open'));
  el.addDir.addEventListener('click', () => {
    if (el.addDir.getAttribute('aria-disabled') !== 'true') post('addDir.pick');
  });
  el.newChat.addEventListener('click', () => post('chat.new'));
  el.paneClose.addEventListener('click', () => {
    togglePane(false);
    el.bookmark.focus();
  });
  el.pane.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    togglePane(false);
    el.bookmark.focus();
  });

  post('ready');
}());
