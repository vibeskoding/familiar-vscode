'use strict';
// The git diff of a session's working folder, for the header pill and the changes view (contract FC-HDR-06): lines added and
// removed against the repository's last commit over the tracked files, plus every untracked file that is not ignored counted
// as added lines. Only `git` is used (never a shell, always a timeout), and only files below the folder count. No `vscode` import.
const fs = require('fs');
const os = require('os');
const path = require('path');
const host = require('./host');
const ids = require('./ids');
const { openRegular, mapLimit } = require('./util');
const { parseDiff } = require('./diffstat');
const { dirsTrusted } = require('./panel-trust');

const GIT_TIMEOUT_MS = 10000;
const GIT_MAX_BUFFER = 16 * 1024 * 1024;
const NOT_A_REPOSITORY = 128;
const MAX_BASE_BYTES = 8 * 1024 * 1024;
/** Untracked files are read to count their lines: at most this many files, this many bytes each and this many bytes in all. */
const MAX_COUNTED_FILES = 2000;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const BINARY_SNIFF_BYTES = 8000;
const COUNT_CONCURRENCY = 8;
const READ_CHUNK = 64 * 1024;
const LF = 0x0a;
/**
 * Never run what a repository's own configuration names. A repository can name a command in five places that a diff reaches: a file
 * system monitor hook (`core.fsmonitor`: an empty value switches it off in every git version, `false` only in 2.37 and later), an
 * external diff, hooks (`git diff` may refresh the index, and git then runs the `post-index-change` hook: `core.hooksPath` at an
 * empty private directory is what stops it, and a test proves it), the clean, smudge and process filters that `.gitattributes` assigns (see
 * `filterOverrides`) and the transport of a lazy fetch (see `gitEnv`). Text filters (textconv) and submodules are left out by flags
 * of the diff call. `GIT_CONFIG_NOSYSTEM` is not set: the system file of Git for Windows holds `core.autocrlf`, and without
 * it every line of a CRLF file would count as changed; the system file is written by the administrator, not by a repository.
 */
let emptyHooksDir;

/**
 * An empty directory, private to this user, for `core.hooksPath`. That setting names a DIRECTORY (git looks for `<path>/<hook name>`),
 * so an empty one is the portable way to say "no hooks": the null device is not a directory, and Git for Windows cannot open
 * `\\.\nul` as a path. Made once with `mkdtemp` (mode 0700; a Windows temp folder is private to the user by its ACL), made again if
 * it was removed or has gained a file, and removed at exit. On Windows the path uses `/`, which git accepts and which cannot be read
 * as an escape in a `-c` value. O(1).
 */
function noHooksDir() {
  const usable = emptyHooksDir && (() => {
    try {
      return fs.readdirSync(emptyHooksDir).length === 0;
    } catch {
      return false;
    }
  })();
  if (!usable) {
    emptyHooksDir = fs.mkdtempSync(path.join(os.tmpdir(), 'familiar-nohooks-'));
    const made = emptyHooksDir;
    process.once('exit', () => {
      try {
        fs.rmdirSync(made);
      } catch {
        // best effort: an empty folder in the temp folder is harmless
      }
    });
  }
  return emptyHooksDir.replace(/\\/g, '/');
}

/** The `-c` options every git call of this module carries (see the comment above). */
const safeConfig = () => ['-c', 'core.fsmonitor=', '-c', 'diff.external=', '-c', `core.hooksPath=${noHooksDir()}`];
/** `diff.renameLimit` is read from the repository's own config, where it can be raised to make rename detection take very long. */
const RENAME_LIMIT = 1000;
const DIFF_ARGS = [
  '-c', `diff.renameLimit=${RENAME_LIMIT}`, 'diff', '--raw', '--numstat', '-z', '-M', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--no-color', '--relative',
];
const FILTER_KEYS = '^filter\\..*\\.(clean|smudge|process)$';
const FILTER_KEY = /^filter\.([\s\S]+)\.(?:clean|smudge|process)$/;
/** A driver name that `-c <key>=<value>` cannot carry: the first `=` would end the key early and leave the driver switched on. */
const UNSAFE_NAME = /[=\n\0]/;
const MAX_FILTER_DRIVERS = 64;
const NO_MATCH = 1;
const DROPPED_ENV = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_NAMESPACE', 'GIT_COMMON_DIR'];

