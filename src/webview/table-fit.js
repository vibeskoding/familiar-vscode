'use strict';
// A table wider than its box gives up room in steps (the stylesheet): `snug` tightens its cells and lets names and paths break at a
// slash or hyphen, `narrow` lowers the width floor of long code, paths and links. A word is never broken to fit (owner, 2026-12-29): a table that
// still does not fit scrolls sideways in its box. Measured, not guessed from a width: it depends on the number of columns, their words and the font.
// A box that scrolls is marked: which side has more (`more-start`, `more-end`, drawn as a fade) and it takes the keyboard focus.

/** The steps, mildest first; each is added to the ones before it. */
const STEPS = ['snug', 'narrow'];
/** A Markdown table and a CSV or TSV table that wraps: the box that carries the steps, and the box inside it that would scroll. */
const WRAPPERS = 'div.table, div.data-view';
const SCROLLERS = '.table-scroll, .data-scroll.wraps';
/** The boxes that are marked; a tree of data marks itself. */
const BOXES = '.table-scroll, .data-scroll:not(.data-tree)';
/** Under this width of the message, a table that takes all the room beside its two copy buttons gets them above it (`tools-above`). */
const NARROW_PX = 360;

/** Move the copy buttons of a table above it where the room beside it would come out of its columns. A CSV table has none. */
function placeTools(wrapper, scroller, room) {
  const tools = wrapper.querySelector(':scope > .table-tools');
  if (tools && room < NARROW_PX && scroller.clientWidth + tools.offsetWidth >= room - 1) wrapper.classList.add('tools-above');
}

/** Mark the sides that have more, and let the box take focus only while it scrolls. `label` names a Markdown table's box. */
function mark(wrapper, label) {
  const box = wrapper.querySelector(BOXES);
  if (!box) return;
  const hidden = box.scrollWidth - box.clientWidth;
  const before = Math.abs(box.scrollLeft);
  wrapper.classList.toggle('more-start', hidden > 1 && before > 1);
  wrapper.classList.toggle('more-end', hidden > 1 && hidden - before > 1);
  // The fades stop short of the box's scrollbars.
  wrapper.style.setProperty('--familiar-table-bar-block', `${box.offsetHeight - box.clientHeight}px`);
  wrapper.style.setProperty('--familiar-table-bar-inline', `${box.offsetWidth - box.clientWidth}px`);
  // A virtual data table always scrolls and says so itself.
  if (box.matches('.data-scroll:not(.wraps)')) return;
  const scrolls = hidden > 1 || box.scrollHeight - box.clientHeight > 1;
  const named = box.matches('.table-scroll');
  if (scrolls) {
    box.setAttribute('tabindex', '0');
    if (named) {
      box.setAttribute('role', 'region');
      box.setAttribute('aria-label', label);
    }
  } else {
    box.removeAttribute('tabindex');
    if (named) {
      box.removeAttribute('role');
      box.removeAttribute('aria-label');
    }
  }
}

/**
 * Keep every table under `root` fitted, also the ones drawn later and those that gain rows ("Show all"). A table is measured again
 * only when the width it may use or its row count changes. Returns `dispose()`. Cost: one layout per changed table; the
 * transcript draws a window of items, so the number of tables is bounded.
 */
function watchTables(root, label) {
  const fitted = new WeakMap();
  const pending = new Set();
  let frame = 0;
  // Fitting changes sizes, which the observer refuses inside its own callback ("ResizeObserver loop"): fit in the next frame.
  const sizes = new ResizeObserver((entries) => {
    // A table that gains rows or columns changes its own size, not always its wrapper's.
    for (const { target } of entries) pending.add(target.closest(WRAPPERS) || target);
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      for (const target of pending) {
        fit(target);
        mark(target, label);
      }
      pending.clear();
    });
  });

  function fit(wrapper) {
    const scroller = wrapper.querySelector(SCROLLERS);
    const room = wrapper.parentElement && wrapper.parentElement.clientWidth;
    if (!scroller || !room) return;
    const key = `${room}:${scroller.querySelectorAll('tr:not([hidden])').length}`;
    if (fitted.get(wrapper) === key) return;
    fitted.set(wrapper, key);
    wrapper.classList.remove(...STEPS, 'tools-above');
    placeTools(wrapper, scroller, room);
    for (const step of STEPS) {
      if (scroller.scrollWidth <= scroller.clientWidth) return;
      wrapper.classList.add(step);
    }
  }

  const each = (node, run) => {
    if (node.nodeType !== 1) return;
    if (node.matches(WRAPPERS)) run(node);
    else for (const table of node.querySelectorAll(WRAPPERS)) run(table);
  };
  const tablesOf = (wrapper) => [wrapper, ...wrapper.querySelectorAll('table')];
  const watch = (wrapper) => tablesOf(wrapper).forEach((node) => sizes.observe(node));
  const unwatch = (wrapper) => tablesOf(wrapper).forEach((node) => sizes.unobserve(node));
  const added = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) each(node, watch);
      for (const node of record.removedNodes) each(node, unwatch);
    }
  });
  added.observe(root, { childList: true, subtree: true });
  each(root, watch);
  const scrolled = ({ target }) => {
    const wrapper = target.nodeType === 1 && target.matches(BOXES) && target.closest(WRAPPERS);
    if (wrapper) mark(wrapper, label);
  };
  root.addEventListener('scroll', scrolled, { capture: true, passive: true });
  return () => {
    added.disconnect();
    root.removeEventListener('scroll', scrolled, { capture: true });
    sizes.disconnect();
    cancelAnimationFrame(frame);
  };
}

module.exports = { watchTables };
