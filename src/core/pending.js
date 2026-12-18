'use strict';
// Cross-window requests through a JSON file in VS Code's global storage (no `vscode` import). Any local process of the
// user can write that file, so everything read from it is untrusted input and validated here.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const ids = require('./ids');

const ACTIONS = new Set(['new', 'focus', 'open']);
const MAX_ENTRIES = 32;
const MAX_FILE_BYTES = 64 * 1024;
const MAX_NAME_CHARS = 200;
const DEFAULT_TTL_MS = 120000;
const FUTURE_SLACK_MS = 5000;
const FILE_MODE = 0o600;
const DIR_MODE = 0o700;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** The entry as Familiar keeps it, or undefined when `e` is not a valid request at `now`. */
function validEntry(e, now, ttlMs) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return undefined;
  if (!ACTIONS.has(e.action) || !ids.isAbsolutePath(e.folder)) return undefined;
  if (e.sessionId !== undefined && !ids.isSessionId(e.sessionId)) return undefined;
  if (e.action === 'open' && e.sessionId === undefined) return undefined;
  if (e.name !== undefined && (typeof e.name !== 'string' || e.name.length > MAX_NAME_CHARS || CONTROL.test(e.name))) return undefined;
  if (typeof e.at !== 'number' || !Number.isFinite(e.at) || e.at <= now - ttlMs || e.at > now + FUTURE_SLACK_MS) return undefined;
  const out = { action: e.action, folder: e.folder, at: e.at };
  if (e.sessionId !== undefined) out.sessionId = e.sessionId;
  if (e.name !== undefined) out.name = e.name;
  return out;
}

/**
 * Valid entries of the file's text: `[]` for anything that is not a JSON array of at most 32 items; invalid items are
 * dropped one by one. Errors never carry the input text. O(text).
 */
function parsePending(input, { now = Date.now(), ttlMs = DEFAULT_TTL_MS } = {}) {
  let data;
  try {
    data = JSON.parse(String(input));
  } catch {
    return [];
  }
  if (!Array.isArray(data) || data.length > MAX_ENTRIES) return [];
  return data.map((e) => validEntry(e, now, ttlMs)).filter(Boolean);
}

/** The pending-requests file: atomic writes (temp + rename), mode 0600, a file over 64 KiB counts as empty. */
class PendingStore {
  constructor(file, { clock = Date.now } = {}) {
    this.file = file;
    this.clock = clock;
  }

  /** Valid, unexpired entries. */
  async read() {
    try {
      const st = await fs.promises.stat(this.file);
      if (!st.isFile() || st.size > MAX_FILE_BYTES) return [];
      return parsePending(await fs.promises.readFile(this.file, 'utf8'), { now: this.clock() });
    } catch {
      return [];
    }
  }

  /** Append a request (`at` defaults to now); throws on an invalid one. Oldest entries go first when the file would grow past its limits. */
  async add(entry) {
    const now = this.clock();
    const valid = validEntry({ ...entry, at: entry && entry.at !== undefined ? entry.at : now }, now, DEFAULT_TTL_MS);
    if (!valid) throw new Error('Invalid pending request');
    await this.write([...await this.read(), valid]);
  }

  /** Remove and return the entries whose folder is one of `mineFolders`; the others stay. */
  async take(mineFolders) {
    const mine = (Array.isArray(mineFolders) ? mineFolders : []).filter((f) => ids.isAbsolutePath(f));
    const all = await this.read();
    const taken = all.filter((e) => mine.some((f) => ids.isInside(e.folder, f) && ids.isInside(f, e.folder)));
    if (taken.length) await this.write(all.filter((e) => !taken.includes(e)));
    return taken;
  }

  async write(entries) {
    let kept = entries.slice(-MAX_ENTRIES);
    let json = JSON.stringify(kept);
    while (kept.length > 1 && Buffer.byteLength(json) > MAX_FILE_BYTES) {
      kept = kept.slice(1);
      json = JSON.stringify(kept);
    }
    await fs.promises.mkdir(path.dirname(this.file), { recursive: true, mode: DIR_MODE });
    const tmp = `${this.file}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    await fs.promises.writeFile(tmp, json, { mode: FILE_MODE, flag: 'wx' });
    try {
      await fs.promises.rename(tmp, this.file);
    } catch (err) {
      await fs.promises.rm(tmp, { force: true });
      throw err;
    }
  }
}

module.exports = { parsePending, PendingStore, MAX_ENTRIES, MAX_FILE_BYTES };
