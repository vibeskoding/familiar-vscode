'use strict';
// The input channel of the Familiar chat panel (no `vscode` import; epic E4). It types into a background session through a terminal
// that runs `claude attach <job id>`, following the rules of spikes/io/REPORT.md section 5 (2026-12-22):
//   1 wait at least 1 s after the terminal exists, confirm the message in the transcript within 1.5 s, else Ctrl+U and send once more;
//   2 one write per message: bracketed paste, sanitised text, end of paste, CR;
//   3 Stop is Esc, never Ctrl+C; confirm it, and send Esc once more after 1 s;
//   4 Ctrl+U before a paste when the last prompt has no reply and no interrupt marker (a restored draft would be glued to the text);
//   5 never `/exit`, `/quit`, Left, Ctrl+Z, Ctrl+D or Ctrl+C: they have no frame (input-frames.js); commands come from the session's list;
//   6 the transcript is found again by session id on every read (`/clear` and `/cd` change it);
//   7 a TUI dialog (`waitingFor: "dialog open"`) is answered with Enter only for /add-dir outside the folder (option 1, "for this
//     session", never option 2), otherwise the terminal is revealed for that step (DV-3) and hidden again after.
// Recommendation R1: the terminal is attached per burst and disposed when the session has been idle for IDLE_MS, so a terminal that
// someone detached can never turn into agent view and start a new session on the next paste.
// Every dependency is injected: `openTerminal`, `probe`, `agentRow`, `checkText`; every timer is disposed in `dispose`.
const frames = require('./input-frames');
const logic = require('./composer-logic');
const ids = require('./ids');
const probes = require('./input-probe');
const { DeliveryTracker, STATES } = require('./input-delivery');

const SETTLE_MS = 1000;
const CONFIRM_MS = 1500;
const POLL_MS = 100;
const CLEAR_SETTLE_MS = 50;
const IDLE_MS = 8000;
const DIALOG_WAIT_MS = 3000;
const DIALOG_POLL_MS = 150;
const STEP_POLL_MS = 500;
/** The bound of a terminal step: the user may take this long over a dialog. */
const STEP_MAX_MS = 10 * 60 * 1000;
const STOP_RETRY_MS = 1000;
/** Time between two Shift+Tab presses, so the CLI draws each one. */
const MODE_PRESS_GAP_MS = 250;
const TRACK_POLL_MS = 1000;

const isDialog = (row) => Boolean(row) && /dialog/i.test(String(row.waitingFor || ''));
const refused = (reason) => ({ status: 'refused', reason });

class InputChannel {
  /**
   * `openTerminal({ jobId, cwd })` resolves a terminal `{ write(bytes), show(), hide(), dispose(), isClosed() }` running `claude attach`;
   * `probe(sessionId)` resolves the records of the session's transcript tail (found again by id each time); `agentRow(sessionId)`
   * resolves `{ jobId, cwd, state, waitingFor }` from a fresh `claude agents --json`, or undefined when no live job exists;
   * `checkText(sessionId, text)` resolves `{ ok, name?, cls? }` (input-commands.check against the session's own list);
   * `onDelivery(sessionId, clientId, state)` and `onStep(sessionId, 'shown' | 'returned')` report to the panel.
   * `sleep(ms)`, `now()` and `timers` are test seams.
   */
  constructor({ openTerminal, probe, agentRow, checkText = async () => ({ ok: true }), onDelivery = () => {}, onStep = () => {}, now = Date.now,
    sleep, timers = { set: setTimeout, clear: clearTimeout } }) {
    this.deps = { openTerminal, probe, agentRow, checkText, onDelivery, onStep };
    this.now = now;
    this.timers = timers;
    this.sleeping = new Set();
    this.disposed = false;
    this.sleep = sleep || ((ms) => this.realSleep(ms));
    this.sessions = new Map();
    this.chains = new Map();
    this.opening = new Map();
    this.idle = new Map();
    this.delivery = new DeliveryTracker((clientId, state) => this.report(clientId, state), { now });
  }

  report(clientId, state) {
    const item = this.delivery.get(clientId);
    if (item) this.deps.onDelivery(item.sessionId, clientId, state);
  }

  /** A sleep that `dispose` ends early (resolving false), so no timer outlives the channel. */
  realSleep(ms) {
    return new Promise((resolve) => {
      const entry = { resolve, handle: undefined };
      entry.handle = this.timers.set(() => {
        this.sleeping.delete(entry);
        resolve(true);
      }, ms);
      this.sleeping.add(entry);
    });
  }

