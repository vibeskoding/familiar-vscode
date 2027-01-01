'use strict';
// The records Claude Code writes for its `!` shell mode (no `vscode` import, no Node module: the page does not need it, the host and the
// corpus runners do). A shell command is two consecutive user records whose message content is ONE string:
//   `<bash-input> ls -la</bash-input>`
//   `<bash-stdout>total 0\n</bash-stdout><bash-stderr></bash-stderr>`
// A command the CLI did not run (its working folder is gone) has the second record with one stream only: `<bash-stderr>Command failed: …</bash-stderr>`
// (CLI 2.1.357, 2027-01-01); the stream that is missing reads as empty.
// `shellRecord(content)` classifies such a string and is the function the shared conformance corpus maps to: a pure function of the
// content that returns `{ kind: 'input', command }`, `{ kind: 'output', stdout, stderr }` or null (plain text, a normal user message).
// The tags must be the whole string; an unclosed, reversed, nested or duplicated tag, or any content that is not a string, gives null.
// The command is exactly what is between the tags: the CLI strips only the `!` (verified on CLI 2.1.348: `! echo x` writes ` echo x`, `!echo x` writes `echo x`),
// so a leading space is kept in the data; only the row's display trims it. Escape sequences and bidirectional characters are kept verbatim in the
// data; the display makes them visible (`visible-text.js`).

const INPUT = /^<bash-input>([\s\S]*)<\/bash-input>$/;
// A command may not hold an input tag, and a stream may not hold an output tag (it could not be told from two records); any other tag is text.
const INPUT_TAG = /<\/?bash-input>/;
const OUTPUT_TAG = /(<\/?bash-(?:stdout|stderr)>)/;
const STDOUT_TAGS = '<bash-stdout></bash-stdout>';
const STDERR_TAGS = '<bash-stderr></bash-stderr>';
/** The pieces of two streams split at their tags (the four tags and the text around each), and one more that tells of a tag too many. */
const MOST_PIECES = 10;

/** `{ stdout, stderr }` of an output record with one or both streams, or null. Split at the tags, never matched by backtracking: O(length). */
function streamsOf(content) {
  const pieces = content.split(OUTPUT_TAG, MOST_PIECES);
  const tags = pieces.filter((_, i) => i % 2 === 1).join('');
  const [before, , first, , between, , second, , after] = pieces;
  if (before !== '' || between !== '') return null;
  if (tags === STDOUT_TAGS) return { stdout: first, stderr: '' };
  if (tags === STDERR_TAGS) return { stdout: '', stderr: first };
  return tags === STDOUT_TAGS + STDERR_TAGS && after === '' ? { stdout: first, stderr: second } : null;
}

/** `{ kind: 'input', command }`, `{ kind: 'output', stdout, stderr }`, or null. O(length). */
function shellRecord(content) {
  if (typeof content !== 'string') return null;
  const input = INPUT.exec(content);
  if (input) return INPUT_TAG.test(input[1]) ? null : { kind: 'input', command: input[1] };
  const streams = streamsOf(content);
  return streams && { kind: 'output', ...streams };
}

module.exports = { shellRecord };
