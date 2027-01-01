'use strict';
// The plan's own file (no `vscode` import), for the read before an approval and for "Edit plan". The CLI names it in the request
// (`planFilePath`) and takes its text when an approval leaves the input unchanged (docs/chat-panel/spikes/edited-plan.md), so it is read for
// the comparison wherever it is named (a `plansDirectory` setting moves the folder), and only one directly in `<configDir>/plans` may be
// opened to edit. The name is untrusted: never through a link, only a regular file, only within the request's size bound. Complexity: O(file
// size) per read.
const nodeFs = require('fs');
const path = require('path');
const { LIMITS } = require('./hook-protocol');

/** Errors that say there is no text to be had: the CLI then takes the request's own (the spike). */
const NO_TEXT = Object.freeze(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM']);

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

/**
 * What `file` holds now: `{ text }`, `{ gone: true }` when there is no file or it may not be read, or `{ unsafe: true }` when it is not a plain
 * file of its own (a symbolic or hard link, a folder, a pipe or device, a file past the request bound). Never throws.
 */
async function readPlanFile(file, fs = nodeFs) {
  let handle;
  try {
    if ((await fs.promises.lstat(file)).isSymbolicLink()) return { unsafe: true };
    // Not followed if it became a link since the look above (no such flag on Windows, where approval cards do not exist); a pipe never blocks.
    handle = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    const st = await handle.stat();
    if (!st.isFile() || st.nlink > 1 || st.size > LIMITS.REQUEST_BYTES) return { unsafe: true };
    return { text: await handle.readFile('utf8') };
  } catch (e) {
    return e && NO_TEXT.includes(e.code) ? { gone: true } : { unsafe: true };
  } finally {
    if (handle) await handle.close().catch(() => undefined);
  }
}

module.exports = { namedPlanFile, readPlanFile };
