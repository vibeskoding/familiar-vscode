'use strict';
// Code colouring with highlight.js (core only: each language is its own file, loaded when a block first needs it). Colours come from
// the editor theme through the tokens of panel.css; this file only adds the class names. A block of any size is coloured: the page shows the plain
// text first; when the block is on screen it is coloured in pieces of CHUNK to 2 CHUNK characters, in idle time, at most SLICE_MS of work at a
// time, so a long block never blocks a frame. A piece ends where the grammar is back at its top level (checked, else the piece grows while the
// grammar is fast), and `done` is called for each finished piece (the links of code-links.js). Some grammars grow with the square of the length
// (appsec F-4): a slow one is never given more than 2 CHUNK characters. Time O(n) for a block of n characters.
const hljs = require('highlight.js/lib/core');
const { languageFor } = require('./languages');
const { loadScript } = require('./assets');

const SLICE_MS = 4;
const CHUNK = 1000;
/** A piece grows past 2 CHUNK only while the last try took under this: the next one, twice as long, costs up to four times as much. */
const GROW_UNDER_MS = 8;
/** How long a busy page may put off a slice. */
const IDLE_TIMEOUT_MS = 200;
/** Line ends tried after a cut that fell inside a construct, before the piece doubles. */
const NEXT_LINES = 4;
/** How far outside the view a block is already coloured. */
const NEAR_PX = '200px';
/** Appended to a piece to see whether the grammar is inside a string, comment or element where it ends: no grammar gives it a meaning. */
const PROBE = '\u0001';
/** Where a piece may end when a line is longer than it, best first. */
const BREAKS = [';', ',', '>', '}', ' '];

// The language files register themselves on this instance.
globalThis.__familiarHljs = hljs;

/**
 * Where the piece that starts at `from` ends, between `size` and twice that: a line that starts at column one after an empty line, else a line
 * end, else a break inside a long line, else `size` itself. The last piece is at most one and a half times `size`. O(size).
 */
function cutAfter(text, from, size = CHUNK) {
  const low = from + size;
  if (text.length <= low + size / 2) return text.length;
  const around = text.slice(low - 2, low + size);
  for (let at = around.indexOf('\n\n'); at >= 0 && at + 2 < around.length; at = around.indexOf('\n\n', at + 1)) {
    if (around[at + 2] !== ' ' && around[at + 2] !== '\t' && around[at + 2] !== '\n') return low + at;
  }
  const window = around.slice(2);
  for (const mark of ['\n', ...BREAKS]) {
    const at = window.indexOf(mark);
    if (at >= 0) return low + at + 1;
  }
  return low;
}

/** The HTML of `piece`, and whether the grammar was at its top level at the end of it. */
function highlightPiece(piece, language, last) {
  const { value } = hljs.highlight(last ? piece : piece + PROBE, { language, ignoreIllegals: true });
  if (last) return { value, closed: true };
  const at = value.lastIndexOf(PROBE);
  const before = value.slice(0, at);
  const open = before.split('<span').length - before.split('</span>').length;
  return { value: before + value.slice(at + 1), closed: open === 0 };
}

/**
 * The piece of `text` from `from` that can be coloured on its own: `{ end, html }`. A cut inside a construct moves on a line at a time (at most
 * NEXT_LINES times: most constructs are short, and never past 2 CHUNK), then the piece doubles while the grammar is fast. When it is slow, or the
 * piece reaches the end, the last try stands: a construct longer than that may lose its colour after the cut, never its text.
 */
function nextPiece(text, from, language, now) {
  for (let size = CHUNK; ; size *= 2) {
    let end = cutAfter(text, from, size);
    if (!language) return { end };
    let tried;
    for (let tries = 0; ; tries++) {
      const before = now();
      const { value, closed } = highlightPiece(text.slice(from, end), language, end === text.length);
      tried = { end, html: value, closed, ms: now() - before };
      if (closed) return tried;
      const line = text.indexOf('\n', end);
      if (tries === NEXT_LINES || line < 0 || line + 1 - from > size * 2) break;
      end = line + 1;
    }
    if (tried.ms >= GROW_UNDER_MS) return tried;
  }
}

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

const whenIdle = (fn) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: IDLE_TIMEOUT_MS }) : setTimeout(fn, 0));

