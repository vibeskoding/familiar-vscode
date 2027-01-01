'use strict';
// The reply being written, read from the screen of `claude attach` (no `vscode` import). The CLI writes a reply to the transcript one
// finished block at a time (spike streaming.md), so until then the only place the text exists is the terminal screen. The layout of that
// screen is private to the CLI: every rule here fails closed (null = show nothing), and a dialog, a tool row, a spinner or the input box
// is never returned as reply text. Time: O(rows x columns + rows x lines of the reply) per parse, one screen and the block read before.
//
// On a screen of 110 columns or more the CLI opens its diff pane by itself after a file edit (seen 2.1.348 and 2.1.357): a column of `│`
// with file content to its right. No reader may see that side: see sidePane.
//
// Layout (CLI 2.1.348): a reply block starts with a `●` in column 0 drawn in the text colour (a tool row's `●` is grey or coloured) and
// its other rows are indented by two; the input box is two full-width rules around a `❯` row; the status row starts in column 0.
// The screen is as large as the session's terminal at that moment, so it can be short: see stitch.
//
// A mod of the CLI may draw a band of rows between the spinner and the box (seen 2.1.357): see aboveBand.

const { restoreTables } = require('./screen-tables');
const { columnsOf } = require('./cell-widths');

const RULE = /^─{20,}/;
const MARKER = '●';
const PROMPT = '❯';
/** A tool call header, e.g. `Bash(ls)` or `general-purpose(…)`: never reply text. */
const TOOL_CALL = /^(?:[A-Z]\w*|[a-z][\w-]*-[\w-]+)(?: \w+)?\(/;
/** The collapsed line of tool activity, e.g. `Running 1 shell command…` (its marker blinks, so it can look like a reply row). */
const TOOL_SUMMARY = /^(?:Running|Ran|Reading|Read|Searching|Searched|Listing|Listed|Writing|Wrote|Updating|Updated|Editing|Edited|Calling|Called|Fetching|Fetched)\b.*(?:…|\b(?:shell commands?|files?|patterns?|director(?:y|ies)|tools?)\b)/;
/** The status row when its spinner glyph is between frames (`Thinking… (3s · …`). */
const STATUS = /…\s*\(\d+(?:m \d+)?s\b/;
/**
 * The tag that ends the summary of a thinking block on the CLI's screen: the panel's preview once showed the text of a thinking record followed by
 * ` · summary`, which no record holds (CLI 2.1.357, 2026-12-25; the screen itself was not captured). Such a block is the model's thinking, never
 * reply text: the transcript draws thinking as its own row.
 */
const THINKING_SUMMARY = /(?:^|\s)· summary$/;
/** A fragment of the CLI's status or hint lines (a spinner frame, a hint), drawn in the indent of a reply: never reply text. `· summary` is left to THINKING_SUMMARY, which drops the whole block. */
const FRAGMENT = /^\s*· (?!summary$)\S/;
/** A tool row whose marker is between blinks, with the time it has run (`Pause for 6 seconds · 3s`, seen 2.1.357). */
const TOOL_TIMED = / · \d+(?:m \d+)?s$/;
/** A warning of the CLI, drawn above the input box in the indent of a reply. */
const WARNING = /^\s*⚠/;
/** The CLI draws its notices below a stretch of empty rows; rendered Markdown never has this many in a row. */
const MAX_BLANK_ROWS = 2;
/** The mark the CLI puts at the right end of the first row of a mod's band. */
const BAND_MARK = /\[-\]$/;
/** That row ends this near the right edge at least: the emulator counts an emoji one column narrower than the CLI. */
const BAND_EDGE = 4;
/** The empty columns before the mark at least, on a row that could be one of a reply. */
const BAND_GAP = 2;
/** The highest band looked for above the input box. */
const MAX_BAND_ROWS = 60;
/** The rows of the conversation begin with a marker in column 0 or stand this far in. */
const REPLY_INDENT = 2;
/** The row the CLI draws under a reply, while it works and after it. No band has the conversation under it. */
const STATUS_ROW = /^[·✢✳✶✻✽*] /;
const DIALOG = /Do you want to |Esc to cancel|Enter to select|❯ \d\. /;
/** Rows of the same block that are not words of the reply: a list item, a quote, a fence, a table. A wrapped line is not joined onto them. */
const NO_JOIN = /^\s*(?:[-*+] |\d{1,3}[.)] |[│┌├└╭╰|>])/;

/** The side pane: the button that closes it ends the screen's first row, and `│` is its left border. */
const PANE_CLOSE = '✕';
const PANE_BORDER = '│';
/** A rule that spans the screen under the pane: of the input box (`─`, with the session's name in it) or of a command's screen (`▔`). */
const SPANNING_RULE = /^[─▔]$/;
/** The rows at the top that the pane's own header fills. */
const HEADER_ROWS = 4;
/**
 * How many of the rows beside the pane must show its border. Every reader a key follows takes all of them. The reply preview takes half: the
 * emulator draws an emoji one cell narrower than the CLI, so a row the CLI redraws only in part can lose its border.
 */
const PANE_ROWS = Object.freeze({ all: 1, preview: 0.5 });
/** The fewest columns either side of the border has (the CLI's pane has 40 to 90, seen on screens of 110 to 500 columns). */
const MIN_SIDE = 30;

const lineAt = (term, y) => term.buffer.active.getLine(term.buffer.active.baseY + y);
const charAt = (line, x) => {
  const cell = line && line.getCell(x);
  return cell ? cell.getChars() : '';
};

/** The columns the CLI counts for a drawn cell: the emulator draws an emoji one wide, the CLI two (and one per half of a flag). */
function cliWidth(chars, width) {
  if (width !== 1 || /\p{Regional_Indicator}|\p{Emoji_Modifier}/u.test(chars)) return width;
  return /\p{Emoji_Presentation}|\uFE0F/u.test(chars) ? 2 : width;
}

/** `[{ x, column }]` of each drawn cell of `line`: its place in the emulator and the column the CLI counts for it. O(cols). */
function cellsOf(line, cols) {
  const cells = [];
  for (let x = 0, column = 0; x < cols; x += 1) {
    const cell = line.getCell(x);
    const width = cell ? cell.getWidth() : 0;
    if (width) {
      const chars = cell.getChars();
      cells.push({ x, column, chars });
      column += cliWidth(chars, width);
    }
  }
  return cells;
}

/**
 * The cell of `line` that holds the border of CLI column `at`, or -1. A row the CLI wrote from left to right has it after its emoji at that
 * column as the CLI counts; one it moved the cursor on has it in that cell.
 */
function borderAt(line, at, cols) {
  if (!line) return -1;
  const counted = cellsOf(line, cols).find((c) => c.column === at);
  if (counted && counted.chars === PANE_BORDER) return counted.x;
  return charAt(line, at) === PANE_BORDER ? at : -1;
}

/**
 * True when `line` is a rule across the whole screen. A row of the conversation side beside the pane never is one: it holds the border,
 * even where a rule of a dialog on the left and one of the pane on the right begin and end the row.
 */
function spans(line, cols) {
  const first = charAt(line, 0);
  return SPANNING_RULE.test(first) && charAt(line, cols - 1) === first && !line.translateToString(true).includes(PANE_BORDER);
}

/**
 * The rows from the top down to the first spanning rule, or to the screen's end, seen with a border in CLI column `at`: the cell to cut
 * each row at, and how many of them do show the border.
 */
function besides(term, at) {
  const borders = [];
  let held = 0;
  for (let y = 0; y < term.rows && !spans(lineAt(term, y), term.cols); y += 1) {
    const x = borderAt(lineAt(term, y), at, term.cols);
    if (x >= 0) held += 1;
    borders.push(x < 0 ? at : x);
  }
  return { at, borders, held };
}

/** The columns the header rows hold a border in, as the CLI and as the emulator count them, left to right. */
function paneColumns(term) {
  const cells = Array.from({ length: Math.min(HEADER_ROWS, term.rows) }, (_, y) => cellsOf(lineAt(term, y), term.cols)).flat();
  const columns = cells.filter((c) => c.chars === PANE_BORDER).flatMap((c) => [c.column, c.x]);
  return [...new Set(columns)].filter((at) => at >= MIN_SIDE && at <= term.cols - MIN_SIDE).sort((a, b) => a - b);
}

/**
 * `{ at, borders }` of the side pane: its border is the CLI's column `at` and the cell `borders[y]` of each row `y` it stands beside;
 * undefined when the screen shows none. At least the share `share` of those rows must show it; the column most of them show it in wins,
 * the leftmost of equals. So with every row required: whatever the pane shows is right of its border and cannot move it, and with a dialog
 * on the screen no column left of it passes, because the dialog's rules are drawn up to the border. Cells, not characters, are counted,
 * so wide text does not shift the column. O(borders of the header x rows x columns).
 */
function sidePane(term, share) {
  const first = lineAt(term, 0);
  if (!first || !first.translateToString(true).trimEnd().endsWith(PANE_CLOSE)) return undefined;
  let best;
  for (const at of paneColumns(term)) {
    const found = besides(term, at);
    if (found.borders.length && found.held >= share * found.borders.length && (!best || found.held > best.held)) best = found;
  }
  return best;
}

/** True when the CLI drew the mark that ends `line`, whose last drawn cell is before `end`: in its secondary colour, apart from the words. O(columns). */
function markedByCli(line, end) {
  let x = end - 1;
  while (x >= 0 && !(line.getCell(x) || { getChars: () => '' }).getChars().trim()) x -= 1;
  const cells = Array.from({ length: BAND_GAP + 3 }, (_, k) => line.getCell(x - k));
  return cells.every((cell, k) => cell && (k < 3 ? toneOf(cell) === 'grey' : !cell.getChars().trim()));
}

/** Row `y` as `{ text, indent, tone, bg }` of its first `end` columns, `tone` of the first drawn cell; `marked` when the CLI's band mark ends it. */
function readRow(term, y, end) {
  const line = lineAt(term, y);
  const text = line ? line.translateToString(true, 0, end).trimEnd() : '';
  if (!text) return { text: '', indent: 0, tone: 'text', bg: false };
  const indent = text.length - text.trimStart().length;
  const cell = line.getCell(indent);
  return { text, indent, tone: toneOf(cell), bg: Boolean(cell && !cell.isBgDefault()), ...(BAND_MARK.test(text) && markedByCli(line, end) ? { marked: true } : {}) };
}

/**
 * The visible screen of an xterm buffer without what a side pane shows (`share`: see PANE_ROWS): `{ rows, cols, textWidth }`. `rows` as readRow gives them (`tone`:
 * the terminal's text colour, or white or black, is `text`; the CLI's secondary text `grey`; else `colour`). `cols` is the width the bottom
 * of the screen is drawn for (the pane's border when it stands beside a dialog down to the last row) and `textWidth` the width the
 * conversation is wrapped at.
 */
function readScreen(term, share = PANE_ROWS.all) {
  const pane = sidePane(term, share);
  const borders = pane ? pane.borders : [];
  const rows = [];
  for (let y = 0; y < term.rows; y += 1) rows.push(readRow(term, y, y < borders.length ? borders[y] : term.cols));
  return { rows, cols: borders.length === term.rows ? pane.at : term.cols, textWidth: pane ? pane.at : term.cols };
}

function toneOf(cell) {
  if (!cell || cell.isFgDefault()) return 'text';
  if (cell.isFgPalette()) return [0, 15].includes(cell.getFgColor()) ? 'text' : [7, 8].includes(cell.getFgColor()) ? 'grey' : 'colour';
  const rgb = cell.getFgColor();
  const [r, g, b] = [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255];
  if (Math.max(r, g, b) - Math.min(r, g, b) > 8) return 'colour';
  return r >= 0xe0 || r <= 0x20 ? 'text' : 'grey';
}

const isRule = (row, width) => RULE.test(row.text) && row.text.length === width;

/**
 * The index of the upper rule of the input box at the bottom, or -1 when the screen has none (a dialog took its place, another layout, or a
 * screen drawn for another width: both rules span exactly `width` columns).
 */
function inputBoxTop(rows, width) {
  let lower = -1;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (!isRule(rows[i], width)) continue;
    if (lower < 0) lower = i;
    else return rows[i + 1].text.startsWith(PROMPT) ? i : -1;
  }
  return -1;
}

