'use strict';
// Which Familiar window tells the user that a session needs input, and where the session already is (no `vscode` import). Every window
// beats into the shared registry (windows.js) with the sessions it has a chat tab of and whether it has the focus, so all windows read the
// same picture: the window the user looks at (the focused one) tells, else the window that holds the session's tab, else the oldest-started
// one. A claim file, created exclusively, makes it one popup across windows even when two windows read the picture a moment apart.
// Complexity: O(windows x tabs) per decision; at most MAX_ENTRIES windows and MAX_PANELS tabs each.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { hasUnsafe, isNetworkPath, isAbsolute } = require('./path-scan');

/** A claim that its window stopped renewing (closed, crashed) may be taken over after this long. */
const CLAIM_TTL_MS = 60000;
const FILE_MODE = 0o600;
const DIR_MODE = 0o700;
const CLAIM_FILE = /^[0-9a-f]{64}\.claim$/;
/** The longest folder another window's heartbeat may name; anything longer is not believed. */
const MAX_FOLDER_CHARS = 1024;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

const lower = (id) => String(id).toLowerCase();
const holds = (w, sessionId) => Array.isArray(w.sessions) && w.sessions.some((s) => lower(s) === lower(sessionId));

/**
 * `{ notifier, holder }` (window pids, either undefined) for `sessionId` among `windows` (`{ pid, focused?, sessions? }`, this window
 * included). The holder is the focused window when it holds the tab, else the holder with the lowest pid; the notifier is the focused
 * window, else the holder, else the lowest pid. Deterministic for one picture. O(windows x tabs).
 */
function electNotifier(windows, sessionId) {
  const list = (Array.isArray(windows) ? windows : []).filter((w) => w && Number.isSafeInteger(w.pid)).sort((a, b) => a.pid - b.pid);
  const focused = list.find((w) => w.focused === true);
  const holders = list.filter((w) => holds(w, sessionId));
  const holder = (focused && holders.includes(focused) ? focused : holders[0]) || undefined;
  const notifier = focused || holder || list[0];
  return { notifier: notifier && notifier.pid, holder: holder && holder.pid };
}

/**
 * The claims of "needs input" notices, one file per session in `dir` (`<sha256 of the id>.claim`, holding the claiming pid and time). The
 * claimer renews it while the session waits and drops it when the wait ends; another window takes it only once it is CLAIM_TTL_MS old.
 */
class NoticeClaims {
  constructor(dir, { clock = Date.now, ttlMs = CLAIM_TTL_MS } = {}) {
    this.dir = dir;
    this.clock = clock;
    this.ttlMs = ttlMs;
  }

  fileOf(sessionId) {
    return path.join(this.dir, `${crypto.createHash('sha256').update(lower(sessionId)).digest('hex')}.claim`);
  }

  /** True when this window (`pid`) now holds the notice of `sessionId`: it was free, stale, or already this window's. Never throws. */
  async claim(sessionId, pid) {
    const file = this.fileOf(sessionId);
    const body = JSON.stringify({ pid, at: this.clock() });
    try {
      await fs.promises.mkdir(this.dir, { recursive: true, mode: DIR_MODE });
      await fs.promises.writeFile(file, body, { mode: FILE_MODE, flag: 'wx' });
      return true;
    } catch (err) {
      if (!err || err.code !== 'EEXIST') return false;
    }
    const held = await this.read(file);
    if (held && held.pid === pid) return true;
    if (held && this.clock() - held.at < this.ttlMs) return false;
    // Stale or unreadable: take it over by removing it and claiming again (a window racing for it loses on `wx`).
    await fs.promises.rm(file, { force: true }).catch(() => undefined);
    return fs.promises.writeFile(file, body, { mode: FILE_MODE, flag: 'wx' }).then(() => true, () => false);
  }

  /** The claimer still sees the wait: keep the claim fresh. */
  async renew(sessionId, pid) {
    const file = this.fileOf(sessionId);
    const held = await this.read(file);
    if (held && held.pid === pid) await fs.promises.writeFile(file, JSON.stringify({ pid, at: this.clock() }), { mode: FILE_MODE }).catch(() => undefined);
  }

  /** The wait of `sessionId` ended: the claim of this window goes, so the next wait is told again. */
  async release(sessionId, pid) {
    const file = this.fileOf(sessionId);
    const held = await this.read(file);
    if (held && held.pid === pid) await fs.promises.rm(file, { force: true }).catch(() => undefined);
  }

  async read(file) {
    try {
      const st = await fs.promises.lstat(file);
      if (!st.isFile() || st.size > 256 || !CLAIM_FILE.test(path.basename(file))) return undefined;
      let value;
      try {
        value = JSON.parse(await fs.promises.readFile(file, 'utf8'));
      } catch {
        value = undefined;
      }
      // A file caught in the middle of a write still counts as held for as long as its time says.
      return value && Number.isSafeInteger(value.pid) && Number.isFinite(value.at) ? value : { pid: undefined, at: st.mtimeMs };
    } catch {
      return undefined;
    }
  }
}

/**
 * The folder of another window's heartbeat, cleaned, when this window may open it to bring that window forward; else undefined. The registry
 * is a file any local process of the user can write, so the folder must be a plain local absolute path (no network share, no control or
 * unsafe characters, bounded) and either one this window already knows (`known`: its own folders and those of the listed sessions) or an
 * existing folder (`isDirectory(folder)`, bounded by its caller). O(length + known).
 */
async function safeFolder(folder, { known = [], isDirectory = async () => false } = {}) {
  if (typeof folder !== 'string' || !folder || folder.length > MAX_FOLDER_CHARS || CONTROL.test(folder)) return undefined;
  if (isNetworkPath(folder) || !isAbsolute(folder) || hasUnsafe(folder)) return undefined;
  const clean = path.normalize(folder);
  if (clean !== folder && `${clean}${path.sep}` !== folder) return undefined;
  if (known.some((f) => typeof f === 'string' && path.normalize(f) === clean)) return clean;
  return (await Promise.resolve(isDirectory(clean)).catch(() => false)) === true ? clean : undefined;
}

module.exports = { electNotifier, NoticeClaims, safeFolder, CLAIM_TTL_MS, MAX_FOLDER_CHARS };
