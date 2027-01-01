'use strict';
// One look at the screen of a session (no `vscode` import): the reader of attach-screen.js, asked on every frame whether the screen shows
// what the caller looks for. It only reads. It ends at the first match, when the attach ends, or after a bounded wait; the attach is closed
// in every case. O(frames x screen) time, one screen of memory.
const { AttachScreen } = require('./attach-screen');
const { readScreen } = require('./screen-reply');

/** An attach draws its first frame within 76 ms (attach-ready.js measurement); this leaves room for a loaded machine. */
const LOOK_MS = 2000;
const FRAME_MS = 80;

class ScreenLook extends AttachScreen {
  constructor({ launch, Terminal, cwd, spawn, match, done }) {
    super({ launch, Terminal, cwd, spawn, renderMs: FRAME_MS, onReply: () => {}, onEnd: () => done(undefined) });
    this.match = match;
    this.done = done;
  }

  render() {
    this.timer = undefined;
    if (this.stopped || this.isMidFrame()) return;
    let found;
    try {
      const { rows, cols } = readScreen(this.term);
      found = this.match(rows, cols, this.term);
    } catch {
      this.end();
      return;
    }
    if (found !== undefined) this.done(found);
  }
}

/**
 * Attach with `launch` (stream-launch.js) and resolve the first value `match(rows, cols, term)` returns that is not undefined, or undefined when
 * none came within `waitMs`. `Terminal` is that of @xterm/headless (src/core loads no package). Never rejects.
 */
function lookAtScreen({ launch, Terminal, cwd, match, spawn, waitMs = LOOK_MS }) {
  return new Promise((resolve) => {
    let look;
    let timer;
    let over = false;
    const done = (value) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      look.stop();
      resolve(value);
    };
    try {
      look = new ScreenLook({ launch, Terminal, cwd, spawn, match, done });
      timer = setTimeout(() => done(undefined), waitMs);
      look.start();
    } catch {
      clearTimeout(timer);
      resolve(undefined);
    }
  });
}

module.exports = { lookAtScreen, LOOK_MS };
