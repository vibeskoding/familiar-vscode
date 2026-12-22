'use strict';
// The buttons of a code block's header and its fold, for every surface that draws Markdown: Wrap (soft wrap, on by default), Open in Editor (an
// untitled document; nothing is run or written) and Show more. A textual block (a code block, or a drawn format showing its source) taller than
// CODE_LINES drawn lines is folded by the stylesheet; this file measures which blocks are that tall, again when their width or content changes.
// What the reader chose is kept by the block's key, so a redrawn row shows it again. The header of an opened long block sticks under the pinned
// prompt. Copy stays with each surface's own action. O(1) per click; O(changed nodes) per change, O(lines) per measured block.
const { CODE_LINES } = require('./renderers/code');

const FOLDING = 'figure.code, figure.rnd';

/** Show "Show more" on `figure` when its text is taller than the fold. Writes only what changed, so the page's watchers settle. */
function fit(figure) {
  const code = figure.querySelector('pre > code');
  const more = figure.querySelector(':scope > [data-code="more"]');
  if (!code || !more || !code.getClientRects().length) return;
  const range = document.createRange();
  range.selectNodeContents(code);
  const long = range.getBoundingClientRect().height > CODE_LINES * parseFloat(getComputedStyle(code).lineHeight) + 1;
  if (more.hidden === long) more.hidden = !long;
  if (figure.hasAttribute('data-long') !== long) figure.toggleAttribute('data-long', long);
}

/** Measure every foldable block that appears, changes or is resized under `root`, until `signal` aborts. */
function watchFolds(root, signal) {
  const due = new Set();
  const measure = (figure) => {
    if (!due.size) requestAnimationFrame(() => {
      for (const each of due) if (each.isConnected) fit(each);
      due.clear();
    });
    due.add(figure);
  };
  const sizes = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      if (target.isConnected) measure(target.parentElement);
      else sizes.unobserve(target);
    }
  });
  const take = (figure) => {
    const body = figure.querySelector(':scope > pre');
    if (body) sizes.observe(body);
    measure(figure);
  };
  const changes = new MutationObserver((records) => {
    for (const { target, addedNodes } of records) {
      const owner = (target.nodeType === 1 ? target : target.parentElement).closest(FOLDING);
      if (owner) take(owner);
      for (const node of addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches(FOLDING)) take(node);
        for (const figure of node.querySelectorAll(FOLDING)) take(figure);
      }
    }
  });
  changes.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'data-long'] });
  for (const figure of root.querySelectorAll(FOLDING)) take(figure);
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
    figure.querySelector('[data-code="wrap"]').setAttribute('aria-pressed', String(on));
  }

  function setOpen(figure, on) {
    const more = figure.querySelector('[data-code="more"]');
    if (!more) return;
    figure.classList.toggle('open', on);
    more.setAttribute('aria-expanded', String(on));
    more.textContent = t(on ? 'code.less' : 'code.more');
  }

  function act(button) {
    const figure = button.closest(FOLDING);
    const state = { wrap: figure.classList.contains('wrap'), open: figure.classList.contains('open') };
    if (button.dataset.code === 'open') {
      const language = figure.dataset.lang;
      post('code.open', { text: figure.querySelector('code').textContent, ...(language ? { language } : {}) });
      return;
    }
    if (button.dataset.code === 'wrap') setWrap(figure, (state.wrap = !state.wrap));
    else setOpen(figure, (state.open = !state.open));
    fit(figure);
    if (figure.dataset.key) chosen.set(figure.dataset.key, state);
  }

  return {
    /** Give the drawn block `figure` its key and put back what the reader chose for it. */
    restore(figure, key) {
      figure.dataset.key = key;
      const state = chosen.get(key);
      if (!state) return;
      setWrap(figure, state.wrap);
      setOpen(figure, state.open);
    },
    listen(signal) {
      document.addEventListener('click', (event) => {
        const button = event.target.closest && event.target.closest('button[data-code]');
        if (button) act(button);
      }, { signal });
      watchFolds(document.body, signal);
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