/** A row the CLI starts itself in column 0 (a prompt, a shell line, a reply or tool row, the spinner): never the first row of a band. */
const ofTheCli = (text) => text.startsWith(PROMPT) || text.startsWith(MARKER) || text.startsWith('!') || SPINNER_ROW.test(text);

/**
 * Where the conversation ends above the input box whose upper rule is row `box`: at the first row of a mod's band, else at the box. The band is
 * told by its place and the CLI's mark, never by what its rows say: they can be anything a reply can be. So the search is bounded: it goes
 * MAX_BAND_ROWS up at most, and no further than a prompt the CLI highlights. A mod may set its first row in. Where a reply's rows stand, the mark
 * must be the CLI's own (`marked`), with no status row of the conversation under it. -1 stays -1. O(MAX_BAND_ROWS).
 */
function aboveBand(rows, box) {
  let underReply = false;
  for (let i = box - 1; i >= Math.max(0, box - MAX_BAND_ROWS); i -= 1) {
    const { indent, text, bg, marked } = rows[i];
    if (bg && text.startsWith(PROMPT)) break;
    const atTheEdge = BAND_MARK.test(text) && columnsOf(text) >= rows[box].text.length - BAND_EDGE && !ofTheCli(text);
    if (atTheEdge && (indent < REPLY_INDENT || (marked && !underReply))) return i;
    underReply = underReply || STATUS_ROW.test(text);
  }
  return box;
}

