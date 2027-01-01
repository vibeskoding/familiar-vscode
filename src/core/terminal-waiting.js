'use strict';
// R4 of plan E5b (B6d): which sessions that Familiar cannot answer are waiting for a tool permission or a question right now (no `vscode` import).
// A session in an external terminal, or one the vendor's panel holds, has no `attach` or `logs` target and no hook of ours, so nothing can be
// written into it; but the CLI keeps one small file per running session, `<config>/sessions/<pid>.json`, with its own status. That file is
// undocumented (observed on CLI 2.1.348, spikes/hook-in-extension.md E5, shape `{ pid, sessionId, cwd, kind, entrypoint, status:
// "waiting", waitingFor: "permission prompt", name }`), so every field is read defensively: a file that does not fit says nothing, and an
// unknown shape never raises an error. The answer to what is asked comes from the transcript (src/core/pending-call.js), never from this file.
// Cost: the folder is listed and its files stat-ed at most every SCAN_MS (5 s), shared by every tab; between scans a tab stats only the files already
// known for its own session; a file is read again only when its time or size changed, or when it was just written (RACY_MS); at most MAX_FILES
// files are followed.
const fs = require('fs');
const path = require('path');
const hint = require('./waiting-hint');
const { alive } = require('./host');

const MAX_FILES = 1000;
const MAX_FILE_BYTES = 65536;
const FILE_NAME = /^(\d{1,10})\.json$/;
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The fields of one session file that matter, or undefined when the file does not describe a session this module can use: a JSON object with
 * a session id, a process id that matches its name, and text `status` and `waitingFor` values. O(size of the file).
 */
function parseSessionFile(text, name) {
  const named = FILE_NAME.exec(name);
  if (!named) return undefined;
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const pid = Number(named[1]);
  if (value.pid !== undefined && value.pid !== pid) return undefined;
  if (typeof value.sessionId !== 'string' || !SESSION_ID.test(value.sessionId)) return undefined;
  const text1 = (v) => (typeof v === 'string' ? v : '');
  const file = { pid, sessionId: value.sessionId.toLowerCase(), status: text1(value.status), waitingFor: text1(value.waitingFor), kind: text1(value.kind), entrypoint: text1(value.entrypoint) };
  if (Number.isFinite(value.statusUpdatedAt)) file.since = value.statusUpdatedAt;
  return file;
}

/** `permission` or `question` when the file says the session waits for that, else undefined. Uses the same words as the listing (waiting-hint.js). */
function situationOf(file) {
  if (!file || file.status !== 'waiting') return undefined;
  const situation = hint.classify({ status: file.status, waitingFor: file.waitingFor, pid: file.pid });
  return situation === 'permission' || situation === 'question' ? situation : undefined;
}

/** The folder is listed (and every file stat-ed) at most this often, however many tabs ask; in between only the files already known for the asked session are looked at. */
const SCAN_MS = 5000;
/**
 * A session says `waiting` from the moment its hooks are asked, also when one of them answers at once (measured on CLI 2.1.357: `busy` again after
 * 50 to 600 ms). So a wait counts only once it is this old; a file that does not say when its status changed counts at once.
 */
const STEADY_MS = 800;
/**
 * File times move in steps (about 16 ms on Windows, up to 2 s on some file systems) and `busy` and `idle` are equally long, so two writes close
 * together can leave the same time and size. What was read this soon after the file's own time is therefore read again at the next look.
 */
const RACY_MS = 2000;
/** A session whose requests are answered one after the other says `waiting` anew each time: after this many looks it counts as waiting. */
const STEADY_LOOKS = 3;

class SessionFiles {
  /** `configDir` is the CLI's config folder. Test seams: `isAlive(pid)`, `fsImpl`, `now`, `scanMs`. `sleep(ms)` is the caller's `life.sleep`; without it a wait counts at once. */
  constructor(configDir, { isAlive = alive, fsImpl = fs, now = Date.now, scanMs = SCAN_MS, sleep } = {}) {
    this.sleep = sleep;
    this.dir = path.join(configDir, 'sessions');
    this.isAlive = isAlive;
    this.fs = fsImpl;
    this.now = now;
    this.scanMs = scanMs;
    /** name -> { mtimeMs, size, settled, file } : a `settled` file is re-read only when its time or size changed. */
    this.cache = new Map();
    /** session id (lower case) -> the names of the files that name it: the files a tab looks at between two scans. */
    this.index = new Map();
    this.scanAt = -Infinity;
    this.scanning = undefined;
  }

  /** Move `name` in the index from the session its cached parse named to the one `file` names (or out, for undefined). */
  reindex(name, before, file) {
    const from = before && before.file && before.file.sessionId;
    const to = file && file.sessionId;
    if (from === to) return;
    if (from && this.index.has(from)) {
      this.index.get(from).delete(name);
      if (this.index.get(from).size === 0) this.index.delete(from);
    }
    if (to) {
      if (!this.index.has(to)) this.index.set(to, new Set());
      this.index.get(to).add(name);
    }
  }

