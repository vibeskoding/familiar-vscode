'use strict';
// `claude attach <id>` of the fake CLI: a stand-in for the terminal screen of a background session that needs no pty (it also runs under
// one: raw mode is set when stdin is a TTY). It reads the bytes the panel writes, records them, and does what the real CLI does to the
// session's transcript, so the panel's own delivery check ("the message shows in the transcript") passes for the right reasons.
//
// Records (one JSON line each, appended to <FAKE_CLAUDE_STATE>.attach.jsonl; every one also has `pid`, the attach process that wrote it,
// so a test follows one attach from its start to its end among the others: a screen reader's, or one of an earlier test that ends late):
//   { at, job, kind: 'bytes', text }   every chunk read from stdin, exactly as received (ESC written as \u001b)
//   { at, job, kind: 'attach' }        the process started (tty: whether stdin is a TTY)
//   { at, job, kind: 'frame', frame, text? }   one parsed unit: paste (text), enter, escape, clearLine, cycleMode, pluginPanel, click (col, row), other
// Effects on the transcript of the session (a user record with uuid, parentUuid and timestamp, like the CLI writes):
//   paste "!cmd"   <bash-input> cmd</bash-input> (one space before the command, FC-SHL-12), then <bash-stdout>..</bash-stdout><bash-stderr>..</bash-stderr>
//   paste "/cmd"   <command-name>/cmd</command-name><command-args>..</command-args>
//   paste text     a user record when the session is idle; a `queue-operation` record when its state is `working`; a reply of
//                  `reply` (the session's row in the state file) after `replyMs` ms, when the row has one
//   escape         the record "[Request interrupted by user]"; a `working` session turns `done`
//   paste "/cmd"   a command with a screen (no argument): `waitingFor: dialog open` and no record; Esc closes it. Behind a running turn the
//                  CLI holds it with a `queue-operation` record (as for any command it queues, CLI 2.1.357) and opens the screen when the turn ends
//   enter          answers an open dialog (`waitingFor` names a dialog): the row goes back to `working`
// Screen (only for a row with `mode`; a row without one shows no input box and no status line): the input box and the status line of the mode,
// with the tree of `agentTree` running agents below and the rows of `band` (what plugins draw above the box) over it, drawn when the attach starts. cycleMode turns the row's `mode` on as Shift+Tab does.
// With `bandHidden` the CLI's own row stands in the place of the band; pluginPanel (Ctrl+X Ctrl+A) turns it on and off, and a click on a drawn button `[ label ]` of the band makes it `[ pressed ]`.
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ESC = '\u001b';
const CR = '\r';
/** Commands with a screen in the real CLI (2.1.348, observed 2026-12-23); this file is copied into the fake machine, so the list is here. */
const SCREENS = ['mcp', 'plugin', 'hooks', 'memory', 'permissions', 'sandbox', 'usage', 'status', 'rewind', 'help', 'fast', 'config', 'model', 'effort'];
const SCREEN_POLL_MS = 100;
const PASTE_START = `${ESC}[200~`;
const PASTE_END = `${ESC}[201~`;
const CYCLE_MODE = `${ESC}[Z`;
const CLEAR_LINE = '\u0015';
const PLUGIN_PANEL = '\u0018\u0001';
const CLICK_START = `${ESC}[<`;
const CLICK = /^\u001b\[<0;(\d+);(\d+)M\u001b\[<0;\1;\2m/;
/** What the CLI draws in its secondary colour where the band was, and how it asks for clicks. */
const BAND_HIDDEN = '\u001b[38;2;168;168;168m\u25b8 plugin panel hidden \u00b7 ctrl+x ctrl+a or click to show\u001b[39m';
const MOUSE_ON = '\u001b[?1003h\u001b[?1006h';
const INTERRUPT = '[Request interrupted by user]';
const DEFAULT_REPLY_MS = 200;
/** The verb of fake-claude.js that runs one piece of a session's work in a process of its own (Windows, see `FakeAttach.work`). */
const WORK_VERB = 'fake-session-work';
const VERSION = '2.1.353';
/** The CLI's cycle and the status line of each mode (src/core/mode-screen.js; this file is copied into the fake machine, so they are here). */
const STATUS_LINES = Object.freeze({
  default: '\u23f8 manual mode on', acceptEdits: '\u23f5\u23f5 accept edits on', plan: '\u23f8 plan mode on',
  bypassPermissions: '\u23f5\u23f5 bypass permissions on', auto: '\u23f5\u23f5 auto mode on',
});
const CYCLE = Object.freeze(Object.keys(STATUS_LINES));
const DEFAULT_COLS = 80;

/** Claude Code's folder name for a project: every character outside A-Za-z0-9 becomes `-`. */
const encode = (dir) => dir.replace(/[^A-Za-z0-9]/g, '-');

/** The path of the session's transcript: found again by session id on every write, because `/cd` moves it. */
function transcriptOf(configDir, sessionId, cwd) {
  const projects = path.join(configDir, 'projects');
  const home = path.join(projects, encode(cwd || ''), `${sessionId}.jsonl`);
  if (fs.existsSync(home)) return home;
  for (const dir of fs.readdirSync(projects)) {
    const file = path.join(projects, dir, `${sessionId}.jsonl`);
    if (fs.existsSync(file)) return file;
  }
  return home;
}

/** The uuid of the newest record of `file` that has one (the parent of the next record), or null. O(file). */
function lastUuid(file) {
  if (!fs.existsSync(file)) return null;
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      const { uuid } = JSON.parse(lines[i]);
      if (uuid) return uuid;
    } catch {
      // A cut line.
    }
  }
  return null;
}

