'use strict';
// Where the selection toolbar goes (no `vscode` import, no DOM: numbers in, numbers out, so it is tested without a browser). The bar floats
// above the first line of the selection, so it covers neither the selection nor the line the reader goes on to; when there is no room above
// it goes below the last line, and when the selection fills the view it sits at the bottom edge of the area. Horizontally it is centred on
// where the pointer was let go (the caret end for a keyboard selection), held to the line it points at and then to the bounds; `caret` is
// where its pointer meets the bar, measured from the bar's left edge and kept `inset` from both ends (clear of the rounded corners).
// It never leaves `bounds` (the transcript area above the composer). Complexity: O(1).

/** `value` limited to `[low, high]`; when the range is empty (a bar wider than the bounds) `low` wins. */
const clamp = (value, low, high) => Math.max(low, Math.min(value, high));

/**
 * `first` and `last`: the client rects of the first and the last line of the selection `{ left, top, right, bottom }`; `x`: where the pointer
 * was let go (or the caret end); `bar`: `{ width, height }`; `bounds`: `{ left, top, right, bottom }`; `gap`: space between the bar and the text;
 * `margin`: space kept from the bounds; `inset`: the closest the caret comes to either end of the bar.
 * Returns `{ left, top, side, caret }` with `side` one of `above`, `below`, `inside` (the selection fills the view: the bar sits at the bottom
 * edge of the area and points at nothing).
 */
function place({ first, last, x, bar, bounds, gap, margin, inset = 0 }) {
  const above = first.top - gap - bar.height;
  const below = last.bottom + gap;
  let spot;
  if (above >= bounds.top + margin) spot = { side: 'above', top: above, line: first };
  else if (below + bar.height <= bounds.bottom - margin) spot = { side: 'below', top: below, line: last };
  else {
    const span = { left: Math.min(first.left, last.left), right: Math.max(first.right, last.right) };
    spot = { side: 'inside', top: Math.max(bounds.top + margin, bounds.bottom - margin - bar.height), line: span };
  }
  const point = clamp(x, spot.line.left, spot.line.right);
  const left = clamp(point - bar.width / 2, bounds.left + margin, bounds.right - bar.width - margin);
  return { left, top: spot.top, side: spot.side, caret: clamp(point - left, inset, bar.width - inset) };
}

module.exports = { place, clamp };
