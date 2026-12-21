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
 * Never run what a repository's own configuration names. A repository can name a command in four places that a diff reaches: a file
 * system monitor hook (`core.fsmonitor`: an empty value switches it off in every git version, `false` only in 2.37 and later), an
 * external diff, hooks (`git diff` runs none; `core.hooksPath` is switched off as defence in depth) and the clean, smudge and
 * process filters that `.gitattributes` assigns (see `filterOverrides`). Text filters (textconv) and submodules are left out by
 * flags of the diff call. `GIT_CONFIG_NOSYSTEM` is not set: the system file of Git for Windows holds `core.autocrlf`, and without
 * it every line of a CRLF file would count as changed; the system file is written by the administrator, not by a repository.
 */
const SAFE_CONFIG = ['-c', 'core.fsmonitor=', '-c', 'diff.external=', '-c', `core.hooksPath=${os.devNull}`];
const DIFF_ARGS = ['diff', '--raw', '--numstat', '-z', '-M', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--no-color', '--relative'];
const FILTER_KEYS = '^filter\\..*\\.(clean|smudge|process)$';
const FILTER_KEY = /^filter\.([\s\S]+)\.(?:clean|smudge|process)$/;
/** A driver name that `-c <key>=<value>` cannot carry: the first `=` would end the key early and leave the driver switched on. */
const UNSAFE_NAME = /[=\n\0]/;
const MAX_FILTER_DRIVERS = 64;
const NO_MATCH = 1;
const DROPPED_ENV = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_NAMESPACE', 'GIT_COMMON_DIR'];

/** The environment of a git call: the caller's, without variables that point git at another repository, and never a prompt or a lock. */
function gitEnv(base = process.env) {
  const env = { ...base, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' };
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
 * O(files) spawns-free work, O(bytes read) time, bounded by the three caps.
 */
async function countAdded(cwd, names) {
  let budget = MAX_TOTAL_BYTES;
  let truncated = names.length > MAX_COUNTED_FILES;
  const entries = await mapLimit(names, COUNT_CONCURRENCY, async (name, i) => {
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
  return run('git', [...SAFE_CONFIG, ...args], { cwd, timeoutMs, signal, maxBuffer, env: gitEnv() });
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
 * `{ repo: true, root, entries, truncated }` with one entry per changed file below `cwd` (`{ status, path, oldPath?, added, removed,
 * binary, untracked? }`, paths relative to `cwd`). A repository without a commit counts every tracked and untracked file as added.
 * Rejects (so the caller keeps its last figures) on a timeout or an unexpected git failure, and with code `EUNSAFE` when the
 * repository defines a filter that cannot be switched off (no count is shown then). The caller decides whether the folder is
 * trusted before it calls: a repository's own files must never run code on behalf of a header figure.
 * At most 5 git spawns, each bounded by `timeoutMs`; time O(changed files + bytes of untracked files, capped), space O(changed files).
 */
async function readDiff(cwd, { timeoutMs = GIT_TIMEOUT_MS, signal, run = host.run } = {}) {
  if (!ids.isAbsolutePath(cwd)) return { repo: false };
  const call = (args) => git(args, { cwd, timeoutMs, signal, run });
  let root;
  try {
    root = (await call(['rev-parse', '--show-toplevel'])).trim();
  } catch (err) {
    if (isNoRepository(err)) return { repo: false };
    throw err;
  }
  const hasHead = await call(['rev-parse', '--verify', '--quiet', 'HEAD']).then(() => true, (err) => {
    if (err.code === 1) return false;
    throw err;
  });
  const tracked = hasHead
    ? parseDiff(await call([...await filterOverrides(call), ...DIFF_ARGS, 'HEAD', '--', '.']))
    : (await countAdded(cwd, namesOf(await call(['ls-files', '-z', '--cached'])))).entries.map((e) => ({ ...e, untracked: false }));
  const others = await countAdded(cwd, namesOf(await call(['ls-files', '-z', '--others', '--exclude-standard'])));
  return { repo: true, root, entries: [...tracked, ...others.entries], truncated: others.truncated };
}

/**
 * The text of file `rel` (a path relative to `cwd`) as of the last commit: the left side of the changes view. A raw blob: no filter,
 * no text conversion. Rejects with code `EINVAL` for a path that is not inside `cwd`, and with git's own error for a file the
 * commit does not have. One spawn; output capped at MAX_BASE_BYTES.
 */
async function readBase(cwd, rel, { timeoutMs = GIT_TIMEOUT_MS, signal, run = host.run } = {}) {
  if (!ids.isAbsolutePath(cwd) || !ids.isSafeRel(rel)) throw Object.assign(new Error('not a path inside this folder'), { code: 'EINVAL' });
  return git(['cat-file', 'blob', `HEAD:./${rel}`], { cwd, timeoutMs, signal, run, maxBuffer: MAX_BASE_BYTES });
}

module.exports = { readDiff, readBase, MAX_BASE_BYTES, filterOverrides, MAX_FILTER_DRIVERS, countLines, countAdded, gitEnv, GIT_TIMEOUT_MS, MAX_COUNTED_FILES, MAX_FILE_BYTES };
