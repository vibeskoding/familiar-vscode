'use strict';
// R4 of plan E5b (B6d): which sessions that Familiar cannot answer are waiting for a tool permission or a question right now (no `vscode` import).
// A session in an external terminal, or one the vendor's panel holds, has no `attach` or `logs` target and no hook of ours, so nothing can be
// written into it; but the CLI keeps one small file per running session, `<config>/sessions/<pid>.json`, with its own status. That file is
// undocumented (observed on CLI 2.1.348, spikes/hook-in-extension.md E5, shape `{ pid, sessionId, cwd, kind, entrypoint, status:
// "waiting", waitingFor: "permission prompt", name }`), so every field is read defensively: a file that does not fit says nothing, and an
// unknown shape never raises an error. The answer to what is asked comes from the transcript (src/core/pending-call.js), never from this file.
// Cost: one `stat` per file per look and one read per file that changed; at most MAX_FILES files are followed.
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
  return { pid, sessionId: value.sessionId.toLowerCase(), status: text1(value.status), waitingFor: text1(value.waitingFor), kind: text1(value.kind), entrypoint: text1(value.entrypoint) };
}

/** `permission` or `question` when the file says the session waits for that, else undefined. Uses the same words as the listing (waiting-hint.js). */
function situationOf(file) {
  if (!file || file.status !== 'waiting') return undefined;
  const situation = hint.classify({ status: file.status, waitingFor: file.waitingFor, pid: file.pid });
  return situation === 'permission' || situation === 'question' ? situation : undefined;
}

class SessionFiles {
  /** `configDir` is the CLI's config folder. Test seams: `alive(pid)`, `fs`. */
  constructor(configDir, { isAlive = alive, fsImpl = fs } = {}) {
    this.dir = path.join(configDir, 'sessions');
    this.isAlive = isAlive;
    this.fs = fsImpl;
    /** name -> { mtimeMs, size, file } : a file is re-read only when its time or size changed. */
    this.cache = new Map();
  }

  /** The parsed file `name`, from the cache when it did not change. A file that cannot be read or parsed is `undefined`. */
  async read(name) {
    const target = path.join(this.dir, name);
    let st;
    try {
      st = await this.fs.promises.stat(target);
    } catch {
      this.cache.delete(name);
      return undefined;
    }
    if (!st.isFile() || st.size > MAX_FILE_BYTES) return undefined;
    const hit = this.cache.get(name);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.file;
    let file;
    try {
      file = parseSessionFile(await this.fs.promises.readFile(target, 'utf8'), name);
    } catch {
      file = undefined;
    }
    this.cache.set(name, { mtimeMs: st.mtimeMs, size: st.size, file });
    return file;
  }

  /**
   * `{ pid, situation, kind, entrypoint }` when a live process holds session `sessionId` and its file says it waits for a permission or a
   * question; undefined otherwise (no folder, no such session, not waiting, a stale file of a process that is gone). Never rejects.
   */
  async waitingOf(sessionId) {
    if (typeof sessionId !== 'string') return undefined;
    const wanted = sessionId.toLowerCase();
    let names;
    try {
      names = (await this.fs.promises.readdir(this.dir)).filter((n) => FILE_NAME.test(n)).slice(0, MAX_FILES);
    } catch {
      this.cache.clear();
      return undefined;
    }
    const present = new Set(names);
    for (const key of this.cache.keys()) if (!present.has(key)) this.cache.delete(key);
    let found;
    for (const name of names) {
      const file = await this.read(name);
      if (!file || file.sessionId !== wanted) continue;
      const situation = situationOf(file);
      if (situation && this.isAlive(file.pid)) found = { pid: file.pid, situation, kind: file.kind, entrypoint: file.entrypoint };
    }
    return found;
  }
}

module.exports = { MAX_FILES, MAX_FILE_BYTES, parseSessionFile, situationOf, SessionFiles };
