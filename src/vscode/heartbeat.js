'use strict';
// This window's heartbeat in the window registry (core/windows.js), and the one notice when it cannot be written. Other windows
// recognise a chat open here only through that heartbeat, so a window that cannot write it is invisible to them.
const notify = require('./notify');

/** Consecutive failed writes before the user is told: one failure is often transient (a file another program holds for a moment). */
const FAILURES_BEFORE_NOTICE = 3;

/** The `code` of the error a heartbeat write throws when this window's own start key cannot be read (nothing can be registered without it). */
const NO_START_KEY = 'ENOSTARTKEY';

/** The error's code when it is a plain code such as `EACCES`, else `error`: the notice never carries a path or a message. */
const codeOf = (e) => (e && typeof e.code === 'string' && /^[A-Z0-9_]{1,32}$/.test(e.code) ? e.code : 'error');

/**
 * Writes the heartbeat through `write()` (async, throws when it cannot) and tells the user once per activation, with a
 * non-modal warning, after FAILURES_BEFORE_NOTICE failures in a row. Never throws. A success resets the count but never
 * re-arms the notice: it is not repeated. O(1) per beat.
 */
class Heartbeat {
  constructor(write) {
    this.write = write;
    this.failures = 0;
    this.told = false;
  }

  async beat() {
    try {
      await this.write();
      this.failures = 0;
    } catch (e) {
      this.failures += 1;
      if (this.failures >= FAILURES_BEFORE_NOTICE && !this.told) {
        this.told = true;
        notify.warn(`Familiar cannot record that this window is running (${codeOf(e)}), so other windows may not recognise the chats open here, and this window may not recognise theirs. Familiar still never opens a chat a second time when it can see that it runs somewhere; focus the window that runs a chat instead of opening it again.`);
      }
    }
  }
}

module.exports = { Heartbeat, FAILURES_BEFORE_NOTICE, NO_START_KEY };
