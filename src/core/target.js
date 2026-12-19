'use strict';
// The folder a session is moved into (no `vscode` import). The path becomes the argument of Claude Code's `/cd` slash
// command inside a prompt, so it is validated before it is used: a line break, a control character or a bidi override
// would add text to that prompt or disguise the folder. The resolved real path, never the raw input, is what is used.
const fs = require('fs');
const path = require('path');
const ids = require('./ids');

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const BIDI = /[\u202a-\u202e\u2066-\u2069]/;
const LINE_SEPARATOR = /[\u2028\u2029]/;

/** Why `target` cannot be a folder path at all, or undefined. Pure; the reason never repeats the input. O(length). */
function syntaxProblem(target, p = path) {
  if (typeof target !== 'string' || !target) return 'it is not a folder path';
  if (CONTROL.test(target) || BIDI.test(target) || LINE_SEPARATOR.test(target)) return 'its path has control, bidirectional or line-separator characters';
  if (!ids.isAbsolutePath(target, p)) return 'its path is not absolute';
  return undefined;
}

/**
 * `{ ok: true, folder }` with the real path (symlinks resolved) of an existing directory, or `{ ok: false, reason }`.
 * `options.fsApi` and `options.p` (path flavour) exist for tests. One `realpath` and one `stat`.
 */
async function resolveTarget(target, { fsApi = fs, p = path } = {}) {
  const bad = syntaxProblem(target, p);
  if (bad) return { ok: false, reason: bad };
  let real;
  try {
    real = await fsApi.promises.realpath(target);
    if (!(await fsApi.promises.stat(real)).isDirectory()) return { ok: false, reason: 'it is not a folder' };
  } catch {
    return { ok: false, reason: 'the folder does not exist or cannot be read' };
  }
  const resolvedBad = syntaxProblem(real, p);
  return resolvedBad ? { ok: false, reason: resolvedBad } : { ok: true, folder: real };
}

module.exports = { syntaxProblem, resolveTarget };
