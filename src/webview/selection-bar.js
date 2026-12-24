'use strict';
// The selection toolbar of the transcript: a raised surface with a caret that points at the selected text, holding Copy, Quote and Side
// question (our own design; no reference measurement exists). It floats above the selection when there is room (selection-place.js). It
// replaces the copy-on-select and the two Quote buttons the page used to have (the measured cause of the blink: a "Copied" notice that grew
// the composer by 21 px on every selection and a second Quote button drawn over the first).
// One element, created on first use and reused. It appears after the pointer is let go (never while dragging), follows the selection while the
// transcript updates, and goes on a collapsed selection, a selection scrolled out of view, Esc or a press elsewhere. A press on it is
// swallowed (`preventDefault`) so the selection and the focus stay until the action has run. Work per frame: one read of the selection's
// rects (coalesced with requestAnimationFrame), no other layout read (the bounds are cached from a ResizeObserver, the bar's size from
// one measurement). Complexity: O(rects of the selection) per frame.
const { h, markup } = require('./dom');
const { svg } = require('../core/panel-icons');
const { use } = require('../core/composer-icons');
const { place } = require('../core/selection-place');

const CONFIRM_MS = 1500;
const ACTIONS = Object.freeze(['copy', 'quote', 'side']);
const LABEL_KEY = Object.freeze({ copy: 'trn.copy', quote: 'trn.quote', side: 'trn.sel.side' });

/**
 * `root` holds the bar; `rows` and `scroller` are the transcript's elements; `t(key)` the copy lookup; `post(type, body)` the host channel;
 * `composer()` and `side()` give the page's composer and side question handle when they exist; `ensureIcon(name)` adds a sprite symbol; `gap`, `margin` and
 * `inset` (the closest the caret comes to an end of the bar) are the placement numbers in pixels. Returns `{ dispose, hide, bar }`.
 */
