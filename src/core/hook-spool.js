'use strict';
// The extension's side of one spool folder (no `vscode` import): keeps the lease fresh while it listens, finds new requests and
// resolved ones, tails the events file, and writes a decision or a cancel. Layout and limits: hook-protocol.js.
// Complexity: a scan is O(requests present, at most MAX_REQUESTS) plus O(new bytes of events, at most EVENTS_SCAN_BYTES); memory is
// O(requests present). Every timer and watcher is closed by `stop`.
const crypto = require('crypto');
const nodeFs = require('fs');
const nodePath = require('path');
const protocol = require('./hook-protocol');
const spoolAuth = require('./spool-auth');

const { LIMITS } = protocol;
const SUB_DIRS = Object.freeze(['req', 'dec', 'cancel', 'lease']);
const WINDOW_ID = /^[A-Za-z0-9_-]{1,64}$/;
const FOLDER_MODE = 0o700;
const FILE_MODE = 0o600;
const NEWLINE = 0x0a;
/** Decision and cancel files older than this are left over from a crashed run and are removed when a spool starts. */
const STALE_MS = 10 * 60 * 1000;
/** An events file larger than this at start is dropped (its history is of no use to a new run). */
const MAX_EVENTS_FILE_BYTES = 4 * 1024 * 1024;

/**
 * Make `dir` a spool folder only this user can use, or throw. The folder and its three sub folders must be real folders (not links),
 * owned by the current user (where the OS has user ids), and closed to group and others; a folder that is too open is tightened once.
 */
function ensureFolder(dir, fs = nodeFs) {
  fs.mkdirSync(dir, { recursive: true, mode: FOLDER_MODE });
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
  const check = () => {
    const st = fs.lstatSync(dir);
    if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('the approval folder is not a real folder');
    if (uid !== undefined && st.uid !== uid) throw new Error('the approval folder is not owned by this user');
    return uid === undefined || (st.mode & 0o077) === 0;
  };
  if (!check()) {
    fs.chmodSync(dir, FOLDER_MODE);
    if (!check()) throw new Error('the approval folder is open to other users');
  }
}

class HookSpool {
  /**
   * `dir` is the spool folder. Callbacks: `onRequest({ id, request } | { id, invalid })` once per request file, `onResolved(id)` when a
   * request file is gone, `onEvent(event)` per events line. `signer` (`{ sign(id, text) }`, see spool-auth.js) signs every decision: the hook
   * prints only a signed one. `windowId` names this window's lease file (`lease/<windowId>`): a spool may be listened to by several windows.
   * Test seams: `fs`, `now`, `scanMs`, `renewMs`, `leaseSeconds`.
   */
  constructor(dir, { onRequest, onResolved, onEvent, signer, windowId = `w${process.pid}`, fs = nodeFs, now = Date.now, scanMs = 250, renewMs = 5000, leaseSeconds = 15 } = {}) {
    if (!WINDOW_ID.test(windowId)) throw new Error('the window id must be letters, digits, underscore and dash');
    this.signer = signer;
    this.windowId = windowId;
    this.fs = fs;
    this.now = now;
    this.paths = protocol.spoolPaths(dir, nodePath);
    this.paths.leaseFile = nodePath.join(this.paths.leaseDir, windowId);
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
  }

  /** Create the folders, write the first lease and start listening. Throws when the folder is not safe (no lease is written then). */
  start() {
    if (this.running) return;
    const { fs, paths } = this;
    ensureFolder(paths.dir, fs);
    for (const sub of SUB_DIRS) ensureFolder(nodePath.join(paths.dir, sub), fs);
    this.sweep();
    this.offset = this.eventsSize();
    this.running = true;
    this.writeLease();
    this.timers.push(setInterval(() => this.safely(() => this.writeLease()), this.renewMs), setInterval(() => this.safely(() => this.scan()), this.scanMs));
    for (const target of [paths.reqDir, paths.dir]) this.watch(target);
    this.safely(() => this.scan());
  }

  /** Stop listening: the lease ends now (its expiry is the time of stopping), and a waiting hook keeps its patience for a window that returns. */
  stop() {
    if (!this.running) return;
    this.running = false;
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
    for (const watcher of this.watchers) watcher.close();
    this.watchers = [];
    try {
      this.fs.writeFileSync(this.paths.leaseFile, `${Math.floor(this.now() / 1000)}\n`, { mode: FILE_MODE });
    } catch {
      // Not writable: the lease runs out by itself within leaseSeconds.
    }
  }

  watch(target) {
    try {
      const watcher = this.fs.watch(target, () => this.safely(() => this.scan()));
      watcher.on('error', () => {
        watcher.close();
        this.watchers = this.watchers.filter((w) => w !== watcher);
      });
      this.watchers.push(watcher);
    } catch {
      // No watcher on this file system: the scan timer still finds everything.
    }
  }

  /** A timer or watcher callback must never throw into the event loop: a failed scan is retried by the next tick. */
  safely(fn) {
    if (!this.running) return;
    try {
      fn();
    } catch {
      // Retried at the next tick.
    }
  }

  eventsSize() {
    try {
      const { size } = this.fs.statSync(this.paths.events);
      if (size <= MAX_EVENTS_FILE_BYTES) return size;
      this.fs.unlinkSync(this.paths.events);
    } catch {
      // No events file yet.
    }
    return 0;
  }