const slices = (text) => Array.from({ length: Math.ceil(text.length / CHUNK) }, (_, n) => text.slice(n * CHUNK, (n + 1) * CHUNK));

/** Remove the first `length` characters of the uncoloured text (the first child after the pieces) and put `piece` in their place. */
function takeOff(el, job, length, piece) {
  let node = job.done ? job.done.nextSibling : el.firstChild;
  el.insertBefore(piece, node);
  for (let left = length; left > 0;) {
    if (node.data.length > left) {
      node.deleteData(0, left);
      break;
    }
    left -= node.data.length;
    const next = node.nextSibling;
    node.remove();
    node = next;
  }
  job.done = piece;
}

/** `{ colour(codeElement, word), clear() }`; `assets` is the folder URL of the bundled files, `nonce` the page's. */
function createColourer({ assets, nonce, done = () => {}, now = () => performance.now(), later = whenIdle }) {
  /** The blocks still to colour: `{ language, from, text }`. A block off screen keeps its place and goes on when it comes back. */
  const jobs = new WeakMap();
  const ready = new Set();
  let scheduled = false;

  /** Colour the next piece of `el`; true when the block is finished. */
  function step(el, job) {
    if (job.text === undefined) {
      job.text = el.textContent;
      // The text not yet coloured is held in small nodes, so that taking a piece off its front costs that piece only.
      if (job.text.length > CHUNK) el.replaceChildren(...slices(job.text).map((part) => el.ownerDocument.createTextNode(part)));
      // Marked at the start: a redraw of the same source keeps this element (morph.js) instead of replacing its pieces.
      el.dataset.coloured = '1';
      if (job.language) el.classList.add('hljs');
    }
    const { end, html } = nextPiece(job.text, job.from, job.language, now);
    const whole = job.from === 0 && end === job.text.length;
    const piece = whole ? el : el.ownerDocument.createElement('span');
    if (html !== undefined) piece.innerHTML = html;
    else if (!whole) piece.textContent = job.text.slice(job.from, end);
    if (!whole) {
      piece.className = 'hl-piece';
      takeOff(el, job, end - job.from, piece);
    }
    job.from = end;
    done(piece, el);
    return end === job.text.length;
  }

  const run = () => {
    scheduled = false;
    const end = now() + SLICE_MS;
    for (const el of ready) {
      const job = jobs.get(el);
      let finished = !job;
      try {
        while (!finished && el.isConnected) {
          finished = step(el, job);
          if (now() >= end) break;
        }
        if (finished && job) {
          if (el.dataset.hl) markRanges(el, JSON.parse(el.dataset.hl));
          jobs.delete(el);
          seen.unobserve(el);
        }
      } catch {
        // A block the highlighter cannot read stays plain text.
        finished = true;
        jobs.delete(el);
        seen.unobserve(el);
      }
      if (finished || !el.isConnected) ready.delete(el);
      if (now() >= end) break;
    }
    if (ready.size) schedule();
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    later(run);
  };

  const seen = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting && jobs.has(target)) ready.add(target);
      else if (!isIntersecting && target.textContent.length > CHUNK) ready.delete(target);
    }
    if (ready.size) schedule();
  }, { rootMargin: NEAR_PX });

  return {
    /**
     * Colour the code of `el` as the fence word `word` says; a language not built stays plain. `done(piece, el)` is called for each piece that has its
     * final content: at once for a short plain block.
     */
    colour(el, word) {
      if (el.dataset.coloured || jobs.has(el)) return;
      const language = languageFor(word);
      const enqueue = (known) => {
        jobs.set(el, { language: known, from: 0 });
        seen.observe(el);
        // A short one (a diff row, most blocks) does not wait to be seen.
        if (el.textContent.length <= CHUNK) {
          ready.add(el);
          schedule();
        }
      };
      const plain = () => {
        if (el.textContent.length <= CHUNK) done(el, el);
        else enqueue(undefined);
      };
      if (!language) plain();
      else if (hljs.getLanguage(language)) enqueue(language);
      else loadScript(`${assets}/lang/${language}.js`, nonce).then(() => enqueue(language), plain);
    },
    clear() {
      seen.disconnect();
      ready.clear();
    },
  };
}

module.exports = { createColourer, cutAfter, SLICE_MS, CHUNK };
