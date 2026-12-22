'use strict';
// The branch of a session's folder, read from the repository's own files (no `vscode` import, no `git` process, nothing synchronous). `HEAD`
// says `ref: refs/heads/<branch>` on a branch and a full object id when detached. In a linked worktree or a submodule `.git` is a file that
// names the real git directory (`gitdir: <path>`), and that directory holds this work tree's own `HEAD`. Reading never runs a repository's
// configuration, so it needs no trust. A `.git`, `gitdir:` or `HEAD` that leads to a network share is never followed (safe-path). Complexity: O(depth of the folder) file system calls and O(1) bytes (each file is read up to 4 KiB).
const fs = require('fs');
const path = require('path');
const { isNetworkPath } = require('./path-scan');
const { realpathNoShare } = require('./safe-path');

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
function gitdirOf(text, base, p = path) {
  const match = /^gitdir:[ \t]*(.+?)[ \t]*$/m.exec(String(text || ''));
  if (!match) return undefined;
  return p.isAbsolute(match[1]) ? match[1] : p.resolve(base, match[1]);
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
 * The session folder's own place, from which a repository may be read: its whole share when it is on one (the walk up stays on that host),
 * else the folder itself.
 */
const trustedFor = (cwd, p) => [isNetworkPath(cwd) ? p.parse(cwd).root : cwd];

/** True only when `target` was followed to its end and nothing on the way leads off to a share; anything that stops the walk is false. */
const reachable = (target, trusted, options) => realpathNoShare(target, trusted, options).then(Boolean, () => false);

/** As `reachable`, but a folder that is simply not there passes: the walk up may still find the repository above it. */
const mayWalk = (cwd, trusted, options) => realpathNoShare(cwd, trusted, options).then(Boolean, (error) => error.code === 'ENOENT' || error.code === 'ENOTDIR');

/**
 * The repository that holds `cwd`: `{ root, gitDir, linked }` for the nearest `.git` going up (a directory, or a file naming one), or undefined. `root` is the
 * folder that holds `.git`. The first `.git` found decides, as git does. O(depth) calls. `fsApi`, `p`, `stat` and `read` are test seams.
 */
async function findRepo(cwd, { fsApi = fs, p = path, stat = fsApi.promises.stat, read = fsApi.promises.open } = {}) {
  if (typeof cwd !== 'string' || !p.isAbsolute(cwd)) return undefined;
  const trusted = trustedFor(cwd, p);
  const via = { fsApi, p };
  if (!await mayWalk(cwd, trusted, via)) return undefined;
  for (let dir = cwd; ; dir = p.dirname(dir)) {
    const dot = p.join(dir, '.git');
    // Only a `.git` that is itself a link needs following: the folders above it are those of `cwd`, looked at already.
    const link = await fsApi.promises.lstat(dot).then((s) => s.isSymbolicLink(), () => false);
    if (link && !await reachable(dot, trusted, via)) return undefined;
    const info = await stat(dot).catch(() => undefined);
    if (info && info.isDirectory()) return { root: dir, gitDir: dot, linked: false };
    if (info && info.isFile()) {
      const gitDir = gitdirOf(await readHead(dot, { read }).catch(() => ''), dir, p);
      if (!gitDir || !await reachable(gitDir, trusted, via)) return undefined;
      return { root: dir, gitDir, linked: LINKED_WORKTREE.test(gitDir) };
    }
    if (p.dirname(dir) === dir) return undefined;
  }
}

/**
 * The branch of the repository that holds `cwd` and whether it is a linked worktree: `{ branch: { name, detached }, tree }` (`tree`: the folder name of a linked worktree, else absent),, or undefined when it is not
 * a repository or HEAD cannot be read. O(depth).
 */
async function readState(cwd, options = {}) {
  const repo = await findRepo(cwd, options);
  if (!repo) return undefined;
  const { p = path, fsApi = fs } = options;
  const head = p.join(repo.gitDir, 'HEAD');
  if (!await reachable(head, trustedFor(cwd, p), { fsApi, p })) return undefined;
  const text = await readHead(head, { read: options.read || fsApi.promises.open }).catch(() => undefined);
  const branch = text === undefined ? undefined : parseHead(text);
  return branch ? { branch, ...(repo.linked ? { tree: path.basename(repo.root) } : {}) } : undefined;
}

/** The branch of the repository that holds `cwd` (see `parseHead`), or undefined when it is not a repository or HEAD cannot be read. O(depth). */
async function readBranch(cwd, options) {
  const state = await readState(cwd, options);
  return state ? state.branch : undefined;
}

module.exports = { parseHead, gitdirOf, findRepo, readState, readBranch, SHORT_SHA };
