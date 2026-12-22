'use strict';
// The branch of a session's folder, read from the repository's own files (no `vscode` import, no `git` process, nothing synchronous). `HEAD`
// says `ref: refs/heads/<branch>` on a branch and a full object id when detached. In a linked worktree or a submodule `.git` is a file that
// names the real git directory (`gitdir: <path>`), and that directory holds this work tree's own `HEAD`. Reading never runs a repository's
// configuration, so it needs no trust. Complexity: O(depth of the folder) file system calls and O(1) bytes (each file is read up to 4 KiB).
const fs = require('fs');
const path = require('path');

const READ_BYTES = 4096;
const SHORT_SHA = 7;
const OBJECT_ID = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/;
const HEADS = 'refs/heads/';
/** A linked worktree's git directory is `<repo>/.git/worktrees/<name>`; a submodule's `.git` file also names a directory, but under `modules`. */
const LINKED_WORKTREE = /[\\/]worktrees[\\/][^\\/]+[\\/]?$/;
const CONTROLS = /[\u0000-\u001F\u007F-\u009F]/g;

/**
 * `{ name, detached: false }` for a branch, `{ name: <short object id>, detached: true }` for a detached HEAD, undefined when `text` is neither.
 * Any other ref is shown as it is written, without `refs/`. O(length).
 */
function parseHead(text) {
  const line = String(text === undefined || text === null ? '' : text).split('\n')[0].trim();
  if (line.startsWith('ref:')) {
    const ref = line.slice('ref:'.length).trim().replace(CONTROLS, '');
    if (!ref) return undefined;
    return { name: ref.startsWith(HEADS) ? ref.slice(HEADS.length) : ref.replace(/^refs\//, ''), detached: false };
  }
  return OBJECT_ID.test(line) ? { name: line.slice(0, SHORT_SHA), detached: true } : undefined;
}

/** The directory a `.git` file points to (`gitdir: <path>`), or undefined. A relative path is taken from `base`, the folder that holds the file. O(length). */
function gitdirOf(text, base) {
  const match = /^gitdir:[ \t]*(.+?)[ \t]*$/m.exec(String(text || ''));
  if (!match) return undefined;
  return path.isAbsolute(match[1]) ? match[1] : path.resolve(base, match[1]);
}

async function readHead(file, { read = fs.promises.open } = {}) {
  const handle = await read(file, 'r');
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(READ_BYTES), 0, READ_BYTES, 0);
    return buffer.toString('utf8', 0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * The repository that holds `cwd`: `{ root, gitDir, linked }` for the nearest `.git` going up (a directory, or a file naming one), or undefined. `root` is the
 * folder that holds `.git`. The first `.git` found decides, as git does. O(depth) calls.
 */
async function findRepo(cwd, { stat = fs.promises.stat, read = fs.promises.open } = {}) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return undefined;
  for (let dir = cwd; ; dir = path.dirname(dir)) {
    const dot = path.join(dir, '.git');
    const info = await stat(dot).catch(() => undefined);
    if (info && info.isDirectory()) return { root: dir, gitDir: dot, linked: false };
    if (info && info.isFile()) {
      const gitDir = gitdirOf(await readHead(dot, { read }).catch(() => ''), dir);
      return gitDir ? { root: dir, gitDir, linked: LINKED_WORKTREE.test(gitDir) } : undefined;
    }
    if (path.dirname(dir) === dir) return undefined;
  }
}

/**
 * The branch of the repository that holds `cwd` and whether it is a linked worktree: `{ branch: { name, detached }, linked }`, or undefined when it is not
 * a repository or HEAD cannot be read. O(depth).
 */
async function readState(cwd, options) {
  const repo = await findRepo(cwd, options);
  if (!repo) return undefined;
  const text = await readHead(path.join(repo.gitDir, 'HEAD'), options).catch(() => undefined);
  const branch = text === undefined ? undefined : parseHead(text);
  return branch ? { branch, linked: repo.linked } : undefined;
}

/** The branch of the repository that holds `cwd` (see `parseHead`), or undefined when it is not a repository or HEAD cannot be read. O(depth). */
async function readBranch(cwd, options) {
  const state = await readState(cwd, options);
  return state ? state.branch : undefined;
}

module.exports = { parseHead, gitdirOf, findRepo, readState, readBranch, SHORT_SHA };
