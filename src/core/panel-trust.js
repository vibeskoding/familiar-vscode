'use strict';
// Whether the header may read the git repository of a session's folder (no `vscode` import). A repository's own files (its
// configuration, its attributes) can name commands, so a count is computed only for a folder that Visual Studio Code's workspace
// trust covers: the window is trusted and the folder lies inside one of the folders open in it. VS Code's trust is per window and
// has no way to ask about a folder that is not open, so such a folder counts as not trusted.
const path = require('path');
const ids = require('./ids');
const { realpathNoShare } = require('./safe-path');

const TRUSTED = 'ok';
/** The window is in Restricted Mode. */
const WINDOW_UNTRUSTED = 'untrusted';
/** The folder is not inside a folder open in this window, so no trust decision covers it. */
const OUTSIDE = 'outside';

/**
 * The path rules of `platform`: Windows paths (drive letters, `\` and `/`, no case), macOS (POSIX paths, no case) and the rest (POSIX,
 * case matters). The module follows the platform asked for, not the machine running, so each rule is testable anywhere.
 */
const pathModuleOf = (platform) => {
  if (platform === 'win32') return path.win32;
  return platform === 'darwin' ? ids.insensitive(path.posix) : path.posix;
};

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

/**
 * True when the repository root `root` (as git printed it) lies inside one of the trusted `folders` after `realpath` of both, so a
 * repository above a trusted sub-folder, or one reached through a symbolic link, does not count as trusted. A path that cannot be
 * resolved is not trusted. O(folders) file system calls.
 */
async function rootTrusted(root, folders, { platform = process.platform, realpath = realpathNoShare } = {}) {
  // A repository's `.git` can name a folder on a share: it is not gone to, and so not trusted.
  const top = await realpath(root, folders).catch(() => undefined);
  if (!top) return false;
  const p = pathModuleOf(platform);
  const real = await Promise.all(folders.map((f) => realpath(f, [f]).catch(() => undefined)));
  return real.some((f) => f !== undefined && ids.isInside(top, f, p));
}

/** True when every directory of `dirs` (work tree and git directories) is trusted by `rootTrusted`. O(dirs x folders) calls. */
async function dirsTrusted(dirs, folders, options) {
  const verdicts = await Promise.all(dirs.map((d) => rootTrusted(d, folders, options)));
  return verdicts.every(Boolean);
}

module.exports = { folderTrust, rootTrusted, dirsTrusted, TRUSTED, WINDOW_UNTRUSTED, OUTSIDE };
