'use strict';
// Text hygiene of Familiar (no `vscode` import): what may reach the screen, a terminal title or a command line.

const MAX_DISPLAY_CHARS = 200;
const MAX_ERROR_CHARS = 300;
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;
const SECRETS = /sk-ant-[\w-]+|Bearer\s+[\w.~+/=-]+|api[_-]?key\s*[=:]\s*\S+|AKIA[0-9A-Z]{16}|ghp_\w+|xox[bp]-[\w-]+/gi;
const HIGH_SURROGATE = /[\ud800-\udbff]$/;

/** One line for the UI: whitespace collapsed, control characters (ESC included) and bidi overrides removed, at most `max` characters. */
function cleanDisplay(text, max = MAX_DISPLAY_CHARS) {
  const line = String(text === undefined || text === null ? '' : text).replace(/\s+/g, ' ').replace(INVISIBLE, '').replace(/ {2,}/g, ' ').trim();
  const cut = line.slice(0, max);
  return (cut.length < line.length ? cut.replace(HIGH_SURROGATE, '') : cut).trim();
}

/**
 * `value` for a notification or a dialog: one clean line (`cleanDisplay`) in which Markdown link syntax is broken, because
 * a notification renders `[text](command:...)` as a link and a title, a folder name or an alias is not trusted text.
 */
function forNotice(value, max) {
  return cleanDisplay(value, max).replace(/\]\(/g, '] (');
}

/** The first line of an error's message with token-like substrings redacted, for a notice or a log: at most 300 characters. */
function sanitizeError(err) {
  const raw = err && typeof err === 'object' ? err.message : err;
  const first = String(raw === undefined || raw === null ? '' : raw).split(/\r?\n/).find((l) => l.trim()) || '';
  return cleanDisplay(first.replace(SECRETS, '[redacted]'), MAX_ERROR_CHARS);
}

module.exports = { MAX_DISPLAY_CHARS, cleanDisplay, forNotice, sanitizeError };
