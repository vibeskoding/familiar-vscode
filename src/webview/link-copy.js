'use strict';
// Copy link: a small floating button at the end of a web address or a found path while the pointer or the focus is on it. A click, Enter or
// Space copies the real target (src/core/link-copy.js) and shows the check of every Copy button (copy-feedback.js); it never opens anything.
// The keyboard reaches it with Tab from the link (Tab again goes on past the link, Shift+Tab and Esc go back), and Ctrl or Cmd+C on a focused
// link with nothing selected copies the target as well. The link also carries `data-vscode-context`, so the webview's own context menu adds
// Copy Link, Copy Path and Copy Relative Path (package.json `webview/context`) next to its Cut, Copy and Paste.
// One button, made on first use and reused; one listener per event type on the document. O(rects of one link) per show.
const { h, markup } = require('./dom');
const { svg } = require('../core/panel-icons');
const { copyTargets } = require('../core/link-copy');

const TARGETS = 'a[data-url], .fpath[data-linked]';
/** The pointer rests this long on a link before the button shows, and may leave both for this long before it goes. */
const SHOW_MS = 250;
const HIDE_MS = 300;
/** The context menu's sections (package.json `webviewSection`). */
const SECTION = Object.freeze({ url: 'familiarLinkUrl', file: 'familiarLinkFile' });
const LABEL_KEY = Object.freeze({ url: 'link.copy.url', file: 'link.copy.path' });
/** Floating layers a link may sit in: the button goes into the same one, or it would be drawn under it. */
const LAYER = 'dialog, [popover]';

/**
 * `t(key)` the copy lookup, `copier` the page's copy-feedback handle, `root` where the button lives, `where()` the session folder and home the
 * paths are joined to. Returns `{ listen(signal) }`.
 */
function createLinkCopy({ t, copier, root, where = () => ({}) }) {
  let button;
  let anchor;
  let showTimer;
  let hideTimer;

  const targetsOf = (el) => (el.matches('a[data-url]')
    ? copyTargets({ url: el.dataset.url })
    : copyTargets({ path: el.dataset.path, line: el.dataset.line, col: el.dataset.col }, where()));
  const shown = () => Boolean(button && !button.hidden);
  const busy = () => Boolean(button && button.dataset.state);

  /** The context menu reads what the link carries when it opens. */
  function mark(el) {
    const found = targetsOf(el);
    if (!found) return;
    el.dataset.vscodeContext = JSON.stringify({ webviewSection: SECTION[found.kind], familiarCopy: found.full, familiarCopyRelative: found.relative });
  }

  function build() {
    button = h('button', { type: 'button', class: 'icon-button lnc', 'data-act': 'link-copy', hidden: true });
    markup(button, svg('copy'));
    button.addEventListener('pointerdown', (event) => event.preventDefault());
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      copy();
    });
    button.addEventListener('keydown', onButtonKey);
  }

  /** Beside the end of the link's last line, or above that end when the window has no room on the right. */
  function place(el) {
    const rects = el.getClientRects();
    const last = rects[rects.length - 1];
    if (!last) return false;
    const size = button.offsetWidth;
    const fits = last.right + size <= document.documentElement.clientWidth;
    const left = fits ? last.right : Math.max(0, last.right - size);
    const top = fits ? last.top + (last.height - size) / 2 : Math.max(0, last.top - size);
    button.style.setProperty('--familiar-lnc-x', `${left}px`);
    button.style.setProperty('--familiar-lnc-y', `${top}px`);
    return true;
  }

  function show(el) {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    const found = targetsOf(el);
    if (!found) return;
    if (!button) build();
    const layer = el.closest(LAYER) || root;
    if (button.parentElement !== layer) layer.append(button);
    anchor = el;
    if (!busy()) {
      const label = t(LABEL_KEY[found.kind]);
      button.setAttribute('aria-label', label);
      button.title = `${label}\n${found.full}`;
    }
    button.hidden = false;
    if (!place(el)) hide(true);
  }

  /** Hide now, or (`force` false) once the copy feedback has run and the focus is not on the button. */
  function hide(force = false) {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    if (!shown()) return;
    if (!force && (busy() || document.activeElement === button)) {
      hideTimer = setTimeout(() => hide(), HIDE_MS);
      return;
    }
    button.hidden = true;
    anchor = undefined;
  }

  function copy() {
    const found = anchor && anchor.isConnected && targetsOf(anchor);
    if (found) copier.plain(button, found.full);
  }

  function onButtonKey(event) {
    if (!anchor || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape' || (event.key === 'Tab' && event.shiftKey)) {
      event.preventDefault();
      anchor.focus();
    } else if (event.key === 'Tab') {
      // Back to the link without preventing the Tab: the browser then moves on from the link, so the button is one extra stop, not a trap.
      const from = anchor;
      hide(true);
      from.focus();
    }
  }

  const linkOf = (node) => (node && node.closest ? node.closest(TARGETS) : null);
  const onButton = (node) => Boolean(button && node && button.contains(node));

  function onOver(event) {
    if (onButton(event.target)) {
      clearTimeout(hideTimer);
      return;
    }
    const el = linkOf(event.target);
    if (el) {
      mark(el);
      clearTimeout(hideTimer);
      if (shown() && el === anchor) return;
      clearTimeout(showTimer);
      // Already showing for another link: it moves at once, as a tooltip does.
      if (shown()) show(el);
      else showTimer = setTimeout(() => show(el), SHOW_MS);
      return;
    }
    clearTimeout(showTimer);
    if (shown() && document.activeElement !== anchor) hideTimer = setTimeout(() => hide(), HIDE_MS);
  }

  function onFocus(event) {
    if (onButton(event.target)) return;
    const el = event.target.matches && event.target.matches(TARGETS) ? event.target : null;
    if (el) {
      mark(el);
      show(el);
    } else if (shown()) {
      hide();
    }
  }

  function onKey(event) {
    if (event.key !== 'Tab' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!shown() || event.target !== anchor) return;
    event.preventDefault();
    button.focus();
  }

  /** Ctrl or Cmd+C with the focus on a link (or its button) and nothing selected: the target, with the check on the button. */
  function onCopy(event) {
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.toString()) return;
    const focused = document.activeElement;
    const el = onButton(focused) ? anchor : focused && focused.matches && focused.matches(TARGETS) ? focused : null;
    const found = el && targetsOf(el);
    if (!found || !event.clipboardData) return;
    event.clipboardData.setData('text/plain', found.full);
    event.preventDefault();
    show(el);
    copier.show(button, true);
  }

  function onScroll() {
    if (!shown()) return;
    if (anchor && anchor.isConnected && (document.activeElement === anchor || document.activeElement === button)) place(anchor);
    else hide(true);
  }

  return {
    listen(signal) {
      document.addEventListener('mouseover', onOver, { signal });
      document.addEventListener('mouseout', (event) => { if (!event.relatedTarget) onOver({ target: null }); }, { signal });
      document.addEventListener('focusin', onFocus, { signal });
      document.addEventListener('keydown', onKey, { signal });
      document.addEventListener('copy', onCopy, { signal });
      document.addEventListener('contextmenu', (event) => { const el = linkOf(event.target); if (el) mark(el); }, { capture: true, signal });
      document.addEventListener('scroll', onScroll, { capture: true, passive: true, signal });
      window.addEventListener('resize', () => hide(true), { signal });
      signal.addEventListener('abort', () => {
        clearTimeout(showTimer);
        clearTimeout(hideTimer);
        if (button) button.remove();
      }, { once: true });
    },
  };
}

module.exports = { createLinkCopy, TARGETS };
