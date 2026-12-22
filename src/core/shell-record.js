'use strict';
// The records Claude Code writes for its `!` shell mode (no `vscode` import, no Node module: the page does not need it, the host and the
// corpus runners do). A shell command is two consecutive user records whose message content is ONE string:
//   `<bash-input> ls -la</bash-input>`
//   `<bash-stdout>total 0\n</bash-stdout><bash-stderr></bash-stderr>`
// `shellRecord(content)` classifies such a string and is the function the shared conformance corpus maps to: a pure function of the
// content that returns `{ kind: 'input', command }`, `{ kind: 'output', stdout, stderr }` or null (plain text, a normal user message).
// The tags must be the whole string; a missing, reversed, nested or duplicated tag, or any content that is not a string, gives null.
// The command is exactly what is between the tags: the CLI strips only the `!` (verified on CLI 2.1.348: `! echo x` writes ` echo x`, `!echo x` writes `echo x`),
// so a leading space is kept in the data; only the row's display trims it. Escape sequences and bidirectional characters are kept verbatim in the
// data; the display makes them visible (`visible-text.js`).

const INPUT = /^<bash-input>([\s\S]*)<\/bash-input>$/;
const OUTPUT = /^<bash-stdout>([\s\S]*)<\/bash-stdout><bash-stderr>([\s\S]*)<\/bash-stderr>$/;
// A command may not hold an input tag, and a stream may not hold an output tag (it could not be told from two records); any other tag is text.
const INPUT_TAG = /<\/?bash-input>/;
const OUTPUT_TAG = /<\/?bash-(?:stdout|stderr)>/;

/** `{ kind: 'input', command }`, `{ kind: 'output', stdout, stderr }`, or null. O(length). */
function shellRecord(content) {
  if (typeof content !== 'string') return null;
  const input = INPUT.exec(content);
  if (input) return INPUT_TAG.test(input[1]) ? null : { kind: 'input', command: input[1] };
  const output = OUTPUT.exec(content);
  if (output) return OUTPUT_TAG.test(output[1]) || OUTPUT_TAG.test(output[2]) ? null : { kind: 'output', stdout: output[1], stderr: output[2] };
  return null;
}

module.exports = { shellRecord };
