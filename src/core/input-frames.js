'use strict';
// The only byte sequences Familiar ever writes to a session's terminal (no `vscode` import). A caller names a frame; it never builds
// raw bytes, so a key that detaches or ends the session (`/exit`, Left, Ctrl+Z, Ctrl+D, Ctrl+C while idle) has no frame at all.
// Rules: spikes/io/REPORT.md section 5 (2026-12-22).
const logic = require('./composer-logic');

const ESC = '\u001b';
const CR = '\r';
const PASTE_START = `${ESC}[200~`;
const PASTE_END = `${ESC}[201~`;

/** Fixed single-key frames. Esc stops a turn (never Ctrl+C); Ctrl+U clears the prompt line; Enter answers the first option of a dialog; Shift+Tab cycles the mode. */
const KEYS = Object.freeze({ escape: ESC, clearLine: '\u0015', enter: CR, cycleMode: `${ESC}[Z` });

/** Bytes a frame may start with, checked again by `InputChannel` before it writes. */
const KNOWN_KEYS = new Set(Object.values(KEYS));

/**
 * One bracketed paste then CR, for `text` after `sanitize`; undefined when nothing is left to send (empty or only controls) or when it
 * is longer than FC-CMP-15 allows. The host re-checks the limit here because the page's check is a courtesy. O(length).
 */
function pasteFrame(text) {
  const clean = logic.sanitize(text);
  if (!clean.trim() || logic.utf8Bytes(clean) > logic.MAX_MESSAGE_BYTES) return undefined;
  return `${PASTE_START}${clean}${PASTE_END}${CR}`;
}

/** True when `bytes` is a frame Familiar may write: a fixed key, or a well-formed paste frame with no control character inside. */
function isKnownFrame(bytes) {
  if (KNOWN_KEYS.has(bytes)) return true;
  if (!bytes.startsWith(PASTE_START) || !bytes.endsWith(`${PASTE_END}${CR}`)) return false;
  const body = bytes.slice(PASTE_START.length, bytes.length - PASTE_END.length - CR.length);
  return body === logic.sanitize(body);
}

module.exports = { ESC, CR, PASTE_START, PASTE_END, KEYS, pasteFrame, isKnownFrame };
