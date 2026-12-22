'use strict';
// Matching helpers of the chat history search (no `vscode` import): case-insensitive and accent-insensitive folding, query words, the
// hit snippet and the marks drawn on it. Everything here is pure text work; nothing builds HTML (the page draws the pieces as text).
//
// Folding keeps the length: every code point of the NFC form of a text folds to text of the same UTF-16 length (NFKD, combining marks
// U+0300-U+036F removed, lower case; a code point whose fold would change the length keeps its own lower case form). So an offset found
// in the folded text is the same offset in the text the user reads, and a hit can be marked without any offset table.
// Complexity: `fold` O(length) with a per-code-point cache; `snippet` O(window + words x window); no function is quadratic in the text.
const MARKS = /[̀-ͯ]/g;
const ASCII = /^[\x00-\x7f]*$/;
const WHITESPACE = /\s/;
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f­؜​‎‏‪-‮⁠-⁤⁦-⁩﻿\u{e0000}-\u{e007f}]/u;
const HIGH_SURROGATE = /[\ud800-\udbff]/;
const LOW_SURROGATE = /[\udc00-\udfff]/;

/** Characters of context kept before the first hit, and the most characters of one snippet. */
const LEAD_CHARS = 24;
const SNIPPET_CHARS = 140;

const cache = new Map();
/** The most distinct code points whose fold is remembered (a technical bound on the cache, not on any text). */
const CACHE_LIMIT = 4096;

function foldPoint(c) {
  const hit = cache.get(c);
  if (hit !== undefined) return hit;
  const folded = c.normalize('NFKD').replace(MARKS, '').toLowerCase();
  const lower = c.toLowerCase();
  const out = folded.length === c.length ? folded : lower.length === c.length ? lower : c;
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(c, out);
  return out;
}

/** A run of 256 or more combining marks: NFC reorders such a run in quadratic time, and no written language needs one. */
const MARK_FLOOD = /(?<!\p{M})\p{M}{256}/u;

/** `text` in NFC, the form the index keeps for display (so a letter and its accent are one character); a text flooded with marks stays as it is. O(length). */
const canonical = (text) => {
  const raw = String(text === undefined || text === null ? '' : text);
  return MARK_FLOOD.test(raw) ? raw : raw.normalize('NFC');
};

/** The folded form of an NFC `text`: same length, lower case, accents gone. */
function foldCanonical(text) {
  if (ASCII.test(text)) return text.toLowerCase();
  let out = '';
  for (const c of text) out += foldPoint(c);
  return out;
}

/** `text` made canonical and folded. O(length). */
const fold = (text) => foldCanonical(canonical(text));

/** The fold of text that is not known to be NFC (a page's text nodes): the same length, code point by code point. O(length). */
function foldLoose(text) {
  if (ASCII.test(text)) return text.toLowerCase();
  let out = '';
  for (const c of text) out += foldPoint(c);
  return out;
}

/** The words of a query, folded, without blanks or repeats. A blank query has none. */
function words(query) {
  return [...new Set(fold(query).split(/\s+/).filter(Boolean))];
}

/** True when `folded` holds every word. O(words x length). */
const hasAll = (folded, tokens) => tokens.every((t) => folded.includes(t));

/** The first offset in `folded` where any word starts, or -1. */
function firstHit(folded, tokens) {
  let first = -1;
  for (const t of tokens) {
    const at = folded.indexOf(t);
    if (at >= 0 && (first < 0 || at < first)) first = at;
  }
  return first;
}

/** Every `[start, end)` range of `folded` that a word covers, sorted and merged. O(words x length). */
function ranges(folded, tokens) {
  const found = [];
  for (const t of tokens) {
    for (let at = folded.indexOf(t); at >= 0; at = folded.indexOf(t, at + t.length)) found.push([at, at + t.length]);
  }
  found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged = [];
  for (const r of found) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r]);
  }
  return merged;
}

/** A start offset that does not fall between the two halves of a surrogate pair. */
const safeStart = (text, at) => (at > 0 && LOW_SURROGATE.test(text[at]) && HIGH_SURROGATE.test(text[at - 1]) ? at - 1 : at);

/**
 * `{ text, marks, before, after }` of the hit of `tokens` in a message: a window of at most SNIPPET_CHARS characters that starts a little
 * before the first hit, with white space and invisible characters shown as single spaces, and `marks` the `[start, end)` ranges of the
 * words inside `text`. `before` and `after` say whether the window leaves text out, so the page can draw an ellipsis. `text` and
 * `folded` are the NFC text and its fold. O(window + words x window).
 */
function snippet(text, folded, tokens) {
  const hit = firstHit(folded, tokens);
  const from = safeStart(text, Math.max(0, (hit < 0 ? 0 : hit) - LEAD_CHARS));
  const slice = text.slice(from, from + SNIPPET_CHARS);
  const view = folded.slice(from, from + SNIPPET_CHARS);
  let out = '';
  const at = new Array(slice.length + 1);
  for (let i = 0; i < slice.length; i += 1) {
    at[i] = out.length;
    const c = slice[i];
    const blank = WHITESPACE.test(c) || INVISIBLE.test(c);
    if (!blank) out += c;
    else if (out.length && !out.endsWith(' ')) out += ' ';
  }
  at[slice.length] = out.length;
  const marks = ranges(view, tokens).map(([s, e]) => [at[s], at[e]]).filter(([s, e]) => e > s);
  const lead = out.length - out.trimStart().length;
  return { text: out.trim(), marks: marks.map(([s, e]) => [Math.max(0, s - lead), Math.max(0, e - lead)]), before: from > 0, after: from + SNIPPET_CHARS < text.length };
}

/** The first line of a message with white space collapsed, for a row with no query; the page clips it with an ellipsis. O(length of the first line). */
function firstLine(text) {
  const line = String(text).split('\n').find((l) => l.trim()) || '';
  let out = '';
  for (const c of line) {
    if (WHITESPACE.test(c)) {
      if (out.length && !out.endsWith(' ')) out += ' ';
    } else if (!INVISIBLE.test(c)) {
      out += c;
    }
  }
  return out.trim();
}

module.exports = { canonical, fold, foldCanonical, foldLoose, words, hasAll, firstHit, ranges, snippet, firstLine, LEAD_CHARS, SNIPPET_CHARS };
