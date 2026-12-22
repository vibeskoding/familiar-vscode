'use strict';
// The output of a background command (no `vscode` import). The path comes from the transcript, which is untrusted, so only a file named
// exactly `<task id>.output` inside a folder named `tasks` is read, never a link or a device (`openRegular`), and only its last `bytes`
// bytes: a long-running command can write for hours. The text is made visible (escapes and bidirectional characters become tokens).
// O(bytes read) time and space.
const path = require('path');
const { isNetworkPath } = require('./path-scan');
const { openRegular } = require('./util');
const { visibleText } = require('./visible-text');

/** First read of an output, and the factor by which "Show earlier output" grows it: a display window, the file stays whole on disk. */
const FIRST_BYTES = 64 * 1024;
const GROWTH = 4;

/** True when `file` is where the CLI writes the output of task `taskId`. */
function isOutputPath(file, taskId) {
  return typeof file === 'string' && path.isAbsolute(file) && !isNetworkPath(file) && path.basename(file) === `${taskId}.output` && path.basename(path.dirname(file)) === 'tasks';
}

/** `{ state: 'ok' | 'none' | 'gone', text, bytes, size, more }`: `more` is true when bytes before the window exist. */
async function readOutput(file, taskId, bytes = FIRST_BYTES) {
  if (!isOutputPath(file, taskId)) return { state: 'gone', text: '', bytes: 0, size: 0, more: false };
  let handle;
  try {
    handle = await openRegular(file);
  } catch {
    return { state: 'gone', text: '', bytes: 0, size: 0, more: false };
  }
  try {
    const { size } = await handle.stat();
    if (size === 0) return { state: 'none', text: '', bytes: 0, size, more: false };
    const length = Math.min(size, Math.max(1, bytes));
    const buf = Buffer.alloc(length);
    await handle.read(buf, 0, length, size - length);
    let text = buf.toString('utf8');
    // A window that starts inside a character or a line starts at the next line, so no half line is shown.
    if (length < size) {
      const nl = text.indexOf('\n');
      text = nl >= 0 ? text.slice(nl + 1) : text.replace(/^�+/, '');
    }
    return { state: 'ok', text: visibleText(text), bytes: length, size, more: length < size };
  } finally {
    await handle.close();
  }
}

module.exports = { readOutput, isOutputPath, FIRST_BYTES, GROWTH };
