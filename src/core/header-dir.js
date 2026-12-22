'use strict';
// How the header shows the session's folder (no `vscode` import): home-relative where it lies under the home folder (`~/Developer/app`), split into the
// parent (kept with its trailing separator, shown muted) and the last name (shown strong), plus the absolute path for the tooltip. The module follows the
// platform asked for, so each rule is testable anywhere. O(length).
const path = require('path');

const HOME_MARK = '~';

/**
 * `{ parent, name, full }` for the absolute folder `cwd`, or null for anything else. `home` is the user's home folder. A folder under `home` reads `~/...`
 * and the home folder itself reads `~`; the root folder is its own name. The comparison ignores case on Windows and macOS, as their file systems do.
 */
function dirParts(cwd, { home, platform = process.platform } = {}) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  if (typeof cwd !== 'string' || !p.isAbsolute(cwd)) return null;
  const full = p.normalize(cwd).replace(/[\\/]+$/, '') || p.normalize(cwd);
  const fold = (value) => (platform === 'linux' ? value : value.toLowerCase());
  let shown = full;
  if (typeof home === 'string' && p.isAbsolute(home)) {
    const root = p.normalize(home).replace(/[\\/]+$/, '');
    if (root && fold(full) === fold(root)) shown = HOME_MARK;
    else if (root && fold(full).startsWith(fold(root) + p.sep)) shown = HOME_MARK + full.slice(root.length);
  }
  const cut = Math.max(shown.lastIndexOf('/'), shown.lastIndexOf('\\'));
  if (cut < 0 || shown === HOME_MARK) return { parent: '', name: shown, full };
  const name = shown.slice(cut + 1);
  return name ? { parent: shown.slice(0, cut + 1), name, full } : { parent: '', name: shown, full };
}

module.exports = { dirParts, HOME_MARK };
