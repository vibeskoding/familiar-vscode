'use strict';
// The tab's "needs you" mark follows the CLI's per-session file at once (`<config>/sessions/<pid>.json`, core/terminal-waiting.js:
// a wait counts once it is 0.8 s old, because another hook may answer it) instead of waiting for the next listing poll (up to 5 s): the folder is watched while a chat tab is open. The listing stays the
// fallback when the folder cannot be watched or a session has no file.
const fs = require('fs');
const path = require('path');
const { SessionFiles } = require('../core/terminal-waiting');
const { NOOP } = require('./lifecycle');

/** A burst of writes to the folder is one look. */
const DEBOUNCE_MS = 100;

class NeedWatch {
  /**
   * `entries()` are the open tabs, `mark(entry, on)` sets the listing's need of one, `refresh()` asks for a new listing when a
   * need ended, `looked(entries)` is told of every look at the folder. `watch` is a test seam. `life` closes the watcher at deactivation.
   */
  constructor({ configDir, life, entries, mark, refresh = NOOP, looked = NOOP, watch = fs.watch }) {
    this.dir = path.join(configDir, 'sessions');
    this.files = new SessionFiles(configDir, { scanMs: 0, sleep: (ms) => life.sleep(ms) });
    this.life = life;
    this.entries = entries;
    this.mark = mark;
    this.refresh = refresh;
    this.looked = looked;
    this.watch = watch;
    this.watcher = undefined;
    this.timer = undefined;
  }

  /** Watch the folder, if it exists and is not watched yet, and look once. O(1). */
  start() {
    if (this.watcher || this.life.disposed) return;
    try {
      this.watcher = this.watch(this.dir, { persistent: false, signal: this.life.signal }, () => this.schedule());
      this.watcher.on('error', () => this.stop());
    } catch {
      return;
    }
    this.schedule();
  }

  schedule() {
    if (this.timer) return;
    this.timer = this.life.setTimeout(() => {
      this.timer = undefined;
      this.looked(this.entries());
      this.check().catch(NOOP);
    }, DEBOUNCE_MS);
  }

  /** Mark every tab from its session's files. O(tabs x files of a session) plus the folder scan. */
  async check() {
    for (const entry of [...this.entries()]) {
      const sessionId = entry.state.sessionId;
      if (!sessionId) continue;
      const needs = await this.files.needsUser(sessionId);
      const before = entry.fileNeeds;
      entry.fileNeeds = needs;
      if (needs === true) this.mark(entry, true);
      else if (before === true) {
        this.mark(entry, false);
        this.refresh();
      }
    }
  }

  stop() {
    if (this.watcher) this.watcher.close();
    this.watcher = undefined;
    this.life.clearTimeout(this.timer);
    this.timer = undefined;
  }
}

module.exports = { NeedWatch, DEBOUNCE_MS };
