'use strict';
// The plan's own file (no `vscode` import), for "Edit plan" and for the read before an approval. The CLI names it in the request
// (`planFilePath`) and takes its text when an approval leaves the input unchanged (docs/chat-panel/spikes/edited-plan.md). The name is
// untrusted: only a plain `.md` file directly in the CLI's plans folder is ever read, never through a link. Complexity: O(file size) per read.
const nodeFs = require('fs');
const path = require('path');
const { LIMITS } = require('./hook-protocol');

/** The file the request names when it is a `.md` file directly in `<configDir>/plans`, else undefined. Pure: nothing is looked up. */
function namedPlanFile(request, configDir) {
  const named = request && request.toolInput && request.toolInput.planFilePath;
  if (typeof named !== 'string' || !configDir || !path.isAbsolute(named) || path.resolve(named) !== named) return undefined;
  return path.dirname(named) === path.resolve(configDir, 'plans') && path.extname(named) === '.md' ? named : undefined;
}

/**
 * What `file` holds now: `{ text }`, `{ gone: true }` when there is no file, or `{ unsafe: true }` when it is not a plain file of its own in
 * its folder (a symbolic or hard link, a folder, a file past the request bound) or cannot be read. Never throws.
 */
async function readPlanFile(file, fs = nodeFs) {
  let handle;
  try {
    if ((await fs.promises.lstat(file)).isSymbolicLink()) return { unsafe: true };
    // Not followed if it became a link since the look above (no such flag on Windows, where approval cards do not exist).
    handle = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    const st = await handle.stat();
    if (!st.isFile() || st.nlink > 1 || st.size > LIMITS.REQUEST_BYTES) return { unsafe: true };
    const [real, folder] = await Promise.all([fs.promises.realpath(file), fs.promises.realpath(path.dirname(file))]);
    if (path.dirname(real) !== folder) return { unsafe: true };
    return { text: await handle.readFile('utf8') };
  } catch (e) {
    return e && e.code === 'ENOENT' ? { gone: true } : { unsafe: true };
  } finally {
    if (handle) await handle.close().catch(() => undefined);
  }
}

module.exports = { namedPlanFile, readPlanFile };
