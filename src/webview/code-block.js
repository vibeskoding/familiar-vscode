'use strict';
// The buttons of a code block's header, for every surface that draws Markdown: Wrap (soft wrap), Open in Editor (an untitled document; nothing
// is run or written) and Show more on a long block. What the reader chose is kept by the block's key, so a redrawn row shows it again. The header
// sticks under the pinned prompt while a long block scrolls. Copy stays with each surface's own action. O(1) per click.

/** `post(type, body)` is the host channel, `t(key)` the copy lookup, `pinned` and `scroller` the list's pinned prompt and scroll area. */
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
    const figure = button.closest('figure.code');
    const state = { wrap: figure.classList.contains('wrap'), open: figure.classList.contains('open') };
    if (button.dataset.code === 'open') {
      const language = figure.dataset.lang;
      post('code.open', { text: figure.querySelector('code').textContent, ...(language ? { language } : {}) });
      return;
    }
    if (button.dataset.code === 'wrap') setWrap(figure, (state.wrap = !state.wrap));
    else setOpen(figure, (state.open = !state.open));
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
