'use strict';
// Where the selection toolbar goes (no `vscode` import, no DOM: numbers in, numbers out, so it is tested without a browser). The bar sits
// next to the end of the selection the reader made: below its last line, or above its first line when the pointer ended at the start or
// there is no room below. Horizontally it is centred on where the pointer was let go (the caret end for a keyboard selection), kept
// inside the selection's own span and then inside the bounds. It never leaves `bounds` (the transcript area above the composer).
// Complexity: O(1).

/** `value` limited to `[low, high]`; when the range is empty (a bar wider than the bounds) `low` wins. */
const clamp = (value, low, high) => Math.max(low, Math.min(value, high));

/**
 * `first` and `last`: the client rects of the first and the last line of the selection `{ left, top, right, bottom }`; `x`: where the pointer
 * was let go (or the caret end); `towardStart`: the pointer ended at the start of a backward selection; `bar`: `{ width, height }`;
 * `bounds`: `{ left, top, right, bottom }`; `gap`: space between the bar and the text; `margin`: space kept from the bounds.
 * Returns `{ left, top, side }` with `side` one of `below`, `above`, `inside` (the selection fills the view: the bar sits at its bottom edge).
 */
function place({ first, last, x, towardStart = false, bar, bounds, gap, margin }) {
  const span = { left: Math.min(first.left, last.left), right: Math.max(first.right, last.right) };
  const centre = clamp(x, span.left, span.right);
  const left = clamp(centre - bar.width / 2, bounds.left + margin, bounds.right - bar.width - margin);
  const below = last.bottom + gap;
  const above = first.top - gap - bar.height;
  const fitsBelow = below + bar.height <= bounds.bottom - margin;
  const fitsAbove = above >= bounds.top + margin;
  if (towardStart && fitsAbove) return { left, top: above, side: 'above' };
  if (fitsBelow) return { left, top: below, side: 'below' };
  if (fitsAbove) return { left, top: above, side: 'above' };
  return { left, top: Math.max(bounds.top + margin, bounds.bottom - margin - bar.height), side: 'inside' };
}

module.exports = { place, clamp };
