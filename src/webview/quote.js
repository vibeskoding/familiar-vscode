'use strict';
// Quote lines of the user's own text: a line that starts with `>` is drawn as a quote block, `>>` one level in. The text is never changed: each
// marker stays in the DOM (hidden by the stylesheet), so a selection and Copy give what the user typed. Only text nodes are made, never markup.
const { h } = require('./dom');

/** Deepest quote level drawn; further `>` of a line stay visible text (a line of thousands of them must not nest thousands of boxes). */
const MAX_DEPTH = 5;
const MARKS = new RegExp(`^(?:> ?){0,${MAX_DEPTH}}`);

/** The lines of `text`, each with its newline: `{ depth, mark, rest }`. O(length). */
function quoteLines(text) {
  return String(text).split(/(?<=\n)/).map((line) => {
    const mark = MARKS.exec(line)[0];
    return { depth: mark.split('>').length - 1, mark, rest: line.slice(mark.length) };
  });
}

/**
 * `text` as nodes: quoted lines inside nested `blockquote`s, everything else as `inline(part)` makes it. A line that follows a quote without a
 * `>` is outside it (no lazy continuation). O(length).
 */
function quoteNodes(text, inline) {
  const out = [];
  const open = [];
  let plain = '';
  const flush = () => {
    if (plain) out.push(...inline(plain));
    plain = '';
  };
  for (const { depth, mark, rest } of quoteLines(text)) {
    if (!depth) {
      open.length = 0;
      plain += rest;
      continue;
    }
    flush();
    open.length = Math.min(open.length, depth);
    while (open.length < depth) {
      const quote = h('blockquote', { class: 'user-quote' });
      if (open.length) open[open.length - 1].append(quote);
      else out.push(quote);
      open.push(quote);
    }
    open[depth - 1].append(h('span', { class: 'quote-mark', 'aria-hidden': 'true', text: mark }), ...inline(rest));
  }
  flush();
  return out;
}

/**
 * `text` for the pinned prompt. With no quote it is one string of words. With one, each run of quoted lines is a `span.pinned-quote` (markers left
 * out) and each run between them a `span.pinned-rest`, one line each. O(length).
 */
function flatQuoteNodes(text) {
  const runs = [];
  for (const { depth, rest } of quoteLines(text)) {
    const quoted = depth > 0;
    const last = runs[runs.length - 1];
    if (last && last.quoted === quoted) last.text += rest;
    else runs.push({ quoted, text: rest });
  }
  const parts = runs.map((run) => ({ quoted: run.quoted, words: run.text.replace(/\s+/g, ' ').trim() })).filter((part) => part.words);
  if (!parts.some((part) => part.quoted)) return parts.map((part) => part.words);
  return parts.map((part) => h('span', { class: part.quoted ? 'pinned-quote' : 'pinned-rest', text: part.words }));
}

module.exports = { quoteNodes, flatQuoteNodes, quoteLines, MAX_DEPTH };
