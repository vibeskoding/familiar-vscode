'use strict';
// A long message as a column of parts (core/text-parts.js): the first and last parts are drawn at once, the others when they come near the view,
// each in its own small task, so a message of any length shows fast and never freezes the page. An undrawn part holds its height (estimated, then
// the last measured one), and a part drawn above the view moves the scroll position by what it gained, so the view stays. What was on screen is
// drawn at once when the message is drawn again (a reply being written). A selection or a copy that reaches over undrawn parts draws them first,
// so it holds the whole text. Complexity: O(parts) elements, O(one part) work per draw, O(parts on the page) per change of a selection.
const { splitText, splitOwn, isOwnLong, LONG_CHARS, CUT } = require('../core/text-parts');
const { h, markup } = require('./dom');

/** How far outside its scroller a part is drawn already. */
const NEAR = '800px 0px';
/** Parts drawn at once at each end. */
const EAGER = 2;
const LINE_PX = 20;
const LINE_CHARS = 80;

const estimate = (text) => (text.split('\n').length + text.length / LINE_CHARS) * LINE_PX;

/**
 * `source` as Markdown inside `box`: in one go when it is short or there is no `long`, else in parts of `long` that are drawn as they come near
 * the view of `root`. `key` names the message across redraws; `render(text)` is the closed-list Markdown renderer.
 */
function markdownInto(box, source, { long, render, key, root }) {
  // Where characters are shown as tokens (verbatim), Copy draws the block again from its source (block-copy.js).
  const copy = render.marked;
  if (!long || source.length <= LONG_CHARS) {
    if (copy) box.drawnFrom = { source, copy };
    return markup(box, render(source));
  }
  const draw = (part) => [...markup(document.createElement('div'), render(part)).childNodes];
  box.append(...long.build(source, { key, draw, root, copy }));
  return box;
}

/**
 * A person's own `text` as nodes: `draw(text)` at once, or its parts in `long` when it is long or holds much code. `key` and `root` as in `build`.
 * Every surface that draws a whole message goes through here.
 */
const ownInParts = (text, { long, key, root, draw }) => (long && isOwnLong(text) ? long.build(text, { key: `${key}:text`, draw, markdown: false, root }) : draw(text));

/** `onFill(element)` runs for each part drawn after the message is on the page. */
function createLongText({ onFill = () => {} } = {}) {
  const states = new Map();
  const meta = new WeakMap();
  const observers = new Map();

  function fill(el) {
    const part = meta.get(el);
    el.replaceChildren(...part.draw());
    // A table cut between parts is copied whole from each of its pieces.
    const tables = el.querySelectorAll('.table');
    if (tables.length && part.tail) tables[tables.length - 1].dataset.md = part.tail;
    if (tables.length && part.head) tables[0].dataset.md = part.head;
    if (part.cut) el.append(h('span', { class: 'line-cut', 'aria-hidden': 'true', text: CUT }));
    el.style.height = '';
    part.filled = true;
  }

  function fillOnPage(el, root) {
    const before = el.offsetHeight;
    const above = root && el.getBoundingClientRect().top < root.getBoundingClientRect().top;
    const item = above && el.closest('.tx-item');
    fill(el);
    onFill(el);
    // An item wholly above the view is corrected by the list itself.
    if (item && item.getBoundingClientRect().bottom > root.getBoundingClientRect().top) root.scrollTop += el.offsetHeight - before;
  }

  /** Draw every undrawn part the selection reaches over. */
  function fillSelected() {
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    for (const el of document.querySelectorAll('.long-part')) {
      const part = meta.get(el);
      if (!part || part.filled || !range.intersectsNode(el)) continue;
      fillOnPage(el, part.root);
    }
  }

  function observerOf(root) {
    let observer = observers.get(root);
    if (observer) return observer;
    observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!target.isConnected) {
          observer.unobserve(target);
          continue;
        }
        const part = meta.get(target);
        if (isIntersecting) {
          part.state.visible.add(part.n);
          if (!part.filled) fillOnPage(target, root);
        } else {
          part.state.visible.delete(part.n);
          if (part.filled && target.offsetHeight) part.state.heights.set(part.n, target.offsetHeight);
        }
      }
    }, { root, rootMargin: NEAR });
    observers.set(root, observer);
    return observer;
  }

  return {
    /** Keep selections and copies whole until `signal` aborts. The copy is taken in the capture phase, before any reader of the selection. */
    listen(signal) {
      document.addEventListener('selectionchange', fillSelected, { signal });
      document.addEventListener('copy', fillSelected, { capture: true, signal });
    },
    /**
     * The part elements of `source`. `key` names the message across redraws; `draw(text, continues)` gives the nodes of one part
     * (`continues`: the start of the line it goes on with, when that line was cut); `markdown` says whether
     * it is a reply or a person's own text; `root` is the scroller the message sits in (null: the page).
     */
    build(source, { key, draw, markdown = true, root = null, copy }) {
      let state = states.get(key);
      if (!state) states.set(key, (state = { visible: new Set(), heights: new Map() }));
      const parts = markdown ? splitText(source) : splitOwn(source);
      return parts.map((part, n) => {
        const el = h('div', { class: 'long-part', 'data-part-n': String(n) });
        if (copy) el.drawnFrom = { source: part.draw, head: part.head, tail: part.tail, copy };
        meta.set(el, { n, state, root, filled: false, draw: () => draw(part.draw, part.continues), cut: part.cut, head: part.head, tail: part.tail });
        if (n < EAGER || n >= parts.length - EAGER || state.visible.has(n)) fill(el);
        else el.style.height = `${state.heights.get(n) || estimate(part.source)}px`;
        observerOf(root).observe(el);
        return el;
      });
    },
    clear() {
      for (const observer of observers.values()) observer.disconnect();
      observers.clear();
      states.clear();
    },
  };
}

module.exports = { createLongText, markdownInto, ownInParts };
