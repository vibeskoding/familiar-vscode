'use strict';
// A plugin panel: what plugins of the CLI draw above its input box (no `vscode` import), read from the screen for the chat panel to show.
// Nothing here knows any one plugin, and which ones a user runs cannot be known, so the rule is: never wrong, never empty. Three steps:
//   1 read: the rows of the band (screen-reply.js `aboveBand`, found by the CLI's `[-]` mark) with their colours and weights;
//   2 understand: block by block, a table (with the kind of each column and a summary row apart), a progress bar, drawn buttons, a list, key
//     and value rows, a heading or a paragraph;
//   3 guard: the words of what will be shown must be the words of the rows, in order. A block that does not add up, is of no known shape,
//     or says something by colour or style only, is shown as drawn (`drawn`, with its colours and its columns). In doubt it is drawn.
// The words are untrusted: the page writes them as text, and outside `drawn` a character that hides or reorders is shown as its code. This runs
// in the extension host on every repaint, so no pattern here may backtrack and one band has a time budget. O(characters of the band).
const { inputBoxTop, aboveBand } = require('./screen-reply');
const { visibleLine } = require('./visible-text');
const { columnsOf: widthOf } = require('./cell-widths');
const { refKey } = require('./image-ref');

const MARK = '[-]';
/** What the CLI says in the band's place, in its secondary colour, when the panel is hidden there (2.1.357), with the keys that show it. */
const HIDDEN = /^▸ plugin panel hidden(?: · ((?:[a-z]+\+)+\S+(?: (?:[a-z]+\+)+\S+)?) or click to show)?$/;
/** The keys Familiar presses (input-frames.js `pluginPanel`). Never other ones a row names: a plugin could draw a row like it. */
const SHOW_KEYS = 'ctrl+x ctrl+a';
/** A column of that row with a word in it. */
const HIDDEN_COLUMN = 5;
/** Lines the CLI itself sets between the band and the box. Only these are left out: anything else under a plugin's rows is the plugin's. */
const CLI_NOTICE = /^\s*⚠\s.*(?:claude\.ai|ANTHROPIC_)|tmux focus-events off/;
/** The notices it sets at the right edge. */
const EDGE_NOTICE = /\d% until auto-compact|Checking for updates…|✘ Auto-update failed|\S \S+ · \/effort$|ctrl\+y to paste deleted text$/;
/** Such a row ends this near the edge at least: the emulator counts an emoji one column narrower than the CLI. */
const NOTICE_EDGE = 4;
const MAX_SUMMARY_CHARS = 400;
/** The time a band may take to understand: the first read of a host that just started or is busy is slow. */
const BUDGET_MS = 120;
/** So many reads in a row may run out of it; then the band is shown as drawn. */
const MAX_LATE = 3;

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
  running: ['🔄', '▶', '[~]', 'running'],
  waiting: ['⏳', '☐', '◻', '[ ]', 'waiting', 'pending', 'queued'],
  failed: ['❌', '✗', '✖', 'failed', 'error'],
  warning: ['⚠', 'warning'],
  paused: ['⏸', 'paused'],
});
const STATE_OF = new Map(Object.entries(STATES).flatMap(([state, glyphs]) => glyphs.map((glyph) => [glyph, state])));
const stateOf = (cell) => STATE_OF.get(cell.replace(/\uFE0F/g, '').toLowerCase());
/** Marks whose meaning is their colour: written as text they would say nothing, so their block stays as drawn. */
const COLOUR_ONLY = /[●○◉◎◯⬤■□▪▫◼◾]/u;
/** Struck through or inverse says what the words do not. The flags of a cell come first in its codes (styleOf). */
const STYLE_SAYS = /\u001b\[0(?:;[1-4])*;[79](?=[;m])/;

const INDEX = /^(\d{1,4})(?:\s?[-–]\s?(\d{1,4}))?[.)]?$/;
/** A time, a duration, a number, a size or a share; a measure is one or several of them with a blank, `/`, `+`, `-` or `→` between. */
const AMOUNT = /~?[+-]?[$€£]?\d+(?:[.,:]\d+)*(?:\s?(?:%|\p{L}{1,4}))?/uy;
const BETWEEN = /\s*(?:[/+→–-]\s*)?/uy;
const MAX_MEASURE_CHARS = 40;

/** Scanned part by part, each taken once and never given back. O(length). */
function isMeasure(cell) {
  if (cell.length > MAX_MEASURE_CHARS) return false;
  for (let at = 0; ;) {
    AMOUNT.lastIndex = at;
    if (!AMOUNT.test(cell)) return false;
    const end = AMOUNT.lastIndex;
    if (end === cell.length) return true;
    BETWEEN.lastIndex = end;
    BETWEEN.test(cell);
    if (BETWEEN.lastIndex === end) return false;
    at = BETWEEN.lastIndex;
  }
}
const ALIGN = Object.freeze({ index: 'end', state: 'center', measure: 'end', text: 'start' });