/**
 * The environment of a git call: the caller's, without variables that point git at another repository, and never a prompt, a lock
 * or a fetch. A repository whose objects are partly missing (a partial clone) makes `diff` and `cat-file` fetch the blob they need,
 * and the transport command is whatever the repository's config says (`core.sshCommand`, `remote.<name>.uploadpack`, a credential
 * helper). `GIT_ALLOW_PROTOCOL=none` denies every transport on any git version (1.8.3 and later); `GIT_NO_LAZY_FETCH` (git 2.44 and
 * later, ignored by older git) stops the attempt early. A diff that needs a missing blob fails (the caller keeps its last figures).
 */
function gitEnv(base = process.env) {
  const env = {
    ...base, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none',
  };
  for (const name of DROPPED_ENV) delete env[name];
  return env;
}

/** True when `err` says there is no repository to read: a folder that is not one (exit 128), git itself missing, or the folder gone. */
const isNoRepository = (err) => err && (err.code === NOT_A_REPOSITORY || err.code === 'ENOENT' || err.code === 'ENOCWD');

/**
 * Lines of the file at `file`: line feeds, plus one for a last line without one. A binary file (a NUL in its first 8,000 bytes),
 * a file above MAX_FILE_BYTES, an empty file and anything that is not a regular file (a symbolic link, a folder) count none.
 * Reads in 64 KiB chunks: O(size) time, O(64 KiB) space.
 */
