'use strict';
// The buttons of a code block's and a document card's header, for every surface that draws Markdown: Wrap (soft wrap, on by default), Open in
// Editor (an untitled document; nothing is run or written) and, on a card, the switch between preview and source. Wrap is also the button of the
// source view of a drawn format (renderers/shell.js). Every line of a block is shown; the header of a tall block sticks flush at the top of the
// list, and the pinned prompt steps aside while one is there. What the reader chose is kept by the block's key, so a redrawn row shows it again.
// Copy is block-copy.js. O(1) per click, per resize and per block entering or leaving the top of the list; O(changed nodes) per change; O(tall
// blocks drawn) when the list or the pinned prompt changes size.
const { SIZES } = require('../core/panel-tokens');
const { writtenText } = require('./renderers/code');

const BLOCKS = 'figure.code, figure.rnd, figure.doc';
/** The blocks whose header can stick. */
const HEADED = 'figure.code, figure.doc';
/** A block whose text is taller than this many lines keeps its header in view while it scrolls; a shorter one never moves it over its own code. */
const STICKY_LINES = 10;
const TALL_PX = STICKY_LINES * parseInt(SIZES['tx-code-line'], 10);
/** The Wrap button of a block itself, not of a code block inside its preview. */
const OWN_WRAP = ':scope > .code-head [data-code="wrap"], :scope > .rnd-actions [data-code="wrap"]';

/** Mark every headed block that appears under `root`, or grows or shrinks, as tall or not, until `signal` aborts; `onTall(figure, tall)` hears each
 * mark (false for a block that left the page). */
function watchTall(root, signal, onTall) {
  const sizes = new ResizeObserver((entries) => {
    for (const { target, contentRect } of entries) {
      const tall = target.isConnected && contentRect.height > TALL_PX;
      if (!target.isConnected) sizes.unobserve(target);
      else target.toggleAttribute('data-tall', tall);
      onTall(target, tall);
    }
  });
  const changes = new MutationObserver((records) => {
    for (const { addedNodes } of records) {
      for (const node of addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches(HEADED)) sizes.observe(node);
        for (const figure of node.querySelectorAll(HEADED)) sizes.observe(figure);
      }
    }
  });
  changes.observe(root, { childList: true, subtree: true });
  for (const figure of root.querySelectorAll(HEADED)) sizes.observe(figure);
  signal.addEventListener('abort', () => {
    changes.disconnect();
    sizes.disconnect();
  }, { once: true });
}

/**
 * Mark `scroller` with `data-stuck` while a tall block of the list crosses the band at the top of the list that the pinned prompt floats over (one
 * pixel when no prompt is pinned): its header is stuck there, or passes under the prompt on its way. The stylesheet then steps the prompt aside, so
 * it never covers the header's buttons, and brings it back once the block has gone. Returns `track(figure, tall)` for watchTall.
 * `header` (the panel header, optional) gets `data-covered` while the pinned prompt shows or a header is stuck: it then drops its fade. The page
 * sets this state itself because a `:has()` on the panel for it made every row the list adds restyle the whole panel. O(1) per change.
 */
function watchStuck(scroller, pinned, signal, header) {
  const tall = new Set();
  const crossing = new Set();
  let band;

  const cover = () => {
    if (header) header.toggleAttribute('data-covered', !pinned.hidden || scroller.hasAttribute('data-stuck'));
  };
  const setStuck = (on) => {
    scroller.toggleAttribute('data-stuck', on);
    cover();
  };

  const update = (entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting && target.isConnected) crossing.add(target);
      else crossing.delete(target);
    }
    setStuck(crossing.size > 0);
  };

  /** A new band for the current size of the list and of the pinned prompt: the observer's root margin is fixed, so it is rebuilt. */
  const measure = () => {
    if (band) band.disconnect();
    crossing.clear();
    const top = parseFloat(getComputedStyle(scroller).paddingTop) || 0;
    const wrap = pinned.firstElementChild;
    const height = Math.max(1, pinned.hidden || !wrap ? 0 : wrap.offsetHeight);
    const below = Math.max(0, scroller.clientHeight - top - height);
    band = new IntersectionObserver(update, { root: scroller, rootMargin: `${-top}px 0px ${-below}px 0px` });
    for (const figure of tall) band.observe(figure);
    if (!tall.size) setStuck(false);
    else cover();
  };

  const sizes = new ResizeObserver(measure);
  const observeSizes = () => {
    sizes.disconnect();
    sizes.observe(scroller);
    if (pinned.firstElementChild) sizes.observe(pinned.firstElementChild);
  };
  const swapped = new MutationObserver(() => {
    observeSizes();
    measure();
  });
  observeSizes();
  swapped.observe(pinned, { childList: true, attributes: true, attributeFilter: ['hidden'] });
  measure();
  signal.addEventListener('abort', () => {
    band.disconnect();
    sizes.disconnect();
    swapped.disconnect();
    scroller.removeAttribute('data-stuck');
    if (header) header.removeAttribute('data-covered');
  }, { once: true });

  return (figure, isTall) => {
    if (isTall && !tall.has(figure) && scroller.contains(figure)) {
      tall.add(figure);
      band.observe(figure);
    } else if (!isTall && tall.delete(figure)) {
      band.unobserve(figure);
      update([{ target: figure, isIntersecting: false }]);
    }
  };
}

/**
 * `post(type, body)` is the host channel, `t(key)` the copy lookup, `pinned` and `scroller` the list's pinned prompt and scroll area (a page without a
 * list has none), `header` the panel header that drops its fade while either covers the top of the list.
 */
function createCodeBlocks({ post, t, pinned, scroller, header }) {
  const chosen = new Map();

  function setWrap(figure, on) {
    figure.classList.toggle('wrap', on);
    figure.querySelector(OWN_WRAP).setAttribute('aria-pressed', String(on));
  }

  /** Show the preview or the source of a document card; the switch names the other one. */
  function setView(figure, view) {
    figure.dataset.view = view;
    figure.querySelector(':scope > .code-head [data-code="view"]').textContent = t(view === 'source' ? 'render.showPreview' : 'render.showSource');
  }

  const choose = (figure, choice) => {
    if (figure.dataset.key) chosen.set(figure.dataset.key, { ...chosen.get(figure.dataset.key), ...choice });
  };

  function act(button) {
    const figure = button.closest(BLOCKS);
    if (button.dataset.code === 'open') {
      const language = figure.dataset.lang;
      // A drawn format's source view shows control characters as tokens; the block keeps its source as written.
      const text = figure.source !== undefined ? figure.source : writtenText(figure.querySelector('code'));
      post('code.open', { text, ...(language ? { language } : {}) });
      return;
    }
    if (button.dataset.code === 'view') {
      const view = figure.dataset.view === 'source' ? 'preview' : 'source';
      setView(figure, view);
      choose(figure, { view });
      return;
    }
    const wrap = !figure.classList.contains('wrap');
    setWrap(figure, wrap);
    choose(figure, { wrap });
  }

  return {
    /** Give the drawn block `figure` its key and put back what the reader chose for it. */
    restore(figure, key) {
      figure.dataset.key = key;
      const { wrap, view } = chosen.get(key) || {};
      if (wrap !== undefined) setWrap(figure, wrap);
      if (view !== undefined) setView(figure, view);
    },
    listen(signal) {
      document.addEventListener('click', (event) => {
        const button = event.target.closest && event.target.closest('button[data-code]');
        if (button) act(button);
      }, { signal });
      const track = pinned ? watchStuck(scroller, pinned, signal, header) : () => {};
      watchTall(document.body, signal, track);
    },
  };
}

module.exports = { createCodeBlocks };
