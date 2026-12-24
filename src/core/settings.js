'use strict';
// A project's local Claude Code settings (no `vscode` import): after a move, the session's previous folder can be added to
// `permissions.additionalDirectories` in `<project>/.claude/settings.local.json`, the documented place for working
// directories that last beyond one session. The file is the user's: it is read as strict JSON, changed only by adding
// entries, and written back atomically; a file that is not plain JSON, too large, or a link is left alone.
const fs = require('fs');
const os = require('os');
const path = require('path');
const ids = require('./ids');
const model = require('./model');

const MAX_SETTINGS_BYTES = 1024 * 1024;
const NEW_FILE_MODE = 0o600;
const JSON_INDENT = 2;

/** `<project>/.claude/settings.local.json`. */
const localSettingsFile = (project, p = path) => p.join(project, '.claude', 'settings.local.json');

/** `size:mtime` of a file's lstat, to tell whether someone else wrote it meanwhile; '' when it does not exist. */
async function stampOf(file, fsp) {
  try {
    const st = await fsp.lstat(file);
    return `${st.size}:${st.mtimeMs}`;
  } catch (e) {
    if (e.code === 'ENOENT') return '';
    throw e;
  }
}

/** Throws when `<project>/.claude` exists but is not a real folder (a link could send the write to another place). */
async function checkClaudeDir(dir, fsp) {
  try {
    if (!(await fsp.lstat(dir)).isDirectory()) throw new Error(`${dir} is not a real folder (a link?), so nothing was written`);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
}

/** The parsed settings object of `file` and its stamp, `{}` when it does not exist; throws with a reason when it cannot be used. */
async function readSettings(file, fsp) {
  let st;
  try {
    st = await fsp.lstat(file);
  } catch (e) {
    if (e.code === 'ENOENT') return { settings: {}, mode: NEW_FILE_MODE, stamp: '' };
    throw e;
  }
  if (!st.isFile()) throw new Error(`${file} is not a regular file`);
  if (st.size > MAX_SETTINGS_BYTES) throw new Error(`${file} is larger than 1 MiB`);
  let settings;
  try {
    settings = JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {
    throw new Error(`${file} is not valid JSON, so it was left as it is`);
  }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error(`${file} does not hold a settings object`);
  return { settings, mode: st.mode & 0o777, stamp: `${st.size}:${st.mtimeMs}` };
}

/** True when `dir` must never be added: the project itself or a folder inside it (already reachable), a folder that
 * contains the project (it would open its siblings too), the home folder or the root of a file system (far too wide). */
function tooWideOrInside(dir, project, { home, p }) {
  const resolved = p.resolve(dir);
  return model.isInside(dir, [project], p) || model.isInside(project, [dir], p)
    || (home && model.sameFolder(resolved, home, p)) || p.parse(resolved).root === resolved;
}

/**
 * Add the absolute folders `dirs` to `permissions.additionalDirectories` of `project`'s `.claude/settings.local.json`,
 * creating the file (mode 0600) and `.claude/` when missing. Folders already listed (same folder after normalising) and
 * those `tooWideOrInside` names are skipped. Resolves `{ file, added, created }`; throws, leaving the file as it was, when
 * it cannot be used (not JSON, not an object, `additionalDirectories` not a list, a link at the file or at `.claude`, over
 * 1 MiB) or when someone else wrote it between the read and the write. O(entries × dirs) comparisons, both small.
 */
async function addAdditionalDirectories(project, dirs, { fsApi = fs, p = path, home = os.homedir() } = {}) {
  if (!ids.isAbsolutePath(project, p)) throw new Error('the project folder must be an absolute path');
  const fsp = fsApi.promises;
  const file = localSettingsFile(project, p);
  await checkClaudeDir(p.dirname(file), fsp);
  const { settings, mode, stamp } = await readSettings(file, fsp);
  const permissions = settings.permissions === undefined ? {} : settings.permissions;
  if (!permissions || typeof permissions !== 'object' || Array.isArray(permissions)) throw new Error(`"permissions" in ${file} is not an object`);
  const listed = permissions.additionalDirectories === undefined ? [] : permissions.additionalDirectories;
  if (!Array.isArray(listed)) throw new Error(`"permissions.additionalDirectories" in ${file} is not a list`);
  const known = listed.filter((d) => typeof d === 'string');
  const added = [];
  for (const dir of dirs) {
    if (!ids.isAbsolutePath(dir, p) || tooWideOrInside(dir, project, { home, p })) continue;
    if ([...known, ...added].some((d) => ids.isAbsolutePath(d, p) && model.sameFolder(d, dir, p))) continue;
    added.push(dir);
  }
  if (!added.length) return { file, added, created: false };
  const next = { ...settings, permissions: { ...permissions, additionalDirectories: [...listed, ...added] } };
  await fsp.mkdir(p.dirname(file), { recursive: true });
  const temp = `${file}.familiar-${process.pid}-${Date.now()}.tmp`;
  try {
    await fsp.writeFile(temp, `${JSON.stringify(next, null, JSON_INDENT)}\n`, { mode, flag: 'wx' });
    // Claude Code writes this file too: when it changed since the read, nothing is written (no lost update).
    if (await stampOf(file, fsp) !== stamp) throw new Error(`${file} changed while Familiar was adding to it, so it was left as it is`);
    await fsp.rename(temp, file);
  } catch (e) {
    await fsp.rm(temp, { force: true }).catch(() => undefined);
    throw e;
  }
  return { file, added, created: !stamp };
}

module.exports = { addAdditionalDirectories, localSettingsFile, MAX_SETTINGS_BYTES, readSettings };
