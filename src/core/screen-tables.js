'use strict';
// The tables of a reply block as the CLI draws them, read back into Markdown pipe tables (no `vscode` import). Seen on 2.1.357
// (2026-12-25, fixtures in test/core/screen-tables.test.js): a table that fits is drawn in box lines (`┌─┬─┐`, `│ a │ b │`, `├─┼─┤`, `└─┴─┘`,
// a cell wrapped over several lines); one that does not fit is drawn as records, one per row, between rules of `─`: each cell on a line
// of its own as `Header: value` (the cell of an empty header without the `Header: ` part), a long value wrapped onto lines indented by two
// or broken at the screen's edge. Neither drawing is reply text: shown as it is, a record's rule reads as a line of dashes and the header
// is repeated in every row. A drawing that cannot be read back with confidence is not shown: the text stops before its paragraph and
// `held` says so. Time and space: O(total length of the lines).

const BOX_TOP = /^┌─+(?:┬─+)*┐$/;
const BOX_RULE = /^├─+(?:┼─+)*┤$/;
const BOX_BOTTOM = /^└─+(?:┴─+)*┘$/;
const BOX_ROW = /^│.*│$/;
/** A line of only `─`: the rule between two records. The CLI draws a Markdown thematic break as `---`, so reply text never has one. */
const RECORD_RULE = /^─{3,}$/;
/** The start of a cell of a record: its header and a colon, then the value or the end of the line. */
const LABEL = /^([^:│]{1,200}):(?: |$)/;
/** The indent of a wrapped line of a record's value. */
const WRAP_INDENT = 2;

const escapeCell = (text) => text.replace(/\|/g, '\\|');
const pipeRow = (cells) => `| ${cells.map(escapeCell).join(' | ')} |`;

/** `head` and `rows` as the lines of a Markdown table. */
function markdown(head, rows) {
  return [pipeRow(head), `|${head.map(() => '---').join('|')}|`, ...rows.map(pipeRow)];
}

/**
 * The box table whose top line is `at`: `{ head, rows, end }` with `end` the line after its bottom, `'held'` when the lines end before its
 * bottom (still being drawn, or cut by a redraw), or undefined when the lines are a drawing of another kind.
 */
function boxTable(lines, at) {
  const width = lines[at].trim().split('┬').length;
  const groups = [];
  let row;
  for (let end = at + 1; end < lines.length; end += 1) {
    const line = lines[end].trim();
    if (BOX_ROW.test(line)) {
      const cells = line.slice(1, -1).split('│');
      if (cells.length !== width) return undefined;
      row = row || Array.from({ length: width }, () => []);
      cells.forEach((cell, i) => { if (cell.trim()) row[i].push(cell.trim()); });
    } else if ((BOX_RULE.test(line) || BOX_BOTTOM.test(line)) && row) {
      groups.push(row.map((words) => words.join(' ')));
      row = undefined;
      // One cell alone is a drawn box, not a table.
      if (BOX_BOTTOM.test(line)) return groups.length > 1 || width > 1 ? { head: groups[0], rows: groups.slice(1), end: end + 1 } : undefined;
    } else return undefined;
  }
  return 'held';
}

/**
 * The lines of one record split at the start of each of `labels` in order: per column `{ skip, lines }` (`skip`: the columns of its
 * `Header: ` part on its first line), or undefined.
 */
function cellsOf(record, labels, bare) {
  const cells = [];
  let k = 0;
  for (const line of record) {
    const next = labels[k];
    if (next !== undefined && line.startsWith(`${next}:`) && (line.length === next.length + 1 || line[next.length + 1] === ' ')) {
      cells.push({ skip: next.length + 1, lines: [line] });
      k += 1;
    } else if (cells.length) cells[cells.length - 1].lines.push(line);
    else if (bare) cells.push({ skip: 0, lines: [line] });
    else return undefined;
  }
  return k === labels.length && cells.length === labels.length + (bare ? 1 : 0) ? cells : undefined;
}

/**
 * One cell's text. A wrapped line is indented and joined by a space; a line that is not indented after one that reached the screen's edge
 * (`edge` columns) goes on a word the CLI broke there, so it is joined without one.
 */
function cellText({ skip, lines }, edge) {
  let text = '';
  let full = false;
  lines.forEach((line, i) => {
    const part = (i ? line : line.slice(skip)).trim();
    const broken = full && !line.startsWith(' ');
    if (part) text += text && !broken ? ` ${part}` : part;
    full = line.length >= edge;
  });
  return text;
}

/** The headers of the lines that start with one, in order. */
const startsOf = (record) => record.filter((line) => !line.startsWith(' ')).map((line) => (LABEL.exec(line) || [])[1]).filter(Boolean);

/**
 * The headers of the records: `{ labels, bare }` (`bare`: the first column has an empty header), or undefined unless every record has the
 * same headers in the same order, each once: a value that looks like a header makes the drawing one that is not read back.
 */
function labelsOf(records) {
  const labels = startsOf(records[0]);
  const key = labels.join('\n');
  if (!labels.length || new Set(labels).size !== labels.length || records.some((record) => startsOf(record).join('\n') !== key)) return undefined;
  const bare = !LABEL.test(records[0][0]);
  return records.every((record) => !LABEL.test(record[0]) === bare) ? { labels, bare } : undefined;
}

/** The paragraph `lines` drawn as records, as `{ head, rows }`, or undefined when it is not one that can be read back. */
function recordTable(lines, edge) {
  const records = [[]];
  for (const line of lines) {
    if (RECORD_RULE.test(line.trim())) records.push([]);
    else records[records.length - 1].push(line);
  }
  if (records.length < 2 || records.some((record) => !record.length || record[0].startsWith(' '.repeat(WRAP_INDENT)))) return undefined;
  const found = labelsOf(records);
  if (!found) return undefined;
  const rows = [];
  for (const record of records) {
    const cells = cellsOf(record, found.labels, found.bare);
    if (!cells) return undefined;
    rows.push(cells.map((cell) => cellText(cell, edge)));
  }
  return { head: found.bare ? ['', ...found.labels] : found.labels, rows };
}

/** The end of the paragraph that starts at line `at`: the next empty line, or the end. */
function paragraphEnd(lines, at) {
  let end = at;
  while (end < lines.length && lines[end].trim()) end += 1;
  return end;
}

/**
 * The lines of a reply block (`edge`: the columns a line of the block can fill) with every table drawing read back into Markdown:
 * `{ lines, held }`. `held` is true when a drawing could not be read back: the lines then end before its paragraph.
 */
function restoreTables(lines, edge) {
  const out = [];
  for (let at = 0; at < lines.length;) {
    if (!lines[at].trim()) {
      out.push(lines[at]);
      at += 1;
      continue;
    }
    const end = paragraphEnd(lines, at);
    const paragraph = lines.slice(at, end);
    if (BOX_TOP.test(paragraph[0].trim())) {
      const box = boxTable(lines, at);
      if (box === 'held') return { lines: out, held: true };
      if (box) {
        out.push(...markdown(box.head, box.rows));
        at = box.end;
        continue;
      }
    } else if (paragraph.some((line) => RECORD_RULE.test(line.trim()))) {
      const table = recordTable(paragraph, edge);
      if (!table) return { lines: out, held: true };
      out.push(...markdown(table.head, table.rows));
      at = end;
      continue;
    }
    out.push(...paragraph);
    at = end;
  }
  return { lines: out, held: false };
}

module.exports = { restoreTables };
