'use strict';
// Paths that come from a repository or a transcript may lead to a network share, and on Windows the look itself (`stat`, `realpath`, `open`) sends
// the user's credentials to the share's host (no `vscode` import). This module says which paths may be touched, and follows symbolic links and
// junctions one at a time, reading each target before anything goes to it: `realpath` alone would already have gone there.
// Complexity: O(components of the path and of its link targets) file system calls.
const fs = require('fs');
const path = require('path');
const { isNetworkPath } = require('./path-scan');
const ids = require('./ids');

/** As many links as the operating system follows before it gives up. */
const MAX_LINKS = 40;
/** A volume mounted on a folder: a local disk although it is written like a share. */
const LOCAL_VOLUME = /^\\\\\?\\Volume\{[0-9a-f-]+\}\\/i;

/**
 * True when the file system may be asked about `abs`: it is not on the network, or it lies inside one of the `trusted` folders (the user's
 * own: the job's folder, the home, the workspace) that is itself on the network. Pure; O(folders x length).
 */
function mayReach(abs, trusted, p = path) {
  if (!isNetworkPath(abs) || LOCAL_VOLUME.test(abs)) return true;
  return trusted.some((root) => typeof root === 'string' && isNetworkPath(root) && ids.isInside(abs, root, p));
}

/** A link target as an ordinary path: Windows may report it in the `\\?\` or `\??\` form. */
const plainTarget = (target) => target.replace(/^\\\?\?\\(?=Volume\{)/i, '\\\\?\\').replace(/^\\(?:\\\?|\?\?)\\UNC\\/i, '\\\\').replace(/^\\(?:\\\?|\?\?)\\(?=[A-Za-z]:)/, '');

const namesOf = (text, p) => text.split(p.sep === '\\' ? /[\\/]+/ : /\/+/).filter(Boolean);

/**
 * `realpath` of the absolute path `abs` that never goes to a network place the `trusted` folders do not hold: resolves undefined when the path,
 * or a link on the way, leads to one. A missing part rejects as `realpath` does. The trusted folders are the user's own, so where they really
 * are counts too (a folder of theirs that is a link to a share stays reachable).
 */
async function realpathNoShare(abs, trusted, { fsApi = fs, p = path } = {}) {
  let real;
  const allowed = async (target) => {
    if (mayReach(target, trusted, p)) return true;
    real = real || await Promise.all(trusted.filter(Boolean).map((folder) => fsApi.promises.realpath(folder).catch(() => undefined)));
    return mayReach(target, real, p);
  };
  if (!await allowed(abs)) return undefined;
  let done = p.parse(abs).root;
  // The names still to walk, the next one last.
  const pending = namesOf(abs.slice(done.length), p).reverse();
  for (let links = 0; pending.length;) {
    const name = pending.pop();
    if (name === '.') continue;
    if (name === '..') {
      done = p.dirname(done);
      continue;
    }
    const next = p.join(done, name);
    if (!(await fsApi.promises.lstat(next)).isSymbolicLink()) {
      done = next;
      continue;
    }
    links += 1;
    if (links > MAX_LINKS) throw Object.assign(new Error('too many links'), { code: 'ELOOP' });
    const target = plainTarget(await fsApi.promises.readlink(next));
    if (!await allowed(p.resolve(done, target, ...[...pending].reverse()))) return undefined;
    if (p.isAbsolute(target)) {
      done = p.parse(p.resolve(done, target)).root;
      pending.push(...namesOf(target.slice(p.parse(target).root.length), p).reverse());
    } else pending.push(...namesOf(target, p).reverse());
  }
  // No link is left to follow: `realpath` now only settles the spelling (letter case, short names).
  return fsApi.promises.realpath(done);
}

/**
 * The files of `files` that exist and may be read: a project's own settings files come with the repository, and they, or the `.claude` folder, can
 * be a link to a share. A file that is missing or cannot be followed to its end is left out. O(files x components).
 */
async function filesWithin(files, trusted, options) {
  const reached = await Promise.all(files.map((file) => realpathNoShare(file, trusted, options).then(Boolean, () => false)));
  return files.filter((_, i) => reached[i]);
}

module.exports = { mayReach, realpathNoShare, filesWithin };
