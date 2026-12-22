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

/**
 * Wrap the character ranges `ranges` ([from, to) offsets in the text of `el`) of an already coloured element in `<mark class="word">`, so a changed
 * word of a diff line keeps its highlight over the syntax colours. O(text nodes + ranges) per node.
 */
function markRanges(el, ranges) {
  const walker = el.ownerDocument.createTreeWalker(el, 4);
  const nodes = [];
  for (let n = walker.nextNode(), at = 0; n; n = walker.nextNode()) {
    nodes.push({ node: n, from: at });
    at += n.data.length;
  }
  for (const { node, from } of nodes) {
    const cuts = ranges.map(([a, b]) => [Math.max(a - from, 0), Math.min(b - from, node.data.length)]).filter(([a, b]) => b > a);
    if (!cuts.length) continue;
    const frag = el.ownerDocument.createDocumentFragment();
    let pos = 0;
    for (const [a, b] of cuts) {
      if (a > pos) frag.append(node.data.slice(pos, a));
      const mark = el.ownerDocument.createElement('mark');
      mark.className = 'word';
      mark.textContent = node.data.slice(a, b);
      frag.append(mark);
      pos = b;
    }
    if (pos < node.data.length) frag.append(node.data.slice(pos));
    node.replaceWith(frag);
  }
}

/** `{ colour(codeElement, word), clear() }`; `assets` is the folder URL of the bundled files, `nonce` the page's. */
function createColourer({ assets, nonce, done = () => {}, now = () => performance.now(), later = (fn) => setTimeout(fn, 0) }) {
  const jobs = [];
  let scheduled = false;

  const run = () => {
    scheduled = false;
    const end = now() + SLICE_MS;
    while (jobs.length && now() < end) {
      const { el, language } = jobs.shift();
      if (!el.isConnected || el.dataset.coloured) continue;
      try {
        const ranges = el.dataset.hl ? JSON.parse(el.dataset.hl) : undefined;
        el.innerHTML = hljs.highlight(el.textContent, { language, ignoreIllegals: true }).value;
        el.classList.add('hljs');
        if (ranges) markRanges(el, ranges);
      } catch {
        // A block the highlighter cannot read stays plain text.
      }
      el.dataset.coloured = '1';
      done(el);
    }
    if (jobs.length) schedule();
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    later(run);
  };

  return {
    /**
     * Colour the code of `el` as the fence word `word` says; a language not built, or a block that is too long, stays plain. `done(el)` is called once
     * the element has its final content, at once for a plain one.
     */
    colour(el, word) {
      const language = languageFor(word);
      if (!language || el.textContent.length > MAX_CHARS) {
        done(el);
        return;
      }
      const enqueue = () => {
        jobs.push({ el, language });
        schedule();
      };
      if (hljs.getLanguage(language)) enqueue();
      else loadScript(`${assets}/lang/${language}.js`, nonce).then(enqueue, () => done(el));
    },
    clear() {
      jobs.length = 0;
    },
  };
}

module.exports = { createColourer, SLICE_MS, MAX_CHARS };