class FakeAttach {
  /** `io` is `{ stateFile, configDir, readState(), writeState(state), find(state, key) }`; `jobId` the row to attach to. */
  constructor(io, jobId) {
    this.io = io;
    this.jobId = jobId;
    this.logFile = `${io.stateFile}.attach.jsonl`;
    this.buffer = '';
    this.timers = new Set();
  }

  log(entry) {
    fs.appendFileSync(this.logFile, `${JSON.stringify({ at: new Date().toISOString(), job: this.jobId, pid: process.pid, ...entry })}\n`);
  }

  row() {
    return this.io.find(this.io.readState(), this.jobId);
  }

  /** Change the session's row in the state file (a rename keeps readers from seeing half a file). */
  update(change) {
    const state = this.io.readState();
    const target = this.io.find(state, this.jobId);
    if (target) change(target);
    this.io.writeState(state);
  }

  /** Append one record to the session's transcript. */
  append(type, body) {
    const target = this.row();
    const file = transcriptOf(this.io.configDir, target.sessionId, target.cwd);
    const record = {
      parentUuid: lastUuid(file), isSidechain: false, userType: 'external', cwd: target.cwd, sessionId: target.sessionId, version: VERSION,
      uuid: crypto.randomUUID(), timestamp: new Date().toISOString(), type, ...body,
    };
    fs.appendFileSync(file, `${JSON.stringify(record)}\n`);
  }

  user(content) {
    this.append('user', { message: { role: 'user', content } });
  }

