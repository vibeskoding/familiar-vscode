'use strict';
// Patch a drawn element in place from a freshly drawn copy of the same item, so the nodes that hold the reader's selection are never replaced
// (a replaced node drops the selection and the browser repaints the row: the visible blink). Only what differs is touched: an attribute whose
// value changed, a text node whose data changed, a child that is new or gone. Event listeners are delegated on the transcript, so a kept node
// loses nothing. A code block or diagram that the page already coloured or drawn is kept when its source did not change (the new copy is
// plain until its own asynchronous pass, which skips a node that is no longer on the page).
// Complexity: O(n + m) for n nodes in the old and m in the new element; no node is created, only moved from the new copy when it is new.

const TEXT = 3;
const COMMENT = 8;

/** True when `old` is a block the page has already enhanced and whose source is the same as that of `next`: it stays as it is. */
function enhancedAndSame(old, next) {
  if (old.tagName !== 'FIGURE' || next.tagName !== 'FIGURE') return false;
  if (old.dataset.lang !== next.dataset.lang) return false;
  if (typeof old.source === 'string') return old.source === next.source;
  const a = old.querySelector('code');
  const b = next.querySelector('code');
  return Boolean(a && b && a.dataset.coloured && a.textContent === b.textContent);
}

function syncAttributes(old, next) {
  for (const { name } of Array.from(old.attributes)) if (!next.hasAttribute(name)) old.removeAttribute(name);
  for (const { name, value } of Array.from(next.attributes)) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
}

/** Make `old` equal to `next` (same tag) with the fewest changes; `next` is left empty-handed and must be dropped. */
function morph(old, next) {
  syncAttributes(old, next);
  // What Copy draws again (long-text.js) goes with the content.
  if (old.drawnFrom || next.drawnFrom) old.drawnFrom = next.drawnFrom;
  const target = Array.from(old.childNodes);
  const source = Array.from(next.childNodes);
  source.forEach((fresh, k) => {
    const current = target[k];
    if (!current) {
      old.append(fresh);
    } else if (current.nodeType === fresh.nodeType && (current.nodeType === TEXT || current.nodeType === COMMENT)) {
      if (current.data !== fresh.data) current.data = fresh.data;
    } else if (current.nodeType === 1 && fresh.nodeType === 1 && current.tagName === fresh.tagName) {
      if (!enhancedAndSame(current, fresh)) morph(current, fresh);
    } else {
      old.replaceChild(fresh, current);
    }
  });
  for (let k = source.length; k < target.length; k += 1) target[k].remove();
}

/** True when the page selection (not collapsed) touches `el`. O(1) range test. */
function holdsSelection(el) {
  const selection = window.getSelection();
  return Boolean(selection && selection.rangeCount && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(el));
}

module.exports = { morph, holdsSelection };
