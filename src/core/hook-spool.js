'use strict';
// The extension's side of one spool folder (no `vscode` import): keeps the lease fresh while it listens, finds new requests and
// resolved ones, tails the events file, and writes a decision or a cancel. Layout and limits: hook-protocol.js.
// Everything on the request path is asynchronous (fs.promises): a request reaches `onRequest` within a few milliseconds of the hook writing it
// (a directory watcher, with a scan timer behind it), and an answer never blocks the extension host. No synchronous fs call anywhere (NB-35).
// Complexity: a scan is O(files present) plus O(new bytes of events, at most EVENTS_SCAN_BYTES); memory is O(requests present). Every timer and watcher is closed by `stop`.
const crypto = require('crypto');
const nodeFs = require('fs');
const nodePath = require('path');
const { constants: fsConstants } = nodeFs;
const protocol = require('./hook-protocol');
const spoolAuth = require('./spool-auth');

const { LIMITS } = protocol;
const SUB_DIRS = Object.freeze(['req', 'dec', 'cancel', 'lease', 'ack']);
const WINDOW_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** What identifies one version of a request file without reading it: size, modification time and inode. */
const stampOf = (st) => `${st.size}:${st.mtimeMs}:${st.ino}`;
const FOLDER_MODE = 0o700;
const FILE_MODE = 0o600;
const NEWLINE = 0x0a;
/** How many answer times are kept: enough for the transcript tail a reader looks at. */
const ANSWERS_KEPT = 100;
/** Decision and cancel files older than this are left over from a crashed run and are removed when a spool starts. */
const STALE_MS = 10 * 60 * 1000;
/** The scan while both folders are watched: only the fallback for an event the watcher missed, below the 2 s a hook waits for a window. */
const WATCHED_SCAN_MS = 1000;
/** The folders of a spool that are watched: the requests, and the spool itself for its events file. */
const WATCHED_FOLDERS = 2;
/** An events file larger than this at start is dropped (its history is of no use to a new run). */
const MAX_EVENTS_FILE_BYTES = 4 * 1024 * 1024;

/**
 * Make `dir` a spool folder only this user can use, or reject. The folder and its sub folders must be real folders (not links), owned by the
 * current user (where the OS has user ids), and closed to group and others; a folder that is too open is tightened once.
 */
async function ensureFolder(dir, fs = nodeFs) {
  await fs.promises.mkdir(dir, { recursive: true, mode: FOLDER_MODE });
  const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
  const check = async () => {
    const st = await fs.promises.lstat(dir);
    if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('the approval folder is not a real folder');
    if (uid !== undefined && st.uid !== uid) throw new Error('the approval folder is not owned by this user');
    return uid === undefined || (st.mode & 0o077) === 0;
  };
  if (!(await check())) {
    await fs.promises.chmod(dir, FOLDER_MODE);
    if (!(await check())) throw new Error('the approval folder is open to other users');
  }
}

