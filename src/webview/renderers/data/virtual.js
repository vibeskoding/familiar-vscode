'use strict';
// Only the rows of a long list that the box shows are in the page: the rest is room above and below them. Every row has one height
// (measured from the first one drawn). Past the height a browser can lay out, the scroll position is read as a fraction of the list,
// so no row is ever out of reach.

/** Rows drawn beyond each edge of the box. */
const OVERSCAN = 8;
/** Assumed until a row is measured. */
const ROW_HEIGHT = 22;
/** The tallest the list is laid out as (browsers stop near 33 million pixels). */
const MAX_PIXELS = 1.6e7;

/** `{ first, last, top, bottom }`: the rows [first, last) to draw for a scroll position, and the room above and below them. Pure, O(1). */
function windowOf({ scrollTop, view, rowHeight, count, overscan = OVERSCAN, maxPixels = MAX_PIXELS }) {
  const shown = Math.ceil(view / rowHeight) + 1;
  const full = count * rowHeight;
  if (full <= maxPixels) {
    const first = Math.max(0, Math.min(count, Math.floor(scrollTop / rowHeight)) - overscan);
    const last = Math.min(count, first + shown + overscan * 2);
    return { first, last, top: first * rowHeight, bottom: (count - last) * rowHeight };
  }
  const fraction = Math.min(1, scrollTop / Math.max(1, maxPixels - view));
  const first = Math.max(0, Math.round(fraction * (count - shown)) - overscan);
  const last = Math.min(count, first + shown + overscan * 2);
  const top = Math.max(0, Math.min(scrollTop - overscan * rowHeight, maxPixels - (last - first) * rowHeight));
  return { first, last, top, bottom: Math.max(0, maxPixels - top - (last - first) * rowHeight) };
}

/**
 * Keep `scroller` drawn: `count()` rows, `draw({ first, last, top, bottom })` puts them in (each row marked `data-row`). Returns
 * `{ refresh(), reveal(index) }`. O(rows on screen) for each draw.
 */
function mountVirtualRows({ scroller, count, draw, resized = () => {} }) {
  let rowHeight = ROW_HEIGHT;
  let measured = false;
  let frame = 0;
  const refresh = () => {
    const view = scroller.clientHeight || ROW_HEIGHT * (OVERSCAN * 2);
    draw(windowOf({ scrollTop: scroller.scrollTop, view, rowHeight, count: count() }));
    const row = !measured && scroller.querySelector('[data-row]');
    if (row && row.offsetHeight) {
      measured = true;
      rowHeight = row.offsetHeight;
      refresh();
      resized();
    }
  };
  const later = () => {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; refresh(); });
  };
  const reveal = (index) => {
    const top = index * rowHeight;
    if (top < scroller.scrollTop) scroller.scrollTop = top;
    else if (top + rowHeight > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = top + rowHeight - scroller.clientHeight;
    refresh();
  };
  scroller.addEventListener('scroll', later, { passive: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(later).observe(scroller);
  refresh();
  return { refresh, reveal };
}

module.exports = { windowOf, mountVirtualRows, OVERSCAN, MAX_PIXELS };
