'use strict';
// The only byte sequences Familiar ever writes to a session's terminal (no `vscode` import). A caller names a frame; it never builds
// raw bytes, so a key that detaches or ends the session (`/exit`, Left, Ctrl+Z, Ctrl+D, Ctrl+C while idle) has no frame at all.
// Rules: spikes/io/REPORT.md section 5 (2026-12-22).
const logic = require('./composer-logic');

const ESC = '\u001b';
const CR = '\r';
const PASTE_START = `${ESC}[200~`;
const PASTE_END = `${ESC}[201~`;

/**
 * Fixed single-key frames. Esc stops a turn (never Ctrl+C); Ctrl+U clears the prompt line; Enter answers the first option of a dialog; Shift+Tab
 * cycles the mode. The queue keys are the documented ones (interactive-mode, "Queue messages while Claude works", read 2026-12-22): Ctrl+X then
 * Ctrl+S is the send-now chord that works in any terminal (Ctrl+Enter arrives as plain Enter in terminals without extended keys, which would
 * queue a draft instead), and Up from the first line takes the queued entries back. Backspace only joins the lines a take-back left in the box.
 */
const KEYS = Object.freeze({
  escape: ESC, clearLine: '\u0015', enter: CR, cycleMode: `${ESC}[Z`, sendNow: '\u0018\u0013', takeBack: `${ESC}[A`, eraseBack: '\u007f',
});

/**
 * Rewind: the CLI's rewind dialog opens on Esc twice at an idle prompt, which only its TUI offers. Two separate Esc writes, not one pair of bytes,
 * so the terminal cannot read them as a single Alt+Esc; the caller waits REWIND_GAP_MS between them (inside the CLI's double-press window).
 */
const REWIND = Object.freeze([KEYS.escape, KEYS.escape]);
const REWIND_GAP_MS = 150;

/** Bytes a frame may start with, checked again by `InputChannel` before it writes. */
const KNOWN_KEYS = new Set(Object.values(KEYS));

/** A long paste is written in pieces of at most this many characters, inside the one bracketed paste, so the pty is never handed megabytes at once. */
const CHUNK_CHARS = 32768;

/**
 * One bracketed paste then CR, for `text` after `sanitize`; undefined when nothing is left to send (empty or only controls). There is no size
 * limit: the CLI and the context window decide. O(length).
 */
function pasteFrame(text) {
  const clean = logic.sanitize(text);
  return clean.trim() ? `${PASTE_START}${clean}${PASTE_END}${CR}` : undefined;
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

/** True when `bytes` is a piece Familiar may write: a fixed key, a whole paste frame, or one piece of a chunked paste (no control character inside). */
function isKnownFrame(bytes) {
  if (KNOWN_KEYS.has(bytes)) return true;
  let body = bytes;
  if (body.startsWith(PASTE_START)) body = body.slice(PASTE_START.length);
  if (body.endsWith(`${PASTE_END}${CR}`)) body = body.slice(0, body.length - PASTE_END.length - CR.length);
  return body.length > 0 && body === logic.sanitize(body) && !body.includes(ESC);
}

module.exports = { ESC, CR, PASTE_START, PASTE_END, KEYS, REWIND, REWIND_GAP_MS, CHUNK_CHARS, pasteFrame, pasteParts, isKnownFrame };
