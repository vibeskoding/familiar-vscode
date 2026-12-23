'use strict';
// The buttons of a code block's header, for every surface that draws Markdown: Wrap (soft wrap, on by default) and Open in Editor (an untitled
// document; nothing is run or written). Wrap is also the button of the source view of a drawn format (renderers/shell.js). Every line of a block
// is shown; the header of a tall block sticks under the pinned prompt. What the reader chose is kept by the block's key, so a redrawn row shows it
// again. Copy stays with each surface's own action. O(1) per click and per resize; O(changed nodes) per change.
const { SIZES } = require('../core/panel-tokens');

const BLOCKS = 'figure.code, figure.rnd';
/** A block whose text is taller than this many lines keeps its header in view while it scrolls; a shorter one never moves it over its own code. */
const STICKY_LINES = 10;
const TALL_PX = STICKY_LINES * parseInt(SIZES['tx-fence-line'], 10);
/** The Wrap button of a block itself, not of a code block inside its preview. */
const OWN_WRAP = ':scope > .code-head [data-code="wrap"], :scope > .rnd-actions [data-code="wrap"]';

/** Mark every code block that appears under `root`, or grows or shrinks, as tall or not, until `signal` aborts. */
function watchTall(root, signal) {
  const sizes = new ResizeObserver((entries) => {
    for (const { target, contentRect } of entries) {
      if (!target.isConnected) sizes.unobserve(target);
      else target.parentElement.toggleAttribute('data-tall', contentRect.height > TALL_PX);
    }
  });
  const take = (figure) => {
    const body = figure.querySelector(':scope > .code-body');
    if (body) sizes.observe(body);
  };
  const changes = new MutationObserver((records) => {
    for (const { addedNodes } of records) {
      for (const node of addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches('figure.code')) take(node);
        for (const figure of node.querySelectorAll('figure.code')) take(figure);
      }
    }
  });
  changes.observe(root, { childList: true, subtree: true });
  for (const figure of root.querySelectorAll('figure.code')) take(figure);
  signal.addEventListener('abort', () => {
    changes.disconnect();
    sizes.disconnect();
  }, { once: true });
}

/** `post(type, body)` is the host channel, `t(key)` the copy lookup, `pinned` and `scroller` the list's pinned prompt and scroll area (a page without a list has none). */
function createCodeBlocks({ post, t, pinned, scroller }) {
  const chosen = new Map();

  function setWrap(figure, on) {
    figure.classList.toggle('wrap', on);
    figure.querySelector(OWN_WRAP).setAttribute('aria-pressed', String(on));
  }

  function act(button) {
    const figure = button.closest(BLOCKS);
    if (button.dataset.code === 'open') {
      const language = figure.dataset.lang;
      post('code.open', { text: figure.querySelector('code').textContent, ...(language ? { language } : {}) });
      return;
    }
    const wrap = !figure.classList.contains('wrap');
    setWrap(figure, wrap);
    if (figure.dataset.key) chosen.set(figure.dataset.key, wrap);
  }

  return {
    /** Give the drawn block `figure` its key and put back what the reader chose for it. */
    restore(figure, key) {
      figure.dataset.key = key;
      if (chosen.has(key)) setWrap(figure, chosen.get(key));
    },
    listen(signal) {
      document.addEventListener('click', (event) => {
        const button = event.target.closest && event.target.closest('button[data-code]');
        if (button) act(button);
      }, { signal });
      watchTall(document.body, signal);
      if (!pinned) return;
      // The pinned prompt floats over the top of the list: a stuck header sits under it, not behind it.
      const watcher = new ResizeObserver(() => scroller.style.setProperty('--familiar-pinned-h', `${pinned.hidden || !pinned.firstElementChild ? 0 : pinned.firstElementChild.offsetHeight}px`));
      watcher.observe(pinned);
      const swapped = new MutationObserver(() => {
        watcher.disconnect();
        watcher.observe(pinned);
        if (pinned.firstElementChild) watcher.observe(pinned.firstElementChild);
      });
      swapped.observe(pinned, { childList: true, attributes: true, attributeFilter: ['hidden'] });
      signal.addEventListener('abort', () => {
        watcher.disconnect();
        swapped.disconnect();
      }, { once: true });
    },
  };
}

module.exports = { createCodeBlocks };
