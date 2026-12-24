'use strict';
// Where marked's own work grows faster than the reply it reads, replaced or bounded here (appsec, hostile input). Pure, no DOM:
//   - a bare address (`https://…`, `www.…`) loses its trailing punctuation one character per pass of a regex over the whole address in
//     marked, O(length²) for an address ending in thousands of `)`; `trimUrl` gives the same result in one pass (BACKPEDAL);
//   - a GFM table pads every row to the header's width, so a header of thousands of cells over thousands of short rows makes millions of
//     cells from a few kilobytes; `table` sees that before marked builds them, and the table is shown as its source with a note;
//   - an extension's `start` that searches the rest of the text on every paragraph is O(paragraphs × length); `paragraphWindow` gives the
//     text of the current paragraph only, the one place a cut can matter.
const { Lexer, Tokenizer } = require('marked');

/** Cells a table may make beyond the characters it was written with; below this any table is drawn. */
const TABLE_CELLS = 100000;

/** Characters marked's back-pedal regex treats as trailing punctuation (its `[?!.,:;*_'"~)]`). */
const PUNCT = new Set(['?', '!', '.', ',', ':', ';', '*', '_', "'", '"', '~', ')']);
/** Characters that end a plain run (its `[^?!.,:;*_'"~()&]+`). */
const SPECIAL = new Set([...PUNCT, '(', '&']);
const isAlnum = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9');

/**
 * Where the `&` of an entity that ends `url` at `end` (`&name;`, marked's `&[a-zA-Z0-9]+;$`) is, else -1. Reads back over the name only, and
 * only when the address ends in `;` after a letter or digit: a run of `;` costs O(1) a step, and the name is read once (the step that
 * reaches it either cuts at the `&` or ends the trim).
 */
function entityStart(url, end) {
  if (url[end - 1] !== ';' || !isAlnum(url[end - 2])) return -1;
  let at = end - 2;
  while (at > 0 && isAlnum(url[at - 1])) at--;
  return url[at - 1] === '&' ? at - 1 : -1;
}

/**
 * The address marked keeps of the candidate `url` (what its loop `do t = backpedal(t) while it changes` ends with), in O(length). The
 * regex reads the address as runs: plain text, `(…)`, `&`, and punctuation that may not end the address. Each pass drops one character
 * of a punctuation run at the end, or, when the address ends in an entity such as `&amp;`, everything from its `&`.
 */
function trimUrl(url) {
  const runs = [];
  let at = 0;
  while (at < url.length) {
    const c = url[at];
    const start = at;
    if (!SPECIAL.has(c)) {
      while (at < url.length && !SPECIAL.has(url[at])) at++;
      runs.push({ start, punct: false });
    } else if (c === '(') {
      const close = url.indexOf(')', at + 1);
      if (close < 0) break;
      at = close + 1;
      runs.push({ start, punct: false });
    } else if (c === '&') {
      at++;
      runs.push({ start, punct: false });
    } else {
      while (at < url.length && PUNCT.has(url[at])) at++;
      runs.push({ start, punct: true });
    }
  }
  let end = at;
  for (;;) {
    // A tail `&name;` is never matched: the address ends before its `&`.
    const amp = entityStart(url, end);
    if (amp >= 0) {
      end = amp;
      while (runs.length && runs[runs.length - 1].start >= end) runs.pop();
      continue;
    }
    const last = runs[runs.length - 1];
    if (!last || !last.punct) break;
    end -= 1;
    if (end === last.start) runs.pop();
  }
  return url.slice(0, end);
}

/**
 * marked's back-pedal rule with `trimUrl` behind it: marked's loop gets the final address from the first pass and stops at the second.
 * marked's own `url` tokenizer stays in place: replacing it turns off marked's fast path for plain text, which is quadratic over `_a_a…`.
 */
const BACKPEDAL = Object.freeze({ exec: (text) => [trimUrl(text)] });

/** A marked lexer whose inline rules use BACKPEDAL (a copy per lexer: marked's rule tables are shared by every instance). */
function lexerOf(options) {
  const lexer = new Lexer(options);
  lexer.tokenizer.rules = { ...lexer.tokenizer.rules, inline: { ...lexer.tokenizer.rules.inline, _backpedal: BACKPEDAL } };
  return lexer;
}

/** The `provideLexer` hook that gives marked `lexerOf`'s lexers, for a document (`block`) or one line of inline text. */
function provideLexer() {
  return this.block === false ? (src, options) => lexerOf(options).inlineTokens(src) : (src, options) => lexerOf(options).lex(src);
}

/** Lines of `text` (a count of line breaks plus one). O(length). */
function lineCount(text) {
  let n = 1;
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) n++;
  return n;
}

/** Cells of a header line, at most (every `|` counted, escaped or not). O(length). */
function headerCells(line) {
  let n = 1;
  for (let at = line.indexOf('|'); at >= 0; at = line.indexOf('|', at + 1)) n++;
  return n;
}

/** `text` without its trailing line breaks (as marked's raw of a table). O(length). */
function trimBreaks(text) {
  let end = text.length;
  while (end > 0 && text[end - 1] === '\n') end--;
  return text.slice(0, end);
}

/** The padding cells (cells beyond the characters written) of the tables drawn so far, per lexer: one lexer reads one reply. */
const padded = new WeakMap();

/**
 * marked's `table` tokenizer, except for a table that would make more cells than TABLE_CELLS and than it has characters (padding, not
 * content), or whose padding would take the reply's padding past TABLE_CELLS (many tables just under the limit): that one becomes a
 * `wideTable` token `{ raw, columns, rows }`, shown as its source. Whether the text is a table at all, and its
 * width, are marked's own answer for the header and delimiter lines alone. Returns false to leave the rest to marked. O(length of the table).
 */
function table(src) {
  const found = this.rules.block.table.exec(src);
  if (!found || !found[3]) return false;
  const rows = lineCount(found[3].trim());
  const limit = Math.max(TABLE_CELLS, found[0].length);
  // No padding possible: nothing to count (every `|` counted, so this is an upper bound).
  if (headerCells(found[1]) * rows <= found[0].length) return false;
  const head = Tokenizer.prototype.table.call(this, `${found[1]}\n${found[2]}`);
  if (!head) return false;
  const cells = head.header.length * rows;
  const padding = cells - found[0].length;
  const spent = padded.get(this.lexer) || 0;
  if (cells <= limit && (padding <= 0 || spent + padding <= TABLE_CELLS)) {
    if (padding > 0) padded.set(this.lexer, spent + padding);
    return false;
  }
  return { type: 'wideTable', raw: trimBreaks(found[0]), columns: head.header.length, rows };
}

/**
 * The part of `src` (a lexer's text from the second character of a paragraph on, as marked gives a block extension's `start`) that the
 * paragraph can hold: up to where marked's paragraph rule stops. A cut beyond it changes nothing, so a search may stop there. O(paragraph).
 */
function paragraphWindow(lexer, src) {
  const rule = lexer.tokenizer.rules.block.paragraph;
  const skip = src[0] === '\n' ? 1 : 0;
  const found = rule.exec(skip ? src.slice(1) : src);
  return src.slice(0, skip + (found ? found[0].length : 0) + 1);
}

module.exports = { trimUrl, tokenizer: { table }, hooks: { provideLexer }, paragraphWindow, TABLE_CELLS };
