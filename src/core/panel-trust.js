'use strict';
// Whether the header may read the git repository of a session's folder (no `vscode` import). A repository's own files (its
// configuration, its attributes) can name commands, so a count is computed only for a folder that Visual Studio Code's workspace
// trust covers: the window is trusted and the folder lies inside one of the folders open in it. VS Code's trust is per window and
// has no way to ask about a folder that is not open, so such a folder counts as not trusted.
const path = require('path');
const ids = require('./ids');

const TRUSTED = 'ok';
/** The window is in Restricted Mode. */
const WINDOW_UNTRUSTED = 'untrusted';
/** The folder is not inside a folder open in this window, so no trust decision covers it. */
const OUTSIDE = 'outside';

/** Case folding as the file system does: Windows and macOS ignore case. */
const pathModuleOf = (platform) => (platform === 'win32' || platform === 'darwin' ? ids.insensitive(path) : path);

/**
 * `ok`, `untrusted` or `outside` for session folder `cwd`, given `workspaceTrusted` (VS Code's `workspace.isTrusted`) and the
 * absolute paths of the open workspace `folders`. A window in Restricted Mode is `untrusted` whatever the folder, because trusting
 * it is the fix; `cwd` that is not an absolute path is `outside`. O(folders).
 */
function folderTrust(cwd, { workspaceTrusted, folders, platform = process.platform }) {
  if (workspaceTrusted !== true) return WINDOW_UNTRUSTED;
  const p = pathModuleOf(platform);
  return ids.isAbsolutePath(cwd, p) && folders.some((f) => ids.isInside(cwd, f, p)) ? TRUSTED : OUTSIDE;
}

module.exports = { folderTrust, TRUSTED, WINDOW_UNTRUSTED, OUTSIDE };
