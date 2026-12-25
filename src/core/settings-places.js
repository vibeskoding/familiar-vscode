'use strict';
// Where the CLI keeps a project's local settings file (no `vscode` import). From settings.md, "Where Claude Code keeps the local file in a git
// repository" (read 2026-12-25): at the root of the git repository that holds the session's folder, the main checkout's root for a worktree; in
// the folder itself outside a repository, when the root is the home folder, on Windows, or when the root, its `.git` or its `.claude` is not
// owned by the user. A worktree's pointer files come with the folder, so they are followed only when they prove each other: the `.git` file names a
// folder that is a direct child of `<common>/worktrees/`, and that folder's own `gitdir` file names this `.git` file back. Pointer files are read
// with the bounded reader (no link, regular files only), and no path that leaves for a network share is asked about (safe-path.js).
// Callers ask only for a trusted folder. Complexity: O(depth) `lstat` calls, at most MAX_PARENTS, plus three bounded reads for a worktree.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { boundedText } = require('./claude-settings');
const { mayReach } = require('./safe-path');

/** As many folders above the session's own as are searched for `.git` (the memory view walks the same depth). */
const MAX_PARENTS = 40;
/** A `.git` file or `commondir` file is one short line; anything longer is not one. */
const MAX_POINTER_BYTES = 4096;

const lstat = (fsApi, file) => fsApi.promises.lstat(file).catch(() => undefined);

/** The first line of a small pointer file, or undefined: a link, a pipe, a file over MAX_POINTER_BYTES or one on a share it may not reach is not read. */
async function firstLine(file, reach, read) {
  if (!reach(file)) return undefined;
  try {
    return String(await read(file)).split(/\r?\n/)[0].trim();
  } catch {
    return undefined;
  }
}

/**
 * The main checkout of the worktree whose `.git` file is `gitFile`, or undefined when it cannot be told or the pointers do not prove each other:
 * `gitdir` must be `<common>/worktrees/<name>`, `<common>` named by its `commondir`, ending in `.git`; and `<gitdir>/gitdir` must name `gitFile`.
 */
async function mainCheckout(gitFile, { p, reach, read }) {
  const found = /^gitdir:\s*(.+)$/.exec(await firstLine(gitFile, reach, read) || '');
  if (!found) return undefined;
  const gitdir = p.resolve(p.dirname(gitFile), found[1]);
  const common = await firstLine(p.join(gitdir, 'commondir'), reach, read);
  const commonDir = common ? p.resolve(gitdir, common) : undefined;
  // The common folder holds the root the caller then looks at: it must be reachable too, and the worktree's folder a child of it.
  if (!commonDir || !reach(commonDir) || p.basename(commonDir) !== '.git' || p.dirname(gitdir) !== p.join(commonDir, 'worktrees')) return undefined;
  const back = await firstLine(p.join(gitdir, 'gitdir'), reach, read);
  return back && p.resolve(gitdir, back) === gitFile ? p.dirname(commonDir) : undefined;
}

/** True when every path that exists among `files` belongs to user `uid` (always true where there are no owners to compare). */
async function ownedBy(files, uid, fsApi) {
  if (uid === undefined) return true;
  const stats = await Promise.all(files.map((file) => lstat(fsApi, file)));
  return stats.every((st) => !st || st.uid === uid);
}

/**
 * The folder whose `.claude/settings.local.json` the CLI reads and writes for a session in `cwd`. Never throws; `cwd` when anything is unclear,
 * which is also where the panel looked before.
 */
async function localRoot(cwd, {
  fsApi = fs, p = path, home = os.homedir(), platform = process.platform, uid = typeof process.getuid === 'function' ? process.getuid() : undefined,
  read = (file) => boundedText(file, { maxBytes: MAX_POINTER_BYTES }),
} = {}) {
  if (!cwd || platform === 'win32') return cwd;
  // The session's folder and the home are the user's own; any other share is never asked about.
  const reach = (target) => mayReach(target, [cwd, home], p);
  let dir = p.resolve(cwd);
  for (let i = 0; i < MAX_PARENTS; i += 1) {
    const git = reach(dir) ? await lstat(fsApi, p.join(dir, '.git')) : undefined;
    if (git) {
      const root = git.isFile() ? await mainCheckout(p.join(dir, '.git'), { p, reach, read }) : git.isDirectory() ? dir : undefined;
      if (!root || root === home) return cwd;
      return await ownedBy([root, p.join(root, '.git'), p.join(root, '.claude')], uid, fsApi) ? root : cwd;
    }
    const up = p.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return cwd;
}

module.exports = { localRoot, MAX_PARENTS };
