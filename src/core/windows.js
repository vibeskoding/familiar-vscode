'use strict';
// Registry of the VS Code windows that run Familiar (no `vscode` import). Each window's extension host writes a heartbeat
// `{ pid, startKey, at }`; a session whose process is a child of another window's registered host is "open in another
// window". One small file per window under `<file>.d/`, so heartbeats of different windows never overwrite each other.
// The files are untrusted input (any local process of the user can write them): shape, size, age and file name are checked.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { isOwnFolder } = require('./util');
const { isSessionId } = require('./ids');
const { hasUnsafe, isNetworkPath, isAbsolute } = require('./path-scan');

const DEFAULT_TTL_MS = 15000;
const FUTURE_SLACK_MS = 5000;
const MAX_ENTRIES = 64;
/** The most of an untrusted heartbeat file that is read: room for over 6,000 session ids of 39 bytes, so it never limits the tabs of a window. */
const MAX_FILE_BYTES = 256 * 1024;
const MAX_START_KEY_CHARS = 100;
const MIN_INTERVAL_MS = 1000;
const MAX_INTERVAL_MS = 3600000;
const MISSED_BEATS = 3;
const FILE_MODE = 0o600;
const DIR_MODE = 0o700;
const FILE_NAME = /^(\d{1,10})\.json$/;
const TEMP_FILE = /^\.[0-9a-f]{12}\.tmp$/;
const STALE_LEFTOVER_MS = 10 * 60 * 1000;

/** The longest folder a heartbeat may name; anything longer is not believed. */
const MAX_FOLDER_CHARS = 1024;
/** C0 and C1 controls, DEL and the two Unicode line separators. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/**
 * The one check of a folder that a window names in the registry: `folder` normalised when it is a plain local absolute path, else undefined.
 * A non-empty string of at most MAX_FOLDER_CHARS, no control or line-separator character, no network share or device path, no unsafe
 * character (path-scan.js), and already in normal form (a trailing separator aside). The registry reads a heartbeat with it and
 * notice-owner.js `safeFolder` checks a folder with it before it opens one, so the two never disagree. O(length of the folder).
 */
function plainLocalFolder(folder) {
  if (typeof folder !== 'string' || !folder || folder.length > MAX_FOLDER_CHARS || CONTROL.test(folder)) return undefined;
  if (isNetworkPath(folder) || !isAbsolute(folder) || hasUnsafe(folder)) return undefined;
  const clean = path.normalize(folder);
  return clean === folder || `${clean}${path.sep}` === folder ? clean : undefined;
}

/** The writer's poll interval when it is a finite number of 1 s to 1 h; anything else counts as absent. */
function validInterval(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= MIN_INTERVAL_MS && value <= MAX_INTERVAL_MS ? value : undefined;
}

/**
 * The entry `{ pid, startKey, at[, intervalMs] }`, or undefined when `e` is not a valid heartbeat at `now`. A heartbeat
 * expires after `max(ttlMs, 3 x its own intervalMs)`: a window that polls rarely is not declared dead after a few seconds.
 */
/**
 * What a window may say about itself besides being alive: the sessions it has a chat tab of (session ids, ids.js), whether it has the focus,
 * its first folder (a plain local absolute path, plainLocalFolder above). O(sessions + folder).
 */
function extrasOf(e) {
  const out = {};
  if (Array.isArray(e.sessions) && e.sessions.every((s) => typeof s === 'string' && isSessionId(s))) out.sessions = e.sessions;
  if (typeof e.focused === 'boolean') out.focused = e.focused;
  if (plainLocalFolder(e.folder) !== undefined) out.folder = e.folder;
  return out;
}

function validWindow(e, now, ttlMs) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return undefined;
  if (!Number.isSafeInteger(e.pid) || e.pid < 2) return undefined;
  if (typeof e.startKey !== 'string' || !e.startKey || e.startKey.length > MAX_START_KEY_CHARS) return undefined;
  const intervalMs = validInterval(e.intervalMs);
  const lifetime = Math.max(ttlMs, MISSED_BEATS * (intervalMs || 0));
  if (typeof e.at !== 'number' || !Number.isFinite(e.at) || e.at <= now - lifetime || e.at > now + FUTURE_SLACK_MS) return undefined;
  const base = intervalMs === undefined ? { pid: e.pid, startKey: e.startKey, at: e.at } : { pid: e.pid, startKey: e.startKey, at: e.at, intervalMs };
  return { ...base, ...extrasOf(e) };
}

/** A heartbeat from its JSON text: the valid, unexpired entry, else undefined. Errors never carry the input. */
function parseWindow(text, { now = Date.now(), ttlMs = DEFAULT_TTL_MS } = {}) {
  try {
    return validWindow(JSON.parse(String(text)), now, ttlMs);
  } catch {
    return undefined;
  }
}

