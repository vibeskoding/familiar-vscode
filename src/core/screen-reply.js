'use strict';
// The reply being written, read from the screen of `claude attach` (no `vscode` import). The CLI writes a reply to the transcript one
// finished block at a time (spike streaming.md), so until then the only place the text exists is the terminal screen. The layout of that
// screen is private to the CLI: every rule here fails closed (null = show nothing), and a dialog, a tool row, a spinner or the input box
// is never returned as reply text. Time: O(rows x columns + rows x lines of the reply) per parse, one screen and the block read before.
//
// Layout (CLI 2.1.348): a reply block starts with a `●` in column 0 drawn in the text colour (a tool row's `●` is grey or coloured) and
// its other rows are indented by two; the input box is two full-width rules around a `❯` row; the status row starts in column 0.
// The screen is as large as the session's terminal at that moment, so it can be short: see stitch.

const RULE = /^─{20,}/;
const MARKER = '●';
const PROMPT = '❯';
/** A tool call header, e.g. `Bash(ls)` or `general-purpose(…)`: never reply text. */
const TOOL_CALL = /^(?:[A-Z]\w*|[a-z][\w-]*-[\w-]+)(?: \w+)?\(/;
/** The collapsed line of tool activity, e.g. `Running 1 shell command…` (its marker blinks, so it can look like a reply row). */
const TOOL_SUMMARY = /^(?:Running|Ran|Reading|Read|Searching|Searched|Listing|Listed|Writing|Wrote|Updating|Updated|Editing|Edited|Calling|Called|Fetching|Fetched)\b.*(?:…|\b(?:shell commands?|files?|patterns?|director(?:y|ies)|tools?)\b)/;
/** The status row when its spinner glyph is between frames (`Thinking… (3s · …`). */
const STATUS = /…\s*\(\d+(?:m \d+)?s\b/;
/** A warning of the CLI, drawn above the input box in the indent of a reply. */
const WARNING = /^\s*⚠/;
/** The CLI draws its notices below a stretch of empty rows; rendered Markdown never has this many in a row. */
const MAX_BLANK_ROWS = 2;
const DIALOG = /Do you want to |Esc to cancel|Enter to select|❯ \d\. /;
/** Rows of the same block that are not words of the reply: a list item, a quote, a fence, a table. A wrapped line is not joined onto them. */
const NO_JOIN = /^\s*(?:[-*+] |\d{1,3}[.)] |[│┌├└╭╰|>])/;

/**
 * The visible screen of an xterm buffer as `[{ text, indent, tone, bg }]`, `tone` of the first drawn cell: `text` (the terminal's text
 * colour, or white or black), `grey` (the CLI's secondary text) or `colour`.
 */
function readRows(term) {
  const buffer = term.buffer.active;
  const rows = [];
  for (let y = 0; y < term.rows; y += 1) {
    const line = buffer.getLine(buffer.baseY + y);
    const text = line ? line.translateToString(true) : '';
    if (!text.trim()) {
      rows.push({ text: '', indent: 0, tone: 'text', bg: false });
      continue;
    }
    const indent = text.length - text.trimStart().length;
    const cell = line.getCell(indent);
    rows.push({ text, indent, tone: toneOf(cell), bg: Boolean(cell && !cell.isBgDefault()) });
  }
  return rows;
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

/** True where the reply block ends: the status row, a right-aligned notice, the CLI's secondary text. */
function endsBlock(row, width) {
  if (row.indent < 2 || row.indent > width / 3 || STATUS.test(row.text) || WARNING.test(row.text)) return true;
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
  for (let i = inputBoxTop(rows, width) - 1; i >= 0; i -= 1) {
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

/**
 * The reply being written on this screen, `width` columns wide: `{ lines, text }` (`lines` as drawn, to pass back as `previous`), or null
 * when the screen does not say so with confidence.
 */
function parseReply(rows, width, previous) {
  const end = inputBoxTop(rows, width);
  if (end < 0) return null;
  const marker = markerOf(rows, end);
  if (marker.kind === 'none') return null;
  const lines = marker.kind === 'at' ? collect(rows, marker.index + 1, end, width, [rows[marker.index].text.slice(2)]) : stitch(rows, end, width, previous);
  if (!lines) return null;
  while (lines.length && (!lines[lines.length - 1] || TOOL_SUMMARY.test(lines[lines.length - 1].trim()))) lines.pop();
  const first = (lines[0] || '').trim();
  if (!first || TOOL_CALL.test(first) || TOOL_SUMMARY.test(first) || lines.some((line) => DIALOG.test(line))) return null;
  return { lines, text: unwrap(lines, width) };
}

module.exports = { readRows, parseReply, parseStatus, tokenCount };
