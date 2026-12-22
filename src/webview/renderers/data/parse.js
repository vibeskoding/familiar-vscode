'use strict';
// CSV (RFC 4180: quoted fields, doubled quotes, line breaks inside quotes) and TSV (tabs, no quoting) to rows of strings. Pure.
// Time and space O(length).

const BOM = 0xfeff;

/** The end of the unquoted run that starts at `from`: the next separator or line break, or the end. */
function runEnd(text, from, separator) {
  let at = from;
  while (at < text.length && text[at] !== separator && text[at] !== '\n' && text[at] !== '\r') at += 1;
  return at;
}

/** The content of the quoted field that opens at `open`, and the position after its closing quote. */
function quoted(text, open) {
  let out = '';
  let at = open + 1;
  for (;;) {
    const quote = text.indexOf('"', at);
    if (quote < 0) throw new Error('a quoted field is not closed');
    out += text.slice(at, quote);
    if (text[quote + 1] !== '"') return { out, at: quote + 1 };
    out += '"';
    at = quote + 2;
  }
}

/** The rows of `text` split at `separator`; `quoting` reads "quoted" fields. A trailing line break adds no row. */
function parseDelimited(text, separator, quoting) {
  const rows = [];
  let row = [];
  let at = text.charCodeAt(0) === BOM ? 1 : 0;
  while (at < text.length) {
    let field = '';
    if (quoting && text[at] === '"') ({ out: field, at } = quoted(text, at));
    const end = runEnd(text, at, separator);
    row.push(field + text.slice(at, end));
    at = end;
    if (at >= text.length) break;
    if (text[at] === separator) {
      at += 1;
      if (at >= text.length) row.push('');
      continue;
    }
    at += text[at] === '\r' && text[at + 1] === '\n' ? 2 : 1;
    rows.push(row);
    row = [];
  }
  if (row.length) rows.push(row);
  return rows;
}

const FORMS = Object.freeze({ csv: [',', true], tsv: ['\t', false] });

/** `{ header, rows, columns }` of a CSV or TSV text; the first row is the header. Throws for a text with no row. */
function parseTable(text, kind) {
  const [header, ...rows] = parseDelimited(text, ...FORMS[kind]);
  if (!header) throw new Error('there is no row');
  const columns = rows.reduce((n, row) => Math.max(n, row.length), header.length);
  return { header, rows, columns };
}

module.exports = { parseDelimited, parseTable };
