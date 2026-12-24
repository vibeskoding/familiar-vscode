'use strict';
// The editor context of a message (no `vscode` import; FC-CMP-05, P2-075, P2-076): the open file and the selection in it, shown as chips
// above the text and named in the message as `@path` mentions, the CLI's own way to name a file and a line range. The host owns the
// path; the page gets a base name, a line count and a key, so a page can never make the host name a path it did not pick.
const crypto = require('crypto');
const path = require('path');
const mentions = require('./composer-mentions');
const logic = require('./composer-logic');

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const KEY_CHARS = 16;
const ALL = Object.freeze({ file: true, selection: true });

const validPath = (editor) => Boolean(editor) && typeof editor.path === 'string' && path.isAbsolute(editor.path) && !CONTROL.test(editor.path) && !logic.carriesMention(editor.path);
const hasRange = (editor) => Number.isInteger(editor.start) && Number.isInteger(editor.end) && editor.start >= 1 && editor.end >= editor.start;

/** The key of a context: it changes with the file and the line range, so a chip the user dropped stays dropped until the context changes. */
const keyOf = (editor) => crypto.createHash('sha1').update(`${editor.path}\n${hasRange(editor) ? `${editor.start}-${editor.end}` : ''}`).digest('hex').slice(0, KEY_CHARS);

/**
 * What the page may show of `editor` (`{ path, start, end }`, 1-based lines, `start` undefined for an empty selection) under the settings
 * `allowed` (`{ file, selection }`): `{ file: { name } | null, selection: { lines } | null, key }`, or null when there is nothing to show. O(1).
 */
function describe(editor, allowed = ALL) {
  if (!validPath(editor)) return null;
  const file = allowed.file ? { name: path.basename(editor.path) || 'file' } : null;
  const selection = allowed.selection && hasRange(editor) ? { lines: editor.end - editor.start + 1 } : null;
  return file || selection ? { file, selection, key: keyOf(editor) } : null;
}

/**
 * The path to mention (`composer-attachments` `withMentions` turns each into an `@` token) for the chips the user kept, `keep` being `{ key, file, selection }` from the page: none unless the key is the editor's own
 * (the context moved on since the page drew it). The selection is named as `@path#Lstart-end`, the file as `@path`, never both. O(1).
 */
function mentionsFor(editor, cwd, keep, allowed = ALL) {
  const shown = describe(editor, allowed);
  if (!shown || !keep || keep.key !== shown.key) return [];
  const rel = mentions.mentionPath(cwd, editor.path);
  if (logic.carriesMention(rel)) return [];
  if (keep.selection && shown.selection) return [`${rel}#L${editor.start}${editor.end > editor.start ? `-${editor.end}` : ''}`];
  return keep.file && shown.file ? [rel] : [];
}

module.exports = { describe, mentionsFor };
