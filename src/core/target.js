'use strict';
// The folder a session is moved into (no `vscode` import). The path becomes the argument of Claude Code's `/cd` slash
// command inside a prompt, so it is validated before it is used: a line break, a control character, a bidi override
// or an invisible character would add text to that prompt or disguise the folder. The resolved real path, never the raw input, is what is used.
// Two rules: `targetProblem` (strict, invisible characters included) for the folder a session moves INTO, because it is the `/cd`
// argument; `syntaxProblem` (control, bidi override and line-separator characters) for the folder it lives in, which only
// guards the stand-in creation, so a session in a folder with a left-to-right mark in its name can still be moved out.
const fs = require('fs');
const path = require('path');
const ids = require('./ids');
const { hasInvisible } = require('./text');

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const BIDI = /[\u202a-\u202e\u2066-\u2069]/;
const LINE_SEPARATOR = /[\u2028\u2029]/;
const STAND_IN_MODE = 0o700;
const BAD_CHARACTERS = 'its path has control, bidirectional or line-separator characters';

/** Why `target` cannot be a folder path at all, or undefined. Pure; the reason never repeats the input. O(length). */
function syntaxProblem(target, p = path) {
  if (typeof target !== 'string' || !target) return 'it is not a folder path';
  if (CONTROL.test(target) || BIDI.test(target) || LINE_SEPARATOR.test(target)) return BAD_CHARACTERS;
  if (!ids.isAbsolutePath(target, p)) return 'its path is not absolute';
  return undefined;
}

/** `syntaxProblem` plus the invisible characters (zero-width, soft hyphen, bidi marks, BOM, tags): the rule for a `/cd` argument. O(length). */
function targetProblem(target, p = path) {
  return typeof target === 'string' && hasInvisible(target) ? BAD_CHARACTERS : syntaxProblem(target, p);
}

/**
 * `{ ok: true, folder }` with the real path (symlinks resolved) of an existing directory, or `{ ok: false, reason }`.
 * `options.fsApi` and `options.p` (path flavour) exist for tests. One `realpath` and one `stat`.
 */
async function resolveTarget(target, { fsApi = fs, p = path } = {}) {
  const bad = targetProblem(target, p);
  if (bad) return { ok: false, reason: bad };
  let real;
  try {
    real = await fsApi.promises.realpath(target);
    if (!(await fsApi.promises.stat(real)).isDirectory()) return { ok: false, reason: 'it is not a folder' };
  } catch {
    return { ok: false, reason: 'the folder does not exist or cannot be read' };
  }
  const resolvedBad = targetProblem(real, p);
  return resolvedBad ? { ok: false, reason: resolvedBad } : { ok: true, folder: real };
}

/**
 * `'dir'`, `'other'` (a file or anything else) or `'none'` for `dir`. Synchronous on purpose: one `stat`, and a call that
 * finds its folder (the usual case) starts without an extra turn of the event loop, exactly as it did before this check.
 */
function kindOf(dir, fsApi) {
  try {
    return fsApi.statSync(dir).isDirectory() ? 'dir' : 'other';
  } catch {
    return 'none';
  }
}

// A network path: `\\server\share`, `//server/share` or `\\?\UNC\server\share` (but not the local `\\?\C:\` form).
const NETWORK_PATH = /^[\\/]{2}(?:[?.][\\/]UNC[\\/]|(?![?.][\\/]))[^\\/]/i;

/**
 * Why the missing folder `dir` (absolute, resolved) cannot stand in for a move, or undefined. A network path would reach
 * another host; a drive whose root does not exist is not mounted; a file in the path, or at the path itself, blocks it.
 * O(depth) `stat` calls.
 */
