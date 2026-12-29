'use strict';
// Text hygiene of Familiar (no `vscode` import): what may reach the screen, a terminal title or a command line.

const MAX_DISPLAY_CHARS = 200;
const MAX_ERROR_CHARS = 300;
// Characters that draw nothing or change how the text around them is drawn: C0/C1 controls, soft hyphen, Arabic letter mark,
// zero-width space and the left-to-right and right-to-left marks (U+200B, U+200E, U+200F), the bidi embeddings, overrides
// and isolates, the word joiner and invisible operators (U+2060-U+2064), the byte order mark and the tag characters. U+200C
// and U+200D stay: emoji sequences and Persian and Indic words need them.
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]/gu;
const HAS_INVISIBLE = new RegExp(INVISIBLE.source, 'u');
const SECRETS = /sk-ant-[\w-]+|Bearer\s+[\w.~+/=-]+|api[_-]?key\s*[=:]\s*\S+|AKIA[0-9A-Z]{16}|ghp_\w+|xox[bp]-[\w-]+/gi;
const HIGH_SURROGATE = /[\ud800-\udbff]$/;

/** One line for the UI: whitespace collapsed, control characters (ESC included) and bidi overrides removed, at most `max` characters. */
function cleanDisplay(text, max = MAX_DISPLAY_CHARS) {
  const line = String(text === undefined || text === null ? '' : text).replace(/\s+/g, ' ').replace(INVISIBLE, '').replace(/ {2,}/g, ' ').trim();
  const cut = line.slice(0, max);
  return (cut.length < line.length ? cut.replace(HIGH_SURROGATE, '') : cut).trim();
}

/**
 * `value` for a notification or a dialog: one clean line (`cleanDisplay`) in which Markdown link syntax is broken, because
 * a notification renders `[text](command:...)` as a link and a title, a folder name or an alias is not trusted text.
 */
function forNotice(value, max) {
  return cleanDisplay(value, max).replace(/\]\(/g, '] (');
}

/** The first line of an error's message with token-like substrings redacted, for a notice or a log: at most 300 characters. */
function sanitizeError(err) {
  const raw = err && typeof err === 'object' ? err.message : err;
  const first = String(raw === undefined || raw === null ? '' : raw).split(/\r?\n/).find((l) => l.trim()) || '';
  return cleanDisplay(first.replace(SECRETS, '[redacted]'), MAX_ERROR_CHARS);
}

// Where a run without spaces may break: after a path separator or a joining punctuation mark.
const SOFT_BREAK = /[/\\\-_.,;:=&?@+|]/;
const PATH_SEPARATOR = /[/\\]/;
const ELLIPSIS = '…';
// A soft break is used only when it keeps at least this share of the room filled; otherwise the run is cut at the room.
const MIN_SOFT_FILL = 0.5;
// Characters drawn two cells wide: East Asian wide and full-width forms, and emoji.
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
const GRAPHEMES = typeof Intl === 'object' && typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('und', { granularity: 'grapheme' }) : undefined;

/** The user-perceived characters of `s` (grapheme clusters: an accent stays on its letter, a flag or joined emoji stays whole). */
const PLAIN_ASCII = /^[\x20-\x7e]*$/;
// Printable ASCII has no clusters (every character is its own grapheme), so the segmenter, which dominates the cost of a tooltip, is not needed.
const graphemesOf = (s) => (GRAPHEMES && !PLAIN_ASCII.test(s) ? Array.from(GRAPHEMES.segment(s), (x) => x.segment) : Array.from(s));

/** Cells one grapheme takes on screen: 2 for a wide one (CJK, emoji), else 1. */
const cellsOf = (g) => (WIDE.test(g) ? 2 : 1);

/** Cells `s` takes on screen. O(length). */
const displayWidth = (s) => graphemesOf(String(s)).reduce((n, g) => n + cellsOf(g), 0);

/**
 * How many graphemes of `g` from `pos` fit in `free` cells (`w` = their cells): up to the last path separator, else the
 * last other soft break, when that fills at least half; else as many as fit; always at least one, so every call makes
 * progress. O(free).
 */
function headCount(g, w, pos, free) {
  let k = 0;
  let used = 0;
  while (pos + k < g.length && used + w[pos + k] <= free) {
    used += w[pos + k];
    k += 1;
  }
  if (pos + k >= g.length) return Math.max(k, 1);
  // A path separator is the best place to break, then any other joining mark.
  for (const mark of [PATH_SEPARATOR, SOFT_BREAK]) {
    for (let i = k; i > Math.floor(k * MIN_SOFT_FILL); i -= 1) {
      if (mark.test(g[pos + i - 1])) return i;
    }
  }
  return Math.max(k, 1);
}

/** `line` cut to at most `max - 1` cells, then an ellipsis. */
function withEllipsis(line, max) {
  let used = 0;
  let out = '';
  for (const g of graphemesOf(line)) {
    if (used + cellsOf(g) > max - 1) break;
    used += cellsOf(g);
    out += g;
  }
  return `${out.trimEnd()}${ELLIPSIS}`;
}