async function countLines(file) {
  let handle;
  try {
    handle = await openRegular(file);
  } catch {
    return 0;
  }
  try {
    const { size } = await handle.stat();
    if (size === 0 || size > MAX_FILE_BYTES) return 0;
    const buffer = Buffer.allocUnsafe(READ_CHUNK);
    let lines = 0;
    let last = LF;
    for (let offset = 0; offset < size;) {
      const { bytesRead } = await handle.read(buffer, 0, Math.min(READ_CHUNK, size - offset), offset);
      if (bytesRead === 0) break;
      const chunk = buffer.subarray(0, bytesRead);
      if (offset === 0 && chunk.subarray(0, BINARY_SNIFF_BYTES).includes(0)) return 0;
      for (let at = chunk.indexOf(LF); at >= 0; at = chunk.indexOf(LF, at + 1)) lines += 1;
      last = chunk[bytesRead - 1];
      offset += bytesRead;
    }
    return last === LF ? lines : lines + 1;
  } catch {
    return 0;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/**
 * Entries `{ status: 'A', path, added, removed: 0, binary, untracked: true }` for the files of `names` (paths relative to `cwd`).
 * The first MAX_COUNTED_FILES are read, within a total of MAX_TOTAL_BYTES; the rest count as files with no lines (`truncated`).
 * `signal` (an AbortSignal) ends the work between two files: the call rejects with the signal's reason.
 * O(files) time without a spawn, O(bytes read) time, bounded by the three caps; O(files) space.
 */
async function countAdded(cwd, names, signal) {
  let budget = MAX_TOTAL_BYTES;
  let truncated = names.length > MAX_COUNTED_FILES;
  const entries = await mapLimit(names, COUNT_CONCURRENCY, async (name, i) => {
    if (signal) signal.throwIfAborted();
    const entry = { status: 'A', path: name, added: 0, removed: 0, binary: false, untracked: true };
    const file = path.join(cwd, name);
    if (i >= MAX_COUNTED_FILES || !ids.isInside(file, cwd)) return entry;
    if (budget <= 0) {
      truncated = true;
      return entry;
    }
    const stat = await fs.promises.lstat(file).catch(() => undefined);
    if (!stat || !stat.isFile() || stat.size > MAX_FILE_BYTES) return entry;
    budget -= stat.size;
    entry.added = await countLines(file);
    return entry;
  });
  return { entries, truncated };
}

/** A git call in `cwd`; stdout as text. Rejects like `host.run`. */
function git(args, { cwd, timeoutMs, signal, run, maxBuffer = GIT_MAX_BUFFER }) {
  return run('git', [...safeConfig(), ...args], { cwd, timeoutMs, signal, maxBuffer, env: gitEnv() });
}

/**
 * `-c` arguments that switch off every clean, smudge and process filter the configuration defines, in every scope (system, global,
 * repository, included files): a diff of the working tree runs the clean filter of each modified file whose `.gitattributes` line
 * names one, and the command is whatever `.git/config` says. An empty command is no filter in every git version, so this needs no
 * minimum version (the `--attr-source` option would, git 2.40). Only the diff call gets these arguments.
 * Throws code `EUNSAFE` when a driver cannot be switched off (a name with `=`, a line that cannot be read, more than 64 drivers):
 * the caller then shows no count. One git spawn; O(drivers).
 */
async function filterOverrides(call) {
  let listing;
  try {
    listing = await call(['config', '-z', '--get-regexp', FILTER_KEYS]);
  } catch (err) {
    if (err.code === NO_MATCH) return [];
    throw err;
  }
  const unsafe = (why) => Object.assign(new Error(`a filter driver of this repository cannot be switched off (${why})`), { code: 'EUNSAFE' });
  const names = new Set();
  for (const record of listing.split('\0').filter(Boolean)) {
    const match = FILTER_KEY.exec(record.split('\n', 1)[0]);
    if (!match) throw unsafe('unreadable key');
    if (UNSAFE_NAME.test(match[1])) throw unsafe('name');
    names.add(match[1]);
  }
  if (names.size > MAX_FILTER_DRIVERS) throw unsafe('too many');
  const args = [];
  for (const name of names) {
    for (const key of ['clean', 'smudge', 'process']) args.push('-c', `filter.${name}.${key}=`);
    args.push('-c', `filter.${name}.required=false`);
  }
  return args;
}

/** Paths (relative to `cwd`) split from a `-z` listing. */
const namesOf = (stdout) => String(stdout).split('\0').filter(Boolean);

/**
 * The diff of folder `cwd`: `{ repo: false }` when it is not inside a git repository (or git is missing), else
 * `{ repo: true, root, dirs, entries, truncated }` with one entry per changed file below `cwd` (`{ status, path, oldPath?, added, removed,
 * binary, untracked? }`, paths relative to `cwd`). A repository without a commit counts every tracked and untracked file as added.
 * `trustedRoots` (absolute folders, required) are the folders the user's workspace trust covers: the work tree and the git
 * directories of the repository git opens must each lie inside one of them after `realpath`, else this rejects with code `EOUTSIDE` before any command that reads the repository's files.
 * Rejects (so the caller keeps its last figures) on a timeout, an abort of `signal` or an unexpected git failure, and with code
 * `EUNSAFE` when the repository defines a filter that cannot be switched off (no count is shown then).
 * At most 5 git spawns (two of them at once), each bounded by `timeoutMs`; time O(changed files + bytes of untracked files, capped),
 * space O(changed files).
 */
async function readDiff(cwd, { timeoutMs = GIT_TIMEOUT_MS, signal, run = host.run, trustedRoots } = {}) {
  if (!Array.isArray(trustedRoots)) throw new TypeError('readDiff needs the trusted folders: a repository is read only inside them');
  if (!ids.isAbsolutePath(cwd)) return { repo: false };
  const call = (args) => git(args, { cwd, timeoutMs, signal, run });
  let located;
  try {
    located = await locate(call, cwd);
  } catch (err) {
    if (isNoRepository(err)) return { repo: false };
    throw err;
  }
  // Trust is about the repository git opened, not the folder asked for: a repository above a trusted sub-folder, one reached through
  // a symbolic link, a `.git` file, a linked worktree or `core.worktree` brings its own config, attributes and hooks from elsewhere.
  // The work tree AND both git directories must lie inside a trusted folder. Nothing but `rev-parse` has run so far.
  const { root, dirs } = located;
  if (!await dirsTrusted(dirs, trustedRoots)) throw Object.assign(new Error('the repository lies outside the trusted folders'), { code: 'EOUTSIDE' });
  const [hasHead, overrides] = await Promise.all([headExists(call), filterOverrides(call)]);
  const counted = hasHead ? undefined : await countAdded(cwd, namesOf(await call(['ls-files', '-z', '--cached'])), signal);
  const tracked = counted ? counted.entries.map((e) => ({ ...e, untracked: false })) : parseDiff(await call([...overrides, ...DIFF_ARGS, 'HEAD', '--', '.']));
  const others = await countAdded(cwd, namesOf(await call(['ls-files', '-z', '--others', '--exclude-standard'])), signal);
  return { repo: true, root, dirs, entries: [...tracked, ...others.entries], truncated: others.truncated || Boolean(counted && counted.truncated) };
}

/**
 * Where git keeps the repository of `cwd`: `{ root (the work tree), dirs: [root, git dir, common git dir] }`, absolute, from ONE
 * `rev-parse` call (it reads the repository's config but runs nothing: no index refresh, so no fsmonitor, hook or filter). Paths are
 * made native (`path.normalize`, `path.resolve` for the common directory, which old git prints relative to `cwd`). Throws code `EOUTSIDE` when the output is not three lines
 * (a path with a line feed cannot be told apart, so it is not trusted). One spawn.
 */
async function locate(call, cwd) {
  const lines = (await call(['rev-parse', '--show-toplevel', '--absolute-git-dir', '--git-common-dir'])).replace(/\r?\n$/, '').split('\n');
  if (lines.length !== 3 || lines.some((l) => !l)) throw Object.assign(new Error('git printed an unexpected location'), { code: 'EOUTSIDE' });
  // Git prints `D:/a/b` on Windows (forward slashes) and the common directory relative to `cwd` in old versions: every path is
  // made native and absolute here, so no later comparison is a comparison of text.
  const [root, gitDir] = lines.slice(0, 2).map((l) => path.normalize(l));
  return { root, dirs: [root, gitDir, path.resolve(cwd, lines[2])] };
}

/** True when the repository has a commit (`HEAD` resolves); exit 1 of `rev-parse --verify --quiet` means none. One spawn. */
const headExists = (call) => call(['rev-parse', '--verify', '--quiet', 'HEAD']).then(() => true, (err) => {
  if (err.code === 1) return false;
  throw err;
});

/**
 * The text of file `rel` (a path relative to `cwd`) as of the last commit: the left side of the changes view. A raw blob: no filter,
 * no text conversion. Rejects with code `EINVAL` for a path that is not inside `cwd`, and with git's own error for a file the
 * commit does not have. One spawn; output capped at MAX_BASE_BYTES.
 */
async function readBase(cwd, rel, { timeoutMs = GIT_TIMEOUT_MS, signal, run = host.run } = {}) {
  if (!ids.isAbsolutePath(cwd) || !ids.isSafeRel(rel)) throw Object.assign(new Error('not a path inside this folder'), { code: 'EINVAL' });
  return git(['cat-file', 'blob', `HEAD:./${rel}`], { cwd, timeoutMs, signal, run, maxBuffer: MAX_BASE_BYTES });
}

module.exports = { readDiff, readBase, noHooksDir, MAX_BASE_BYTES, RENAME_LIMIT, filterOverrides, MAX_FILTER_DRIVERS, countLines, countAdded, gitEnv, GIT_TIMEOUT_MS, MAX_COUNTED_FILES, MAX_FILE_BYTES };
