'use strict';
// The extension's side of one spool folder (no `vscode` import): keeps the lease fresh while it listens, finds new requests and
// resolved ones, tails the events file, and writes a decision or a cancel. Layout and limits: hook-protocol.js.
// Complexity: a scan is O(requests present, at most MAX_REQUESTS) plus O(new bytes of events, at most EVENTS_SCAN_BYTES); memory is
// O(requests present). Every timer and watcher is closed by `stop`.
// No synchronous disk call (audit B4, 2026-12-22): every read and write is asynchronous (`fs.promises`), so a slow disk, an antivirus scan or a
// network home never stalls the extension host; scans never overlap (one runs, at most one more is owed), and a failed one is retried by the next tick.
const crypto = require('crypto');
const nodeFs = require('fs');
const nodeFsp = nodeFs.promises;
const nodePath = require('path');
const protocol = require('./hook-protocol');

const { LIMITS } = protocol;
const SUB_DIRS = Object.freeze(['req', 'dec', 'cancel']);
const FOLDER_MODE = 0o700;
const FILE_MODE = 0o600;
const NEWLINE = 0x0a;
/** Decision and cancel files older than this are left over from a crashed run and are removed when a spool starts. */
const STALE_MS = 10 * 60 * 1000;
/** An events file larger than this at start is dropped (its history is of no use to a new run). */
const MAX_EVENTS_FILE_BYTES = 4 * 1024 * 1024;

/**
 * Make `dir` a spool folder only this user can use, or reject. The folder and its three sub folders must be real folders (not links),
 * owned by the current user (where the OS has user ids), and closed to group and others; a folder that is too open is tightened once.
 */
async function ensureFolder(dir, fs = nodeFsp) {
  await fs.mkdir(dir, { recursive: true, mode: FOLDER_MODE });
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
  const check = async () => {
    const st = await fs.lstat(dir);
    if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('the approval folder is not a real folder');
    if (uid !== undefined && st.uid !== uid) throw new Error('the approval folder is not owned by this user');
    return uid === undefined || (st.mode & 0o077) === 0;
  };
  if (!await check()) {
    await fs.chmod(dir, FOLDER_MODE);
    if (!await check()) throw new Error('the approval folder is open to other users');
  }
}

class HookSpool {
  /**
   * `dir` is the spool folder. Callbacks: `onRequest({ id, request } | { id, invalid })` once per request file, `onResolved(id)` when a
   * request file is gone, `onEvent(event)` per events line. Test seams: `fs` (the promises API), `watchFs` (`watch`), `now`, `scanMs`,
   * `renewMs`, `leaseSeconds`.
   */
  constructor(dir, { onRequest, onResolved, onEvent, fs = nodeFsp, watchFs = nodeFs, now = Date.now, scanMs = 250, renewMs = 5000, leaseSeconds = 15 } = {}) {
    this.fs = fs;
    this.watchFs = watchFs;
    this.now = now;
    this.paths = protocol.spoolPaths(dir, nodePath);
    this.on = { request: onRequest || (() => {}), resolved: onResolved || (() => {}), event: onEvent || (() => {}) };
    this.scanMs = scanMs;
    this.renewMs = renewMs;
    this.leaseSeconds = leaseSeconds;
    this.known = new Set();
    this.written = new Set();
    this.offset = 0;
    this.timers = [];
    this.watchers = [];
    this.running = false;
    this.scanning = undefined;
    this.owed = false;
  }

  /** Create the folders, write the first lease and start listening. Rejects when the folder is not safe (no lease is written then). */
  async start() {
    if (this.running) return;
    const { fs, paths } = this;
    await ensureFolder(paths.dir, fs);
    for (const sub of SUB_DIRS) await ensureFolder(nodePath.join(paths.dir, sub), fs);
    await this.sweep();
    this.offset = await this.eventsSize();
    if (this.stopped) return;
    this.running = true;
    await this.writeLease();
    this.timers.push(setInterval(() => this.safely(() => this.writeLease()), this.renewMs), setInterval(() => this.safely(() => this.scan()), this.scanMs));
    for (const target of [paths.reqDir, paths.dir]) this.watch(target);
    await this.scan().catch(() => undefined);
  }

  /** Stop listening and take the lease away at once, so a waiting hook falls back to the terminal dialog without waiting for expiry. Resolves when the lease is gone. */
  async stop() {
    this.stopped = true;
    if (!this.running) return;
    this.running = false;
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
    for (const watcher of this.watchers) watcher.close();
    this.watchers = [];
    try {
      await this.fs.unlink(this.paths.lease);
    } catch {
      // Already gone: the hook sees no lease either way.
    }
  }

  watch(target) {
    try {
      const watcher = this.watchFs.watch(target, () => this.safely(() => this.scan()));
      watcher.on('error', () => {
        watcher.close();
        this.watchers = this.watchers.filter((w) => w !== watcher);
      });
      this.watchers.push(watcher);
    } catch {
      // No watcher on this file system: the scan timer still finds everything.
    }
  }

  /** A timer or watcher callback must never reject into the event loop: a failed scan is retried by the next tick. */
  safely(fn) {
    if (!this.running) return;
    Promise.resolve().then(fn).catch(() => undefined);
  }

  async eventsSize() {
    try {
      const { size } = await this.fs.stat(this.paths.events);
      if (size <= MAX_EVENTS_FILE_BYTES) return size;
      await this.fs.unlink(this.paths.events);
    } catch {
      // No events file yet.
    }
    return 0;
  }