  forget(name) {
    this.reindex(name, this.cache.get(name), undefined);
    this.cache.delete(name);
  }

  /** The file names the last scan found. */
  names() {
    return [...this.cache.keys()];
  }

  /** The parsed file `name`, from the cache when it did not change. A file that cannot be read or parsed is `undefined`. */
  async read(name) {
    const target = path.join(this.dir, name);
    const lookedAt = this.now();
    let st;
    try {
      st = await this.fs.promises.stat(target);
    } catch {
      this.forget(name);
      return undefined;
    }
    if (!st.isFile() || st.size > MAX_FILE_BYTES) {
      this.forget(name);
      return undefined;
    }
    const hit = this.cache.get(name);
    if (hit && hit.settled && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.file;
    let file;
    try {
      file = parseSessionFile(await this.fs.promises.readFile(target, 'utf8'), name);
    } catch {
      file = undefined;
    }
    this.reindex(name, hit, file);
    this.cache.set(name, { mtimeMs: st.mtimeMs, size: st.size, settled: Math.abs(lookedAt - st.mtimeMs) >= RACY_MS, file });
    return file;
  }

  /** List the folder and read what changed, when the last scan is older than `scanMs`; concurrent callers share one scan. Never rejects. */
  scan() {
    if (this.scanning) return this.scanning;
    if (this.now() - this.scanAt < this.scanMs) return Promise.resolve();
    this.scanning = (async () => {
      let names;
      try {
        names = (await this.fs.promises.readdir(this.dir)).filter((n) => FILE_NAME.test(n)).slice(0, MAX_FILES);
      } catch {
        for (const name of [...this.cache.keys()]) this.forget(name);
        return;
      }
      const present = new Set(names);
      for (const name of [...this.cache.keys()]) if (!present.has(name)) this.forget(name);
      for (const name of names) await this.read(name);
    })().catch(() => undefined).finally(() => {
      this.scanAt = this.now();
      this.scanning = undefined;
    });
    return this.scanning;
  }

  /**
   * True when a live process holds session `sessionId` and its file says it waits for the user, false when such a file says it
   * does not, undefined when no live process has a file. Same cost as `waitingOf`. Never rejects.
   */
  async needsUser(sessionId) {
    let answer;
    for (const file of await this.liveFilesOf(sessionId)) {
      answer = answer === true || (file.status === 'waiting' && hint.classify({ status: file.status, waitingFor: file.waitingFor, pid: file.pid }) !== 'none');
    }
    return answer;
  }

  /** The parsed file `name` once a wait it tells of is STEADY_MS old, or what it says instead by then. At most `looks` pauses of STEADY_MS. */
  async steady(name, looks = STEADY_LOOKS) {
    let file = await this.read(name);
    for (let look = 0; this.sleep && look < looks && file && file.status === 'waiting'; look += 1) {
      const left = file.since === undefined ? 0 : file.since + STEADY_MS - this.now();
      if (left <= 0) break;
      await this.sleep(Math.min(left, STEADY_MS));
      file = await this.read(name);
    }
    return file;
  }

  /** The session files of `sessionId` whose process runs, as they read now. */
  filesOf(sessionId) {
    return this.liveFilesOf(sessionId, (name) => this.read(name));
  }

  /** The session files of `sessionId` whose process runs, read with `look` (by default a wait must be steady). */
  async liveFilesOf(sessionId, look = (name) => this.steady(name)) {
    if (typeof sessionId !== 'string') return [];
    const wanted = sessionId.toLowerCase();
    await this.scan();
    const files = [];
    for (const name of [...(this.index.get(wanted) || [])]) {
      const file = await look(name);
      if (file && file.sessionId === wanted && this.isAlive(file.pid)) files.push(file);
    }
    return files;
  }

  /**
   * `{ pid, situation, kind, entrypoint }` when a live process holds session `sessionId` and its file says it waits for a permission or a
   * question; undefined otherwise (no folder, no such session, not waiting, a stale file of a process that is gone). Never rejects. The folder is
   * listed at most every `scanMs`; each call stats only the files known for this session, and re-reads one only when it changed.
   */
  async waitingOf(sessionId) {
    let found;
    for (const file of await this.liveFilesOf(sessionId)) {
      const situation = situationOf(file);
      if (situation) found = { pid: file.pid, situation, kind: file.kind, entrypoint: file.entrypoint };
    }
    return found;
  }
}

module.exports = { SCAN_MS, STEADY_MS, RACY_MS, MAX_FILES, MAX_FILE_BYTES, parseSessionFile, situationOf, SessionFiles };
