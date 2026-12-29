'use strict';
// A table wider than its box gives up room in steps (the stylesheet): `snug` tightens its cells and lets names and paths break at a
// slash or hyphen, `narrow` lowers the width floor of long code, paths and links. A word is never broken to fit (owner, 2026-12-29): a table that
// still does not fit scrolls sideways in its box. Measured, not guessed from a width: it depends on the number of columns, their words and the font.

/** The steps, mildest first; each is added to the ones before it. */
const STEPS = ['snug', 'narrow'];
/** A Markdown table and a CSV or TSV table that wraps: the box that carries the steps, and the box inside it that would scroll. */
const WRAPPERS = 'div.table, div.data-view';
const SCROLLERS = '.table-scroll, .data-scroll.wraps';
/** Under this width of the message, a table that takes all the room beside its two copy buttons gets them above it (`tools-above`). */
const NARROW_PX = 360;

/** Move the copy buttons of a table above it where the room beside it would come out of its columns. A CSV table has none. */
function placeTools(wrapper, scroller, room) {
  const tools = wrapper.querySelector(':scope > .table-tools');
  if (tools && room < NARROW_PX && scroller.clientWidth + tools.offsetWidth >= room - 1) wrapper.classList.add('tools-above');
}

/**
 * Keep every table under `root` fitted, also the ones drawn later and those that gain rows ("Show all"). A table is measured again
 * only when the width it may use or its row count changes. Returns `dispose()`. Cost: one layout per changed table; the
 * transcript draws a window of items, so the number of tables is bounded.
 */
function watchTables(root) {
  const fitted = new WeakMap();
  const pending = new Set();
  let frame = 0;
  // Fitting changes sizes, which the observer refuses inside its own callback ("ResizeObserver loop"): fit in the next frame.
  const sizes = new ResizeObserver((entries) => {
    for (const { target } of entries) pending.add(target);
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      for (const target of pending) fit(target);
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
  const added = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) each(node, (table) => sizes.observe(table));
      for (const node of record.removedNodes) each(node, (table) => sizes.unobserve(table));
    }
  });
  added.observe(root, { childList: true, subtree: true });
  each(root, (table) => sizes.observe(table));
  return () => {
    added.disconnect();
    sizes.disconnect();
    cancelAnimationFrame(frame);
  };
}

module.exports = { watchTables };
