'use strict';
// A plain click on empty space puts the focus back in the message box, the caret where it was. "Empty" is what has no trigger: not a control,
// card, popup, scrollbar or text glyph, with no modifier, drag, selection or open popover. What the click landed on is judged at the press,
// before a popover closes itself or a handler redraws the target. One listener per event; O(open popups + characters around the point).
const INTERACTIVE = 'a, button, input, select, textarea, label, summary, video, audio, iframe, [contenteditable], [tabindex], [data-act], [role="button"], [role="option"], [role="menuitem"], [role="separator"], .crd-card, .dgs-card';
const POPUPS = '[role="dialog"], [role="menu"], [role="listbox"]';
const PLAIN_CURSORS = new Set(['auto', 'default', 'text']);
const DRAG_SLOP = 4;

const popupOpen = () => [...document.querySelectorAll(POPUPS)].some((node) => !node.closest('#pane') && node.checkVisibility({ checkVisibilityCSS: true }));

const hasSelection = () => {
  const selection = window.getSelection();
  return Boolean(selection && !selection.isCollapsed);
};

const onScrollbar = (node, x, y) => {
  const box = node.getBoundingClientRect();
  return (node.offsetWidth > node.clientWidth && x - box.left - node.clientLeft >= node.clientWidth)
    || (node.offsetHeight > node.clientHeight && y - box.top - node.clientTop >= node.clientHeight);
};

/** True when a character is drawn under the point: the caret position names the nearest one, its box says whether the point is on it. */
function onGlyph(x, y) {
  const caret = document.caretRangeFromPoint(x, y);
  const node = caret && caret.startContainer;
  if (!node || node.nodeType !== Node.TEXT_NODE) return false;
  const range = document.createRange();
  return [caret.startOffset - 1, caret.startOffset].some((at) => {
    if (at < 0 || at >= node.length) return false;
    range.setStart(node, at);
    range.setEnd(node, at + 1);
    return [...range.getClientRects()].some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
  });
}

/** `scrollerId` names the one focusable region that is background: the transcript's scroller. */
function isEmptySpace(target, x, y, scrollerId) {
  if (!(target instanceof Element)) return false;
  const control = target.closest(INTERACTIVE);
  if (control && control.id !== scrollerId) return false;
  return PLAIN_CURSORS.has(getComputedStyle(target).cursor) && !onScrollbar(target, x, y) && !onGlyph(x, y);
}

const isPlain = (event) => event.button === 0 && !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey);

function mountClickFocus({ composerId, scrollerId, signal }) {
  let press;
  // On the window, so it runs before the document listeners that close a popover on this very press: the popover is still open when judged.
  window.addEventListener('pointerdown', (event) => {
    const eligible = isPlain(event) && !hasSelection() && !popupOpen() && isEmptySpace(event.target, event.clientX, event.clientY, scrollerId);
    press = eligible ? { x: event.clientX, y: event.clientY } : undefined;
  }, { capture: true, signal });
  document.addEventListener('click', (event) => {
    const from = press;
    press = undefined;
    if (!from || event.defaultPrevented || event.detail !== 1 || !isPlain(event) || hasSelection()) return;
    if (Math.hypot(event.clientX - from.x, event.clientY - from.y) >= DRAG_SLOP) return;
    const box = document.getElementById(composerId);
    if (box) box.focus({ preventScroll: true });
  }, { signal });
}

module.exports = { mountClickFocus };
