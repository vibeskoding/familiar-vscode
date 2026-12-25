'use strict';
// Where the CLI keeps a project's local settings file (no `vscode` import). From settings.md, "Where Claude Code keeps the local file in a git
// repository" (read 2026-12-25): at the root of the git repository that holds the session's folder, the main checkout's root for a worktree; in
// the folder itself outside a repository, when the root is the home folder, on Windows, or when the root, its `.git` or its `.claude` is not
// owned by the user. Complexity: O(depth) `lstat` calls, at most MAX_PARENTS, plus two bounded reads for a worktree.
const fs = require('fs');
const os = require('os');
const path = require('path');

/** As many folders above the session's own as are searched for `.git` (the memory view walks the same depth). */
const MAX_PARENTS = 40;
/** A `.git` file or `commondir` file is one short line; anything longer is not one. */
const MAX_POINTER_BYTES = 4096;

const lstat = (fsApi, file) => fsApi.promises.lstat(file).catch(() => undefined);

/** The first line of a small file, or undefined. */
async function firstLine(fsApi, file) {
  try {
    const handle = await fsApi.promises.open(file, 'r');
    try {
      const buffer = Buffer.alloc(MAX_POINTER_BYTES);
      const { bytesRead } = await handle.read(buffer, 0, MAX_POINTER_BYTES, 0);
      return buffer.toString('utf8', 0, bytesRead).split(/\r?\n/)[0].trim();
    } finally {
      await handle.close();
    }
  } catch {
    return undefined;
  }
}

/** The main checkout of the worktree whose `.git` file is `gitFile`, or undefined when it cannot be told. */
async function mainCheckout(gitFile, { fsApi, p }) {
  const line = await firstLine(fsApi, gitFile);
  const found = /^gitdir:\s*(.+)$/.exec(line || '');
  if (!found) return undefined;
  const gitdir = p.resolve(p.dirname(gitFile), found[1]);
  const common = await firstLine(fsApi, p.join(gitdir, 'commondir'));
  const commonDir = common ? p.resolve(gitdir, common) : undefined;
  return commonDir && p.basename(commonDir) === '.git' ? p.dirname(commonDir) : undefined;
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
async function localRoot(cwd, { fsApi = fs, p = path, home = os.homedir(), platform = process.platform, uid = typeof process.getuid === 'function' ? process.getuid() : undefined } = {}) {
  if (!cwd || platform === 'win32') return cwd;
  let dir = p.resolve(cwd);
  for (let i = 0; i < MAX_PARENTS; i += 1) {
    const git = await lstat(fsApi, p.join(dir, '.git'));
    if (git) {
      const root = git.isFile() ? await mainCheckout(p.join(dir, '.git'), { fsApi, p }) : dir;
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
