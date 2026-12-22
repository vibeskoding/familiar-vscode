'use strict';
// The only code that builds text the digest sends or inserts (no `vscode` import; spec 5.4, 5.5 and 9.4). The assistant supplies labels the
// user reads on a button; it never supplies a sentence to send. The host builds the string here from fields it parsed itself, and the page
// only ever names an item key and an option index. Two strings can be sent: `{id}: {label}` for an option and `undo #{n}` for a decision.
// O(length of the text) for each function; nothing here sends.
const { ID_RE, UNSAFE_RE, hasUnsafe } = require('./digest-schema');

/**
 * Characters after which an option's text is read in a place where it can be edited rather than sent at once. A long label cannot be read on a button
 * without clamping it, and what a click sends must be what the user read, so it goes to the composer (owner decision 2026-12-22, review M3, M4). 200 is
 * about three lines at a narrow width; it is a reading threshold, not a limit: the text is never cut or refused.
 */
const REVIEW_LABEL_CHARS = 200;
/** An `@` that is not inside a word or an address (after a space, a comma, a bracket, a quote or at the start) followed by a non-space (the CLI reads `@path` and `@"path"` as a file to attach), or the CLI's `[Image #n]` token. Linear. */
const MENTION_RE = /(^|[^\p{L}\p{N}_.])@\S|\[Image #\d/u;
/** A first character the CLI treats as a command (`/`) or a shell line (`!`). */
const COMMAND_RE = /^\s*[!/]/;

/** The verb of an undo prompt: fixed, not localised (the assistant needs a stable word). */
const UNDO_VERB = 'undo';
const UNSAFE_ALL = new RegExp(UNSAFE_RE.source, 'gu');

/** `{id}: {label}` for option `index` of a question row, or undefined when the option does not exist, is not clickable, or the id is not an identifier. */
function answerText(item, index) {
  if (!item || item.kind !== 'question' || !Array.isArray(item.options) || !Number.isInteger(index) || index < 0 || index >= item.options.length) return undefined;
  const option = item.options[index];
  if (typeof item.id !== 'string' || !ID_RE.test(item.id) || !option || typeof option.label !== 'string' || !option.label.trim() || hasUnsafe(option.label)) return undefined;
  return `${item.id}: ${option.label}`;
}

/**
 * True when the label must go to the composer for the user to read and send, never at once: it is long, holds a newline, an `@` mention token, an
 * `[Image #n]` token, or starts as a slash command or a shell line. The host enforces it (the page cannot override it) and the page asks for the draft
 * route itself for the same labels. O(length).
 */
function needsReview(label) {
  const text = String(label === undefined || label === null ? '' : label);
  return text.length > REVIEW_LABEL_CHARS || text.includes('\n') || MENTION_RE.test(text) || COMMAND_RE.test(text);
}

/** `undo #{n}` for a decision row, built from the digits of a positive safe integer; or undefined. */
function undoText(item) {
  if (!item || item.kind !== 'decision' || item.undoable === false || !Number.isSafeInteger(item.n) || item.n < 1) return undefined;
  return `${UNDO_VERB} #${item.n}`;
}

/** `text` without control, bidi, zero-width and tag characters, every line break (CRLF, CR, U+2028, U+2029) as one line feed, and a tab as a space. */
function stripUnsafe(text) {
  return String(text === undefined || text === null ? '' : text)
    .replace(/\r\n?|\u2028|\u2029/g, '\n')
    .replace(/\t/g, ' ')
    .replace(UNSAFE_ALL, (ch) => (ch === '\n' ? ch : ''));
}

/**
 * What "Something else..." puts in the composer: the question quoted, each line prefixed with `> `, then `{id}: ` for the user to finish. Control
 * and bidi characters are removed from the quote (the user reads what was inserted before sending).
 */
function quoteForComposer(item) {
  if (!item || item.kind !== 'question' || typeof item.id !== 'string' || !ID_RE.test(item.id)) return undefined;
  const lines = stripUnsafe(item.text).split('\n').map((line) => `> ${line}`.trimEnd());
  return `${lines.join('\n')}\n${item.id}: `;
}

module.exports = { needsReview, REVIEW_LABEL_CHARS, answerText, undoText, stripUnsafe, quoteForComposer, UNDO_VERB };
