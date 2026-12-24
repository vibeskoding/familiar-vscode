'use strict';
// The working directories a session was given beside its own folder (no `vscode` import), read from what the CLI records.
// Three sources, all read-only: the job's launch flags (`respawnFlags` of its state file: `--add-dir <path>`), the session
// file's records of `/add-dir` and of the removal in `/permissions` (observed with CLI 2.1.348: a `user` record with
// `rowSource: "local"` whose text is "Added <path> as a working directory …" or "Removed directory <path> from workspace"), and
// `permissions.additionalDirectories` of the settings files. A removal does not change the job's flags, so the records win.
// A project's settings files come with the repository, so they count only when the caller says the project is trusted, and never name a
// folder as wide as a file system root, the home folder or a parent of the project.
const fs = require('fs');
const os = require('os');
const path = require('path');
const ids = require('./ids');
const { mayReach, filesWithin, realpathNoShare } = require('./safe-path');
const sources = require('./sources');
const { readSettings } = require('./settings');

const CHUNK_BYTES = 64 * 1024;
/** The most folders a project's settings may add: each one is read for the `@` list. */
const MAX_PROJECT_DIRS = 20;
const ANSI = /\u001b\[[0-9;]*m/g;
const ADDED = /^Added (.+) as a working directory\b/;
const REMOVED = /^Removed directory (.+) from workspace\.?$/;
const STDOUT = /^<local-command-stdout>([\s\S]*)<\/local-command-stdout>$/;
const MARKERS = ['as a working directory', 'Removed directory'].map((m) => Buffer.from(m));

/** `{ path, present }` when the session file line records a folder added or removed by the user, else undefined. O(length). */
function changeOfLine(line) {
  let record;
  try {
    record = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!record || record.type !== 'user' || record.rowSource !== 'local') return undefined;
  const content = record.message && record.message.content;
  const out = typeof content === 'string' && STDOUT.exec(content);
  if (!out) return undefined;
  const said = out[1].replace(ANSI, '').trim();
  const added = ADDED.exec(said);
  const removed = !added && REMOVED.exec(said);
  const found = added || removed;
  return found && ids.isAbsolutePath(found[1]) ? { path: found[1], present: Boolean(added) } : undefined;
}

/**
 * The folder changes of one session file, read incrementally: each `read` takes only the bytes written since the last one. A
 * file that is another one (a `/cd` moves it) or shorter is read from the start. Time O(new bytes); space O(folders) plus one line.
 */
class DirLog {
  constructor({ fsApi = fs } = {}) {
    this.fsApi = fsApi;
    this.reset();
  }

  reset(file) {
    this.file = file;
    this.offset = 0;
    this.changes = new Map();
  }

  /** The latest state of every folder the records name: a Map from path to true (added) or false (removed). */
  async read(file) {
    if (!file) return this.changes;
    const handle = await this.fsApi.promises.open(file, 'r');
    try {
      const { size } = await handle.stat();
      if (file !== this.file || size < this.offset) this.reset(file);
      await this.consume(handle, size);
    } finally {
      await handle.close();
    }
    return this.changes;
  }

  async consume(handle, size) {
    const chunk = Buffer.alloc(CHUNK_BYTES);
    let pieces = [];
    let position = this.offset;
    while (position < size) {
      const { bytesRead } = await handle.read(chunk, 0, Math.min(CHUNK_BYTES, size - position), position);
      if (!bytesRead) return;
      let start = 0;
      for (let end = chunk.indexOf(10); end >= 0 && end < bytesRead; end = chunk.indexOf(10, start)) {
        pieces.push(Buffer.from(chunk.subarray(start, end)));
        this.take(Buffer.concat(pieces));
        pieces = [];
        start = end + 1;
        this.offset = position + start;
      }
      if (start < bytesRead) pieces.push(Buffer.from(chunk.subarray(start, bytesRead)));
      position += bytesRead;
    }
  }

  take(line) {
    if (!MARKERS.some((m) => line.includes(m))) return;
    const change = changeOfLine(line.toString('utf8'));
    if (!change) return;
    this.changes.delete(change.path);
    this.changes.set(change.path, change.present);
  }
}

/** The `--add-dir` values of a job's launch flags; the flag takes every following word that is not a flag. O(flags). */
function flagDirs(flags) {
  if (!Array.isArray(flags)) return [];
  const dirs = [];
  let taking = false;
  for (const flag of flags) {
    if (typeof flag !== 'string') continue;
    if (flag === '--add-dir') taking = true;
    else if (flag.startsWith('--add-dir=')) dirs.push(flag.slice('--add-dir='.length));
    else if (flag.startsWith('-')) taking = false;
    else if (taking) dirs.push(flag);
  }
  return dirs.filter((dir) => ids.isAbsolutePath(dir));
}

/** `[{ path, scope }]` of `permissions.additionalDirectories` of the settings `files` (`[{ scope, file }]`), resolved against the project; an unreadable file counts as none. */
async function namedDirs(files, cwd, { fsApi, p, home }) {
  const read = await Promise.all(files.map(({ file }) => readSettings(file, fsApi.promises).catch(() => ({ settings: {} }))));
  return read.flatMap(({ settings }, k) => {
    const listed = settings.permissions && settings.permissions.additionalDirectories;
    return (Array.isArray(listed) ? listed : []).filter((dir) => typeof dir === 'string' && dir)
      .map((dir) => p.resolve(ids.isAbsolutePath(cwd, p) ? cwd : home, dir === '~' || dir.startsWith(`~${p.sep}`) || dir.startsWith('~/') ? p.join(home, dir.slice(1)) : dir))
      // A folder on a share is not one of the session's unless the user's own folders are there.
      .filter((dir) => mayReach(dir, [cwd, home], p))
      .map((dir) => ({ path: dir, scope: files[k].scope }));
  });
}

/**
 * The folders of `dirs` (`[{ path, scope }]`) a project may add: the first MAX_PROJECT_DIRS that are not a file system root and do not hold the home folder or the
 * project, as written and where their links lead; one that leads to a share is dropped. A missing folder is judged by its name alone.
 * O(folders x path components).
 */
async function narrowDirs(dirs, cwd, { fsApi, p, home }) {
  const own = [cwd, home];
  const follow = (dir) => realpathNoShare(dir, own, { fsApi, p });
  const real = await Promise.all(own.map((dir) => follow(dir).catch(() => undefined)));
  const held = [...own, ...real.filter(Boolean)];
  const wide = (dir) => p.dirname(dir) === dir || held.some((folder) => ids.isInside(folder, dir, p));
  const kept = [];
  for (const dir of dirs) {
    if (kept.length >= MAX_PROJECT_DIRS) break;
    if (wide(dir.path)) continue;
    const target = await follow(dir.path).catch(() => dir.path);
    if (target !== undefined && !wide(target)) kept.push(dir);
  }
  return kept;
}

/**
 * `[{ path, scope }]`: the folders the user's settings add (`scope` 'user'), then those of the project's settings ('project', 'local';
 * `projectSettings`: the project is trusted, so its files may be read). O(settings bytes + folders x path components).
 */
async function settingsRows(cwd, { configDir, projectSettings = false, fsApi = fs, p = path, home = os.homedir() }) {
  const options = { fsApi, p, home };
  const mine = await namedDirs([{ scope: 'user', file: p.join(configDir, 'settings.json') }], cwd, options);
  if (!projectSettings || !ids.isAbsolutePath(cwd, p)) return mine;
  const own = { [p.join(cwd, '.claude', 'settings.json')]: 'project', [p.join(cwd, '.claude', 'settings.local.json')]: 'local' };
  const files = await filesWithin(Object.keys(own), [cwd, home], { fsApi, p });
  return [...mine, ...await narrowDirs(await namedDirs(files.map((file) => ({ scope: own[file], file })), cwd, options), cwd, options)];
}

/** The paths of `settingsRows`. */
async function settingsDirs(cwd, options) {
  return (await settingsRows(cwd, options)).map((row) => row.path);
}

/**
 * The added folders of a session, the primary folder `cwd` excluded: `[{ path, source: 'session' | 'settings', scope? }]`, where a settings row
 * names its file's `scope` ('user', 'project' or 'local'). `log` is the
 * session's DirLog; `file` its session file; `jobId` its background job; `projectSettings` as in `settingsDirs`. O(records read + folders).
 */
async function listDirs({ log, file, cwd, jobId, configDir, projectSettings = false, fsApi = fs }) {
  const job = jobId ? await sources.readJobState(configDir, jobId) : undefined;
  const session = new Set(flagDirs(job && job.job && job.job.respawnFlags));
  for (const [dir, present] of await log.read(file).catch(() => new Map())) {
    if (present) session.add(dir);
    else session.delete(dir);
  }
  const fromSettings = await settingsRows(cwd, { configDir, projectSettings, fsApi });
  const rows = new Map();
  for (const dir of session) rows.set(dir, { path: dir, source: 'session' });
  for (const { path: dir, scope } of fromSettings) if (!rows.has(dir)) rows.set(dir, { path: dir, source: 'settings', scope });
  rows.delete(cwd);
  return [...rows.values()];
}

module.exports = { MAX_PROJECT_DIRS, DirLog, changeOfLine, flagDirs, settingsDirs, listDirs };
