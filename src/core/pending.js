'use strict';
// Cross-window requests through small files in VS Code's global storage (no `vscode` import). Any local process of the
// user can write them, so everything read from them is untrusted input and validated here. One file per request: two
// windows never overwrite each other, and a window claims a request with an atomic rename, so it is acted on once.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const ids = require('./ids');
const { isOwnFolder } = require('./util');

const ACTIONS = new Set(['new', 'focus', 'open']);
const MAX_ENTRIES = 32;
const MAX_REQUEST_BYTES = 16 * 1024;
const REQUEST_FILE = /^\d{13}-[0-9a-f]{12}\.json$/;
const MAX_FILES = 64;
const TEMP_FILE = /^\.tmp-[0-9a-f]{12}$/;
const CLAIM_FILE = /^\d{13}-[0-9a-f]{12}\.json\.claim-[0-9a-f]{8}$/;
const STALE_LEFTOVER_MS = 10 * 60 * 1000;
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

/** The request in a file's text: exactly one valid entry, else undefined. */
function requestOf(textOfFile, now) {
  const entries = parsePending(textOfFile, { now });
  return entries.length === 1 ? entries[0] : undefined;
}

/**
 * The pending requests: a folder `pending/` next to `file` (the path VS Code's global storage gives), one file per request
 * (`<ms>-<random>.json`, mode 0600, written by temp file + rename, folder 0700). Reading never changes anything; `add`
 * also deletes expired and invalid files and keeps the newest 32; `take` claims a request by renaming it, which only one
 * window can win. Files over 16 KiB, with other names, or that are not plain files are ignored. A `pending/` that is a
 * link, not a folder or not owned by this user is never read, written or pruned (it could point at the user's own files);
 * pruning removes only Familiar's own file names.
 * read/take: O(files <= 64 x size <= 16 KiB). An older single `pending.json` is not read.
 */
class PendingStore {
  constructor(file, { clock = Date.now } = {}) {
    this.dir = path.join(path.dirname(file), 'pending');
    this.clock = clock;
  }

  /** `{ name, entry }` of every valid, unexpired request file, oldest first; at most the newest 64 files are looked at. */
  async requests(listing) {
    const now = this.clock();
    if (!await isOwnFolder(this.dir)) return [];
    const all = listing || await fs.promises.readdir(this.dir).catch(() => []);
    const names = all.filter((n) => REQUEST_FILE.test(n)).sort().slice(-MAX_FILES);
    const found = await Promise.all(names.map(async (name) => {
      try {
        const file = path.join(this.dir, name);
        const st = await fs.promises.lstat(file);
        if (!st.isFile() || st.size > MAX_REQUEST_BYTES) return undefined;
        const entry = requestOf(await fs.promises.readFile(file, 'utf8'), now);
        return entry ? { name, entry } : undefined;
      } catch {
        return undefined;
      }
    }));
    return found.filter(Boolean).sort((x, y) => x.entry.at - y.entry.at);
  }

  /** Valid, unexpired entries (at most the newest 32), oldest first. */
  async read() {
    return (await this.requests()).slice(-MAX_ENTRIES).map((r) => r.entry);
  }

  /** Add a request (`at` defaults to now); throws on an invalid one. Prunes expired, invalid and surplus files afterwards. */
  async add(entry) {
    const now = this.clock();
    const valid = validEntry({ ...entry, at: entry && entry.at !== undefined ? entry.at : now }, now, DEFAULT_TTL_MS);
    if (!valid) throw new Error('Invalid pending request');
    await fs.promises.mkdir(this.dir, { recursive: true, mode: DIR_MODE });
    if (!await isOwnFolder(this.dir)) throw Object.assign(new Error('The pending folder is a link or not yours; it is not used'), { code: 'EUNSAFEFOLDER' });
    const tmp = path.join(this.dir, `.tmp-${crypto.randomBytes(6).toString('hex')}`);
    await fs.promises.writeFile(tmp, JSON.stringify([valid]), { mode: FILE_MODE, flag: 'wx' });
    try {
      await fs.promises.rename(tmp, path.join(this.dir, `${String(now).padStart(13, '0')}-${crypto.randomBytes(6).toString('hex')}.json`));
    } catch (err) {
      await fs.promises.rm(tmp, { force: true });
      throw err;
    }
    await this.prune(now);
  }

  /** Remove and return the requests whose folder is one of `mineFolders`; the others stay. Each is claimed by an atomic rename. */
  async take(mineFolders) {
    const mine = (Array.isArray(mineFolders) ? mineFolders : []).filter((f) => ids.isAbsolutePath(f));
    const taken = [];
    for (const { name, entry } of await this.requests()) {
      if (!mine.some((f) => ids.isInside(entry.folder, f) && ids.isInside(f, entry.folder))) continue;
      const claimed = path.join(this.dir, `${name}.claim-${crypto.randomBytes(4).toString('hex')}`);
      try {
        await fs.promises.rename(path.join(this.dir, name), claimed);
      } catch {
        continue;
      }
      taken.push(entry);
      await fs.promises.rm(claimed, { force: true });
    }
    return taken;
  }

  /**
   * Delete Familiar's own files that are expired, invalid or surplus (request names outside the newest 32), and its own
   * leftovers of a crash (`.tmp-<hex>`, `<request>.claim-<hex>`) older than 10 minutes. Nothing else is ever deleted.
   */
  async prune(now) {
    if (!await isOwnFolder(this.dir)) return;
    const listing = await fs.promises.readdir(this.dir).catch(() => []);
    const live = new Set((await this.requests(listing)).slice(-MAX_ENTRIES).map((r) => r.name));
    for (const name of listing) {
      const request = REQUEST_FILE.test(name);
      if (live.has(name) || !(request || TEMP_FILE.test(name) || CLAIM_FILE.test(name))) continue;
      const file = path.join(this.dir, name);
      const st = await fs.promises.lstat(file).catch(() => undefined);
      if (st && st.isFile() && (request || now - st.mtimeMs > STALE_LEFTOVER_MS)) await fs.promises.rm(file, { force: true });
    }
  }
}

module.exports = { parsePending, PendingStore, MAX_ENTRIES, MAX_REQUEST_BYTES };
