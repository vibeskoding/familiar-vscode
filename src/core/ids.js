'use strict';
// Identifier and path validation of Familiar (no `vscode` import). Everything that reaches the file system or a
// process (session ids, job ids, folders, manifest paths) passes through these checks first.
// Path functions take an optional path module `p` (`path.posix` or `path.win32`) so every OS is testable anywhere.
const path = require('path');

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JOB_ID = /^[0-9a-f]{6,64}$/i;
const MAX_PATH_CHARS = 4096;
const MAX_REL_CHARS = 1024;
const DRIVE_PREFIX = /^[A-Za-z]:/;
const ANY_SEPARATOR = /[\\/]/;

/** True for a canonical session UUID (any case). */
function isSessionId(s) {
  return typeof s === 'string' && SESSION_ID.test(s);
}

/** The distinct valid session ids of a JSON array in `payload` (untrusted text), at most `max`; anything else gives []. O(length). */
function parseSessionIds(payload, max = Infinity) {
  let list;
  try {
    list = JSON.parse(payload);
  } catch {
    return [];
  }
  return Array.isArray(list) ? [...new Set(list.filter(isSessionId))].slice(0, max) : [];
}

/** True for a background job id: 6 to 64 hex digits (Claude Code uses 8). */
function isJobId(s) {
  return typeof s === 'string' && JOB_ID.test(s);
}

/** True for a non-empty string of at most 4096 characters, without NUL, that is absolute in `p` (a rooted Windows path needs a drive or a UNC share). */
function isAbsolutePath(s, p = path) {
  if (typeof s !== 'string' || !s || s.length > MAX_PATH_CHARS || s.includes('\0')) return false;
  if (!p.isAbsolute(s)) return false;
  return p.sep === '/' || p.parse(s).root.length > 1;
}

/** True when `child` is `parent` or lies below it; both must be absolute. `..x` is a normal folder name, not an escape. */
function isInside(child, parent, p = path) {
  if (!isAbsolutePath(child, p) || !isAbsolutePath(parent, p)) return false;
  const rel = p.relative(parent, child);
  if (rel === '') return true;
  return rel !== '..' && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel);
}

/** True for a relative path that is safe to join below a base: no NUL, no absolute or drive part, no `..` segment, either separator. */
function isSafeRel(rel, p = path) {
  if (typeof rel !== 'string' || !rel || rel.length > MAX_REL_CHARS || rel.includes('\0')) return false;
  if (DRIVE_PREFIX.test(rel) || path.posix.isAbsolute(rel) || path.win32.isAbsolute(rel) || p.isAbsolute(rel)) return false;
  return rel.split(ANY_SEPARATOR).every((seg) => seg !== '..');
}

/**
 * `base` joined with `parts`; throws when a part is not a string, holds NUL, is absolute or starts with a drive letter,
 * or when the result escapes `base`. Lexical only: symlinks are the caller's business (lstat).
 */
function safeJoin(base, parts, p = path) {
  if (!isAbsolutePath(base, p)) throw new Error('safeJoin: base must be an absolute path');
  if (!Array.isArray(parts)) throw new TypeError('safeJoin: parts must be an array');
  for (const part of parts) {
    if (typeof part !== 'string' || part.includes('\0')) throw new Error('safeJoin: invalid path part');
    if (DRIVE_PREFIX.test(part) || p.isAbsolute(part) || path.win32.isAbsolute(part) || path.posix.isAbsolute(part)) {
      throw new Error('safeJoin: absolute path part');
    }
  }
  const joined = p.resolve(base, ...parts);
  if (!isInside(joined, base, p)) throw new Error('safeJoin: path escapes its base');
  return joined;
}

/**
 * True for a folder that must not be given to a terminal as `cwd`: VS Code expands `${...}` in it after every check of ours, so the
 * terminal would open another path (a link to a network share, say). `$` or `{` alone are ordinary characters. O(length).
 */
function holdsVariable(folder) {
  return typeof folder === 'string' && folder.includes('${');
}

/**
 * `p` with case-insensitive comparison, for file systems that fold case (macOS default volume; Windows already does).
 * `relative` of the result lower-cases both paths, so use it for containment checks only, not to build paths.
 */
function insensitive(p) {
  if (p === path.win32) return p;
  const folded = Object.create(p);
  folded.relative = (from, to) => p.relative(String(from).toLowerCase(), String(to).toLowerCase());
  return folded;
}

module.exports = { isSessionId, parseSessionIds, isJobId, holdsVariable, isAbsolutePath, isInside, isSafeRel, safeJoin, insensitive };