/** Row numbers start at 0 or 1 and each goes on where the one before ended. Other numbers in a first column say something. */
function numbersRows(cells) {
  let next;
  return cells.every((cell) => {
    const found = INDEX.exec(cell);
    if (!found) return false;
    const first = Number(found[1]);
    if (next === undefined ? first > 1 : first !== next) return false;
    next = Number(found[2] ?? found[1]) + 1;
    return true;
  });
}

function kindOf(filled, i) {
  const all = (test) => filled.length > 0 && filled.every(test);
  if (all(stateOf)) return 'state';
  if (i === 0 && filled.length > 0 && numbersRows(filled)) return 'index';
  return all(isMeasure) ? 'measure' : 'text';
}

/** `{ kind, align }` of each column of the cell rows. Numbers with no words beside them are what the table says. O(cells). */
function kindsOf(rows) {
  const kinds = rows[0].map((_, i) => kindOf(rows.map((cells) => cells[i]).filter(Boolean), i));
  const worded = kinds.includes('text');
  return kinds.map((found) => {
    const kind = found === 'index' && !worded ? 'measure' : found;
    return { kind, align: ALIGN[kind] };
  });
}

/** True when the last row has no number where every row above it has one: it sums them up. */
function lacksIndex(rows) {
  const [last, ...above] = [rows[rows.length - 1], ...rows.slice(0, -1)];
  return above.length > 0 && (last[0] === '' || last[0] === '|') && above.every((cells) => INDEX.test(cells[0]));
}

/** True when the one row of a table without names has no number: what is left of a list whose steps are out of sight is what sums them up. */
const isTotalAlone = (head, rows) => !head && rows.length === 1 && rows[0].length > 2 && rows[0][0] === '';

