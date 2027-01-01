'use strict';
// The only byte sequences Familiar ever writes to a session's terminal (no `vscode` import). A caller names a frame; it never builds
// raw bytes, so a key that detaches or ends the session (`/exit`, Left, Ctrl+Z, Ctrl+D, Ctrl+C while idle) has no frame at all.
// Rules: spikes/io/REPORT.md section 5 (2026-12-22).
const logic = require('./composer-logic');

const ESC = '\u001b';
const CR = '\r';
const PASTE_START = `${ESC}[200~`;
const PASTE_END = `${ESC}[201~`;

/** Fixed single-key frames. Esc stops a turn (never Ctrl+C); Ctrl+U clears the prompt line; Enter answers the first option of a dialog; Shift+Tab cycles the mode; Ctrl+X Ctrl+A shows or hides the plugin panel. */
const KEYS = Object.freeze({ escape: ESC, clearLine: '\u0015', enter: CR, cycleMode: `${ESC}[Z`, up: `${ESC}[A`, pluginPanel: '\u0018\u0001' });

/** The CLI's rewind dialog opens on Esc twice at an empty prompt: two writes, not one pair of bytes (a single Alt+Esc), this far apart (rewind-screen.js). */
const REWIND_GAP_MS = 150;

/** Columns of the prompt box a row is taken to hold when the presses are counted: half of a narrow terminal, because words wrap and leave a row part empty. */
const CLEAR_ROW_COLUMNS = 20;
/** No more presses than this: the CLI shows a paste of more than a few lines as one placeholder, which one press takes. */
const CLEAR_MAX = 2000;
const CLEARS = /^\u0015+$/;

/**
 * Ctrl+U as often as it takes to empty a box that holds `text`: a press clears one row of the box, and one more takes each line break (CLI 2.1.357,
 * 2026-12-29). The box's width is not known, so the count is generous; a press on an empty box does nothing. O(length).
 */
function clearFrame(text = '') {
  let presses = 0;
  for (const line of text.split('\n')) {
    const wide = (line.match(/[^\u0000-\u00ff]/g) || []).length;
    presses += Math.max(1, Math.ceil((line.length + wide) / CLEAR_ROW_COLUMNS)) + 1;
  }
  return KEYS.clearLine.repeat(Math.min(presses - 1, CLEAR_MAX));
}

/** True for a frame that only clears the box: it types nothing. */
const isClear = (bytes) => CLEARS.test(bytes);

/** One click of the left button on the cell `col`, `row` (from 1), as the CLI asks its terminal to write it (SGR mouse reports): press and release. */
const clickAt = ({ col, row }) => `${ESC}[<0;${col};${row}M${ESC}[<0;${col};${row}m`;
const CLICK = /^\u001b\[<0;([1-9]\d{0,3});([1-9]\d{0,3})M\u001b\[<0;\1;\2m$/;

/** Bytes a frame may start with, checked again by `InputChannel` before it writes. */
const KNOWN_KEYS = new Set(Object.values(KEYS));

/** A long paste is written in pieces of at most this many characters, inside the one bracketed paste, so the pty is never handed megabytes at once. */
const CHUNK_CHARS = 32768;

/**
 * A text that ends in an `@path` mention. At the end of the draft the CLI keeps its file completion open for that token, and Enter then picks the
 * completion instead of submitting (CLI 2.1.348, 2026-12-23: the message stayed in the input box, at any delay before Enter). A space after the
 * token closes the completion. O(length).
 */
const ENDS_IN_MENTION = /(?:^|\s)@(?:"[^"\n]*"|\S+)$/;
/** The CLI reads a backslash right before Enter as "new line", also when it was pasted: the message then stays in the box (CLI 2.1.357, 2026-12-29). */
const ENDS_IN_BACKSLASH = /\\$/;
const needsSpace = (text) => ENDS_IN_MENTION.test(text) || ENDS_IN_BACKSLASH.test(text);

/**
 * One bracketed paste then CR, for `text` after `sanitize`; undefined when nothing is left to send (empty or only controls). There is no size
 * limit: the CLI and the context window decide. O(length).
 */
function pasteFrame(text) {
  const clean = logic.sanitize(text);
  if (!clean.trim()) return undefined;
  return `${PASTE_START}${clean}${needsSpace(clean) ? ' ' : ''}${PASTE_END}${CR}`;
}

/**
 * The same frame as pieces to write one after the other: the start marker with the first chunk, the next chunks, and the end marker with CR.
 * A text of up to CHUNK_CHARS is one piece (the whole frame). A chunk never splits a surrogate pair. O(length).
 */
function pasteParts(text) {
  const frame = pasteFrame(text);
  if (!frame) return undefined;
  const body = frame.slice(PASTE_START.length, frame.length - PASTE_END.length - CR.length);
  if (body.length <= CHUNK_CHARS) return [frame];
  const parts = [];
  for (let at = 0; at < body.length;) {
    let end = Math.min(body.length, at + CHUNK_CHARS);
    const last = body.charCodeAt(end - 1);
    if (end < body.length && last >= 0xd800 && last <= 0xdbff) end += 1;
    parts.push(body.slice(at, end));
    at = end;
  }
  parts[0] = PASTE_START + parts[0];
  parts[parts.length - 1] += PASTE_END + CR;
  return parts;
}

/** True when `bytes` is a piece Familiar may write: a fixed key, a run of Ctrl+U, a click on one cell, a whole paste frame, or one piece of a chunked paste (no control character inside). */
function isKnownFrame(bytes) {
  if (KNOWN_KEYS.has(bytes) || isClear(bytes) || CLICK.test(bytes)) return true;
  let body = bytes;
  if (body.startsWith(PASTE_START)) body = body.slice(PASTE_START.length);
  if (body.endsWith(`${PASTE_END}${CR}`)) body = body.slice(0, body.length - PASTE_END.length - CR.length);
  return body.length > 0 && body === logic.sanitize(body) && !body.includes(ESC);
}

module.exports = { ESC, CR, PASTE_START, PASTE_END, KEYS, REWIND_GAP_MS, CHUNK_CHARS, clickAt, clearFrame, isClear, pasteFrame, pasteParts, isKnownFrame };
