'use strict';
// The diff snippet of an edit row (FC-TRN-34, no `vscode` import): the lines of a change with one unchanged line above and below
// each changed part, old and new line numbers, and the changed words of a replaced line marked for a stronger tint. Pure data in,
// pure data out; the webview only draws it.
//
// A row is `{ t: 'ctx' | 'del' | 'add', n: number | null, text, hl?: [[start, end], ...] }`: `n` is the old number of a removed
// line and the new number of the other two (null when the tool input does not say where the change is), `hl` are UTF-16 ranges
// of `text`. Complexity: n lines, L characters: O(n + L) for rows and O(L) per pair of lines for the word marks.

/** Rows kept in one snippet; the rest is counted in `more`. */
const MAX_ROWS = 80;
/** Characters of one line that are drawn. */
const MAX_LINE_CHARS = 2000;
const TOKEN = /\w+|\s+|[^\w\s]/gu;

const clip = (line) => (line.length > MAX_LINE_CHARS ? line.slice(0, MAX_LINE_CHARS) : line);

/** The lines of `text`, a trailing line break not counting as a line. */
function linesOf(text) {
  if (typeof text !== 'string' || text === '') return [];
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * The changed middle of two lines: the UTF-16 ranges `[ranges of old, ranges of new]` left after the common leading and trailing
 * tokens (words, spaces, single symbols) are removed. An empty middle on either side gives no mark on that side. O(length).
 */
function wordMarks(oldLine, newLine) {
  const a = oldLine.match(TOKEN) || [];
  const b = newLine.match(TOKEN) || [];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const span = (tokens) => {
    const start = tokens.slice(0, head).join('').length;
    const end = tokens.slice(0, tokens.length - tail).join('').length;
    return end > start ? [[start, end]] : [];
  };
  return [span(a), span(b)];
}

/** Mark the changed words of each removed line against the added line at the same place in a run of changes. O(rows + L). */
function markWords(rows) {
  let i = 0;
  while (i < rows.length) {
    if (rows[i].t === 'ctx') {
      i += 1;
      continue;
    }
    let delEnd = i;
    while (delEnd < rows.length && rows[delEnd].t === 'del') delEnd += 1;
    let addEnd = delEnd;
    while (addEnd < rows.length && rows[addEnd].t === 'add') addEnd += 1;
    for (let k = 0; k < Math.min(delEnd - i, addEnd - delEnd); k += 1) {
      const [oldHl, newHl] = wordMarks(rows[i + k].text, rows[delEnd + k].text);
      if (oldHl.length) rows[i + k].hl = oldHl;
      if (newHl.length) rows[delEnd + k].hl = newHl;
    }
    i = Math.max(addEnd, i + 1);
  }
}

/** Keep only one context row above and below each run of changes. O(rows). */
function trimContext(rows) {
  const keep = rows.map((r) => r.t !== 'ctx');
  const out = [];
  rows.forEach((row, i) => {
    if (row.t !== 'ctx' || keep[i - 1] || keep[i + 1]) out.push(row);
  });
  return out;
}

/** Rows of a `structuredPatch` (the tool result's hunks: `{ oldStart, newStart, lines: [' ctx', '-old', '+new'] }`). Unknown shapes give []. */
function rowsFromPatch(hunks) {
  const rows = [];
  if (!Array.isArray(hunks)) return rows;
  for (const hunk of hunks) {
    if (!hunk || !Array.isArray(hunk.lines)) continue;
    let oldN = Number.isInteger(hunk.oldStart) ? hunk.oldStart : null;
    let newN = Number.isInteger(hunk.newStart) ? hunk.newStart : null;
    for (const line of hunk.lines) {
      if (typeof line !== 'string') continue;
      const text = clip(line.slice(1));
      if (line[0] === '-') {
        rows.push({ t: 'del', n: oldN, text });
        oldN = oldN === null ? null : oldN + 1;
      } else if (line[0] === '+') {
        rows.push({ t: 'add', n: newN, text });
        newN = newN === null ? null : newN + 1;
      } else {
        rows.push({ t: 'ctx', n: newN, text });
        oldN = oldN === null ? null : oldN + 1;
        newN = newN === null ? null : newN + 1;
      }
    }
  }
  return rows;
}

/** Rows from the tool input when no patch is known: every old line removed, every new line added, no numbers. */
function rowsFromEdits(edits) {
  const rows = [];
  for (const e of edits) {
    for (const line of linesOf(e.old)) rows.push({ t: 'del', n: null, text: clip(line) });
    for (const line of linesOf(e.new)) rows.push({ t: 'add', n: null, text: clip(line) });
  }
  return rows;
}

/**
 * The snippet of one edit: `{ rows, more, added, removed }`. `patch` is the structured patch of the result when there is one,
 * else `edits` (`[{ old, new }]`) from the tool input. The counts cover every line, not only the rows kept. O(lines + L).
 */
function snippet({ patch, edits = [] }) {
  let rows = rowsFromPatch(patch);
  if (!rows.length) rows = rowsFromEdits(edits);
  const added = rows.filter((r) => r.t === 'add').length;
  const removed = rows.filter((r) => r.t === 'del').length;
  rows = trimContext(rows);
  const more = Math.max(0, rows.length - MAX_ROWS);
  rows = rows.slice(0, MAX_ROWS);
  markWords(rows);
  return { rows, more, added, removed };
}

/** The first `max` lines of new file content as added rows (a write preview, P2-046). */
function writePreview(content, max = 40) {
  const lines = linesOf(content);
  return { rows: lines.slice(0, max).map((text, i) => ({ t: 'add', n: i + 1, text: clip(text) })), more: Math.max(0, lines.length - max), added: lines.length, removed: 0 };
}

module.exports = { snippet, writePreview, wordMarks, linesOf, MAX_ROWS, MAX_LINE_CHARS };
