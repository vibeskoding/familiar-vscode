'use strict';
// A plugin panel: what plugins of the CLI draw above its input box (no `vscode` import), read from the screen for the chat panel to show.
// Nothing here knows any one plugin, and which ones a user runs cannot be known, so the rule is: never wrong, never empty. Three steps:
//   1 read: the rows of the band (screen-reply.js `aboveBand`, found by the CLI's `[-]` mark) with their colours and weights;
//   2 understand: block by block, a table (with the kind of each column and a summary row apart), a progress bar, drawn buttons, a list, key
//     and value rows, a heading or a paragraph;
//   3 guard: the words of what will be shown must be the words of the rows, in order. A block that does not add up, or is of no known
//     shape, is shown as drawn (`drawn`, with its colours and its columns).
// The words are untrusted: the page writes them as text. O(characters of the band).
const { inputBoxTop, aboveBand } = require('./screen-reply');

const MARK = /\s*\[-\]$/;
/** What the CLI says in the band's place when the user hid it. */
const HIDDEN = /plugin panel hidden/i;
/** Lines the CLI itself sets between the band and the box. Only these are left out: anything else under a plugin's rows is the plugin's. */
const CLI_NOTICE = /^\s*⚠\s.*(?:claude\.ai|ANTHROPIC_)|tmux focus-events off/;
const MAX_SUMMARY_CHARS = 400;

// ---------- 1 read ----------

const FLAG_CODES = [['isBold', 1], ['isDim', 2], ['isItalic', 3], ['isUnderline', 4], ['isInverse', 7], ['isStrikethrough', 9]];

/** The SGR codes of one colour of a cell: `base` 30 for the text, 40 for the background. */
function colourCodes(cell, layer, base) {
  if (cell[`is${layer}Default`]()) return [];
  const colour = cell[`get${layer}Color`]();
  if (!cell[`is${layer}Palette`]()) return [base + 8, 2, (colour >> 16) & 255, (colour >> 8) & 255, colour & 255];
  if (colour < 8) return [base + colour];
  return colour < 16 ? [base + 60 + colour - 8] : [base + 8, 5, colour];
}

const styleOf = (cell) => [...FLAG_CODES.filter(([flag]) => cell[flag]()).map(([, code]) => code), ...colourCodes(cell, 'Fg', 30), ...colourCodes(cell, 'Bg', 40)].join(';');

/** `{ ansi, bold }` of the first `length` characters of row `y`: the row with its styles, and whether every drawn character of it is bold. */
function styledRow(term, y, text) {
  const line = term.buffer.active.getLine(term.buffer.active.baseY + y);
  let ansi = '';
  let style = '';
  let bold = text.trim() !== '';
  for (let x = 0, taken = 0; line && x < term.cols && taken < text.length; x += 1) {
    const cell = line.getCell(x);
    if (!cell.getWidth()) continue;
    const chars = cell.getChars() || ' ';
    const next = styleOf(cell);
    if (next !== style) ansi += `\u001b[0${next ? `;${next}` : ''}m`;
    style = next;
    if (chars.trim() && !cell.isBold()) bold = false;
    ansi += chars;
    taken += chars.length;
  }
  return { ansi: style ? `${ansi}\u001b[0m` : ansi, bold };
}

// ---------- 2 understand: one model for every table ----------

/** What a state cell may hold, by state. The cells alone say what a column is: no name of a plugin and no word of a head does. */
const STATES = Object.freeze({
  done: ['✅', '✓', '✔', '☑', '[x]', 'done', 'ok', 'passed'],
  running: ['🔄', '▶', '●', '[~]', 'running'],
  waiting: ['⏳', '○', '☐', '◻', '[ ]', 'waiting', 'pending', 'queued'],
  failed: ['❌', '✗', '✖', 'failed', 'error'],
  warning: ['⚠', 'warning'],
  paused: ['⏸', 'paused'],
});
const STATE_OF = new Map(Object.entries(STATES).flatMap(([state, glyphs]) => glyphs.map((glyph) => [glyph, state])));
const stateOf = (cell) => STATE_OF.get(cell.replace(/\uFE0F/g, '').toLowerCase());