  /** Poll `fn` every `pollMs` until it returns something truthy or `maxMs` passes; resolves that value or undefined. */
  async until(fn, maxMs, pollMs) {
    const end = this.now() + maxMs;
    for (;;) {
      const value = await fn();
      if (value) return value;
      if (this.disposed || this.now() >= end) return undefined;
      await this.sleep(pollMs);
    }
  }

  /** Run `task` after the earlier ones of the same session: writes of one session never interleave. */
  serial(sessionId, task) {
    const previous = this.chains.get(sessionId) || Promise.resolve();
    const next = previous.catch(() => undefined).then(task);
    this.chains.set(sessionId, next);
    next.catch(() => undefined).finally(() => {
      if (this.chains.get(sessionId) === next) this.chains.delete(sessionId);
    });
    return next;
  }

  // ---------- the terminal ----------

  /** The attached terminal of the session (created once, settled for SETTLE_MS), or `{ error }`. A closed one is replaced. */
  async ensure(sessionId) {
    if (this.disposed) return { error: 'disposed' };
    const row = await this.deps.agentRow(sessionId);
    if (!row || !row.jobId) return { error: 'noLive' };
    let entry = this.sessions.get(sessionId);
    if (entry && (entry.jobId !== row.jobId || entry.terminal.isClosed())) {
      this.drop(sessionId);
      entry = undefined;
    }
    if (!entry) entry = await this.attach(sessionId, row);
    const wait = entry.readyAt - this.now();
    if (wait > 0) await this.sleep(wait);
    if (this.disposed) return { error: 'disposed' };
    return { entry, row };
  }

  attach(sessionId, row) {
    let opening = this.opening.get(sessionId);
    if (!opening) {
      opening = Promise.resolve(this.deps.openTerminal({ jobId: row.jobId, cwd: row.cwd })).then((terminal) => {
        const entry = { terminal, jobId: row.jobId, readyAt: this.now() + SETTLE_MS };
        this.sessions.set(sessionId, entry);
        return entry;
      }).finally(() => this.opening.delete(sessionId));
      this.opening.set(sessionId, opening);
    }
    return opening;
  }

  /** Write `bytes`, which must be a frame of input-frames.js; anything else is a programming error and is never written. */
  write(entry, bytes) {
    if (!frames.isKnownFrame(bytes)) throw new Error('refusing to write bytes that are not a known frame');
    entry.terminal.write(bytes);
  }

  drop(sessionId) {
    const entry = this.sessions.get(sessionId);
    this.sessions.delete(sessionId);
    this.cancelIdle(sessionId);
    if (entry) entry.terminal.dispose();
  }

  cancelIdle(sessionId) {
    const handle = this.idle.get(sessionId);
    if (handle !== undefined) this.timers.clear(handle);
    this.idle.delete(sessionId);
  }

  /** R1: dispose the terminal once the session has been idle for IDLE_MS; while the agent works or a task runs the timer is set again. */
  touch(sessionId) {
    this.cancelIdle(sessionId);
    const entry = this.sessions.get(sessionId);
    if (this.disposed || !entry || entry.pinned) return;
    this.idle.set(sessionId, this.timers.set(() => {
      this.idle.delete(sessionId);
      this.release(sessionId).catch(() => undefined);
    }, IDLE_MS));
  }

  async release(sessionId) {
    if (this.chains.has(sessionId) || this.opening.has(sessionId)) return this.touch(sessionId);
    const row = await this.deps.agentRow(sessionId).catch(() => undefined);
    if (row && (row.state === 'working' || isDialog(row))) return this.touch(sessionId);
    return this.drop(sessionId);
  }

  // ---------- sending ----------

  /** The records of the session's transcript tail; a read that fails reads as no records. */
  async records(sessionId) {
    try {
      return (await this.deps.probe(sessionId)) || [];
    } catch {
      return [];
    }
  }

  /** True when a message written at `sentAt` shows in the transcript (a prompt, a command record or the CLI's queue entry). */
  async arrived(sessionId, sentAt) {
    return probes.inputsSince(await this.records(sessionId), sentAt) > 0;
  }

