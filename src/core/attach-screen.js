'use strict';
// One reader of the screen of a session (no `vscode` import): runs the launch of stream-launch.js, feeds the bytes to a terminal emulator
// and reports the reply on the screen at most 8 times a second. It never writes to the process: the emulator's answers to terminal queries
// are not forwarded. The emulator (`@xterm/headless`) is given by the caller, so core stays without dependencies. O(bytes) to emulate, one screen per report; memory is bounded by the screen and MAX_PENDING_BYTES.
const cp = require('child_process');
const { readScreen, PANE_ROWS, parseReply, parseStatus } = require('./screen-reply');
const { panelReader } = require('./plugin-panel');
const { countAsCli } = require('./cell-widths');

const RENDER_MS = 125;
/** The CLI marks where a frame of it starts and ends; a screen caught in between is looked at this much later, at most so many times in a row. */
const MAX_WAITS = 8;
/** More bytes than this waiting for the emulator means a flood that is not a reply: the reader gives up. */
const MAX_PENDING_BYTES = 256 * 1024;
/** After its input closes the launch ends itself within 2 s; after this long the group is killed. */
const KILL_MS = 3000;

class AttachScreen {
  /** `launch` from streamLaunch; `Terminal` of @xterm/headless; `onReply(text | null, held)` (`held`: the text stops before a table still being drawn); `onStatus(count)` with the status line's token counter while one shows; `onPanel(panel)` with what plugin-panel.js reads, when the screen can tell; `onEnd()` once, when the process ends on its own or the reader gives up. */
  constructor({ launch, Terminal, cwd, onReply, onStatus, onPanel, onEnd, spawn = cp.spawn, renderMs = RENDER_MS }) {
    this.launch = launch;
    this.Terminal = Terminal;
    this.cwd = cwd;
    this.onReply = onReply;
    this.onStatus = onStatus;
    this.onPanel = onPanel;
    this.readPanel = panelReader();
    this.onEnd = onEnd;
    this.spawn = spawn;
    this.renderMs = renderMs;
    this.pending = 0;
    this.waits = 0;
    this.stopped = false;
  }

  start() {
    const { file, args, env, cols, rows } = this.launch;
    this.term = countAsCli(new this.Terminal({ cols, rows, scrollback: 0, allowProposedApi: true }));
    this.child = this.spawn(file, args, { cwd: this.cwd, env, detached: true, stdio: ['pipe', 'pipe', 'ignore'] });
    this.child.stdout.on('data', (data) => this.onData(data));
    this.child.stdin.on('error', () => {});
    this.child.once('error', () => this.end());
    this.child.once('exit', () => {
      clearTimeout(this.killTimer);
      this.child.exited = true;
      this.end();
    });
  }

  onData(data) {
    if (this.stopped) return;
    this.pending += data.length;
    if (this.pending > MAX_PENDING_BYTES) {
      this.end();
      return;
    }
    this.term.write(data, () => {
      this.pending -= data.length;
      if (!this.timer && !this.stopped) this.timer = setTimeout(() => this.render(), this.renderMs);
    });
  }

  /** True while the screen holds a part of a frame only: a half-drawn table is no table. Another look is then on its way. */
  isMidFrame() {
    if (!this.term.modes.synchronizedOutputMode || this.waits >= MAX_WAITS) {
      this.waits = 0;
      return false;
    }
    this.waits += 1;
    this.timer = setTimeout(() => this.render(), this.renderMs);
    return true;
  }

  render() {
    this.timer = undefined;
    if (this.stopped || this.isMidFrame()) return;
    try {
      const { rows, textWidth } = readScreen(this.term, PANE_ROWS.preview);
      const count = this.onStatus ? parseStatus(rows, this.term.cols) : null;
      if (count !== null) this.onStatus(count);
      const panel = this.onPanel ? this.readPanel(rows, this.term) : undefined;
      if (panel !== undefined) this.onPanel(panel);
      const reply = parseReply(rows, this.term.cols, this.lines, textWidth);
      if (reply) this.lines = reply.lines;
      this.onReply(reply ? reply.text : null, Boolean(reply && reply.held));
    } catch {
      this.end();
    }
  }

  /** The reader ended by itself. */
  end() {
    if (this.stopped) return;
    this.stop();
    if (this.onEnd) this.onEnd();
  }

  /** Close the input (the launch ends itself), kill the group when it does not, free the emulator. */
  stop() {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.timer);
    const { child } = this;
    if (child && child.stdin) child.stdin.end();
    if (child && !child.exited && child.pid) this.killTimer = setTimeout(() => killGroup(child), KILL_MS);
    if (this.term) this.term.dispose();
  }
}

function killGroup(child) {
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    // The group is already gone.
  }
}

module.exports = { AttachScreen, RENDER_MS, MAX_PENDING_BYTES, KILL_MS };