  /** Remove decision, cancel, request and lease files left by an earlier run (older than STALE_MS; a hook waits at most 10 minutes). */
  sweep() {
    for (const dir of [this.paths.decDir, this.paths.cancelDir, this.paths.reqDir, this.paths.leaseDir]) {
      let names = [];
      try {
        names = this.fs.readdirSync(dir);
      } catch {
        continue;
      }
      for (const name of names) {
        try {
          const file = nodePath.join(dir, name);
          if (this.now() - this.fs.lstatSync(file).mtimeMs > STALE_MS) this.fs.unlinkSync(file);
        } catch {
          // Gone already, or not ours to remove.
        }
      }
    }
  }

  /**
   * Write this window's lease (expiry in epoch seconds) with a temporary file and a rename, so a hook never reads half of it. A window that
   * stops leaves its file with the time it stopped (see `stop`), so a hook can tell "a window listened a moment ago" from "never".
   */
  writeLease() {
    const { fs, paths } = this;
    const tmp = nodePath.join(paths.dir, `.lease.${this.windowId}.tmp`);
    fs.writeFileSync(tmp, `${Math.floor(this.now() / 1000) + this.leaseSeconds}\n`, { mode: FILE_MODE });
    fs.renameSync(tmp, paths.leaseFile);
  }

  /** Find new and resolved requests, then read new events. */
  scan() {
    this.scanRequests();
    this.scanEvents();
  }

  scanRequests() {
    const { fs, paths } = this;
    let names;
    try {
      names = fs.readdirSync(paths.reqDir);
    } catch {
      return;
    }
    const present = new Set();
    for (const name of names) {
      if (present.size >= LIMITS.MAX_REQUESTS) break;
      const id = name.endsWith('.json') ? name.slice(0, -5) : '';
      if (!protocol.isCardId(id)) continue;
      present.add(id);
      if (!this.known.has(id)) {
        this.known.add(id);
        this.on.request(this.readRequest(id));
      }
    }
    for (const id of [...this.known]) {
      if (present.has(id)) continue;
      this.known.delete(id);
      this.on.resolved(id);
      this.written.delete(id);
    }
  }

  /** `{ id, request }`, or `{ id, invalid: reason }` for a file that is not a regular file, is too large, or does not fit the schema. */
  readRequest(id) {
    const file = this.paths.req(id);
    let fd;
    try {
      const st = this.fs.lstatSync(file);
      if (!st.isFile()) return { id, invalid: 'shape' };
      if (st.size > LIMITS.REQUEST_BYTES) return { id, invalid: 'size' };
      fd = this.fs.openSync(file, 'r');
      const buffer = Buffer.alloc(Math.min(st.size, LIMITS.REQUEST_BYTES));
      const read = this.fs.readSync(fd, buffer, 0, buffer.length, 0);
      const parsed = protocol.parseRequest(buffer.toString('utf8', 0, read));
      return parsed.ok ? { id, request: parsed } : { id, invalid: parsed.reason };
    } catch {
      return { id, invalid: 'io' };
    } finally {
      if (fd !== undefined) {
        try {
          this.fs.closeSync(fd);
        } catch {
          // Nothing to do.
        }
      }
    }
  }

  /** Read the complete lines appended to events.jsonl since the last scan (at most EVENTS_SCAN_BYTES; the rest comes with the next scan). */
  scanEvents() {
    const { fs, paths } = this;
    let size;
    try {
      size = fs.statSync(paths.events).size;
    } catch {
      return;
    }
    if (size < this.offset) this.offset = 0;
    if (size === this.offset) return;
    const length = Math.min(size - this.offset, LIMITS.EVENTS_SCAN_BYTES);
    const buffer = Buffer.alloc(length);
    const fd = fs.openSync(paths.events, 'r');
    let read;
    try {
      read = fs.readSync(fd, buffer, 0, length, this.offset);
    } finally {
      fs.closeSync(fd);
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
   * windows, or a window and a phone) exactly one wins. Returns `'written'` or `'lost'`; a decision that is not valid throws.
   */
  answer(id, json) {
    if (!protocol.isDecision(json)) throw new Error('not a valid decision');
    if (!this.signer) throw new Error('no signing key');
    const { fs, paths } = this;
    const target = paths.dec(id);
    const tmp = nodePath.join(paths.decDir, `.${id}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    fs.writeFileSync(tmp, spoolAuth.encodeDecisionFile(this.signer.sign(id, json), json), { mode: FILE_MODE, flag: 'wx' });
    try {
      fs.linkSync(tmp, target);
      this.written.add(id);
      return 'written';
    } catch (e) {
      if (e && e.code === 'EEXIST') return 'lost';
      throw e;
    } finally {
      try {
        fs.unlinkSync(tmp);
      } catch {
        // Already removed.
      }
    }
  }

  /** True when this spool wrote the decision of `id` (as against another writer). */
  wrote(id) {
    return this.written.has(id);
  }

  /** Ask the hook of request `id` to stop waiting; its terminal dialog then stays. */
  cancel(id) {
    this.fs.writeFileSync(this.paths.cancel(id), '', { mode: FILE_MODE });
  }
}

module.exports = { HookSpool, ensureFolder, STALE_MS };