  assistant(text) {
    this.append('assistant', { message: { role: 'assistant', model: 'fake-model', content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 5 } } });
  }

  /** Bytes in; every complete frame is handled. A frame cut by the chunk boundary waits for the rest. */
  feed(chunk) {
    this.log({ kind: 'bytes', text: chunk });
    this.buffer += chunk;
    for (;;) {
      const used = this.take();
      if (!used) return;
    }
  }

  /** Handle the first frame of the buffer; false when it is empty or incomplete. */
  take() {
    const b = this.buffer;
    if (!b) return false;
    if (b.startsWith(PASTE_START)) {
      const end = b.indexOf(PASTE_END);
      if (end < 0 || b.length < end + PASTE_END.length + CR.length) return false;
      const text = b.slice(PASTE_START.length, end);
      this.buffer = b.slice(end + PASTE_END.length);
      const submit = this.buffer.startsWith(CR);
      if (submit) this.buffer = this.buffer.slice(CR.length);
      this.log({ kind: 'frame', frame: 'paste', text, submitted: submit });
      if (submit) this.submit(text);
      return true;
    }
    if (b.startsWith(CYCLE_MODE)) return this.single(CYCLE_MODE, 'cycleMode', () => this.cycleMode());
    if (b.startsWith(CLEAR_LINE)) return this.single(CLEAR_LINE, 'clearLine');
    if (b.startsWith(PLUGIN_PANEL)) return this.single(PLUGIN_PANEL, 'pluginPanel', () => this.update((t) => { t.bandHidden = !t.bandHidden; }));
    if (b.startsWith(CLICK_START)) return this.click(CLICK.exec(b));
    if (b.startsWith(CR)) return this.single(CR, 'enter', () => this.answerDialog());
    if (b.startsWith(ESC) && (b.length === 1 || !b.startsWith(`${ESC}[`))) return this.single(ESC, 'escape', () => this.interrupt());
    if (b.startsWith(`${ESC}[`) && b.length < PASTE_START.length) return false;
    return this.single(b[0], 'other');
  }

  /** A press and release on one cell; false while the chunk does not hold both. */
  click(found) {
    if (!found) return false;
    const [bytes, col, row] = [found[0], Number(found[1]), Number(found[2])];
    this.buffer = this.buffer.slice(bytes.length);
    this.log({ kind: 'frame', frame: 'click', col, row });
    this.update((t) => {
      const line = (!t.bandHidden && t.band && t.band[row - 1]) || '';
      const button = [...line.matchAll(/\[ [^\]]+ \]/g)].find((m) => col > m.index && col <= m.index + m[0].length);
      if (button) t.band[row - 1] = line.replace(button[0], '[ pressed ]');
    });
    return true;
  }

  single(bytes, frame, effect) {
    this.buffer = this.buffer.slice(bytes.length);
    this.log({ kind: 'frame', frame });
    if (effect) effect();
    return true;
  }

  /** The screen of a row with `mode`, as the CLI lays it out. */
  draw() {
    const { mode, agentTree = 0, band, bandHidden } = this.row() || {};
    if (!STATUS_LINES[mode]) return;
    const cols = process.stdout.columns || DEFAULT_COLS;
    const rule = '\u2500'.repeat(cols);
    // The CLI keeps five cells at the right end of the band's first row for its mark.
    const shown = band ? [`${band[0].padEnd(cols - 3)}[-]`, ...band.slice(1)] : [];
    const drawn = band && bandHidden ? [BAND_HIDDEN] : shown;
    const tree = agentTree ? ['', '\u25cf main', ...Array.from({ length: agentTree }, (_, i) => `\u25ef general-purpose  Task ${i + 1}`)] : [];
    process.stdout.write(`${MOUSE_ON}\u001b[2J\u001b[H${[...drawn, rule, '\u276f ', rule, `  ${STATUS_LINES[mode]} (shift+tab to cycle)`, ...tree].join('\r\n')}\r\n`);
  }

  cycleMode() {
    if (!STATUS_LINES[(this.row() || {}).mode]) return;
    this.update((t) => { t.mode = CYCLE[(CYCLE.indexOf(t.mode) + 1) % CYCLE.length]; });
  }

  submit(text) {
    const trimmed = text.trim();
    if (trimmed.startsWith('!')) return this.shell(trimmed.slice(1).trim());
    if (trimmed.startsWith('/')) {
      const [name, ...rest] = trimmed.slice(1).split(/\s+/);
      // A row with `compactMs` compacts as the CLI does: nothing for a while, then the boundary, the summary and the command's own record.
      if (name === 'compact' && this.row().compactMs) {
        this.update((t) => { t.state = 'working'; t.status = 'busy'; });
        return this.work(Number(this.row().compactMs), 'compacted');
      }
      // As the CLI: a command with a screen writes NO record while the screen is open, and behind a running turn it waits for the turn to end.
      if (!rest.length && SCREENS.includes(name)) return this.openScreen(trimmed);
      return this.user(`<command-name>/${name}</command-name><command-args>${rest.join(' ')}</command-args>`);
    }
    const target = this.row();
    if (target.state === 'working') return this.append('queue-operation', { operation: 'enqueue', content: text });
    this.user(text);
    if (typeof target.reply === 'string') this.work(Number(target.replyMs) || DEFAULT_REPLY_MS, 'assistant', target.reply);
    return undefined;
  }

  /** The screen of a command: the row says `dialog open` until Esc closes it; while a turn runs it opens when the turn has ended. */
  openScreen(command) {
    const open = () => this.update((t) => { t.state = 'blocked'; t.status = 'waiting'; t.waitingFor = 'dialog open'; });
    if (this.row().state !== 'working') return open();
    this.append('queue-operation', { operation: 'enqueue', content: command });
    const wait = () => (this.row().state === 'working' ? this.later(SCREEN_POLL_MS, wait) : open());
    return this.later(SCREEN_POLL_MS, wait);
  }

  /** A manual compaction as the CLI records it (docs/chat-panel/spikes/compaction.md). */
  compacted() {
    this.append('system', { subtype: 'compact_boundary', level: 'info', content: 'Conversation compacted', compactMetadata: { trigger: 'manual', preTokens: 190000, postTokens: 12000, durationMs: 900 } });
    this.append('user', { isCompactSummary: true, isVisibleInTranscriptOnly: true, message: { role: 'user', content: 'Summary of the earlier conversation.' } });
    this.user('<command-name>/compact</command-name><command-args></command-args>');
    this.update((t) => { t.state = 'done'; t.status = 'idle'; });
  }

  /** `!cmd`: the CLI runs the command at once and records the input, then the output (`shell: { stdout, stderr }` on the row overrides the default). */
  shell(command) {
    const out = this.row().shell || {};
    this.user(`<bash-input> ${command}</bash-input>`);
    this.user(`<bash-stdout>${out.stdout === undefined ? `fake shell ran: ${command}` : out.stdout}</bash-stdout><bash-stderr>${out.stderr || ''}</bash-stderr>`);
  }

  interrupt() {
    if (/dialog/i.test(String(this.row().waitingFor || ''))) {
      return this.update((t) => { t.state = 'done'; t.status = 'idle'; delete t.waitingFor; });
    }
    this.user(INTERRUPT);
    this.update((t) => {
      if (t.state === 'working') t.state = 'done';
    });
  }

  answerDialog() {
    const waiting = String((this.row() || {}).waitingFor || '');
    if (!/dialog/i.test(waiting)) return;
    this.update((t) => {
      t.state = 'working';
      delete t.waitingFor;
      t.answered = (t.answered || 0) + 1;
    });
  }

  /**
   * Work of the SESSION, not of this screen: it goes on when the attach ends, as the CLI's background job does. On Windows Familiar ends the
   * attach as soon as the message was taken (no size to keep in step), so the work runs in a detached process there; elsewhere the attach
   * stays while a turn runs and does it itself.
   */
  work(ms, method, ...args) {
    if (process.platform !== 'win32') return this.later(ms, () => this[method](...args));
    const script = path.join(__dirname, 'fake-claude.js');
    spawn(process.execPath, [script, WORK_VERB, this.jobId, String(ms), method, JSON.stringify(args)], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    return undefined;
  }

  later(ms, fn) {
    const handle = setTimeout(() => {
      this.timers.delete(handle);
      fn();
    }, ms);
    this.timers.add(handle);
  }

  /** Runs until stdin ends or the process is told to stop; resolves then. */
  run(stdin = process.stdin) {
    return new Promise((resolve) => {
      this.log({ kind: 'attach', tty: Boolean(stdin.isTTY) });
      if (stdin.isTTY) stdin.setRawMode(true);
      this.draw();
      stdin.setEncoding('utf8');
      stdin.on('data', (chunk) => this.feed(chunk));
      const done = () => {
        for (const handle of this.timers) clearTimeout(handle);
        this.log({ kind: 'detach' });
        resolve();
      };
      stdin.on('end', done);
      process.once('SIGTERM', done);
      process.once('SIGHUP', done);
    });
  }
}

module.exports = { FakeAttach, WORK_VERB, ESC, CR, PASTE_START, PASTE_END, CYCLE_MODE, CLEAR_LINE, INTERRUPT, encode };