  /**
   * Send `text` to the session. Resolves `{ status }`: `sent`, `queued` (the agent was working: written once, never repeated),
   * `failed` (not confirmed after one more try; the delivery is Not sent), `noLive`, or `refused` with a `reason` (`empty`, `tooLong`,
   * `blocked`, `unknown`, `unavailable`). `clientId` names the bubble in the panel; `answer: 'enter'` answers a dialog the command
   * opens with Enter. A command that opens a dialog and is not answered reveals the terminal for that step.
   */
  async send(sessionId, text, { clientId, answer, retry = false } = {}) {
    const frame = frames.pasteFrame(text);
    if (!frame) return refused(logic.sanitize(text).trim() ? 'tooLong' : 'empty');
    const verdict = await this.deps.checkText(sessionId, text);
    if (!verdict.ok) return refused(verdict.reason || 'unknown');
    const dialog = verdict.cls === 'dialog' || verdict.name === 'add-dir';
    return this.serial(sessionId, async () => {
      const got = await this.ensure(sessionId);
      if (got.error) return { status: got.error === 'noLive' ? 'noLive' : 'failed' };
      try {
        const result = await this.deliver(sessionId, got, { frame, text, clientId, retry });
        if (dialog && result.status !== 'failed' && result.status !== 'queued') result.step = await this.step(sessionId, got.entry, answer);
        return result;
      } finally {
        this.touch(sessionId);
      }
    });
  }

