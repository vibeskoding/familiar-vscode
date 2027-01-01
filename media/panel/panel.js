'use strict';
// Familiar chat panel, webview side: header and Bookmarks pane (the History popover is history.js). Talks to the extension host only through the typed, versioned
// messages of src/core/panel-protocol.js; the version comes from the page (`data-protocol`). It never builds markup from a
// message: every string reaches the page as text (textContent, title, aria-label), and a message of the wrong shape is ignored.
(function panel() {
  // The boot script in the head takes the api first (panel-boot.js).
  const api = window.familiarApi || acquireVsCodeApi();
  const PROTOCOL = Number(document.body.dataset.protocol);
  const byId = (id) => document.getElementById(id);
  const el = {
    panel: byId('panel'), title: byId('title'), pill: byId('pill'), added: byId('pill-added'), removed: byId('pill-removed'),
    bookmark: byId('bookmark'), newChat: byId('new-chat'),
    pane: byId('pane'), paneClose: byId('pane-close'),
  };
  // What the host put there at init (and VS Code hands back after a reload); the host validates it again.
  let state = api.getState() || {};

  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const post = (type, payload) => api.postMessage({ ...payload, v: PROTOCOL, type });

  function remember(change) {
    state = { ...state, ...change };
    api.setState(state);
  }

  /** What only the page holds (unsent text): the host's `init` and `state` messages replace the saved state, never these. */
  const PAGE_KEYS = Object.freeze(['cardDrafts', 'sqDraft', 'queueDraft', 'focusView']);

  function replaceState(next) {
    const kept = PAGE_KEYS.filter((key) => state[key] !== undefined).map((key) => [key, state[key]]);
    state = { ...next, ...Object.fromEntries(kept) };
    api.setState(state);
  }

  // The sprite holds the icons the page's markup uses; the others are data in the sprite's `data-spare` attribute and get their symbol the first time a script draws them.
  let spare;
  function ensureIcon(name) {
    if (byId(`ci-${name}`)) return;
    const sprite = document.querySelector('svg.sprite');
    if (!sprite) return;
    if (!spare) spare = JSON.parse(sprite.getAttribute('data-spare') || '{}');
    const icon = Object.prototype.hasOwnProperty.call(spare, name) ? spare[name] : null;
    if (!icon) return;
    const SVG = 'http://www.w3.org/2000/svg';
    const symbol = document.createElementNS(SVG, 'symbol');
    symbol.id = `ci-${name}`;
    symbol.setAttribute('viewBox', '0 0 16 16');
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('fill', 'currentColor');
    if (icon.evenodd) {
      path.setAttribute('fill-rule', 'evenodd');
      path.setAttribute('clip-rule', 'evenodd');
    }
    path.setAttribute('d', icon.d);
    symbol.append(path);
    sprite.append(symbol);
  }

  // ---------- header popovers: one size and anchor rule ----------

  /** The share of the panel's height a header popover may take; the rest scrolls inside it. */
  const POP_HEIGHT_SHARE = 0.7;
  /** The popovers placed so far (at most one per header button), so a resize places the open one again. */
  const placed = new Map();

  const token = (name) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(`--familiar-${name}`)) || 0;

  /**
   * The one rule of every popover under the header (History, Decisions, task list, approvals, session menu): right edge on its button, kept
   * `pop-margin` inside the panel, never wider than the panel minus the margins, `pop-width` wide unless it keeps its content's width. O(1).
   */
  function position(pop) {
    const { anchor, fit } = placed.get(pop);
    const header = byId('header');
    const head = header.getBoundingClientRect();
    const box = byId('panel').getBoundingClientRect();
    const at = (anchor && !anchor.hidden ? anchor : header).getBoundingClientRect();
    const margin = token('pop-margin');
    const room = Math.max(0, box.width - 2 * margin);
    pop.style.left = '0px';
    pop.style.maxWidth = `${room}px`;
    if (fit !== 'content') pop.style.width = `${Math.min(token('pop-width'), room)}px`;
    // Before the width is read: a popover that scrolls is wider by its scrollbar.
    pop.style.maxHeight = `${POP_HEIGHT_SHARE * box.height}px`;
    const width = pop.offsetWidth;
    const right = Math.min(Math.max(at.right, box.left + margin + width), box.right - margin);
    pop.style.left = `${right - width - head.left}px`;
    pop.style.top = `${at.bottom - head.top + token('pop-gap')}px`;
  }

  /** Place the shown popover `pop` (a child of the header) under `anchor`; `fit: 'content'` keeps its own width (a menu of short rows). */
  function placePopover(pop, anchor, fit) {
    placed.set(pop, { anchor, fit });
    position(pop);
  }

  function replace() {
    for (const pop of placed.keys()) if (!pop.hidden) position(pop);
  }
  window.addEventListener('resize', replace);
  window.addEventListener('familiar:layout', replace);

  // ---------- popovers: one open at a time, closed when the attention moves on ----------

  /** Every popover that has been open once: `{ isOpen(), close(), contains(target) }`; `contains` is true for the popover and the button that opened it. */
  const popups = new Set();

  /** Close the open popovers that do not contain `target` (all of them without one). Returns true when one was closed. O(popovers). */
  function dismiss(target) {
    let closed = false;
    for (const popup of popups) {
      if (!popup.isOpen() || (target && popup.contains(target))) continue;
      popup.close();
      closed = true;
    }
    return closed;
  }

  /** A popover says it is opening: the others close, and it is closed with them from now on. */
  function opened(popup) {
    popups.add(popup);
    for (const other of popups) if (other !== popup && other.isOpen()) other.close();
  }

  /** How long after a finger or a pen lifts its click may still come; a press that was no tap sends none. */
  const TAP_MS = 400;

  /**
   * Keeps the open popover `pop` still under the pointer while the host's facts arrive. A redraw between the press and the release takes the pressed row off
   * the page, and the browser then sends no click; rows that come or go put another row under a pointer that is about to press. A redraw the host asks for
   * goes through `holds(moves)`: true means it waits, and `redraw` runs once the pointer lets go or leaves, or a key is pressed. `moves()` says whether rows would come, go or
   * change places; other changes wait for a press only. The pointer counts once it moved over the popover, until a key is pressed. O(1) beside `moves`.
   */
  function steady(pop, redraw) {
    let pressed = false;
    let settling;
    let aiming = false;
    let held = false;
    const flush = () => {
      if (!held || pressed) return;
      held = false;
      redraw();
    };
    // What waited is drawn after the click: a mouse sends it in the task of the release, a finger or a pen in a later one.
    const release = (ms) => {
      if (!pressed) return;
      window.clearTimeout(settling);
      settling = window.setTimeout(() => {
        pressed = false;
        flush();
      }, ms);
    };
    pop.addEventListener('pointerdown', () => {
      window.clearTimeout(settling);
      pressed = true;
    });
    pop.addEventListener('pointermove', () => { aiming = true; });
    pop.addEventListener('pointerleave', () => {
      aiming = false;
      flush();
    });
    // After the key did its work on the rows it saw: Enter never runs a row that was drawn under it.
    document.addEventListener('keydown', () => {
      aiming = false;
      window.setTimeout(flush, 0);
    }, true);
    window.addEventListener('pointerup', (event) => release(event.pointerType === 'mouse' ? 0 : TAP_MS), true);
    for (const type of ['click', 'pointercancel']) window.addEventListener(type, () => release(0), true);
    // Not captured: only the window's own blur, not that of a control the press took the focus from.
    window.addEventListener('blur', () => release(0));
    return Object.freeze({
      holds(moves) {
        held = pressed || (aiming && moves());
        return held;
      },
      drawn() { held = false; },
      closed() {
        held = false;
        aiming = false;
      },
    });
  }

  const leftBehind = (event) => event.target instanceof Node && dismiss(event.target);
  // Focus that moves elsewhere (the message box included), a press outside, a scroll of what lies around it, and typing elsewhere.
  for (const type of ['focusin', 'pointerdown', 'wheel', 'touchmove', 'input']) document.addEventListener(type, leftBehind, { capture: true, passive: true });
  // Esc outside the popover closes it and does nothing else (a running turn goes on); inside, the popover's own keys decide.
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !(event.target instanceof Node) || !dismiss(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  window.addEventListener('blur', () => dismiss());

  // The transcript, the composer and the card scripts share this page's one VS Code api (it can be acquired only once).
  window.familiarPanel = Object.freeze({ api, protocol: PROTOCOL, post, remember, ensureIcon, placePopover, opened, steady });

  // The header and the dock float over the transcript; their measured heights are the transcript's paddings (--familiar-hdr-h, --familiar-cmp-h on the panel).
  // A ResizeObserver callback runs after layout and before paint, so a bar that grows or shrinks and the paddings that follow it land in one frame; the event
  // tells the transcript to keep a view at the end at the end. O(1) per resize; no polling.
  function trackBars() {
    const header = byId('header');
    const dock = byId('dock');
    const heights = new Map();
    const set = (bar, px) => {
      if (heights.get(bar) === px) return false;
      heights.set(bar, px);
      el.panel.style.setProperty(bar === header ? '--familiar-hdr-h' : '--familiar-cmp-h', `${px}px`);
      return true;
    };
    for (const bar of [header, dock]) set(bar, bar.getBoundingClientRect().height);
    const watch = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) changed = set(entry.target, entry.borderBoxSize[0].blockSize) || changed;
      if (changed) window.dispatchEvent(new CustomEvent('familiar:layout'));
    });
    for (const bar of [header, dock]) watch.observe(bar);
  }
  trackBars();

  function setLabel(button, text) {
    button.setAttribute('aria-label', text);
    button.title = text;
  }

  /** `slide` is true only when the user just opened the pane (motion.css), so a pane restored on load does not move. */
  function showPane(open, slide = false) {
    el.pane.classList.toggle('mo-slide', open && slide);
    el.panel.dataset.pane = open ? 'open' : 'closed';
    el.pane.hidden = !open;
    el.bookmark.setAttribute('aria-pressed', String(open));
    setLabel(el.bookmark, open ? el.bookmark.dataset.labelOn : el.bookmark.dataset.label);
    // The Bookmarks pane script (src/webview/bookmarks.js) listens: it asks the host for the rows when the pane opens.
    window.dispatchEvent(new CustomEvent('familiar:pane', { detail: { open } }));
  }

  /**
   * The width of the chat, as the host says (the session's choice or the setting). The transcript takes `familiar:width` to keep the reader's place around the change; without one the
   * change is made here. The column changed and the window did not, so what measures or places by width is told as for a new size: `resize` (popovers,
   * composer, cards, Copy link) and `familiar:layout` (header popovers, selection bar, the end of the chat).
   */
  function showWidth(width) {
    for (const row of document.querySelectorAll('#session-menu [data-choice]')) row.setAttribute('aria-checked', String(row.dataset.choice === width));
    const apply = () => {
      if (width === 'normal') delete document.documentElement.dataset.width;
      else document.documentElement.dataset.width = width;
    };
    if (window.dispatchEvent(new CustomEvent('familiar:width', { cancelable: true, detail: { apply } }))) apply();
    for (const type of ['resize', 'familiar:layout']) window.dispatchEvent(new CustomEvent(type));
  }

  function togglePane(open) {
    showPane(open, true);
    remember({ bookmarksOpen: open });
    post('bookmarks.toggle', { open });
  }

  function showDiff(diff) {
    el.pill.hidden = !isObject(diff);
    if (!isObject(diff)) return;
    el.added.textContent = String(diff.added);
    el.removed.textContent = diff.removed ? String(diff.removed) : '';
    el.removed.hidden = !diff.removed;
    el.pill.title = String(diff.tip);
    el.pill.setAttribute('aria-label', String(diff.aria));
  }

  function showTitle(text) {
    el.title.textContent = text;
    el.panel.setAttribute('aria-label', text);
    remember({ title: text });
  }

  /** A button the host can switch off: `aria-disabled` keeps it focusable and its tooltip readable; the tooltip says why. */
  function showButton(button, on, offLabel) {
    button.setAttribute('aria-disabled', String(!on));
    setLabel(button, on ? button.dataset.label : offLabel);
  }

  function showControls(controls) {
    if (!isObject(controls)) return;
    showButton(el.newChat, controls.newChat === 'enabled', el.newChat.dataset.labelSoon);
  }

  const handlers = {
    init(msg) {
      if (!isObject(msg.state) || typeof msg.state.title !== 'string') return;
      replaceState(msg.state);
      showTitle(state.title);
      showPane(state.bookmarksOpen === true);
      showDiff(msg.diff);
      showControls(msg.controls);
    },
    diff: (msg) => showDiff(msg.diff),
    title(msg) {
      if (typeof msg.title === 'string') showTitle(msg.title);
    },
    controls: (msg) => showControls(msg),
    'panel.width'(msg) {
      if (['normal', 'wide', 'full'].includes(msg.width)) showWidth(msg.width);
    },
    // The host moved something the page keeps for a reload (a folder, a job id): save it, show nothing.
    state(msg) {
      if (!isObject(msg.state) || typeof msg.state.title !== 'string') return;
      replaceState(msg.state);
    },
  };

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!isObject(msg) || msg.v !== PROTOCOL || !Object.prototype.hasOwnProperty.call(handlers, msg.type)) return;
    handlers[msg.type](msg);
  });

  const enabled = (button) => button.getAttribute('aria-disabled') !== 'true';
  el.pill.addEventListener('click', () => post('diff.open'));
  // The slot is shared with the Agents pane (agents.js), so the Bookmarks pane's own state decides, not the slot's mark.
  // A keyboard user (a click with no pointer: detail 0) lands in the pane, which is after the whole transcript in the tab order; Escape comes back here.
  el.bookmark.addEventListener('click', (event) => {
    togglePane(el.pane.hidden);
    if (!el.pane.hidden && event.detail === 0) el.pane.focus();
  });
  el.newChat.addEventListener('click', () => {
    if (enabled(el.newChat)) post('chat.new');
  });
  el.paneClose.addEventListener('click', () => {
    togglePane(false);
    el.bookmark.focus();
  });
  el.pane.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    togglePane(false);
    el.bookmark.focus();
  });

  // The other scripts of the page run before DOMContentLoaded, so their listeners exist when the host answers `ready`.
  // VS Code's Esc keybinding acts for this tab only while its page has no keyboard focus: the page handles its own keys (src/vscode/panel.js escapeActive).
  const tellFocus = (focused) => post('panel.focus', { focused });
  window.addEventListener('focus', () => tellFocus(true));
  window.addEventListener('blur', () => tellFocus(false));
  // What the page holds from the client's own copy goes with `ready`, so the host sends only what is new (docs/chat-panel/local-first.md).
  const store = window.familiarStore;
  const ready = () => {
    const say = (held) => {
      post('ready', held);
      tellFocus(document.hasFocus());
    };
    if (store) store.ready.then(say, () => say());
    else say();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready);
  else ready();
}());
