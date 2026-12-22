'use strict';
// A cell's label as lines of plain text. draw.io stores rich text as HTML; only its line structure is kept (no markup ever reaches the
// drawing), so a `<b>` or `<font>` inside a label shows as plain text in the cell's own font style. Pure. O(length).
const { decodeEntities } = require('./xml');

const BLOCK_END = /<\s*(?:br|\/div|\/p|\/li|\/tr|\/h[1-6]|hr)\b[^>]*>/gi;
const TAG = /<[^<>]*>/g;
const NBSP = /&nbsp;/g;

/** The lines of a value; `html` (the style's `html=1`) says whether it holds markup. */
function labelLines(value, html) {
  let text = String(value || '');
  if (html) text = decodeEntities(text.replace(/\r?\n/g, ' ').replace(BLOCK_END, '\n').replace(TAG, '').replace(NBSP, ' '));
  const lines = text.split('\n').map((l) => l.replace(/[\t ]+/g, ' ').trim());
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  while (lines.length && !lines[0]) lines.shift();
  return lines;
}

const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿＀-｠\u{1F300}-\u{1FAFF}]/u;
const GLYPH = 0.55;

/** An estimate of the width of `text` at `size` px (no font is measured: the drawing is made as text). O(length). */
function textWidth(text, size) {
  let units = 0;
  for (const c of text) units += WIDE.test(c) ? 1 : GLYPH;
  return units * size;
}

/** The lines wrapped at word boundaries to `width` px; a word wider than the line is cut. O(total length). */
function wrap(lines, width, size) {
  const out = [];
  const room = Math.max(width, size);
  for (const line of lines) {
    let current = '';
    let used = 0;
    for (const word of line.split(' ')) {
      let w = textWidth(word, size);
      if (current && used + textWidth(' ', size) + w <= room) {
        current += ` ${word}`;
        used += textWidth(' ', size) + w;
        continue;
      }
      if (current) out.push(current);
      current = word;
      used = w;
      while (used > room && current.length > 1) {
        const perChar = used / [...current].length;
        const chars = [...current];
        const cut = Math.max(1, Math.floor(room / perChar));
        out.push(chars.slice(0, cut).join(''));
        current = chars.slice(cut).join('');
        w = textWidth(current, size);
        used = w;
      }
    }
    out.push(current);
  }
  return out;
}

module.exports = { labelLines, textWidth, wrap };