class HookSpool {
  /**
   * `dir` is the spool folder. Callbacks: `onRequest({ id, request } | { id, invalid })` once per request file, `onResolved(id)` when a
   * request file is gone (a promise it returns is awaited before the events are read), `onEvent(event)` per events line. `signer` (`{ sign(id, text) }`, see spool-auth.js) signs every decision: the hook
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
    /** When this spool wrote its last decisions (ms), so that a reader of the transcript tells them from another hook's. */
    this.answeredAt = [];
    this.offset = 0;
    this.timers = [];
    this.watchers = [];
    this.running = false;
  }

  /**
   * Create the folders, write the first lease and start listening. Resolves when the first lease is on disk (a hook that starts right after
   * finds it); rejects when the folder is not safe (no lease is written then).
   */
  async start() {
    if (this.running) return;
    if (this.starting) {
      await this.starting;
      return;
    }
    this.starting = (async () => {
      const { fs, paths } = this;
      await ensureFolder(paths.dir, fs);
      for (const sub of SUB_DIRS) await ensureFolder(nodePath.join(paths.dir, sub), fs);
      await this.sweep();
      this.offset = await this.eventsSize();
      this.running = true;
      await this.writeLease();
      this.timers.push(setInterval(() => this.safely(() => this.writeLease()), this.renewMs));
      for (const target of [paths.reqDir, paths.dir]) this.watch(target);
      this.scanLater();
      this.safely(() => this.scan());
    })().finally(() => {
      this.starting = undefined;
    });
    await this.starting;
  }

  /**
   * Stop listening: the lease ends now (its expiry is the time of stopping), and a waiting hook keeps its patience for a window that returns.
   * Resolves when that last lease is written.
   */
  async stop() {
    if (this.starting) await this.starting.catch(() => {});
    if (!this.running) return;
    this.running = false;
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
    clearTimeout(this.scanTimer);
    for (const watcher of this.watchers) watcher.close();
    this.watchers = [];
    await this.fs.promises.writeFile(this.paths.leaseFile, `${Math.floor(this.now() / 1000)}\n`, { mode: FILE_MODE }).catch(() => {
      // Not writable: the lease runs out by itself within leaseSeconds.
    });
  }

  /** Scan again after `scanMs`, or at the slow rate while both folders are watched; a watcher that ends puts the fast rate back at the next turn. */
  scanLater() {
    this.scanTimer = setTimeout(() => {
      this.safely(() => this.scan());
      if (this.running) this.scanLater();
    }, this.watchers.length === WATCHED_FOLDERS ? Math.max(this.scanMs, WATCHED_SCAN_MS) : this.scanMs);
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

  /** A timer or watcher callback must never throw or reject into the event loop: a failed scan is retried by the next tick. */
  safely(fn) {
    if (!this.running) return;
    try {
      Promise.resolve(fn()).catch(() => {});
    } catch {
      // Retried at the next tick.
    }
  }

  async eventsSize() {
    try {
      const { size } = await this.fs.promises.stat(this.paths.events);
      if (size <= MAX_EVENTS_FILE_BYTES) return size;
      await this.fs.promises.unlink(this.paths.events);
    } catch {
      // No events file yet.
    }
    return 0;
  }

  /** Remove decision, cancel, request and lease files left by an earlier run (older than STALE_MS; a hook waits at most 10 minutes). */
  async sweep() {
    for (const dir of [this.paths.decDir, this.paths.cancelDir, this.paths.reqDir, this.paths.leaseDir, this.paths.ackDir]) {
      let names = [];
      try {
        names = await this.fs.promises.readdir(dir);
      } catch {
        continue;
      }
      for (const name of names) {
        try {
          const file = nodePath.join(dir, name);
          if (this.now() - (await this.fs.promises.lstat(file)).mtimeMs > STALE_MS) await this.fs.promises.unlink(file);
        } catch {
          // Gone already, or not ours to remove.
        }
      }
    }
  }

  leaseText() {
    return `${Math.floor(this.now() / 1000) + this.leaseSeconds}\n`;
  }

  /**
   * Renew this window's lease (expiry in epoch seconds) with a temporary file and a rename, so a hook never reads half of it. A window that
   * stops leaves its file with the time it stopped (see `stop`), so a hook can tell "a window listened a moment ago" from "never".
   */
  async writeLease() {
    const { fs, paths } = this;
    const tmp = nodePath.join(paths.dir, `.lease.${this.windowId}.tmp`);
    await fs.promises.writeFile(tmp, this.leaseText(), { mode: FILE_MODE });
    if (this.running) await fs.promises.rename(tmp, paths.leaseFile);
    else await fs.promises.unlink(tmp).catch(() => {}); // stopped meanwhile: the tombstone `stop` wrote must stay the last word
  }

  /**
   * Find new and resolved requests, then read new events. Scans never overlap: one asked for while another runs is run once more right after it
   * (so a request written during a scan is not missed). Resolves when this scan, and any that it queued, finished.
   */
  async scan() {
    if (this.scanning) {
      this.rescan = true;
      return this.scanning;
    }
    this.scanning = (async () => {
      do {
        this.rescan = false;
        await this.scanRequests();
        await this.scanEvents();
      } while (this.rescan && this.running);
    })().finally(() => {
      this.scanning = undefined;
    });
    return this.scanning;
  }

  async scanRequests() {
    const { fs, paths } = this;
    let names;
    try {
      names = await fs.promises.readdir(paths.reqDir);
    } catch {
      return;
    }
    const present = new Set();
    const fresh = [];
    for (const name of names) {
      const id = name.endsWith('.json') ? name.slice(0, -5) : '';
      if (!protocol.isCardId(id)) continue;
      present.add(id);
      if (!this.known.has(id)) {
        this.known.add(id);
        fresh.push(id);
      }
    }
    for (const found of await Promise.all(fresh.map((id) => this.readRequest(id)))) if (this.running) this.on.request(found);
    const resolving = [];
    for (const id of [...this.known]) {
      if (present.has(id)) continue;
      this.known.delete(id);
      resolving.push(this.on.resolved(id));
      this.written.delete(id);
    }
    // The events are read only after this: a callback that still looks at the files must not be overtaken by the hook's own end event, which
    // would find the decision no longer marked as ours and call it answered elsewhere. A callback that fails does not stop the scan.
    await Promise.allSettled(resolving);
  }

  /**
   * `{ id, request, digest, stamp }`, or `{ id, invalid: reason }` for a file that is not a regular file of this user, is too large, or does not
   * fit the schema. The file is opened once (never following a link), its bytes are read once, and the SHA-256 `digest` and the parse are of
   * those same bytes: what is shown and what is signed cannot differ. `stamp` (size, modification time, inode) lets `answer` notice that the
   * file was replaced since, without reading it again.
   */
  async readRequest(id) {
    const file = this.paths.req(id);
    let handle;
    try {
      const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0);
      handle = await this.fs.promises.open(file, flags);
      const st = await handle.stat();
      const uid = typeof process.getuid === 'function' ? process.getuid() : undefined;
      if (!st.isFile() || (uid !== undefined && (st.uid !== uid || (st.mode & 0o022) !== 0))) return { id, invalid: 'shape' };
      if (st.size > LIMITS.REQUEST_BYTES) return { id, invalid: 'size' };
      const bytes = await handle.readFile();
      if (bytes.length > LIMITS.REQUEST_BYTES) return { id, invalid: 'size' };
      const parsed = protocol.parseRequest(bytes.toString('utf8'));
      return parsed.ok ? { id, request: parsed, digest: spoolAuth.digestOf(bytes), stamp: stampOf(st) } : { id, invalid: parsed.reason };
    } catch (e) {
      return { id, invalid: e && e.code === 'ELOOP' ? 'shape' : 'io' };
    } finally {
      if (handle) await handle.close().catch(() => {});
    }
  }

  /** Read the complete lines appended to events.jsonl since the last scan (at most EVENTS_SCAN_BYTES; the rest comes with the next scan). */
  async scanEvents() {
    const { fs, paths } = this;
    let size;
    try {
      size = (await fs.promises.stat(paths.events)).size;
    } catch {
      return;
    }
    if (size > MAX_EVENTS_FILE_BYTES * 2) {
      // The shared events file only grows while sessions run: drop it (hooks recreate it); the next scan starts from its beginning.
      await fs.promises.unlink(paths.events).catch(() => {});
      this.offset = 0;
      return;
    }
    if (size < this.offset) this.offset = 0;
    if (size === this.offset) return;
    const length = Math.min(size - this.offset, LIMITS.EVENTS_SCAN_BYTES);
    const buffer = Buffer.alloc(length);
    const handle = await fs.promises.open(paths.events, 'r');
    let read;
    try {
      read = (await handle.read(buffer, 0, length, this.offset)).bytesRead;
    } finally {
      await handle.close().catch(() => {});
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
      if (event && this.running) this.on.event(event);
    }
  }

  /**
   * Write the signed decision of request `id`, once: the file is created with a hard link, which fails when it exists, so of two writers (two
   * windows, or a window and a phone) exactly one wins. `digest` and `stamp` are those `readRequest` returned for the request that was shown:
   * the signature names the digest, and when the request file is no longer the file that was read (replaced, or gone) nothing is written and
   * the call rejects with `code: 'CHANGED'`. Resolves `'written'` or `'lost'`; a decision that is not valid, or a spool with no signing key,
   * rejects (the hook would print nothing for an unsigned decision).
   */
  async answer(id, json, digest, stamp) {
    if (!protocol.isDecision(json)) throw new Error('not a valid decision');
    if (!this.signer) throw new Error('no signing key');
    const { fs, paths } = this;
    const target = paths.dec(id);
    let current;
    try {
      current = stampOf(await fs.promises.lstat(paths.req(id)));
    } catch {
      current = undefined;
    }
    if (current === undefined || current !== stamp) throw Object.assign(new Error('the request changed since it was shown'), { code: 'CHANGED' });
    const tmp = nodePath.join(paths.decDir, `.${id}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    await fs.promises.writeFile(tmp, spoolAuth.encodeDecisionFile(this.signer.sign(id, digest, json), json), { mode: FILE_MODE, flag: 'wx' });
    try {
      await fs.promises.link(tmp, target);
      this.written.add(id);
      this.answeredAt = [...this.answeredAt, Date.now()].slice(-ANSWERS_KEPT);
      return 'written';
    } catch (e) {
      if (e && e.code === 'EEXIST') return 'lost';
      throw e;
    } finally {
      await fs.promises.unlink(tmp).catch(() => {});
    }
  }

  /**
   * Tell the hook of request `id` that this window has the request and shows it as a card (a signed acknowledgement, `ack/<id>`, written through a
   * temporary file and a rename). Only the window that has a tab for the request's session calls this, so a hook that finds no acknowledgement within
   * its short bound (the terminal plugin's, 2 s) falls open: nobody can answer it. `digest` is the one `readRequest` returned. Rejects without a signing key.
   */
  async acknowledge(id, digest) {
    if (!this.signer || typeof this.signer.signAck !== 'function') throw new Error('no signing key');
    const target = this.paths.ack(id);
    const tmp = nodePath.join(this.paths.ackDir, `.${id}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    await this.fs.promises.writeFile(tmp, `${this.signer.signAck(id, digest)}\n`, { mode: FILE_MODE, flag: 'wx' });
    try {
      await this.fs.promises.rename(tmp, target);
    } catch (e) {
      await this.fs.promises.unlink(tmp).catch(() => {});
      throw e;
    }
  }

  /** True when this spool wrote the decision of `id` (as against another writer). */
  wrote(id) {
    return this.written.has(id);
  }

  /**
   * Take back the decision of `id` that this spool wrote and no hook has read. True when none of ours is left to be read, false when the hook
   * has it already. Rejects when the file cannot be removed.
   */
  async withdraw(id) {
    if (!this.written.has(id)) return true;
    try {
      await this.fs.promises.unlink(this.paths.dec(id));
    } catch (e) {
      if (e && e.code === 'ENOENT') return false;
      throw e;
    }
    this.written.delete(id);
    return true;
  }

  /** Ask the hook of request `id` to stop waiting; its terminal dialog then stays. */
  async cancel(id) {
    await this.fs.promises.writeFile(this.paths.cancel(id), '', { mode: FILE_MODE });
  }
}

module.exports = { HookSpool, ensureFolder, STALE_MS };
