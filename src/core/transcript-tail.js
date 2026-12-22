'use strict';
// Live tail of one transcript (no `vscode` import): `fs.watch` on the file for speed, a poll every POLL_MS because a watcher can
// miss an event (network and some container file systems, rename races), and a lookup by session id when the file disappears (`/cd`
// moves it to another project folder). One refresh runs at a time; a trigger during a run asks for one more. Every watcher and
// timer is closed by `dispose`, and `pause` stops them while the panel is hidden. Cost per poll with no change: one open, one fstat and
// a 256 byte head read (O(1)); with growth O(new bytes), see `TranscriptIndex.update`.
const fs = require('fs');
const path = require('path');

const POLL_MS = 500;
/**
 * The poll while the watcher cannot be trusted (it failed to open, or the poll found growth twice that the watcher never announced: a network or remote
 * share, a container mount, an exhausted inotify limit). 10 reads a second of one open, one fstat and a 256 byte head read, O(1) each, against up to
 * POLL_MS of delay for every record; it ends the moment the watcher is heard again.
 */
const BLIND_POLL_MS = 100;
/** Growth found by the poll with no watcher event before it, this many times in a row, means the watcher is blind. */
const BLIND_AFTER = 2;
const DEBOUNCE_MS = 8;
/** While the file cannot be found the poll slows down to this. */
const MISSING_POLL_MS = 5000;

class Tail {
  /**
   * `session` (a TranscriptSession), `resolve()` (resolves the file's new path or undefined), `onUpdate(result)` after a change
   * (`result` as `TranscriptIndex.update`), `onMissing()` once when the file cannot be found, `onError(err)` for a read that failed.
   * Test seams: `watch`, `pollMs`, `debounceMs`.
   */
  constructor({ session, resolve, onUpdate, onMissing, onError, watch = fs.watch, pollMs = POLL_MS, blindPollMs = BLIND_POLL_MS, debounceMs = DEBOUNCE_MS }) {
    this.session = session;
    this.resolve = resolve;
    this.onUpdate = onUpdate;
    this.onMissing = onMissing || (() => undefined);
    this.onError = onError || (() => undefined);
    this.watchFile = watch;
    this.pollMs = pollMs;
    this.blindPollMs = blindPollMs;
    this.debounceMs = debounceMs;
    /** A watcher event arrived since the last refresh started / the polls in a row that found growth no event had announced. */
    this.heard = false;
    this.missed = 0;
    this.polling = false;
    this.watcher = undefined;
    this.folderWatcher = undefined;
    this.timer = undefined;
    this.debounce = undefined;
    this.running = false;
    this.again = false;
    this.active = false;
    this.disposed = false;
    this.missing = false;
  }

  /** Read once now, then keep watching until `pause` or `dispose`. Resolves when the first read ended. */
  async start() {
    if (this.disposed) return;
    this.active = true;
    this.arm();
    await this.run();
  }

  /** Stop the watcher and the poll (a hidden panel reads nothing); `start` resumes. */
  pause() {
    this.active = false;
    this.disarm();
  }

  /** Ask for a refresh soon (a save elsewhere, the panel shown again). */
  poke() {
    if (this.disposed || !this.active || this.debounce) return;
    this.debounce = setTimeout(() => {
      this.debounce = undefined;
      this.run().catch(() => undefined);
    }, this.debounceMs);
  }

  /**
   * The session behind this tail changed (`/clear` gives the job a new session id and a new transcript): drop the old file at once, so
   * nothing of it is read or shown again, and look the new one up through `resolve`. While the new file does not exist yet, the folder
   * of the old one (where Claude Code writes it) is watched, so the new file is seen as soon as it is created, not at the next slow poll.
   * Resolves when the first lookup ended. O(1) plus the lookup.
   */
  async retarget() {
    if (this.disposed) return;
    const old = this.session.file;
    this.disarmWatcher();
    await this.session.setFile(undefined);
    this.missing = false;
    if (old && this.active) this.watchFolder(path.dirname(old));
    await this.run();
  }