/** True where the reply block ends: the status row, a right-aligned notice, the CLI's secondary text. */
function endsBlock(row, width) {
  if (row.indent < 2 || row.indent > width / 3 || STATUS.test(row.text) || WARNING.test(row.text) || FRAGMENT.test(row.text)) return true;
  return row.tone === 'grey' && !row.text.trimStart().startsWith('⎿');
}

/** The rows of a reply block from `start` (its text already in `block`) up to where it ends. */
function collect(rows, start, end, width, block) {
  let blank = 0;
  for (let i = start; i < end && blank <= MAX_BLANK_ROWS; i += 1) {
    const row = rows[i];
    blank = row.text ? 0 : blank + 1;
    if (!row.text) block.push('');
    else if (endsBlock(row, width)) break;
    else if (row.text.trimStart().startsWith('⎿')) {
      // A tool row under its header: the paragraph above it is that header, not the reply.
      while (block.length && block[block.length - 1]) block.pop();
      break;
    } else block.push(row.text.slice(2));
  }
  return block;
}

/** The row of the marker of the latest reply block, `none` after the last prompt, or `scrolled` when its head left the screen. */
function markerOf(rows, end) {
  for (let i = end - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (row.indent === 0 && row.text.startsWith(PROMPT) && row.bg) return { kind: 'none' };
    if (row.indent === 0 && row.text.startsWith(MARKER)) return row.tone === 'text' ? { kind: 'at', index: i } : { kind: 'none' };
  }
  return { kind: 'scrolled' };
}