const INDEX = /^\d{1,4}(?:\s?[-–]\s?\d{1,4})?[.)]?$/;
/** A time, a duration, a number, a size or a share, and several of them with `/`, `+`, `-`, `→` or a blank between. */
const AMOUNT = '~?[+-]?[$€£]?\\d+(?:[.,:]\\d+)*\\s?(?:%|\\p{L}{1,4})?';
const MEASURE = new RegExp(`^${AMOUNT}(?:(?:\\s*[/+→–-]\\s*|\\s+)${AMOUNT})*$`, 'u');
const MAX_MEASURE_CHARS = 40;
const ALIGN = Object.freeze({ index: 'end', state: 'center', measure: 'end', text: 'start' });

/** `{ kind, align }` of each column of the cell rows. O(cells). */
function kindsOf(rows) {
  return rows[0].map((_, i) => {
    const filled = rows.map((cells) => cells[i]).filter(Boolean);
    const all = (test) => filled.length > 0 && filled.every(test);
    let kind = 'text';
    if (all(stateOf)) kind = 'state';
    else if (i === 0 && all((cell) => INDEX.test(cell))) kind = 'index';
    else if (all((cell) => cell.length <= MAX_MEASURE_CHARS && MEASURE.test(cell))) kind = 'measure';
    return { kind, align: ALIGN[kind] };
  });
}

/** True when the last row has no number where every row above it has one: it sums them up. */
function lacksIndex(rows) {
  const [last, ...above] = [rows[rows.length - 1], ...rows.slice(0, -1)];
  return above.length > 0 && (last[0] === '' || last[0] === '|') && above.every((cells) => INDEX.test(cells[0]));
}