/** A share in a text; `SHARE_PIECE` is a piece of a summary that is a share and nothing else, after a drawn bar or not. */
const SHARE = /(\d{1,3}(?:\.\d{1,3})?)\s?%/g;
const SHARE_PIECE = /^(\[[#=>\-.· ]{5,200}\]|[█▉▊▋▌▍▎▏▓▒░■□▰▱]{4,200})?\s*((?:100|[1-9]?\d)(?:\.\d{0,2}[1-9])?)%$/u;
const COUNT = /^(\S{1,8})\s?(\d{1,9})$/;
/** A bar of two parts: the filled cells, then the empty ones, all of one kind. */
const BAR_CELLS = /^(?:\[([#=>]*)([-.· ]*)\]|([█▉▊▋▌▍▎▏▓■▰]*)(░*|▒*|□*|▱*))$/u;

/** `{ share, cells }` of a drawn bar, undefined for a drawing that is not one of two parts. O(length). */
function filledOf(drawing) {
  const found = BAR_CELLS.exec(drawing);
  if (!found) return undefined;
  const done = found[1] ?? found[3];
  const cells = done.length + (found[2] ?? found[4]).length;
  return { share: done.length / cells, cells };
}

/** True when `percent` is what the drawn bar shows, within one of its cells. */
const agrees = (percent, bar) => Boolean(bar) && Math.abs(percent / 100 - bar.share) <= 1 / bar.cells;

/** The one share of a text, undefined when it has none or more than one. */
function onlyShare(text) {
  const found = [...text.matchAll(SHARE)];
  return found.length === 1 ? Number(found[0][1]) : undefined;
}

/** `{ percent, piece, drawing }`: the piece of a summary that is its one share, with the bar drawn before it when the two agree. */
function shareOf(pieces) {
  if (onlyShare(pieces.join(' ')) === undefined) return undefined;
  const piece = pieces.find((text) => SHARE_PIECE.test(text));
  if (!piece) return undefined;
  const [, drawing = '', figure] = SHARE_PIECE.exec(piece);
  const percent = Number(figure);
  return drawing && !agrees(percent, filledOf(drawing)) ? undefined : { percent, piece, drawing };
}

const textOf = (cell) => (typeof cell === 'string' ? cell : cell.glyph);
const letters = (texts) => [...texts.join('').replace(/[\s·]/g, '')].sort().join('');

/** True when the page writes every character of a summary row's cells, the dots between its pieces and the bar its share stands for aside. */
function keepsAll({ cells, percent, counts, mark, rest }, drawing) {
  const said = [percent === undefined ? '' : `${percent}%`, drawing, mark?.glyph ?? '', ...counts.map(({ glyph, count }) => `${glyph}${count}`), ...rest];
  return letters(cells.map(textOf)) === letters(said);
}

/**
 * `{ summary, whole }` of a summary row. The summary is `{ cells, percent?, counts, mark?, rest }`: its share when the row holds exactly one,
 * what its cells count by state, the state of the whole row, and every other word of it as drawn; `whole` when none is lost. O(n log n).
 */
function summaryRow(cells) {
  const [mark, ...states] = cells.filter((cell) => typeof cell !== 'string');
  const pieces = cells.filter((cell) => typeof cell === 'string').flatMap((text) => text.split(' · ')).map((part) => part.trim()).filter(Boolean);
  const share = shareOf(pieces);
  const counts = [];
  const rest = states.map((state) => state.glyph);
  for (const piece of pieces) {
    const count = COUNT.exec(piece);
    if (count && stateOf(count[1])) counts.push({ state: stateOf(count[1]), glyph: count[1], count: Number(count[2]) });
    else if (piece !== share?.piece) rest.push(piece);
  }
  const summary = { cells, ...(share ? { percent: share.percent } : {}), counts, ...(mark ? { mark } : {}), rest };
  return { summary, whole: keepsAll(summary, share?.drawing ?? '') };
}

/** The cells of a table as the page takes them: a state cell of a state column as its state. */
const cellsOf = (columns) => (cells) => cells.map((text, i) => (columns[i].kind === 'state' && stateOf(text) ? { state: stateOf(text), glyph: text } : text));

/** Every cell of a table block in the order it is shown. */
const cellsShown = ({ head, rows, summary }) => [...(head || []), ...rows.flat(), ...(summary ? summary.cells : [])].map(textOf).filter(Boolean);

function model(head, rows, total, extra) {
  const columns = kindsOf(rows.length ? rows : [total]);
  const { summary = null, whole = true } = total ? summaryRow(cellsOf(columns)(total)) : {};
  const block = { kind: 'table', columns, head, rows: rows.map(cellsOf(columns)), summary, ...extra };
  return { block, shown: cellsShown(block), whole };
}

/**
 * The one table of the panel, for a drawn table, columns without lines and check lists alike: `{ block, shown, whole }`. A row stands apart
 * as the summary only when it counts states or says a share; any other stays in its place, under its columns.
 */
function tableBlock({ head, rows, summary = null }, extra) {
  const body = [...rows];
  const total = summary || (lacksIndex(body) || isTotalAlone(head, body) ? body.pop() : null);
  if (total) {
    const apart = model(head, body, total, extra);
    if (apart.block.summary.percent !== undefined || apart.block.summary.counts.length) return apart;
    body.push(total);
  }
  return model(head, body, null, extra);
}

const SEPARATORS = /[│┃║|]/;
const BOX_ONLY = /^[\s\u2500-\u257F]*$/;
const BOX_PAIR = /[\u2500-\u257F]{2}/;
const DASHES = /^:?-{3,}:?$/;

/** A rule drawn with dashes: runs of them, cut by `|` or `+`, which may also open and close the row. O(length). */
function isDashRule(text) {
  const parts = text.trim().split(/[|+]/).map((part) => part.trim());
  if (parts[0] === '') parts.shift();
  if (parts[parts.length - 1] === '') parts.pop();
  return parts.length > 0 && parts.every((part) => DASHES.test(part));
}

const isRule = (text) => (BOX_ONLY.test(text) && BOX_PAIR.test(text)) || isDashRule(text);
const isTableRow = (text) => isRule(text) || SEPARATORS.test(text);
const BLOCK_RUN = /[█▉▊▋▌▍▎▏▓▒░■□▰▱]{4,}/g;
const ASCII_BAR = /\[([#=>]{0,200})([-.· ]{0,200})\]/g;
const MIN_ASCII_CELLS = 5;
const LIST_ROW = /^(\s*)(?:(?:\p{Extended_Pictographic}|[☐☑☒✓✔✗✘])\uFE0F?|\[[ xX~-]\]|\d{1,3}[.)]|[-*•‣▪◦·])\s+\S/u;
/** A key of figures only is a numbered line, not a key. */
const PAIR_ROW = /^\s*(?!\d+:)([^\s:][^:]{0,39}):\s+(\S.*)$/;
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

/** True when the lines under the first of a group only go on with some of its cells: lines that fill every cell are rows of their own. */
const wrapped = (group) => group.slice(1).every((cells) => cells.some((cell) => !cell));

/**
 * The head and rows of the cell rows between the rules (`groups`). With rules between every row, a group is one row (its cells may wrap);
 * with one rule, what is above it is the head and every line under it a row. Undefined when the groups are neither.
 */
function tableOf(groups) {
  if (groups.length === 1) return { head: null, rows: groups[0] };
  const head = joined(groups[0]);
  const body = groups.slice(1);
  if (body.length === 1) return { head, rows: body[0] };
  // Rows with no rules between them, and one row under a rule of its own: that one sums them up.
  if (body.length === 2 && body[0].length > 1 && body[1].length === 1) return { head, rows: body[0], summary: body[1][0] };
  return body.every(wrapped) ? { head, rows: body.map(joined) } : undefined;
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
  const parts = tableOf(filled);
  if (!parts) return { end, failed: true };
  const drawn = lines.slice(from, end).map((line) => (isRule(line.text) ? '' : line.text.replace(/[\u2500-\u257F|]/g, ' ')));
  return { end, drawn, ...tableBlock(parts) };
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
  const filled = filledOf(run[0]);
  if (!filled) return undefined;
  const percent = onlyShare(`${before} ${after}`);
  const agreed = percent !== undefined && agrees(percent, filled);
  // The drawing says the value; a figure only sharpens it. A full run with no figure of its own may be a drawing.
  if (!agreed && filled.share === 1) return undefined;
  const value = agreed ? percent / 100 : filled.share;
  return { end: from + 1, block: { kind: 'bar', value, before, after }, drawn: [before, after], shown: [before, after] };
}

/** The rows from `from` that `match`, at least `least` of them. */
function runOf(lines, from, match, least) {
  let end = from;
  while (end < lines.length && match(lines[end].text)) end += 1;
  return end - from >= least ? end : undefined;
}

const levelOf = (text) => Math.floor((text.length - text.trimStart().length) / 2);

/** `[{ at, text }]`: the cells of a row, cut at runs of two blanks or more, each with the column it starts in. O(length). */
function cellsAt(text) {
  let at = 0;
  let from = 0;
  return [...text.matchAll(/\S+(?: \S+)*/g)].map((m) => {
    at += widthOf(text.slice(from, m.index));
    from = m.index;
    return { at, text: m[0] };
  });
}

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
    return { end, drawn, ...tableBlock({ head: null, rows }, { loose: true, levels: drawn.map(levelOf) }) };
  }
  const items = drawn.map((text) => ({ level: levelOf(text), text: text.trim() }));
  return { end, block: { kind: 'list', items }, drawn, shown: items.map((item) => item.text) };
}

/** A button as the CLI draws one: `[ label ]`, or a number key and its label. */
const BUTTON = /^(?:\[ ([^[\]]*[^[\]\s]) \]|([1-9]: \S.*))$/;

const NUMBERED = /^([1-9]): \S/;
const numberOf = (label) => Number(NUMBERED.exec(label)?.[1]);

/** The labels of a row that is drawn buttons only, undefined for any other. */
function labelsOf(text) {
  const found = text.trim().split(/\s{2,}|(?<=\])\s(?=\[ )/).map((part) => BUTTON.exec(part));
  return found.every(Boolean) ? found.map((match) => match[1] || match[2]) : undefined;
}

/** The rows from `from` that hold one numbered button each, the numbers running on. O(rows). */
function numberedRun(lines, from, first) {
  const labels = [first];
  for (let at = from + 1; at < lines.length; at += 1) {
    const next = labelsOf(lines[at].text);
    if (next?.length !== 1 || numberOf(next[0]) !== numberOf(labels[labels.length - 1]) + 1) break;
    labels.push(next[0]);
  }
  return labels;
}

/**
 * A row of drawn buttons. They work in the terminal only. One number with its words may be any line (`1: some error`): numbered buttons are
 * two or more, on one row or on rows whose numbers run on.
 */
function buttons(lines, from) {
  const found = labelsOf(lines[from].text);
  if (!found) return undefined;
  const alone = found.length === 1 && NUMBERED.test(found[0]);
  const labels = alone ? numberedRun(lines, from, found[0]) : found;
  if (alone && labels.length < 2) return undefined;
  const end = from + (alone ? labels.length : 1);
  const drawn = lines.slice(from, end).map((line) => line.text.replace(/\[ (?=[^\]\s])|(?<=[^[\s]) \](?=\s|$)/g, ' '));
  return { end, block: { kind: 'buttons', labels }, drawn, shown: labels };
}

const CAPITALS = /^[\p{Lu}#][^\p{Ll}]*$/u;

/** `{ starts, cells }` of a row cut at runs of two blanks or more, or undefined for a row of one cell or with drawing in it. */
function columnsOf(text) {
  if (DRAWING.test(text)) return undefined;
  const found = cellsAt(text);
  return found.length < 2 ? undefined : { starts: found.map((cell) => cell.at).join(), cells: found.map((cell) => cell.text) };
}

const capitals = (cells) => cells.every((cell) => CAPITALS.test(cell));

/**
 * True when the first row names the columns, as the listings of many tools do: it is in capitals, the rows under it are not all so, and no
 * cell of it is a state like the ones under it. A head may be out of sight, so a row that may be data is never taken for one.
 */
function namesColumns([first, ...rows]) {
  return capitals(first) && !rows.every(capitals) && !first.some((cell, i) => stateOf(cell) && rows.some((cells) => stateOf(cells[i])));
}

/** Columns without lines: three rows or more whose cells start in the same columns. */
function columns(lines, from) {
  const first = columnsOf(lines[from].text);
  if (!first) return undefined;
  const end = runOf(lines, from, (text) => columnsOf(text)?.starts === first.starts, 3);
  if (end === undefined) return undefined;
  const drawn = lines.slice(from, end).map((line) => line.text);
  const rows = drawn.map((text) => columnsOf(text).cells);
  const head = namesColumns(rows) ? rows.shift() : null;
  return { end, drawn, ...tableBlock({ head, rows }, { loose: true }) };
}

/** Key and value rows. */
function pairs(lines, from) {
  const end = runOf(lines, from, (text) => PAIR_ROW.test(text) && !DRAWING.test(text), 1);
  if (end === undefined) return undefined;
  const drawn = lines.slice(from, end).map((line) => line.text);
  const items = drawn.map((text) => { const [, key, value] = PAIR_ROW.exec(text); return { key: `${key}:`, value }; });
  return { end, block: { kind: 'pairs', items }, drawn, shown: items.flatMap((item) => [item.key, item.value]) };
}

/** A rule that only underlines. One with corners or joints is the edge of a table, which is the table's own. */
const PLAIN_RULE = /^[\s\u2500\u2501\u2504\u2505\u2508\u2509\u254C\u254D\u2550-]+$/;
const isUnderline = (text) => PLAIN_RULE.test(text) && isRule(text);

/** A heading: a row with a rule under it, or one drawn bold throughout. */
function heading(lines, from) {
  const text = lines[from].text.trim();
  const ruled = from + 1 < lines.length && isUnderline(lines[from + 1].text);
  if (DRAWING.test(text) || !(ruled || lines[from].bold)) return undefined;
  return { end: from + (ruled ? 2 : 1), block: { kind: 'heading', text }, drawn: [text], shown: [text] };
}

/** True for plain prose: mostly letters and figures, no columns, no indent. */
function isProse(text) {
  const marks = text.replace(/\s/g, '');
  const letters = (marks.match(/[\p{L}\p{M}\p{N}]/gu) || []).length;
  return /^[\p{L}\p{N}]/u.test(text) && !/\s{2}/.test(text) && !DRAWING.test(text) && letters >= marks.length * 0.7;
}

/** Where the line that starts at row `from` ends: a row goes on in the next one when the first word of that one had no room on it. O(rows). */
function endOfLine(lines, from, width) {
  let end = from + 1;
  while (end < lines.length && isProse(lines[end].text) && widthOf(lines[end - 1].text) + 1 + widthOf(words(lines[end].text)[0]) > width) end += 1;
  return end;
}

/** Plain prose, the rows of one line put together. Anything else keeps its drawing. */
function paragraph(lines, from, width) {
  if (!isProse(lines[from].text) || words(lines[from].text).length < 2) return undefined;
  const end = endOfLine(lines, from, width);
  const drawn = lines.slice(from, end).map((line) => line.text);
  const text = drawn.join(' ');
  return { end, block: { kind: 'text', text }, drawn, shown: [text] };
}

/** A row that starts with a label drawn inverse; the words after it have no such style. */
const LABEL = /^\s*\u001b\[0(?:;[1-6])*;7(?:;\d+)*m([^\u001b]{1,40})\u001b\[0(?:;\d+)*m(?=\s)/;

/** A line that starts with a label: the label is a tag, so its style says nothing more. */
function labelled(lines, from, width) {
  const label = LABEL.exec(lines[from].ansi)?.[1].trim();
  if (!label) return undefined;
  const first = lines[from].text.trim().slice(label.length).trim();
  if (!isProse(first)) return undefined;
  const end = endOfLine(lines, from, width);
  const text = [first, ...lines.slice(from + 1, end).map((line) => line.text)].join(' ');
  const rest = [{ ...lines[from], ansi: lines[from].ansi.replace(LABEL, '') }, ...lines.slice(from + 1, end)];
  return { end, block: { kind: 'text', label, text }, drawn: lines.slice(from, end).map((line) => line.text), shown: [label, text], styled: rest };
}

/** The CLI's own row for the rows that did not fit its band. */
function more(lines, from) {
  const { text } = lines[from];
  if (from !== lines.length - 1 || !MORE_ROW.test(text)) return undefined;
  return { end: from + 1, block: { kind: 'more', text: text.trim() }, drawn: [text], shown: [text] };
}

const SHAPES = [labelled, bar, buttons, more, list, columns, pairs, heading, paragraph];

/**
 * True when what will be shown says the words of the rows, every one, in order, and holds no run of blanks: a run places a word in a
 * column, which only the terminal's own font can show. Nor may a mark that says something by colour only be written as text.
 */
const addsUp = ({ drawn, shown, whole = true }) => whole && words(drawn.join(' ')).join(' ') === words(shown.join(' ')).join(' ')
  && !shown.some((text) => /\s{2}/.test(text) || COLOUR_ONLY.test(text));

const BULLETS = new Set('-*•‣▪◦·');
const CELL_EDGE = /[│┃║|]$/;

/** The places in `text` where a bullet starts the row or a cell of it. O(length). */
function bulletsIn(text) {
  const found = [];
  let end = 0;
  let before = '';
  for (const { 0: word, index } of text.matchAll(/\S+/g)) {
    if (BULLETS.has(word) && (!before || index - end > 1 || CELL_EDGE.test(before))) found.push(index);
    before = word;
    end = index + word.length;
  }
  return found;
}

/** The colour codes of a styled row at the places `at` of its text, ascending. The flags of a cell come first in its codes (styleOf). O(length). */
function coloursAt(ansi, at) {
  const parts = ansi.split(/\u001b\[([\d;]*)m/);
  const colours = [];
  let end = 0;
  let colour = '';
  for (let i = 0; i < parts.length && colours.length < at.length; i += 2) {
    end += parts[i].length;
    while (colours.length < at.length && at[colours.length] < end) colours.push(colour);
    colour = (parts[i + 1] ?? '').replace(/^(?:\d(?:;|$))*/, '');
  }
  return colours;
}

/** True when the rows say something by style: struck through, inverse, or bullets of different colours. */
const styleSays = (lines) => lines.some((line) => STYLE_SAYS.test(line.ansi))
  || new Set(lines.flatMap((line) => coloursAt(line.ansi, bulletsIn(line.text)))).size > 1;

/** The shape that starts at row `from` of a band `width` columns wide, if any. A stretch of table rows that is no table is looked at once (`seen.tableEnd`). */
function shapeAt(lines, from, seen, width) {
  if (from >= seen.tableEnd && isTableRow(lines[from].text)) {
    const found = table(lines, from);
    seen.tableEnd = found.end;
    // Rows that only look like a table's may still be another shape; a table that does not add up stays as drawn.
    if (!found.quiet) return found;
  }
  for (const shape of SHAPES) {
    const found = lines[from].text.trim() ? shape(lines, from, width) : undefined;
    if (found) return found;
  }
  return undefined;
}

// ---------- 3 guard ----------

/** The rows of `lines` as drawn, without the blank rows at its ends; undefined when all are blank. */
function asDrawn(lines) {
  const from = lines.findIndex((line) => line.text.trim());
  if (from < 0) return undefined;
  const end = lines.findLastIndex((line) => line.text.trim()) + 1;
  return { kind: 'drawn', text: lines.slice(from, end).map((line) => line.ansi).join('\n') };
}

/** The joiner that makes one emoji of two. Anywhere else it hides like any other character of no width. */
const EMOJI_JOINER = /(?<=\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?)\u200D(?=\p{Extended_Pictographic})/u;
/** A line made safe to show, its joined emoji left whole. O(length). */
const shownLine = (text) => text.split(EMOJI_JOINER).map(visibleLine).join('\u200D');

/** `value` with every string of it made safe to show in the page's own text: nothing in it hides or reorders. O(size). */
function visible(value) {
  if (typeof value === 'string') return shownLine(value);
  if (Array.isArray(value)) return value.map(visible);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, visible(part)]));
  return value;
}

/**
 * `[{ kind, ... }]` of the rows `lines` (`{ text, ansi, bold }`) of a band `width` columns wide, in order; rows of no shape that follow each other
 * are one `drawn` block. Undefined when it takes longer than `budgetMs`.
 */
const understand = (lines, options) => placedBlocks(lines, options)?.map(({ block }) => block);

/** The blocks of `understand`, each as `{ block, from }` with the row it starts in. */
function placedBlocks(lines, { now = () => performance.now(), budgetMs = BUDGET_MS, width = Infinity } = {}) {
  const deadline = now() + budgetMs;
  const placed = [];
  let drawn = [];
  const flush = () => {
    const block = asDrawn(drawn);
    if (block) placed.push({ block, from: 0 });
    drawn = [];
  };
  const seen = { tableEnd: 0 };
  for (let i = 0; i < lines.length;) {
    if (now() > deadline) return undefined;
    const found = shapeAt(lines, i, seen, width);
    const end = found ? found.end : i + 1;
    if (found && !found.failed && addsUp(found) && !styleSays(found.styled || lines.slice(i, end))) {
      flush();
      placed.push({ block: visible(found.block), from: i });
    } else for (let k = i; k < end; k += 1) drawn.push(lines[k]);
    i = end;
  }
  flush();
  // A first line of words with something else under it names what follows, bold or not.
  const [first, second] = placed.map(({ block }) => block);
  if (first?.kind === 'text' && !first.label && second && second.kind !== 'text') placed[0].block = { kind: 'heading', text: first.text };
  return placed;
}

/** The one line a folded panel shows: the last row with words, the cells of a table row one after the other. */
function summaryOf(lines) {
  const row = (lines.findLast((line) => /[\p{L}\p{N}]/u.test(line.text))?.text || '').trim();
  const said = row.startsWith('│') ? cellsIn(row).filter(Boolean).join(' · ') : row.replace(/\s+/g, ' ');
  return shownLine(said).slice(0, MAX_SUMMARY_CHARS);
}

/** What the button of the composer can say of the whole panel: the share done, the counts by state and one line. */
function briefOf(blocks, text) {
  const total = blocks.find((block) => block.summary)?.summary;
  const bars = blocks.filter((block) => block.kind === 'bar');
  // Of several bars none is the panel's own share.
  const bar = bars.length === 1 ? bars[0] : undefined;
  const percent = total?.percent ?? (bar && Math.round(bar.value * 100));
  return { ...(percent === undefined ? {} : { percent }), counts: total?.counts || [], text };
}

/** True for a row that is set in and ends at the right edge, where the CLI writes its notices; `width` is that of the input box. */
const isAtEdge = ({ text }, width) => text.startsWith('  ') && widthOf(text) >= width - NOTICE_EDGE;
/** True for a row of the CLI's own. */
const isNotice = (row, width) => CLI_NOTICE.test(row.text) || (isAtEdge(row, width) && EDGE_NOTICE.test(row.text));
/** What the CLI writes under the input box (rule `box`), or above the panel's first row `top`, while a turn runs. */
const INTERRUPT = /\besc to interrupt\b/;
const WORKING_ROW = /^[·✢✳✶✻✽*] \S.*…/;
const isWorking = (rows, top, box) => rows.some(({ text }, y) => (y > box && INTERRUPT.test(text)) || (y < top && WORKING_ROW.test(text)));
/**
 * The cell (from 1) of column `col` in row `y` (from 0) of the panel between the rows `top` and `box` for one click, undefined where the CLI takes none or while a turn runs: a click chooses
 * the option of a permission dialog it lands on (2.1.357, 2027-01-01), and a turn can open one between the look and the click.
 */
const cellAt = (rows, term, [top, box], col, y) => (term.modes.mouseTrackingMode === 'none' || isWorking(rows, top, box) ? undefined : { col, row: y + 1 });

/**
 * The panel the CLI hides, or null when the row above the input box (rule `box`) does not say so, whatever the CLI writes at the right edge
 * between them. `shut` is `keys` when the row names the keys Familiar presses, else `other`; `at` a cell of the row, where clicks are taken.
 */
function hiddenIn(rows, term, box) {
  const width = rows[box].text.length;
  const y = rows.slice(0, box).findLastIndex((above) => above.text && !isNotice(above, width) && !isAtEdge(above, width));
  const [said, keys] = (y >= 0 && rows[y].tone === 'grey' && HIDDEN.exec(rows[y].text)) || [];
  return said ? { blocks: [], shut: keys === SHOW_KEYS ? 'keys' : 'other', at: cellAt(rows, term, [y, box], HIDDEN_COLUMN, y) } : null;
}

/** What runs on by itself: a spinner and a clock in any row, a duration or a share beside a progress bar. */
const SPINNER = /[\u2800-\u28FF]+/g;
const CLOCK = /\d{1,3}:\d{2}(?::\d{2})?/g;
const RUNNING = /\d+(?:[.,]\d+)?\s?(?:%|(?:ms|min|sec|[smhd])\b)/g;

/** What a row says, without what runs on by itself; a question is kept whole, so that its figures count. O(length). */
function saidBy(text) {
  if (text.includes('?')) return text;
  const still = text.replace(SPINNER, ' ').replace(CLOCK, ' ');
  const isProgress = still.search(BLOCK_RUN) >= 0 || still.search(ASCII_BAR) >= 0;
  return isProgress ? still.replace(RUNNING, ' ').replace(BLOCK_RUN, ' ').replace(ASCII_BAR, ' ') : still;
}
/** A short key of what a band says: equal while every row says the same (`saidBy`), marks and figures included. O(length). */
const signOf = (lines) => refKey(lines.map((line) => saidBy(line.text).replace(/\s+/g, ' ')).join('\n'));

/** The rows of the band whose first row is `top`, above the input box (rule `box`), styled. */
function bandOf(rows, term, top, box) {
  const lines = [];
  for (let y = top; y < box; y += 1) {
    const text = y === top && rows[y].text.endsWith(MARK) ? rows[y].text.slice(0, -MARK.length).trimEnd() : rows[y].text;
    lines.push({ text, ...styledRow(term, y, text) });
  }
  while (lines.length && (!lines[lines.length - 1].text || isNotice(lines[lines.length - 1], rows[box].text.length))) lines.pop();
  return lines;
}

/**
 * A reader of the plugin panel of one screen after another: `(rows, term)`, `rows` as screen-reply.js gives them for the terminal `term`, gives
 * `{ blocks, brief, sign }` (`signOf`); `{ blocks: [], shut, at }` when the CLI hides the panel; null when the input box is there and nothing is drawn above it;
 * undefined when the screen shows no box, so nothing can be told. A band whose rows are the ones of last time is not understood again. One that
 * could not be understood in time changes nothing and is tried again at the next look, `patience` times in a row at most; then it is shown as drawn.
 */
function panelReader({ read = understand, patience = MAX_LATE } = {}) {
  let last;
  let late = 0;
  let panel = null;
  return (rows, term) => {
    const box = inputBoxTop(rows, term.cols);
    if (box < 0) return undefined;
    const top = aboveBand(rows, box);
    if (top === box) return hiddenIn(rows, term, box);
    const lines = bandOf(rows, term, top, box);
    const key = lines.map((line) => line.ansi).join('\n');
    if (key !== last) {
      const told = read(lines, { width: term.cols });
      late = told ? 0 : late + 1;
      if (!told && late < patience) return panel ?? undefined;
      last = key;
      late = 0;
      const blocks = told || [asDrawn(lines)].filter(Boolean);
      panel = blocks.length ? { blocks, brief: briefOf(blocks, summaryOf(lines)), sign: signOf(lines) } : null;
    }
    return panel;
  };
}

/** The plugin panel of one screen, as a `panelReader` gives it. There is no next look, so one that runs out of time is tried once more at once. */
const readPanel = (rows, term) => panelReader({ read: (lines, options) => understand(lines, options) || understand(lines, options), patience: 1 })(rows, term);

/** `[{ label, col, y }]` of the drawn buttons in row `y` of the screen, `text` being the row. O(length). */
function buttonsIn(text, y) {
  let from = 0;
  return (labelsOf(text) || []).map((label) => {
    const at = text.indexOf(label, from);
    from = at + label.length;
    return { label: shownLine(label), col: widthOf(text.slice(0, at)) + 1 + Math.floor(widthOf(label) / 2), y };
  });
}

/**
 * The cell `{ col, row }` (from 1) of the `n`-th button named `label` among those the panel shows, undefined when this screen has none such, null
 * when it is not to be clicked now (`cellAt`). Only the buttons `understand` tells count, in the rows it read them from: one that is shown as drawn is none.
 */
function buttonAt(rows, term, label, n) {
  const box = inputBoxTop(rows, term.cols);
  const top = box < 0 ? box : aboveBand(rows, box);
  if (top === box) return undefined;
  const lines = bandOf(rows, term, top, box);
  const places = (placedBlocks(lines, { width: term.cols }) || []).filter(({ block }) => block.kind === 'buttons').flatMap(({ block, from }) => {
    const found = [];
    for (let i = from; found.length < block.labels.length; i += 1) found.push(...buttonsIn(lines[i].text, top + i));
    return found;
  });
  const place = places.filter((button) => button.label === label)[n];
  return place && (cellAt(rows, term, [top, box], place.col, place.y) ?? null);
}

module.exports = { panelReader, readPanel, buttonAt, understand };