/**
 * The head of a long reply scrolls off the screen. What is visible continues the block read before when its first two lines are found in it
 * (the latest place); the block is then the lines before that place and what is visible. Null when they are not: nothing is guessed.
 */
function stitch(rows, end, width, previous) {
  if (!previous || !previous.length) return null;
  const top = rows.findIndex((row) => row.text);
  if (top < 0 || top >= end || endsBlock(rows[top], width)) return null;
  const visible = collect(rows, top, end, width, []);
  const next = visible.findIndex((line, i) => i > 0 && line);
  if (next < 0) return null;
  for (let at = previous.length - next - 1; at >= 0; at -= 1) {
    if (previous[at] === visible[0] && previous[at + next] === visible[next]) return previous.slice(0, at).concat(visible);
  }
  return null;
}

/** Undo the CLI's own word wrapping, so that the panel wraps at its own width. `width` is the width of the screen the text was drawn on. */
function unwrap(lines, width) {
  const out = [];
  let previous = 0;
  for (const line of lines) {
    const word = line.trimStart().split(' ', 1)[0];
    const wrapped = previous && line && !NO_JOIN.test(line) && previous + 1 + word.length > width - 6;
    if (wrapped) out[out.length - 1] += ` ${line.trimStart()}`;
    else out.push(line);
    previous = line.length ? line.length + 2 : 0;
  }
  return out.join('\n');
}

