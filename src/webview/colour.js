'use strict';
// Code colouring with highlight.js (core only: each language is its own file, loaded when a block first needs it). Colours come from
// the editor theme through the tokens of panel.css; this file only adds the class names. Work is done in slices of at most
// SLICE_MS so a screen of code never blocks a frame (the render spike used 4 ms); a block over MAX_CHARS stays plain text.
const hljs = require('highlight.js/lib/core');
const { languageFor } = require('./languages');
const { loadScript } = require('./assets');

const SLICE_MS = 4;
/** highlight.js runs in one synchronous call per block and grows with the square of the length on some grammars (2,000 characters cost about 100 ms in the worst grammar measured, 4,000 about 400 ms: the cost grows with the square). */
const MAX_CHARS = 2000;

// The language files register themselves on this instance.
globalThis.__familiarHljs = hljs;

/** `{ colour(codeElement, word), clear() }`; `assets` is the folder URL of the bundled files, `nonce` the page's. */
function createColourer({ assets, nonce, now = () => performance.now(), later = (fn) => setTimeout(fn, 0) }) {
  const jobs = [];
  let scheduled = false;

  const run = () => {
    scheduled = false;
    const end = now() + SLICE_MS;
    while (jobs.length && now() < end) {
      const { el, language } = jobs.shift();
      if (!el.isConnected || el.dataset.coloured) continue;
      try {
        el.innerHTML = hljs.highlight(el.textContent, { language, ignoreIllegals: true }).value;
        el.classList.add('hljs');
      } catch {
        // A block the highlighter cannot read stays plain text.
      }
      el.dataset.coloured = '1';
    }
    if (jobs.length) schedule();
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    later(run);
  };

  return {
    /** Colour the code of `el` as the fence word `word` says; a language not built, or a block that is too long, stays plain. */
    colour(el, word) {
      const language = languageFor(word);
      if (!language || el.textContent.length > MAX_CHARS) return;
      const enqueue = () => {
        jobs.push({ el, language });
        schedule();
      };
      if (hljs.getLanguage(language)) enqueue();
      else loadScript(`${assets}/lang/${language}.js`, nonce).then(enqueue, () => undefined);
    },
    clear() {
      jobs.length = 0;
    },
  };
}

module.exports = { createColourer, SLICE_MS, MAX_CHARS };