  /** Watch `dir` for a new file until the lookup finds one; a failure leaves the poll as the only trigger. */
  watchFolder(dir) {
    this.unwatchFolder();
    try {
      this.folderWatcher = this.watchFile(dir, { persistent: false }, () => this.poke());
      this.folderWatcher.on('error', () => this.unwatchFolder());
    } catch {
      this.folderWatcher = undefined;
    }
  }

  unwatchFolder() {
    if (!this.folderWatcher) return;
    try {
      this.folderWatcher.close();
    } catch {
      // Already closed.
    }
    this.folderWatcher = undefined;
  }

  /** Close the watcher and every timer for good. */
  dispose() {
    this.disposed = true;
    this.active = false;
    this.disarm();
  }

  arm() {
    this.watchOnce();
    this.schedule();
  }

  disarm() {
    this.unwatchFolder();
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {
        // Already closed.
      }
      this.watcher = undefined;
    }
    if (this.timer) clearTimeout(this.timer);
    if (this.debounce) clearTimeout(this.debounce);
    this.timer = undefined;
    this.debounce = undefined;
  }

  /** (Re)open the file watcher; a failure leaves the poll as the only trigger. */
  watchOnce() {
    if (this.watcher || !this.session.file) return;
    try {
      this.watcher = this.watchFile(this.session.file, { persistent: false }, () => {
        this.heard = true;
        this.poke();
      });
      this.watcher.on('error', () => {
        this.watcher = undefined;
      });
    } catch {
      this.watcher = undefined;
    }
  }

  /** True while the watcher cannot be trusted: none is open for a file that exists, or growth keeps arriving with no event. */
  get blind() {
    return this.missed >= BLIND_AFTER || (!this.watcher && Boolean(this.session.file));
  }

  schedule() {
    if (this.timer || !this.active) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.polling = true;
      this.run().catch(() => undefined).finally(() => this.schedule());
    }, this.missing ? MISSING_POLL_MS : this.blind ? Math.min(this.pollMs, this.blindPollMs) : this.pollMs);
    if (this.timer.unref) this.timer.unref();
  }

  /** One refresh, never two at once. */
  async run() {
    if (this.disposed) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.again = false;
        await this.once();
      } while (this.again && !this.disposed && this.active);
    } finally {
      this.running = false;
    }
  }

  async once() {
    if (!this.session.file) {
      await this.relocate();
      return;
    }
    try {
      const polled = this.polling;
      const heard = this.heard;
      this.polling = false;
      this.heard = false;
      const result = await this.session.refresh();
      this.missing = false;
      if (result.changed) this.missed = heard ? 0 : polled ? this.missed + 1 : this.missed;
      if (!this.disposed && result.changed) this.onUpdate(result);
    } catch (err) {
      if (this.disposed) return;
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR' || err.code === 'ENOTREG')) await this.relocate();
      else this.onError(err);
    }
  }

  /** The file is gone: look it up by session id; a new place restarts the watcher and the index, none slows the poll. */
  async relocate() {
    const found = await this.resolve().catch(() => undefined);
    if (this.disposed) return;
    if (found && (!this.session.file || path.resolve(found) !== path.resolve(this.session.file))) {
      this.disarmWatcher();
      this.unwatchFolder();
      await this.session.setFile(found);
      this.missing = false;
      if (this.active) this.watchOnce();
      this.again = true;
      return;
    }
    if (!this.missing) this.onMissing();
    this.missing = true;
  }

  disarmWatcher() {
    if (!this.watcher) return;
    try {
      this.watcher.close();
    } catch {
      // Already closed.
    }
    this.watcher = undefined;
  }
}

module.exports = { Tail, POLL_MS, BLIND_POLL_MS, BLIND_AFTER, DEBOUNCE_MS, MISSING_POLL_MS };