  async deliver(sessionId, { entry, row }, { frame, text, clientId, retry }) {
    const queued = row.state === 'working';
    if (clientId && !(retry && this.delivery.get(clientId))) this.delivery.start(clientId, { text, queued, sessionId });
    if (probes.draftMayRemain(await this.records(sessionId))) {
      this.write(entry, frames.KEYS.clearLine);
      await this.sleep(CLEAR_SETTLE_MS);
    }
    let sentAt = this.now();
    this.write(entry, frame);
    if (queued) return { status: 'queued' };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (await this.until(() => this.arrived(sessionId, sentAt), CONFIRM_MS, POLL_MS)) {
        if (clientId) this.delivery.seen(clientId);
        return { status: 'sent' };
      }
      if (attempt === 0) {
        this.write(entry, frames.KEYS.clearLine);
        await this.sleep(CLEAR_SETTLE_MS);
        sentAt = this.now();
        this.write(entry, frame);
      }
    }
    if (clientId) this.delivery.failed(clientId);
    return { status: 'failed' };
  }

  /** Retry a message that is Not sent: if it showed up after all it becomes Sent and nothing is written. Resolves `{ status }`. */
  async retry(clientId) {
    const item = this.delivery.get(clientId);
    if (!item) return { status: 'unknown' };
    await this.reconcile(item.sessionId);
    if (!this.delivery.get(clientId)) return { status: 'sent' };
    const text = this.delivery.retry(clientId);
    if (text === undefined) return { status: 'unknown' };
    return this.send(item.sessionId, text, { clientId, retry: true });
  }

  /**
   * Match what the session's transcript shows against the messages still waiting (Sending, Queued, Not sent): the n oldest become Sent
   * when n real prompts arrived since the oldest one was written. O(records + waiting).
   */
  async reconcile(sessionId) {
    const waiting = this.delivery.pending().filter((p) => this.delivery.get(p.clientId).sessionId === sessionId);
    if (!waiting.length) return;
    const since = Math.min(...waiting.map((w) => w.sentAt));
    const records = await this.records(sessionId);
    const shown = records.filter((r) => probes.inputKind(r) === 'prompt' && Date.parse(r.timestamp) >= since).length;
    waiting.sort((a, b) => a.sentAt - b.sentAt).slice(0, shown).forEach((w) => this.delivery.seen(w.clientId));
  }

  /** Apply the Sending timeout and look for queued messages that have been taken up; the panel calls this about once a second while any wait. */
  async poll() {
    this.delivery.tick();
    const sessions = new Set(this.delivery.pending().map((p) => this.delivery.get(p.clientId).sessionId));
    for (const sessionId of sessions) await this.reconcile(sessionId);
  }

  /** True while any message waits to show in the transcript (the panel keeps its poll timer only then). */
  get tracking() {
    return this.delivery.pending().length > 0;
  }

  // ---------- stopping and modes ----------

  /** Stop the turn: Esc, confirmed by an interrupt record or by the agent leaving `working`; Esc once more after 1 s. Resolves `stopped`, `unconfirmed` or `noLive`. */
  async stop(sessionId) {
    const got = await this.ensure(sessionId);
    if (got.error) return got.error === 'noLive' ? 'noLive' : 'unconfirmed';
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const at = this.now();
        this.write(got.entry, frames.KEYS.escape);
        const done = await this.until(async () => {
          const row = await this.deps.agentRow(sessionId);
          return probes.interruptedSince(await this.records(sessionId), at) || (row && row.state !== 'working');
        }, STOP_RETRY_MS, POLL_MS);
        if (done) return 'stopped';
      }
      return 'unconfirmed';
    } finally {
      this.touch(sessionId);
    }
  }

  /**
   * Ask the CLI for permission mode `target`, one of `modes` (the CLI's order): Shift+Tab once per step from the mode the transcript last
   * showed. **The result is not confirmed**: observed 2026-12-22, the transcript gets a new mode only with the next prompt, not when the key
   * is pressed, and the CLI's own order of modes is not documented, so the steps follow the order given. The caller says so and the footer
   * shows the real mode once the next message is written. Resolves `{ status: 'sent', steps }`, `noLive` or `refused`.
   */
  async setMode(sessionId, target, modes) {
    if (!Array.isArray(modes) || !modes.includes(target)) return refused('mode');
    const got = await this.ensure(sessionId);
    if (got.error) return { status: got.error === 'noLive' ? 'noLive' : 'failed' };
    try {
      const from = modes.indexOf(probes.sessionInfo(await this.records(sessionId)).mode);
      const steps = from < 0 ? 1 : (modes.indexOf(target) - from + modes.length) % modes.length;
      for (let press = 0; press < steps; press += 1) {
        if (press) await this.sleep(MODE_PRESS_GAP_MS);
        this.write(got.entry, frames.KEYS.cycleMode);
      }
      return { status: 'sent', steps };
    } finally {
      this.touch(sessionId);
    }
  }

  /** Show the session's terminal because the user asked for it (Open in terminal): it is kept until the user closes it, never disposed as idle. Resolves `shown`, `noLive` or `failed`. */
  async reveal(sessionId) {
    const got = await this.ensure(sessionId);
    if (got.error) return got.error === 'noLive' ? 'noLive' : 'failed';
    got.entry.pinned = true;
    this.cancelIdle(sessionId);
    got.entry.terminal.show();
    return 'shown';
  }

  // ---------- dialogs and folders ----------

  /** After a command that may open a dialog: nothing within DIALOG_WAIT_MS is `none`; Enter is `answered`; anything else is the terminal step (`terminal`). */
  async step(sessionId, entry, answer) {
    const open = await this.until(async () => isDialog(await this.deps.agentRow(sessionId)), DIALOG_WAIT_MS, DIALOG_POLL_MS);
    if (!open) return 'none';
    if (answer === 'enter') {
      this.write(entry, frames.KEYS.enter);
      const gone = await this.until(async () => !isDialog(await this.deps.agentRow(sessionId)), DIALOG_WAIT_MS, DIALOG_POLL_MS);
      if (gone) return 'answered';
    }
    return this.terminalStep(sessionId, entry);
  }

  /** DV-3: show the session's terminal until its dialog is closed (at most STEP_MAX_MS), then hide it again. */
  async terminalStep(sessionId, entry) {
    entry.terminal.show();
    this.deps.onStep(sessionId, 'shown');
    try {
      await this.until(async () => !isDialog(await this.deps.agentRow(sessionId)), STEP_MAX_MS, STEP_POLL_MS);
    } finally {
      entry.terminal.hide();
      this.deps.onStep(sessionId, 'returned');
    }
    return 'terminal';
  }

  /**
   * `/add-dir <folder>` through the same channel as typed messages (FC-ADD-02). Inside the session's folder the CLI asks nothing; outside
   * it the trust dialog is answered with Enter, option 1 "Yes, for this session" (never option 2, which remembers the folder).
   * Resolves `{ status }` as `send` does, `refused` for a path that is not a plain absolute path.
   */
  async addDir(sessionId, folder) {
    if (!ids.isAbsolutePath(folder) || /[\u0000-\u001f\u007f-\u009f]/.test(folder)) return refused('path');
    const row = await this.deps.agentRow(sessionId);
    if (!row || !row.jobId) return { status: 'noLive' };
    const outside = !ids.isInside(folder, row.cwd);
    return this.send(sessionId, `/add-dir ${folder}`, { answer: outside ? 'enter' : undefined });
  }

  // ---------- teardown ----------

  /** End every sleep, idle timer and terminal. Terminals are disposed; the background sessions keep running. */
  dispose() {
    this.disposed = true;
    for (const entry of this.sleeping) {
      this.timers.clear(entry.handle);
      entry.resolve(false);
    }
    this.sleeping.clear();
    for (const sessionId of [...this.sessions.keys()]) this.drop(sessionId);
    for (const handle of this.idle.values()) this.timers.clear(handle);
    this.idle.clear();
  }
}

module.exports = {
  InputChannel, STATES, SETTLE_MS, CONFIRM_MS, IDLE_MS, DIALOG_WAIT_MS, STEP_MAX_MS, STOP_RETRY_MS, TRACK_POLL_MS, isDialog,
};
