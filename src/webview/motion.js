'use strict';
// Which parts of a freshly drawn transcript item animate. The list draws an item again from scratch when it changes (a group opens, a
// tool body opens), so a CSS transition has no old element to start from; instead the toggle leaves a hint (`fx`) and, right after the item is
// drawn, `play` puts a one-shot class on the chevron and on the new body. The classes only select animations written in media/panel/motion.css
// (durations are tokens there, and zero under reduced motion). Nothing here changes layout, so the list's height measuring is not disturbed.
// A closing body is gone before it could fade; the chevron still turns, and that is the only motion of a close.
// O(1) per call.
const CHEV_OPEN = 'mo-chev-open';
const CHEV_CLOSE = 'mo-chev-close';
const EXPAND = 'mo-expand';

/** The chevron and the body that `fx` toggled inside the drawn item `el`; either may be missing. */
function targets(el, fx) {
  if (fx.kind === 'group') return { chev: el.querySelector('.group-head .group-chev'), body: el.querySelector('.group-rows') };
  const line = el.querySelector(`.row-line[data-row="${Number(fx.row)}"]`);
  return { chev: line ? line.querySelector('.chev .glyph') : null, body: line ? line.nextElementSibling : null };
}

/**
 * Mark the toggled chevron and, when the toggle opened, the new body. `fx` is `{ kind: 'group' | 'row', open, row? }`.
 * Returns the number of elements marked (0 when the item has none of the parts, for example when it scrolled away).
 */
function play(el, fx) {
  if (!el || !fx || (fx.kind !== 'group' && fx.kind !== 'row')) return 0;
  const { chev, body } = targets(el, fx);
  let marked = 0;
  if (chev) {
    chev.classList.add(fx.open ? CHEV_OPEN : CHEV_CLOSE);
    marked += 1;
  }
  if (body && fx.open) {
    body.classList.add(EXPAND);
    marked += 1;
  }
  return marked;
}

module.exports = { play, CHEV_OPEN, CHEV_CLOSE, EXPAND };