/** The valid, unexpired entries of a JSON array of heartbeats (at most 64 items; anything else gives []). O(text). */
function parseWindows(text, { now = Date.now(), ttlMs = DEFAULT_TTL_MS } = {}) {
  let data;
  try {
    data = JSON.parse(String(text));
  } catch {
    return [];
  }
  if (!Array.isArray(data) || data.length > MAX_ENTRIES) return [];
  return data.map((e) => validWindow(e, now, ttlMs)).filter(Boolean);
}

/**
 * The windows that run Familiar, as heartbeat files in `<file>.d/`. A folder that is a link, not a folder or not owned by
 * this user is never read, written or pruned; pruning removes only `<pid>.json` and `.<hex>.tmp` files of Familiar's shape.
 */
class WindowRegistry {
  constructor(file, { clock = Date.now, ttlMs = DEFAULT_TTL_MS } = {}) {
    this.dir = `${file}.d`;
    this.clock = clock;
    this.ttlMs = ttlMs;
  }

  /**
   * Record that the window whose extension host is `pid` (started at `startKey`) is alive now; also removes expired files.
   * `intervalMs` is how often this window beats (it keeps the entry alive for 3 intervals, at least `ttlMs`).
   */
  async beat(info) {
    const { pid, startKey, intervalMs, sessions, focused, folder } = info || {};
    const now = this.clock();
    const entry = validWindow({ pid, startKey, intervalMs, at: now, sessions, focused, folder }, now, this.ttlMs);
    if (!entry) throw new Error('Invalid window entry');
    await fs.promises.mkdir(this.dir, { recursive: true, mode: DIR_MODE });
    if (!await isOwnFolder(this.dir)) throw Object.assign(new Error('The window folder is a link or not yours; it is not used'), { code: 'EUNSAFEFOLDER' });
    const tmp = path.join(this.dir, `.${crypto.randomBytes(6).toString('hex')}.tmp`);
    await fs.promises.writeFile(tmp, JSON.stringify(entry), { mode: FILE_MODE, flag: 'wx' });
    try {
      await fs.promises.rename(tmp, path.join(this.dir, `${entry.pid}.json`));
    } catch (err) {
      await fs.promises.rm(tmp, { force: true });
      throw err;
    }
    await this.prune(now);
  }

  /** The valid, unexpired heartbeats of the other windows (not `selfPid`); no liveness check. At most 64 files are read. */
  async others(selfPid) {
    const now = this.clock();
    const out = [];
    for (const { pid, entry } of await this.entries(now)) if (entry && pid !== selfPid) out.push(entry);
    return out;
  }

  /** Forget this window (on deactivate). */
  async remove(pid) {
    if (!Number.isSafeInteger(pid) || pid < 2) return;
    await fs.promises.rm(path.join(this.dir, `${pid}.json`), { force: true });
  }

  /** `{ pid, entry }` for each heartbeat file (entry is undefined when invalid or expired): the file name must equal the pid inside. */
  async entries(now) {
    if (!await isOwnFolder(this.dir)) return [];
    const names = (await fs.promises.readdir(this.dir).catch(() => [])).filter((n) => FILE_NAME.test(n)).slice(0, MAX_ENTRIES);
    return Promise.all(names.map(async (name) => {
      const pid = Number(FILE_NAME.exec(name)[1]);
      try {
        const file = path.join(this.dir, name);
        const st = await fs.promises.lstat(file);
        if (!st.isFile() || st.size > MAX_FILE_BYTES) return { pid, entry: undefined };
        const entry = parseWindow(await fs.promises.readFile(file, 'utf8'), { now, ttlMs: this.ttlMs });
        return { pid, entry: entry && entry.pid === pid ? entry : undefined };
      } catch {
        return { pid, entry: undefined };
      }
    }));
  }

  /** Delete heartbeat files that expired (a window that crashed leaves one behind). */
  async prune(now) {
    for (const { pid, entry } of await this.entries(now)) {
      if (entry) continue;
      const file = path.join(this.dir, `${pid}.json`);
      const st = await fs.promises.lstat(file).catch(() => undefined);
      if (st && st.isFile()) await fs.promises.rm(file, { force: true });
    }
    if (!await isOwnFolder(this.dir)) return;
    for (const name of (await fs.promises.readdir(this.dir).catch(() => [])).filter((n) => TEMP_FILE.test(n))) {
      const file = path.join(this.dir, name);
      const st = await fs.promises.lstat(file).catch(() => undefined);
      if (st && st.isFile() && now - st.mtimeMs > STALE_LEFTOVER_MS) await fs.promises.rm(file, { force: true });
    }
  }
}

module.exports = { WindowRegistry, parseWindow, parseWindows, plainLocalFolder, DEFAULT_TTL_MS, MAX_FOLDER_CHARS };
