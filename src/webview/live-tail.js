'use strict';
// The reply being written, drawn without half-made syntax. Its text is the CLI's own screen, so a table is either raw pipe lines (before the
// CLI knows it is a table) or the CLI's box lines; both are drawn as a real table that grows row by row. A last line that the next one still
// decides (a table header or delimiter row, the top of a box, a code fence) is held for at most HOLD_MS and then shown as it is, so no text is
// ever lost. Cells are text nodes only (no markup). Time per update: O(length of the preview) to read it, and only changed nodes are written.
const { h } = require('./dom');
const { columnAlignment, lengthClass } = require('./table-columns');

/** How long an undecided last line stays hidden. Below the host's own hold (panel-stream.js), so it shows before the preview is cleared. */
const HOLD_MS = 1000;

const BOX_TOP = /^\s*┌─+(?:┬─+)*┐\s*$/;
const BOX_RULE = /^\s*├─+(?:┼─+)*┤\s*$/;
const BOX_BOTTOM = /^\s*└─+(?:┴─+)*┘\s*$/;
const BOX_ROW = /^\s*│.*│\s*$/;
const BOX_STARTED = /^\s*[│├└]/;
const PIPE_LINE = /^ {0,3}\|/;
const DELIMITER_CHARS = /^ {0,3}[|: \t-]*$/;
const DELIMITER_CELL = /^:?-+:?$/;
const FENCE_LINE = /^ {0,3}(?:`{2,}|~{2,})[\w+.-]*[ \t]*$/;

/** The cells of one pipe row: outer pipes dropped, `\|` kept as a pipe. */
const pipeCells = (line) => line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll('\\|', '|'));

const fit = (cells, width) => Array.from({ length: width }, (_, i) => cells[i] || '');

/**
 * The pipe table that starts at line `at`: `{ head, rows, end }` (and `waiting` when it hides a half-drawn line), `'held'` while the delimiter row may still come, or undefined when the
 * lines are plain text.
 */
function pipeTable(lines, at, release) {
  const head = pipeCells(lines[at]);
  const next = lines[at + 1];
  const undecided = !release && (next === undefined || (at + 2 === lines.length && DELIMITER_CHARS.test(next)));
  const marks = next === undefined || !next.includes('-') ? [] : pipeCells(next);
  if (marks.length !== head.length || !marks.every((cell) => DELIMITER_CELL.test(cell))) return undecided ? 'held' : undefined;
  const rows = [];
  let end = at + 2;
  for (; end < lines.length && PIPE_LINE.test(lines[end]); end += 1) rows.push(fit(pipeCells(lines[end]), head.length));
  return { head, rows, end };
}

/** The box table whose top line is `at`, as `pipeTable` answers. A row drawn over several lines has its words joined, column by column. */
function boxTable(lines, at, release) {
  const width = lines[at].split('┬').length;
  const groups = [];
  let row;
  let ruled = false;
  let waiting = false;
  const close = () => {
    if (row) groups.push(row.map((words) => words.join(' ')));
    row = undefined;
  };
  let end = at + 1;
  for (; end < lines.length; end += 1) {
    const line = lines[end];
    if (BOX_ROW.test(line)) {
      const cells = line.trim().slice(1, -1).split('│');
      if (cells.length !== width) return undefined;
      row = row || Array.from({ length: width }, () => []);
      cells.forEach((cell, i) => { if (cell.trim()) row[i].push(cell.trim()); });
    } else if (BOX_RULE.test(line) && (row || ruled)) {
      ruled = true;
      close();
    } else {
      // A line of the box still being drawn (the last one, not yet closed) is held with it.
      waiting = !release && end === lines.length - 1 && !BOX_BOTTOM.test(line) && BOX_STARTED.test(line);
      if (waiting || BOX_BOTTOM.test(line)) end += 1;
      break;
    }
  }
  close();
  if (!ruled) return !release && end === lines.length ? 'held' : undefined;
  return { head: groups[0], rows: groups.slice(1), end, waiting };
}

/** The table that starts at line `at`, `'held'`, or undefined. */
function tableAt(lines, at, release) {
  if (PIPE_LINE.test(lines[at])) return pipeTable(lines, at, release);
  if (BOX_TOP.test(lines[at])) return boxTable(lines, at, release);
  return !release && at === lines.length - 1 && FENCE_LINE.test(lines[at]) ? 'held' : undefined;
}

/**
 * The preview `text` as `{ parts, held }`: parts are strings and tables (`{ head, rows }`) in order, `held` says a last line waits for the
 * next one. With `release` nothing waits. The blank lines around a table are left to its margins. O(length of the text).
 */
function splitLive(text, release) {
  const lines = text.split('\n');
  const parts = [];
  let from = 0;
  let held = false;
  const words = (to, more) => {
    let start = from;
    let stop = to;
    if (parts.length) while (start < stop && !lines[start].trim()) start += 1;
    if (more) while (stop > start && !lines[stop - 1].trim()) stop -= 1;
    if (stop > start) parts.push(lines.slice(start, stop).join('\n'));
  };
  for (let at = 0; at < lines.length;) {
    const found = tableAt(lines, at, release);
    if (found === 'held') {
      words(at, true);
      return { parts, held: true };
    }
    if (!found) {
      at += 1;
      continue;
    }
    words(at, true);
    parts.push({ head: found.head, rows: found.rows });
    held = Boolean(found.waiting);
    at = found.end;
    from = at;
  }
  words(lines.length, false);
  return { parts, held };
}

/** Make `row` hold `values` in `tag` cells, writing only what differs, so a selection and the column widths stay. */
function patchRow(row, tag, values, aligns) {
  values.forEach((value, i) => {
    const cell = row.children[i] || row.appendChild(h(tag));
    if (cell.textContent !== value) cell.textContent = value;
    const classes = [aligns[i] && `align-${aligns[i]}`, lengthClass(value)].filter(Boolean).join(' ');
    if (cell.className !== classes) cell.className = classes;
  });
  while (row.children.length > values.length) row.lastChild.remove();
}

const tableNode = () => h('div', { class: 'md' }, h('div', { class: 'table' }, h('div', { class: 'table-scroll' }, h('table', null, h('thead', null, h('tr')), h('tbody')))));

/** The same look as the reply's own table (markdown.js): headers centred, the body by what its cells hold. */
function patchTable(node, { head, rows }) {
  const table = node.querySelector('table');
  const aligns = head.map((title, i) => columnAlignment(title, rows.map((row) => row[i])));
  patchRow(table.tHead.rows[0], 'th', head, head.map(() => 'center'));
  const body = table.tBodies[0];
  rows.forEach((values, i) => patchRow(body.rows[i] || body.appendChild(h('tr')), 'td', values, aligns));
  while (body.rows.length > rows.length) body.lastChild.remove();
}

/** A growing text is appended, so a selection in it stays. */
function patchText(node, text) {
  if (text.startsWith(node.data)) {
    if (text.length > node.data.length) node.appendData(text.slice(node.data.length));
  } else node.data = text;
}

function paint(box, parts) {
  parts.forEach((part, i) => {
    const isText = typeof part === 'string';
    let node = box.childNodes[i];
    if (!node || (node.nodeType === 3) !== isText) {
      const made = isText ? document.createTextNode('') : tableNode();
      if (node) node.replaceWith(made);
      else box.append(made);
      node = made;
    }
    if (isText) patchText(node, part);
    else patchTable(node, part);
  });
  while (box.childNodes.length > parts.length) box.lastChild.remove();
}

/** The drawing of one preview in `box`: `show(text)`, `dispose()`. `changed()` is called after a held line was shown late. */
function liveTail(box, changed) {
  let timer;
  let shown;
  const dispose = () => clearTimeout(timer);
  return {
    box,
    dispose,
    show(text) {
      // Every append carries the preview: an unchanged one neither hides a released line again nor restarts its wait.
      if (text === shown) return;
      shown = text;
      dispose();
      const { parts, held } = splitLive(text, false);
      paint(box, parts);
      if (held) {
        timer = setTimeout(() => {
          paint(box, splitLive(text, true).parts);
          changed();
        }, HOLD_MS);
      }
    },
  };
}

module.exports = { liveTail, splitLive, HOLD_MS };