const SHARE = /\d{1,3}(?:\.\d{1,3})?%/g;
const COUNT = /^(\S{1,8})\s?(\d{1,9})$/;
/** A piece made of lines and bar characters only says nothing the share and the counts do not. */
const DRAWING_ONLY = /^[[\]#=>\-.| \u2500-\u259F\u25A0\u25A1\u25B0\u25B1]*$/;

/**
 * `{ cells, percent?, counts, mark?, rest }` of a summary row: the share when a cell holds exactly one, what its cells count by state, the
 * state of the whole row, and every other word of it as drawn. O(characters).
 */
function summaryRow(cells) {
  const texts = cells.filter((cell) => typeof cell === 'string');
  const share = texts.map((text) => text.match(SHARE)).find((found) => found?.length === 1)?.[0];
  const [mark, ...states] = cells.filter((cell) => typeof cell !== 'string');
  const counts = [];
  const rest = states.map((state) => state.glyph);
  let unplaced = share;
  for (const piece of texts.flatMap((text) => text.split('·')).map((part) => part.trim())) {
    const count = COUNT.exec(piece);
    if (count && stateOf(count[1])) {
      counts.push({ state: stateOf(count[1]), glyph: count[1], count: Number(count[2]) });
      continue;
    }
    let left = piece;
    if (unplaced && piece.includes(unplaced)) {
      left = piece.replace(unplaced, '').trim();
      unplaced = undefined;
    }
    if (!DRAWING_ONLY.test(left)) rest.push(left);
  }
  return { cells, ...(share ? { percent: parseFloat(share) } : {}), counts, ...(mark ? { mark } : {}), rest };
}

/** The one table of the panel, for a drawn table, columns without lines and check lists alike: `{ columns, head, rows, summary }`. */
function tableBlock({ head, rows, summary = null }, extra) {
  const body = [...rows];
  const total = summary || (lacksIndex(body) ? body.pop() : null);
  const columns = kindsOf(body);
  const cellsOf = (cells) => cells.map((text, i) => (columns[i].kind === 'state' && stateOf(text) ? { state: stateOf(text), glyph: text } : text));
  return { kind: 'table', columns, head, rows: body.map(cellsOf), summary: total && summaryRow(cellsOf(total)), ...extra };
}

const textOf = (cell) => (typeof cell === 'string' ? cell : cell.glyph);
/** Every cell of a table block in the order it is shown. */
const cellsShown = ({ head, rows, summary }) => [...(head || []), ...rows.flat(), ...(summary ? summary.cells : [])].map(textOf).filter(Boolean);

const SEPARATORS = /[│┃║|]/;
const BOX_RULE = /^[\s\u2500-\u257F]*[\u2500-\u257F]{2}[\s\u2500-\u257F]*$/;
const PIPE_RULE = /^\s*[|+]?\s*:?-{3,}:?(?:\s*[|+]\s*:?-{3,}:?)*\s*[|+]?\s*$/;
const isRule = (text) => BOX_RULE.test(text) || PIPE_RULE.test(text);
const isTableRow = (text) => isRule(text) || SEPARATORS.test(text);
const BLOCK_RUN = /[█▉▊▋▌▍▎▏▓▒░■□▰▱]{4,}/g;
const ASCII_BAR = /\[([#=>]{0,200})([-.· ]{0,200})\]/g;
const MIN_ASCII_CELLS = 5;
const FILLED = /[█▉▊▋▌▍▎▏▓■▰]/g;
const PERCENT = /(\d{1,3}(?:\.\d{1,3})?)\s?%/;
const LIST_ROW = /^(\s*)(?:(?:\p{Extended_Pictographic}|[☐☑☒✓✔✗✘])\uFE0F?|\[[ xX~-]\]|\d{1,3}[.)]|[-*•‣▪◦·])\s+\S/u;
const PAIR_ROW = /^\s*([^\s:][^:]{0,39}):\s+(\S.*)$/;
const MORE_ROW = /^\s*(?:[…↓▼+]\s*)?\d+ more\b.{0,40}$/u;
const DRAWING = /[\u2500-\u25FF|]/;

const words = (text) => text.split(/\s+/).filter(Boolean);

function cellsIn(text) {
  let body = text.trim();
  if (body.length > 1 && SEPARATORS.test(body[0]) && SEPARATORS.test(body[body.length - 1])) body = body.slice(1, -1);
  return body.split(SEPARATORS).map((cell) => cell.replace(/\s+/g, ' ').trim());
}

/** The rows of one drawn cell group put together, column by column. */
const joined = (group) => group[0].map((_, i) => group.map((cells) => cells[i]).filter(Boolean).join(' '));

/**
 * The head and rows of the cell rows between the rules (`groups`). With rules between every row, a group is one row (its cells may wrap);
 * with one rule, what is above it is the head and every line under it a row.
 */
function tableOf(groups) {
  if (groups.length === 1) return { head: null, rows: groups[0] };
  const head = joined(groups[0]);
  const body = groups.slice(1);
  if (body.length === 1) return { head, rows: body[0] };
  // Rows with no rules between them, and one row under a rule of its own: that one sums them up.
  if (body.length === 2 && body[0].length > 1 && body[1].length === 1) return { head, rows: body[0], summary: body[1][0] };
  return { head, rows: body.map(joined) };
}

/** A drawn table: rows with a separator and at least one rule, every row of as many cells. `failed` rows are shown as drawn. */
function table(lines, from) {
  let end = from;
  const groups = [[]];
  let rules = 0;
  for (; end < lines.length && isTableRow(lines[end].text); end += 1) {
    if (isRule(lines[end].text)) {
      rules += 1;
      if (groups[groups.length - 1].length) groups.push([]);
    } else groups[groups.length - 1].push(cellsIn(lines[end].text));
  }
  const filled = groups.filter((group) => group.length);
  const cellRows = filled.flat();
  if (!rules || !cellRows.length) return { end, failed: true, quiet: true };
  const width = cellRows[0].length;
  if (cellRows.some((cells) => cells.length !== width)) return { end, failed: true };
  const block = tableBlock(tableOf(filled));
  const drawn = lines.slice(from, end).map((line) => (isRule(line.text) ? '' : line.text.replace(/[\u2500-\u257F|]/g, ' ')));
  return { end, block, drawn, shown: cellsShown(block) };
}

/** One progress bar of block characters or of `[###--]` in a row, with the text before and after it. */
function bar(lines, from) {
  const { text } = lines[from];
  const ascii = [...text.matchAll(ASCII_BAR)].filter((m) => m[1].length + m[2].length >= MIN_ASCII_CELLS);
  const runs = [...text.matchAll(BLOCK_RUN), ...ascii];
  if (runs.length !== 1) return undefined;
  const [run] = runs;
  const before = text.slice(0, run.index).trim();
  const after = text.slice(run.index + run[0].length).trim();
  if (DRAWING.test(before) || DRAWING.test(after)) return undefined;
  const percent = PERCENT.exec(after) || PERCENT.exec(before);
  const inner = run[1] === undefined ? run[0] : run[1] + run[2];
  const done = run[1] === undefined ? (run[0].match(FILLED) || []).length : run[1].length;
  // A run with nothing empty in it and no figure says no value: it may be a drawing.
  if (!percent && done === inner.length) return undefined;
  const value = Math.min(1, percent ? Number(percent[1]) / 100 : done / inner.length);
  return { end: from + 1, block: { kind: 'bar', value, before, after }, drawn: [before, after], shown: [before, after] };
}

/** The rows from `from` that `match`, at least `least` of them. */
function runOf(lines, from, match, least) {
  let end = from;
  while (end < lines.length && match(lines[end].text)) end += 1;
  return end - from >= least ? end : undefined;
}

const levelOf = (text) => Math.floor((text.length - text.trimStart().length) / 2);

/** Characters the CLI counts two columns wide, and those it counts none: what stands after them starts where the CLI put it. */
const WIDE = /\p{Emoji_Presentation}|[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/u;
const NO_WIDTH = /[\uFE0F\u200D]|\p{M}/u;
const widthOf = (text) => [...text].reduce((n, c) => n + (NO_WIDTH.test(c) ? 0 : WIDE.test(c) ? 2 : 1), 0);

/** `[{ at, text }]`: the cells of a row, cut at runs of two blanks or more, each with the column it starts in. O(length x cells). */
const cellsAt = (text) => [...text.matchAll(/\S+(?: \S+)*/g)].map((m) => ({ at: widthOf(text.slice(0, m.index)), text: m[0] }));

/**
 * The rows `drawn` put into the columns of the row with the most of them, or undefined when a cell of a row starts in no such column: then
 * they only look like columns. O(characters).
 */
function gridOf(drawn) {
  const rows = drawn.map(cellsAt);
  const widest = rows.reduce((most, cells) => (cells.length > most.length ? cells : most), []);
  const column = new Map(widest.map((cell, i) => [cell.at, i]));
  if (rows.some((cells) => cells.some((cell, i) => (i ? !column.has(cell.at) : false)))) return undefined;
  return rows.map((cells) => {
    const row = widest.map(() => '');
    cells.forEach((cell, i) => { row[i ? column.get(cell.at) : 0] = cell.text; });
    return row;
  });
}

/** A row that starts with the mark of a state, and that mark with what follows it in the same cell. */
const CHECK_CELL = /^(\[[ xX~]\]|\S\uFE0F?)\s(\S.*)$/u;
const isCheckRow = (text) => {
  const found = CHECK_CELL.exec(text.trim());
  return Boolean(found && stateOf(found[1]));
};

/**
 * Steps and other lists: two rows or more that start with a mark. A check list (every mark says a state) and a list with columns are tables
 * without lines, so that the columns stay one under another; any other list keeps its marks as drawn. The indent becomes the level.
 */
function list(lines, from) {
  const end = runOf(lines, from, (text) => LIST_ROW.test(text), 2);
  if (end === undefined) return undefined;
  const drawn = lines.slice(from, end).map((line) => line.text);
  const checked = drawn.every(isCheckRow);
  if (checked || drawn.some((text) => /\S\s{2,}\S/.test(text))) {
    const grid = gridOf(drawn);
    if (!grid) return { end, failed: true };
    const rows = checked ? grid.map(([first, ...rest]) => [...CHECK_CELL.exec(first).slice(1), ...rest]) : grid;
    const block = tableBlock({ head: null, rows }, { loose: true, levels: drawn.map(levelOf) });
    return { end, block, drawn, shown: cellsShown(block) };
  }
  const items = drawn.map((text) => ({ level: levelOf(text), text: text.trim() }));
  return { end, block: { kind: 'list', items }, drawn, shown: items.map((item) => item.text) };
}

/** A button as the CLI draws one: `[ label ]`, or a number key and its label. */
const BUTTON = /^(?:\[ ([^[\]]*[^[\]\s]) \]|([1-9]: \S.*))$/;

/** A row of drawn buttons. They work in the terminal only. */
function buttons(lines, from) {
  const { text } = lines[from];
  const found = text.trim().split(/\s{2,}|(?<=\])\s(?=\[ )/).map((part) => BUTTON.exec(part));
  if (!found.every(Boolean)) return undefined;
  const labels = found.map((match) => match[1] || match[2]);
  return { end: from + 1, block: { kind: 'buttons', labels }, drawn: [text.replace(/\[ (?=[^\]\s])|(?<=[^[\s]) \](?=\s|$)/g, ' ')], shown: labels };
}

const CAPITALS = /^[\p{Lu}#][^\p{Ll}]*$/u;

/** `{ starts, cells }` of a row cut at runs of two blanks or more, or undefined for a row of one cell or with drawing in it. */
function columnsOf(text) {
  if (DRAWING.test(text)) return undefined;
  const found = cellsAt(text);
  return found.length < 2 ? undefined : { starts: found.map((cell) => cell.at).join(), cells: found.map((cell) => cell.text) };
}

/** Columns without lines: three rows or more whose cells start in the same columns. */
function columns(lines, from) {
  const first = columnsOf(lines[from].text);
  if (!first) return undefined;
  const end = runOf(lines, from, (text) => columnsOf(text)?.starts === first.starts, 3);
  if (end === undefined) return undefined;
  const drawn = lines.slice(from, end).map((line) => line.text);
  const rows = drawn.map((text) => columnsOf(text).cells);
  // A first row in capitals names the columns, as the listings of many tools do.
  const head = rows[0].every((cell) => CAPITALS.test(cell)) ? rows.shift() : null;
  const block = tableBlock({ head, rows }, { loose: true });
  return { end, block, drawn, shown: cellsShown(block) };
}

/** Key and value rows. */
function pairs(lines, from) {
  const end = runOf(lines, from, (text) => PAIR_ROW.test(text) && !DRAWING.test(text), 1);
  if (end === undefined) return undefined;
  const drawn = lines.slice(from, end).map((line) => line.text);
  const items = drawn.map((text) => { const [, key, value] = PAIR_ROW.exec(text); return { key: `${key}:`, value }; });
  return { end, block: { kind: 'pairs', items }, drawn, shown: items.flatMap((item) => [item.key, item.value]) };
}

/** A heading: a row with a rule under it, or one drawn bold throughout. */
function heading(lines, from) {
  const text = lines[from].text.trim();
  const ruled = from + 1 < lines.length && isRule(lines[from + 1].text);
  if (DRAWING.test(text) || !(ruled || lines[from].bold)) return undefined;
  return { end: from + (ruled ? 2 : 1), block: { kind: 'heading', text }, drawn: [text], shown: [text] };
}

/** Plain prose: mostly letters and figures, no columns, no indent. Anything else keeps its drawing. */
function paragraph(lines, from) {
  const { text } = lines[from];
  const marks = text.replace(/\s/g, '');
  const letters = (marks.match(/[\p{L}\p{M}\p{N}]/gu) || []).length;
  if (!/^[\p{L}\p{N}]/u.test(text) || /\s{2}/.test(text) || DRAWING.test(text) || words(text).length < 2 || letters < marks.length * 0.7) return undefined;
  return { end: from + 1, block: { kind: 'text', text }, drawn: [text], shown: [text] };
}

/** The CLI's own row for the rows that did not fit its band. */
function more(lines, from) {
  const { text } = lines[from];
  if (from !== lines.length - 1 || !MORE_ROW.test(text)) return undefined;
  return { end: from + 1, block: { kind: 'more', text: text.trim() }, drawn: [text], shown: [text] };
}

const SHAPES = [bar, buttons, more, list, columns, pairs, heading, paragraph];

/**
 * True when what will be shown says the words of the rows, every one, in order, and holds no run of blanks: a run places a word in a
 * column, which only the terminal's own font can show.
 */
const addsUp = ({ drawn, shown }) => words(drawn.join(' ')).join(' ') === words(shown.join(' ')).join(' ') && !shown.some((text) => /\s{2}/.test(text));

/** The shape that starts at row `from`, if any. A stretch of table rows that is no table is looked at once (`seen.tableEnd`). */
function shapeAt(lines, from, seen) {
  if (from >= seen.tableEnd && isTableRow(lines[from].text)) {
    const found = table(lines, from);
    seen.tableEnd = found.end;
    // Rows that only look like a table's may still be another shape; a table that does not add up stays as drawn.
    if (!found.quiet) return found;
  }
  for (const shape of SHAPES) {
    const found = lines[from].text.trim() ? shape(lines, from) : undefined;
    if (found) return found;
  }
  return undefined;
}

// ---------- 3 guard ----------

/** `[{ kind, ... }]` of the rows `lines` (`{ text, ansi, bold }`), in order; rows of no shape that follow each other are one `drawn` block. */
function understand(lines) {
  const blocks = [];
  let drawn = [];
  const flush = () => {
    const from = drawn.findIndex((line) => line.text.trim());
    const end = drawn.findLastIndex((line) => line.text.trim()) + 1;
    if (from >= 0) blocks.push({ kind: 'drawn', text: drawn.slice(from, end).map((line) => line.ansi).join('\n') });
    drawn = [];
  };
  const seen = { tableEnd: 0 };
  for (let i = 0; i < lines.length;) {
    const found = shapeAt(lines, i, seen);
    const end = found ? found.end : i + 1;
    if (found && !found.failed && addsUp(found)) {
      flush();
      blocks.push(found.block);
    } else for (let k = i; k < end; k += 1) drawn.push(lines[k]);
    i = end;
  }
  flush();
  // A first line of words with something else under it names what follows, bold or not.
  const [first, second] = blocks;
  if (first?.kind === 'text' && second && second.kind !== 'text') blocks[0] = { kind: 'heading', text: first.text };
  return blocks;
}

/** The one line a folded panel shows: the last row with words, the cells of a table row one after the other. */
function summaryOf(lines) {
  const row = (lines.findLast((line) => /[\p{L}\p{N}]/u.test(line.text))?.text || '').trim();
  const said = row.startsWith('│') ? cellsIn(row).filter(Boolean).join(' · ') : row.replace(/\s+/g, ' ');
  return said.slice(0, MAX_SUMMARY_CHARS);
}

/** What the button of the composer can say of the whole panel: the share done, the counts by state and one line. */
function briefOf(blocks, text) {
  const total = blocks.find((block) => block.summary)?.summary;
  const bar = blocks.find((block) => block.kind === 'bar');
  const percent = total?.percent ?? (bar && Math.round(bar.value * 100));
  return { ...(percent === undefined ? {} : { percent }), counts: total?.counts || [], text };
}

/**
 * The plugin panel on the screen: `rows` as screen-reply.js gives them for the terminal `term`. `{ blocks, brief }`; null when the input
 * box is there and nothing is drawn above it (also when the user hid it); undefined when the screen shows no box, so nothing can be told.
 */
function readPanel(rows, term) {
  const box = inputBoxTop(rows, term.cols);
  if (box < 0) return undefined;
  const top = aboveBand(rows, box);
  if (top === box || HIDDEN.test(rows[top].text)) return null;
  const lines = [];
  for (let y = top; y < box; y += 1) {
    const text = y === top ? rows[y].text.replace(MARK, '') : rows[y].text;
    lines.push({ text, ...styledRow(term, y, text) });
  }
  while (lines.length && (!lines[lines.length - 1].text || CLI_NOTICE.test(lines[lines.length - 1].text))) lines.pop();
  const blocks = understand(lines);
  if (!blocks.length) return null;
  return { blocks, brief: briefOf(blocks, summaryOf(lines)) };
}

module.exports = { readPanel, understand };