function mountSelectionBar({ root, rows, scroller, t, copy, textOf = (selection) => selection.toString(), composer, side, ensureIcon = () => undefined, gap, margin, inset = 0 }) {
  const abort = new AbortController();
  const { signal } = abort;
  let bar;
  let buttons;
  let status;
  let size;
  let bounds = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  let pointer = null;
  let dragging = false;
  let scheduled = false;
  let held = '';
  let shown = '';
  let confirmTimer;

  /** The glyph markup of an action; the side question's glyph is a sprite symbol the page adds when it is first drawn. */
  function glyph(name) {
    if (name !== 'side') return svg(name === 'copy' ? 'copy' : 'quote');
    ensureIcon('comment');
    return use('comment');
  }

  /** The bar is made the first time a selection needs it. */
  function build() {
    status = h('span', { class: 'sr-only', role: 'status' });
    buttons = ACTIONS.map((act) => {
      const icon = h('span', { class: 'tx-selbar-glyph' });
      markup(icon, glyph(act));
      return h('button', { type: 'button', class: 'tx-selbar-btn', 'data-act': act }, icon, h('span', { class: 'tx-selbar-label' }));
    });
    bar = h('div', { class: 'tx-selbar', role: 'toolbar', hidden: true }, buttons, status);
    root.append(bar);
    bar.addEventListener('pointerdown', (event) => event.preventDefault(), { signal });
    bar.addEventListener('mousedown', (event) => event.preventDefault(), { signal });
    bar.addEventListener('click', onClick, { signal });
    bar.addEventListener('keydown', onBarKey, { signal });
    if (typeof ResizeObserver === 'function') {
      const own = new ResizeObserver(() => { size = undefined; });
      own.observe(bar);
      signal.addEventListener('abort', () => own.disconnect());
    }
  }

  function label() {
    bar.setAttribute('aria-label', t('trn.sel.aria'));
    for (const button of buttons) {
      const text = t(LABEL_KEY[button.dataset.act]);
      button.lastChild.textContent = text;
      button.setAttribute('aria-label', text);
      button.title = text;
    }
  }

  function hide() {
    held = '';
    if (!bar || bar.hidden) return;
    const focused = bar.contains(document.activeElement);
    bar.hidden = true;
    if (focused) scroller.focus({ preventScroll: true });
  }

  /** The selected text of the transcript, or '' for a collapsed selection, one outside the transcript or a blank one. */
  function selected() {
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount || selection.isCollapsed) return '';
    if (!rows.contains(selection.anchorNode) || !rows.contains(selection.focusNode)) return '';
    const text = textOf(selection);
    return text.trim() ? text : '';
  }

  /** True when the focus end comes before the anchor (the reader dragged upwards or backwards). */
  function backward(selection) {
    const probe = document.createRange();
    probe.setStart(selection.anchorNode, selection.anchorOffset);
    probe.setEnd(selection.focusNode, selection.focusOffset);
    return probe.collapsed;
  }

  function update() {
    scheduled = false;
    if (dragging) return;
    const text = selected();
    if (!text) {
      hide();
      return;
    }
    const selection = window.getSelection();
    const found = selection.getRangeAt(0).getClientRects();
    if (!found.length) {
      hide();
      return;
    }
    const first = found[0];
    const end = found[found.length - 1];
    if (end.bottom < bounds.top || first.top > bounds.bottom) {
      hide();
      return;
    }
    if (!bar) build();
    if (bar.hidden || !shown) label();
    shown = text;
    held = text;
    bar.hidden = false;
    // The layout size, not the drawn one: the entrance scales the bar, and a rect read mid-scale would be cached too small.
    if (!size) size = { width: bar.offsetWidth, height: bar.offsetHeight };
    const x = pointer ? pointer.x : backward(selection) ? first.left : end.right;
    const spot = place({ first, last: end, x, bar: size, bounds, gap, margin, inset });
    bar.style.transform = `translate(${Math.round(spot.left)}px, ${Math.round(spot.top)}px)`;
    bar.style.setProperty('--familiar-sel-caret-x', `${Math.round(spot.caret)}px`);
    bar.dataset.side = spot.side;
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(update);
  }

  /** The check at once; the failure when the host's answer says the clipboard refused. */
  function confirmCopy(button, ok = true) {
    clearTimeout(confirmTimer);
    markup(button.firstChild, ok ? svg('check') : glyph('copy'));
    button.dataset.state = ok ? 'ok' : 'fail';
    const done = t(ok ? 'trn.copied' : 'trn.copy.failed');
    button.setAttribute('aria-label', done);
    button.title = done;
    status.textContent = done;
    confirmTimer = setTimeout(() => {
      markup(button.firstChild, glyph('copy'));
      const text = t('trn.copy');
      button.setAttribute('aria-label', text);
      button.title = text;
      status.textContent = '';
      delete button.dataset.state;
    }, CONFIRM_MS);
  }

  function finish() {
    window.getSelection().removeAllRanges();
    hide();
  }

  function onClick(event) {
    const button = event.target.closest('button[data-act]');
    if (!button) return;
    const text = selected() || held;
    if (!text) return;
    if (button.dataset.act === 'copy') {
      copy(text, (ok) => { if (!ok) confirmCopy(button, false); });
      confirmCopy(button);
    } else if (button.dataset.act === 'quote') {
      const target = composer();
      // The selection goes first, so that nothing moves the focus or the caret after the composer took them.
      finish();
      if (target) target.insertQuote(text.trim());
    } else {
      const popup = side();
      if (popup) popup.openWith(text.trim());
      finish();
    }
  }

  function onBarKey(event) {
    const at = buttons.indexOf(document.activeElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      hide();
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      buttons[(at + (event.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length].focus();
    }
  }

  const on = (target, type, fn, options = {}) => target.addEventListener(type, fn, { ...options, signal });
  const toolbarHasFocus = () => Boolean(bar && bar.contains(document.activeElement));

  on(document, 'pointerdown', (event) => {
    if (bar && bar.contains(event.target)) return;
    dragging = event.button === 0;
    pointer = null;
    hide();
  }, { capture: true, passive: true });
  on(document, 'pointerup', (event) => {
    if (!dragging) return;
    dragging = false;
    pointer = { x: event.clientX, y: event.clientY };
    schedule();
  }, { passive: true });
  on(document, 'pointercancel', () => { dragging = false; }, { passive: true });
  on(document, 'selectionchange', () => { if (!dragging) schedule(); }, { passive: true });
  on(document, 'keyup', (event) => {
    if (event.shiftKey || event.key.startsWith('Arrow')) {
      pointer = null;
      schedule();
    }
  }, { passive: true });
  on(document, 'keydown', (event) => {
    if (!bar || bar.hidden || toolbarHasFocus()) return;
    if (event.key === 'Escape') {
      // Escape closes the bar and nothing else: the page's own Escape (stop the turn) sees it as handled.
      event.preventDefault();
      hide();
    } else if (event.key === 'Tab' && !event.shiftKey && (document.activeElement === document.body || document.activeElement === scroller)) {
      // Tab from the selection reaches the toolbar; focusing a button leaves the selection as it is.
      event.preventDefault();
      buttons[0].focus({ preventScroll: true });
    }
  }, { capture: true });
  on(scroller, 'scroll', schedule, { passive: true });
  if (typeof ResizeObserver === 'function') {
    // The floating header and dock lie over the scroller's padding: the bar keeps to the strip between them.
    const measure = () => {
      const box = scroller.getBoundingClientRect();
      const pad = getComputedStyle(scroller);
      bounds = { left: box.left, top: box.top + (parseFloat(pad.paddingTop) || 0), right: box.right, bottom: box.bottom - (parseFloat(pad.paddingBottom) || 0) };
      schedule();
    };
    const watch = new ResizeObserver(measure);
    watch.observe(scroller);
    on(window, 'familiar:layout', measure);
    signal.addEventListener('abort', () => watch.disconnect());
  }

  return { hide, dispose: () => { clearTimeout(confirmTimer); abort.abort(); }, get bar() { return bar; } };
}

module.exports = { mountSelectionBar };
