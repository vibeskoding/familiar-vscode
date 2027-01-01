'use strict';
// The plan's own file (no `vscode` import), for the read before an approval and for "Edit plan". The CLI names it in the request
// (`planFilePath`) and takes its text when an approval leaves the input unchanged (docs/chat-panel/spikes/edited-plan.md), so it is read for
// the comparison wherever it is named (a `plansDirectory` setting moves the folder), and only one directly in `<configDir>/plans` may be
// opened to edit. The name is untrusted: only a `.md` file, never through a link, only a regular file, only within the request's size bound.
// Reading is not limited to known folders: the CLI names the file, its `plansDirectory` setting may put it in a project, and the text read is
// only shown to the user. Complexity: O(min(file size, bound)) per read.
const nodeFs = require('fs');
const path = require('path');
const { LIMITS } = require('./hook-protocol');

/** Errors that say there is no text to be had: the CLI then takes the request's own (the spike). */
const NO_TEXT = Object.freeze(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM']);
const CHUNK_BYTES = 64 * 1024;

/**
 * The plan file the request names: undefined when it names none, else `{ file, editable }`. `file` is undefined for a name that cannot be
 * looked at safely (not an absolute path in its plain form); `editable` is a `.md` file directly in `<configDir>/plans`. Pure: nothing is
 * looked up.
 */
function namedPlanFile(request, configDir) {
  const named = request && request.toolInput && request.toolInput.planFilePath;
  if (named === undefined || named === null || named === '') return undefined;
  if (typeof named !== 'string' || !path.isAbsolute(named) || path.resolve(named) !== named) return { file: undefined, editable: false };
  const editable = Boolean(configDir) && path.dirname(named) === path.resolve(configDir, 'plans') && path.extname(named) === '.md';
  return { file: named, editable };
}

/** The bytes left in the open `handle`, or undefined when there are more than `limit`: at most `limit + 1` are read, whatever the size says. */
async function readBounded(handle, limit) {
  const chunks = [];
  let total = 0;
  for (;;) {
    const chunk = Buffer.alloc(Math.min(CHUNK_BYTES, limit + 1 - total));
    const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
    if (!bytesRead) return Buffer.concat(chunks, total);
    chunks.push(chunk.subarray(0, bytesRead));
    total += bytesRead;
    if (total > limit) return undefined;
  }
}

/**
 * What `file` holds now: `{ text }`, `{ gone: true }` when there is no file or it may not be read, or `{ unsafe: true }` when it is not a plain
 * Markdown file of its own (another extension, a symbolic or hard link, a folder, a pipe or device, more bytes than `limit`). Never throws.
 */
async function readPlanFile(file, fs = nodeFs, limit = LIMITS.REQUEST_BYTES) {
  if (path.extname(file) !== '.md') return { unsafe: true };
  const noFollow = fs.constants.O_NOFOLLOW || 0;
  let handle;
  try {
    // Where the open cannot refuse a link (Windows has no such flag), it is looked at first and the open handle must be that same file.
    const seen = noFollow ? undefined : await fs.promises.lstat(file);
    if (seen && seen.isSymbolicLink()) return { unsafe: true };
    // A pipe never blocks the open; only the handle that is checked here is read.
    handle = await fs.promises.open(file, fs.constants.O_RDONLY | noFollow | (fs.constants.O_NONBLOCK || 0));
    const st = await handle.stat();
    if (!st.isFile() || st.nlink > 1 || (seen && (st.ino !== seen.ino || st.dev !== seen.dev))) return { unsafe: true };
    const bytes = await readBounded(handle, limit);
    return bytes ? { text: bytes.toString('utf8') } : { unsafe: true };
  } catch (e) {
    return e && NO_TEXT.includes(e.code) ? { gone: true } : { unsafe: true };
  } finally {
    if (handle) await handle.close().catch(() => undefined);
  }
}

module.exports = { namedPlanFile, readPlanFile };
