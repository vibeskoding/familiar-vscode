'use strict';
// The alignment of a table's columns, from the text of their cells (no DOM): numbers and amounts to the end, short categorical values
// (status, yes/no, ids, dates, times) centred, prose, names and paths to the start. An alignment written in the Markdown wins over this.

/** A categorical value is at most this many characters. */
const CATEGORY_MAX = 16;

/** A cell that says nothing: it decides nothing about its column. */
const BLANK = /^(?:|[-–—]+|n\/?a|\?)$/i;
const UNIT = '(?:%|‰|×|x|[kKMGTBP]i?B?|[nµm]?s|min|h|d|px|pt|em|rem|ch|fps|[kM]?Hz|°[CF]?|(?:[kKMGT]i?B|B|req|ops|rows?)\\/s)';
const CURRENCY = '(?:[$€£¥₹]|Rp\\.?|[A-Z]{3})';
/** An amount: an optional sign or comparison, a currency before or after, digit groups, decimals, a unit; negatives may be in parentheses. No nested quantifier over one class: linear. */
const AMOUNT = `(?:[+\\-−±~≈<>≤≥]\\s?)?(?:${CURRENCY}\\s?)?[+\\-−]?(?:\\d{1,3}(?:[,. \\u00a0]\\d{3})+|\\d+)(?:[.,]\\d+)?(?:\\s?${UNIT})?(?:\\s${CURRENCY})?`;
const NUMBER = new RegExp(`^(?:${AMOUNT}|\\(${AMOUNT}\\)(?:\\s${CURRENCY})?)$`);
const DATE_OR_TIME = /^(?:\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s?(?:Z|[+-]\d{2}:?\d{2}))?)?|\d{1,2}[/.]\d{1,2}[/.]\d{2,4}|\d{1,2}:\d{2}(?::\d{2})?(?:\s?[APap][Mm])?(?:\s?[+-]\d{2}:\d{2})?)$/;
const MARK = /^(?:yes|no|ya|tidak|true|false|ok|[✓✔✗✘✅❌])$/i;
/** One word that mixes letters and digits, or a key such as Q-D1: an id, a hash, a version. */
const ID_VALUE = /^(?=[^\s/\\]*\d)[\p{L}\p{N}#._:-]+$/u;
const CATEGORY_HEAD = /^(?:id|pid|no|kind|type|jenis|tipe|state|status|result|hasil|verdict|severity|priority|prioritas|level|pass|done|selesai|ok|version|versi|sha|commit|date|tanggal|time|waktu|jam|code|kode|port|year|tahun|pr|sev)\??$/i;
const NAME_HEAD = /\b(?:name|nama|title|judul|path|file|folder|dir|cwd|url|link|description|deskripsi|notes?|catatan|keterangan|reason|alasan|command|perintah)\b/i;
/** Ids written as digits only: they are labels, not quantities. */
const DIGIT_ID_HEAD = /^(?:id|pid|port|year|tahun|code|kode|commit|sha|pr)$/i;

/** A date or a time is one value however long it is written. */
const isShort = (value) => value.length <= CATEGORY_MAX || DATE_OR_TIME.test(value);
const isPathLike = (value) => /^~|\\|\S\/\S|\.[A-Za-z]{1,5}$/.test(value) && !DATE_OR_TIME.test(value) && !NUMBER.test(value);

/** `'right'`, `'center'` or `''` (the start) for one column: `header` and `values` are the cells' plain text. O(characters). */
function columnAlignment(header, values) {
  const head = header.trim();
  const cells = values.map((v) => v.trim()).filter((v) => !BLANK.test(v));
  if (!cells.length) return '';
  if (cells.every((v) => NUMBER.test(v))) return DIGIT_ID_HEAD.test(head) ? 'center' : 'right';
  if (NAME_HEAD.test(head) || !cells.every(isShort) || cells.some(isPathLike)) return '';
  if (CATEGORY_HEAD.test(head)) return 'center';
  if (cells.every((v) => DATE_OR_TIME.test(v) || MARK.test(v) || ID_VALUE.test(v))) return 'center';
  // Short values that repeat are a category (bg, interactive, bg); distinct short words are names.
  const words = cells.every((v) => v.split(/\s+(?!\/)|(?<!\/)\s+/).length <= 2);
  return words && new Set(cells).size < cells.length ? 'center' : '';
}

/** The plain text of a parsed Markdown cell: its inline tokens without the markers. O(length). */
function cellText(tokens) {
  return (tokens || []).map((token) => (token.tokens ? cellText(token.tokens) : token.text || '')).join('');
}

/** East Asian wide and emoji characters take two cells. */
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|[\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/gu;
const cellWidth = (text) => text.length + (text.match(WIDE) || []).length;

/**
 * `'long'` for a cell whose text may wrap, `''` for a short value (a date or time, or at most CATEGORY_MAX characters: a number, an id, a
 * name of two words), which the stylesheet keeps on one line. O(characters).
 */
function lengthClass(text) {
  const value = String(text || '').trim();
  return cellWidth(value) <= CATEGORY_MAX || DATE_OR_TIME.test(value) ? '' : 'long';
}

module.exports = { columnAlignment, cellText, cellWidth, lengthClass, CATEGORY_MAX };
