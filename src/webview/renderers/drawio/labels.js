'use strict';
// A cell's label as lines of plain text. draw.io stores rich text as HTML; only its line structure is kept (no markup ever reaches the
// drawing), so a `<b>` or `<font>` inside a label shows as plain text in the cell's own font style. Pure. O(length).
const { decodeEntities } = require('./xml');

// `[^<>]` and not `[^>]`: a run of unclosed tags is then scanned once, not once from each `<`.
const BLOCK_END = /<\s*(?:br|\/div|\/p|\/li|\/tr|\/h[1-6]|hr)\b[^<>]*>/gi;
const TAG = /<[^<>]*>/g;
const NBSP = /&nbsp;/g;

/** The lines of a value; `html` (the style's `html=1`) says whether it holds markup. */
function labelLines(value, html) {
  let text = String(value || '');
  if (html) text = decodeEntities(text.replace(/\r?\n/g, ' ').replace(BLOCK_END, '\n').replace(TAG, '').replace(NBSP, ' '));
  const lines = text.split('\n').map((l) => l.replace(/[\t ]+/g, ' ').trim());
  const first = lines.findIndex(Boolean);
  if (first < 0) return [];
  let end = lines.length;
  while (!lines[end - 1]) end -= 1;
  return lines.slice(first, end);
}

const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿＀-｠\u{1F300}-\u{1FAFF}]/u;
const GLYPH = 0.55;

/** An estimate of the width of `text` at `size` px (no font is measured: the drawing is made as text). O(length). */
function textWidth(text, size) {
  let units = 0;
  for (const c of text) units += WIDE.test(c) ? 1 : GLYPH;
  return units * size;
}

/** A word wider than the line, cut into `out`; returns its last piece and that piece's width. Each character is looked at once. */
function cutWord(word, room, size, out) {
  let piece = '';
  let used = 0;
  for (const c of word) {
    const w = textWidth(c, size);
    if (piece && used + w > room) {
      out.push(piece);
      piece = '';
      used = 0;
    }
    piece += c;
    used += w;
  }
  return [piece, used];
}

/** The lines wrapped at word boundaries to `width` px; a word wider than the line is cut. O(total length). */
function wrap(lines, width, size) {
  const out = [];
  const room = Math.max(width, size);
  const space = textWidth(' ', size);
  for (const line of lines) {
    let current = '';
    let used = 0;
    for (const word of line.split(' ')) {
      const w = textWidth(word, size);
      if (current && used + space + w <= room) {
        current += ` ${word}`;
        used += space + w;
        continue;
      }
      if (current) out.push(current);
      [current, used] = w > room ? cutWord(word, room, size, out) : [word, w];
    }
    out.push(current);
  }
  return out;
}

module.exports = { labelLines, textWidth, wrap };