/**
 * `value` as lines of at most `width` cells (a wide CJK character or an emoji takes two), the first at most `firstWidth`
 * (room left after a label): cleaned to one line first, broken at spaces; a run without spaces that does not fit breaks
 * after a path separator or punctuation, else anywhere between two user-perceived characters (never inside an emoji, a
 * flag or a letter with its accent). At most `maxLines` lines; when the text goes on, the last line ends in an ellipsis.
 * Returns [] for empty text. O(length of value): every grapheme is measured and copied once.
 */
function wrapLines(value, { width, firstWidth = width, maxLines = Infinity } = {}) {
  if (!(width >= 1) || !(firstWidth >= 1) || !(maxLines >= 1)) throw new Error('wrapLines needs a width and a line count of at least 1');
  const words = cleanDisplay(value, Infinity).split(' ').filter(Boolean);
  const lines = [];
  let line = [];
  let used = 0;
  let cut = false;
  const room = () => (lines.length ? width : firstWidth);
  const flush = () => {
    lines.push(line.join(''));
    line = [];
    used = 0;
  };
  const add = (gap, part, cells) => {
    if (gap) line.push(' ');
    line.push(...part);
    used += gap + cells;
  };
  for (let n = 0; n < words.length && !cut; n += 1) {
    const g = graphemesOf(words[n]);
    const w = g.map(cellsOf);
    let rest = w.reduce((a, b) => a + b, 0);
    let pos = 0;
    while (pos < g.length) {
      if (lines.length >= maxLines) {
        cut = true;
        break;
      }
      const gap = line.length ? 1 : 0;
      const free = room() - used - gap;
      if (rest <= free) {
        add(gap, g.slice(pos), rest);
        pos = g.length;
      } else if (line.length && (rest <= room() || free < Math.ceil(room() * MIN_SOFT_FILL))) {
        flush();
      } else {
        const take = headCount(g, w, pos, Math.max(free, 1));
        let cells = 0;
        for (let i = pos; i < pos + take; i += 1) cells += w[i];
        add(gap, g.slice(pos, pos + take), cells);
        rest -= cells;
        pos += take;
        flush();
      }
    }
  }
  if (line.length) {
    if (lines.length < maxLines) flush();
    else cut = true;
  }
  if (cut && lines.length) lines[lines.length - 1] = withEllipsis(lines[lines.length - 1], lines.length === 1 ? firstWidth : width);
  return lines;
}

/** True when `value` has a character `cleanDisplay` would remove (a path that shows differently from what it is). O(length). */
const hasInvisible = (value) => HAS_INVISIBLE.test(String(value));

/**
 * Characters that are not seen or that move text around, from Unicode properties: controls (Cc, C1 included), format characters (Cf: zero-width,
 * bidi), line and paragraph separators (Zl, Zp) and every default-ignorable code point (Hangul fillers, variation selectors, tags), the class
 * redact.js drops as ignorable. One definition for identifiers, rules and commands the views show; chat text does not use it.
 */
const HIDDEN_SOURCE = '[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}\\p{Default_Ignorable_Code_Point}]';
const HIDDEN = new RegExp(HIDDEN_SOURCE, 'gu');
/** The same class without the variation selectors (U+FE00 to U+FE0F), which only style the character before them, such as an emoji: for prose. */
const HIDDEN_PROSE = new RegExp(`(?![\\uFE00-\\uFE0F])${HIDDEN_SOURCE}`, 'gu');
const mark = (c) => `<U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}>`;
/** `text` with every hidden character shown as `<U+XXXX>`, so what is shown is what is there (a name, a rule or a command read from a file). O(length). */
/**
 * A space other than U+0020, or a character NFKC would change (a fullwidth colon, a ligature): redact.js folds such look-alikes, so in an identifier
 * they are marked before it sees them, and the text shown stays the text there. O(1) per character.
 */
const LOOK_ALIKE = (c) => (/\p{Zs}/u.test(c) && c !== ' ') || c.normalize('NFKC') !== c;
const showHidden = (text) => String(text).replace(HIDDEN, mark).replace(/[^\x00-\x7f]/gu, (c) => (LOOK_ALIKE(c) ? mark(c) : c));
/** `showHidden` for prose (a description, a summary): an emoji keeps its variation selector. O(length). */
const showHiddenProse = (text) => String(text).replace(HIDDEN_PROSE, mark);
/** True when `text` holds a hidden character. O(length). */
const hasHidden = (text) => new RegExp(HIDDEN_SOURCE, 'u').test(String(text));

/** `1 session`, `2 sessions`: `n` with a noun whose plural ends in s. */
const plural = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;

module.exports = { plural, showHidden, showHiddenProse, hasHidden, MAX_DISPLAY_CHARS, cleanDisplay, hasInvisible, forNotice, sanitizeError, wrapLines, displayWidth };