  /** Remove decision and cancel files left by an earlier run. */
  async sweep() {
    for (const dir of [this.paths.decDir, this.paths.cancelDir, this.paths.reqDir]) {
      let names = [];
      try {
        names = await this.fs.readdir(dir);
      } catch {
        continue;
      }
      for (const name of names) {
        try {
          const file = nodePath.join(dir, name);
          if (this.now() - (await this.fs.lstat(file)).mtimeMs > STALE_MS) await this.fs.unlink(file);
        } catch {
          // Gone already, or not ours to remove.
        }
      }
    }
  }

  /** Write the lease (expiry in epoch seconds) with a temporary file and a rename, so a hook never reads half of it. */
  async writeLease() {
    const { fs, paths } = this;
    const tmp = nodePath.join(paths.dir, `.lease.${process.pid}.tmp`);
    await fs.writeFile(tmp, `${Math.floor(this.now() / 1000) + this.leaseSeconds}\n`, { mode: FILE_MODE });
    await fs.rename(tmp, paths.lease);
  }

  /**
   * Find new and resolved requests, then read new events. Scans never overlap: a call while one runs asks for one more pass behind it and
   * shares its promise, so a slow disk piles nothing up and a change made before the call is always seen by the pass that resolves it.
   */
  scan() {
    if (this.scanning) {
      this.owed = true;
      return this.scanning;
    }
    this.scanning = (async () => {
      do {
        this.owed = false;
        await this.scanRequests();
        await this.scanEvents();
      } while (this.owed);
    })().finally(() => { this.scanning = undefined; });
    return this.scanning;
  }

  async scanRequests() {
    const { fs, paths } = this;
    let names;
    try {
      names = await fs.readdir(paths.reqDir);
    } catch {
      return;
    }
    const present = new Set();
    const fresh = [];
    for (const name of names) {
      if (present.size >= LIMITS.MAX_REQUESTS) break;
      const id = name.endsWith('.json') ? name.slice(0, -5) : '';
      if (!protocol.isCardId(id)) continue;
      present.add(id);
      if (!this.known.has(id)) {
        this.known.add(id);
        fresh.push(id);
      }
    }
    for (const id of fresh) this.on.request(await this.readRequest(id));
    for (const id of [...this.known]) {
      if (present.has(id)) continue;
      this.known.delete(id);
      this.on.resolved(id);
      this.written.delete(id);
    }
  }

  /** `{ id, request }`, or `{ id, invalid: reason }` for a file that is not a regular file, is too large, or does not fit the schema. */
  async readRequest(id) {
    const file = this.paths.req(id);
    let handle;
    try {
      const st = await this.fs.lstat(file);
      if (!st.isFile()) return { id, invalid: 'shape' };
      if (st.size > LIMITS.REQUEST_BYTES) return { id, invalid: 'size' };
      handle = await this.fs.open(file, 'r');
      const buffer = Buffer.alloc(Math.min(st.size, LIMITS.REQUEST_BYTES));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      const parsed = protocol.parseRequest(buffer.toString('utf8', 0, bytesRead));
      return parsed.ok ? { id, request: parsed } : { id, invalid: parsed.reason };
    } catch {
      return { id, invalid: 'io' };
    } finally {
      if (handle) await handle.close().catch(() => undefined);
    }
  }

  /** Read the complete lines appended to events.jsonl since the last scan (at most EVENTS_SCAN_BYTES; the rest comes with the next scan). */
  async scanEvents() {
    const { fs, paths } = this;
    let size;
    try {
      size = (await fs.stat(paths.events)).size;
    } catch {
      return;
    }
    if (size < this.offset) this.offset = 0;
    if (size === this.offset) return;
    const length = Math.min(size - this.offset, LIMITS.EVENTS_SCAN_BYTES);
    const buffer = Buffer.alloc(length);
    const handle = await fs.open(paths.events, 'r');
    let read;
    try {
      read = (await handle.read(buffer, 0, length, this.offset)).bytesRead;
    } finally {
      await handle.close().catch(() => undefined);
    }
    const end = buffer.subarray(0, read).lastIndexOf(NEWLINE) + 1;
    if (end === 0) {
      // A line longer than a whole scan can never complete: skip it rather than stall on it.
      if (read >= LIMITS.EVENTS_SCAN_BYTES) this.offset += read;
      return;
    }
    this.offset += end;
    for (const line of buffer.toString('utf8', 0, end).split('\n')) {
      const event = line ? protocol.parseEventLine(line) : undefined;
      if (event) this.on.event(event);
    }
  }

  /**
   * Write the decision of request `id`, once: the file is created with a hard link, which fails when it exists, so of two writers (two
   * windows, or a window and a phone) exactly one wins. Resolves `'written'` or `'lost'`; a decision that is not valid rejects.
   */
  async answer(id, json) {
    if (!protocol.isDecision(json)) throw new Error('not a valid decision');
    const { fs, paths } = this;
    const target = paths.dec(id);
    const tmp = nodePath.join(paths.decDir, `.${id}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    await fs.writeFile(tmp, json, { mode: FILE_MODE, flag: 'wx' });
    try {
      await fs.link(tmp, target);
      this.written.add(id);
      return 'written';
    } catch (e) {
      if (e && e.code === 'EEXIST') return 'lost';
      throw e;
    } finally {
      await fs.unlink(tmp).catch(() => undefined);
    }
  }

  /** True when this spool wrote the decision of `id` (as against another writer). */
  wrote(id) {
    return this.written.has(id);
  }

  /** Ask the hook of request `id` to stop waiting; its terminal dialog then stays. Rejects for an id that is not a card id. */
  async cancel(id) {
    await this.fs.writeFile(this.paths.cancel(id), '', { mode: FILE_MODE });
  }
}

module.exports = { HookSpool, ensureFolder, STALE_MS };