/** The CLI's status line: a spinner glyph in column 0, a verb, and in brackets the time, the tokens written so far and what it does. */
const SPINNER_ROW = /^[·✢✳✶✻✽*] .*…\s*\((?:[^)]*· )?↓ (\d[\d.,]*[km]?) tokens\b/;

/**
 * The token counter of the status line above the input box, as the CLI wrote it (`82`, `3.4k`), or null when the screen shows none: the CLI
 * hides the line while reply text streams (seen on 2.1.357). Only rows after the last reply block and prompt are looked at. O(rows).
 */
function parseStatus(rows, width) {
  for (let i = aboveBand(rows, inputBoxTop(rows, width)) - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (row.indent !== 0) continue;
    if (row.text.startsWith(MARKER) || row.text.startsWith(PROMPT)) return null;
    const found = SPINNER_ROW.exec(row.text);
    if (found) return found[1];
  }
  return null;
}

const COUNT_UNITS = Object.freeze({ k: 1000, m: 1000000 });

/** The CLI's count (`1,204`, `3.4k`) as a number, to compare it with another. O(1). */
function tokenCount(text) {
  const unit = COUNT_UNITS[text.slice(-1)] || 1;
  return Math.round(parseFloat(text.replace(/,/g, '')) * unit);
}

const isChrome = (line) => TOOL_SUMMARY.test(line) || TOOL_TIMED.test(line);

/**
 * The reply being written on this screen, `width` columns wide: `{ lines, text, held }` (`lines` as drawn, to pass back as `previous`), or
 * null when the screen does not say so with confidence. `text` is Markdown again where the CLI drew a table (screen-tables.js); `held` says
 * that it stops before a drawing that could not be read back. `textWidth` is narrower than `width` while a side pane is open (readScreen).
 */
function parseReply(rows, width, previous, textWidth = width) {
  const end = aboveBand(rows, inputBoxTop(rows, width));
  if (end < 0) return null;
  const marker = markerOf(rows, end);
  if (marker.kind === 'none') return null;
  const lines = marker.kind === 'at' ? collect(rows, marker.index + 1, end, textWidth, [rows[marker.index].text.slice(2)]) : stitch(rows, end, textWidth, previous);
  if (!lines) return null;
  while (lines.length && (!lines[lines.length - 1] || isChrome(lines[lines.length - 1].trim()))) lines.pop();
  const first = (lines[0] || '').trim();
  if (!first || TOOL_CALL.test(first) || isChrome(first) || lines.some((line) => DIALOG.test(line))) return null;
  if (THINKING_SUMMARY.test(lines[lines.length - 1].trim())) return null;
  // The block's lines are drawn from column 2, so a line that reaches `textWidth - 2` columns was broken at the screen's edge.
  const restored = restoreTables(lines, textWidth - 2);
  const text = unwrap(restored.lines, textWidth).replace(/\s+$/, '');
  return text ? { lines, text, held: restored.held } : null;
}

module.exports = { readScreen, PANE_ROWS, REPLY_INDENT, inputBoxTop, aboveBand, MAX_BAND_ROWS, parseReply, parseStatus, tokenCount };
