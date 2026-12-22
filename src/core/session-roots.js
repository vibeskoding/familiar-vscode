'use strict';
// The folders that count as a session's own, so a picture inside them shows without a click (no `vscode` import). The one rule for the pictures of a
// reply and of a sent prompt. O(path components).
const path = require('path');
const { realpathNoShare } = require('./safe-path');

const within = (root, file) => {
  const rel = path.relative(root, file);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

/** The real path of one of the user's own folders (each is trusted for itself), or undefined when there is none: a folder that is gone holds nothing. */
const realFolder = async (folder) => (folder ? realpathNoShare(folder, [folder]).catch(() => undefined) : undefined);

/**
 * The real paths of the folders that count as the session's: the folder it works in now (`current`) and the job's (`job`). A filesystem
 * root, a folder that is or holds the home folder, and a folder above the job's never count: after such a `cd` every picture below it
 * would show without a click.
 */
async function sessionRoots({ current, job, home }) {
  const [now, started, homeReal] = await Promise.all([current, job, home].map(realFolder));
  const tooWide = (folder) => folder === path.parse(folder).root || folder === homeReal
    || (homeReal !== undefined && within(folder, homeReal)) || (started !== undefined && within(folder, started));
  return [...new Set([now, started])].filter((folder) => folder !== undefined && !tooWide(folder));
}

module.exports = { sessionRoots, within };