function standInProblem(dir, { fsApi = fs, p = path } = {}) {
  if (NETWORK_PATH.test(dir)) return 'it is on a network path';
  const root = p.parse(dir).root;
  if (kindOf(root, fsApi) !== 'dir') return `its drive ${root} is not available (not mounted?)`;
  const kind = kindOf(dir, fsApi);
  if (kind !== 'none') return kind === 'dir' ? undefined : `${dir} is not a folder any more`;
  let level = p.dirname(dir);
  while (level !== root && kindOf(level, fsApi) === 'none') level = p.dirname(level);
  return kindOf(level, fsApi) === 'dir' ? undefined : `${level} is not a folder`;
}

/**
 * Why `folder` cannot be used for a move out of it, or undefined: its path is not a clean absolute one, or it is missing and
 * cannot be recreated (see `standInProblem`). What callers check before they offer a move.
 */
function cannotRecreate(folder, { fsApi = fs, p = path } = {}) {
  return syntaxProblem(folder, p) || standInProblem(p.resolve(folder), { fsApi, p });
}

// Every stand-in folder is made and removed in turn, so no call removes a folder (or a parent of one) another still uses.
let standInTail = Promise.resolve();

/** Run `task` after every stand-in task queued before it has ended. */
function oneAtATime(task) {
  const run = standInTail.then(task, task);
  standInTail = run.then(() => undefined, () => undefined);
  return run;
}

/**
 * The levels of `dir` that do not exist, deepest first: `dir` itself, then each missing parent up to the nearest one that
 * exists. Taken before the folder is created, so the removal afterwards knows exactly what it made, whatever spelling
 * `mkdir` reports (on Windows its answer need not match the path character for character). O(depth) `stat` calls.
 */
function missingLevels(dir, { fsApi, p }) {
  const levels = [];
  for (let level = dir; kindOf(level, fsApi) === 'none' && p.dirname(level) !== level; level = p.dirname(level)) levels.push(level);
  return levels;
}

/** Remove the `levels` this call created, deepest first, each only while empty; false at the first that cannot go (not empty, or busy). O(depth). */
async function removeCreated(levels, { fsApi }) {
  for (const level of levels) {
    try {
      await fsApi.promises.rmdir(level);
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Run `fn()` with folder `dir` present. A session can only be resumed in its own folder, so a session whose folder was
 * renamed or deleted can still be moved: the missing folder (and any missing parents) is created empty for the call and
 * removed afterwards, each created level only while it is still empty (rmdir never removes content). Calls that need a
 * stand-in run one at a time in this process, so none removes a folder another still uses. Resolves `{ result, recreated,
 * left }`: `left` is true when a recreated folder could not be removed (something was put in it, or a process still uses
 * it). A path that is not clean and absolute, a file now, on a network path, or on a drive that is not mounted is refused
 * before anything is created. O(depth) filesystem calls.
 */
async function withFolder(folder, fn, { fsApi = fs, p = path } = {}) {
  const bad = syntaxProblem(folder, p);
  if (bad) throw new Error(`cannot use the folder: ${bad}`);
  const dir = p.resolve(folder);
  if (kindOf(dir, fsApi) === 'dir') return { result: await fn(), recreated: false, left: false };
  return oneAtATime(async () => {
    const problem = standInProblem(dir, { fsApi, p });
    if (problem) throw new Error(`cannot recreate the missing folder ${dir}: ${problem}`);
    // Another call may have left the folder behind (or the user restored it) while this one waited.
    if (kindOf(dir, fsApi) === 'dir') return { result: await fn(), recreated: false, left: false };
    const levels = missingLevels(dir, { fsApi, p });
    const first = await fsApi.promises.mkdir(dir, { recursive: true, mode: STAND_IN_MODE });
    let out;
    try {
      out = { result: await fn(), recreated: true, left: false };
    } finally {
      // `first` is undefined when another process created the folder meanwhile: then nothing is ours to remove. Only the
      // levels that were missing before are removed, never a parent that existed already.
      const removed = first === undefined || await removeCreated(levels, { fsApi });
      if (out) out.left = !removed;
    }
    return out;
  });
}

module.exports = { syntaxProblem, targetProblem, resolveTarget, withFolder, standInProblem, cannotRecreate };
