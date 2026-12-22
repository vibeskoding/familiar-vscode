'use strict';
// The input channel of the Familiar chat panel (no `vscode` import; epic E4). It types into a background session through a terminal
// that runs `claude attach <job id>`, following the rules of spikes/io/REPORT.md section 5 (2026-12-22):
//   1 wait at least 1 s after the terminal exists, confirm the message in the transcript within 1.5 s, else Ctrl+U and send once more;
//   2 one write per message: bracketed paste, sanitised text, end of paste, CR;
//   3 Stop is Esc, never Ctrl+C; confirm it, and send Esc once more after 1 s;
//   4 Ctrl+U before a paste when the last prompt has no reply and no interrupt marker (a restored draft would be glued to the text);
//   5 never raw keys outside the frames (Left, Ctrl+Z, Ctrl+D, Ctrl+C: input-frames.js); /exit and /quit close the panel's tab instead of being typed; every other
//     command is sent as typed (owner rule 2026-12-22: no artificial limits);
//   6 the transcript is found again by session id on every read (`/clear` and `/cd` change it);
//   7 a TUI dialog (`waitingFor: "dialog open"`) is answered with Enter only for /add-dir outside the folder (option 1, "for this
//     session", never option 2), otherwise the terminal is revealed for that step (DV-3) and hidden again after.
// Attach lifetime (owner rule 2026-12-22: Familiar never changes another client's layout): a shared session lays out at the smallest size
// among its attached clients, so the terminal exists only while an operation of the session is in flight (a send, a stop, a mode press)
// and is disposed as soon as the last one has finished and the CLI has taken its bytes. Operations that arrive while it is attached join it
// (one burst, one attach; the per-session chain keeps their order). Only a terminal the user asked to see (Open in terminal, rewind, a
// dialog left open) is kept. A terminal that someone detached can never turn into agent view and start a new session on the next paste.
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
const DIALOG_WAIT_MS = 3000;
const DIALOG_POLL_MS = 150;
const STEP_POLL_MS = 500;
/** The bound of a terminal step: the user may take this long over a dialog. */
const STEP_MAX_MS = 10 * 60 * 1000;
const STOP_RETRY_MS = 1000;
const TRACK_POLL_MS = 1000;

const isDialog = (row) => Boolean(row) && /dialog/i.test(String(row.waitingFor || ''));
/** A session that waits for the user (permission, question, plan, sandbox, dialog): nothing is typed into it, because Enter would answer. */
// A session waits for an ANSWER only when the CLI names what it waits for (`waitingFor`: a permission prompt, a question, a
// dialog) or reports `status: "waiting"`. `state: "blocked"` with `status: "idle"` and no `waitingFor` is the normal idle
// session waiting for its next message (seen on CLI 2.1.348): typing into it is the whole point, so it is not "waiting".
const isWaiting = (row) => Boolean(row) && (Boolean(row.waitingFor) || (Boolean(row.row) && row.row.status === 'waiting'));
/** A key press that cannot be confirmed from outside gets this long to reach the CLI before its terminal is disposed (a paste takes 150 to 200 ms: spikes/io/REPORT.md). */
const FLUSH_MS = 250;
/** Ctrl+U is sent only for a prompt at least this old: a normal turn or a quick second send never gets it. */
const DRAFT_MIN_AGE_MS = 2000;
/** Polls inside a step or a stop may use a listing this old. */
const POLL_AGE_MS = 300;
const STEP_BACKOFF_MS = 2000;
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
    this.holds = new Map();
    this.rewinding = new Set();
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

  /**
   * The attached terminal of the session (created once, settled for SETTLE_MS), or `{ error }`. A closed one is replaced. With
   * `refuseWaiting`, a session that waits for the user is refused (`error: 'waiting'`) before anything is attached.
   */
  async ensure(sessionId, { refuseWaiting = false } = {}) {
    try {
      return await this.ensureTerminal(sessionId, refuseWaiting);
    } catch {
      return { error: 'failed' };
    }
  }

  async ensureTerminal(sessionId, refuseWaiting) {
    if (this.disposed) return { error: 'disposed' };
    const row = await this.deps.agentRow(sessionId);
    if (!row || !row.jobId) return { error: 'noLive' };
    if (refuseWaiting && isWaiting(row)) return { error: 'waiting' };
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
        if (this.disposed) {
          terminal.dispose();
          throw new Error('the channel was disposed while the terminal opened');
        }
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
    if (entry) entry.terminal.dispose();
  }

  /**
   * Run `task` while the session's terminal may be needed. The hold is taken at once, before the task waits for its turn in the chain, so
   * an operation that arrives while another is attached joins that attach; when the last hold ends the terminal is disposed (a pinned
   * one stays). O(1).
   */
  async using(sessionId, task) {
    this.holds.set(sessionId, (this.holds.get(sessionId) || 0) + 1);
    try {
      return await task();
    } finally {
      this.unhold(sessionId);
    }
  }

  unhold(sessionId) {
    const left = (this.holds.get(sessionId) || 1) - 1;
    if (left > 0) {
      this.holds.set(sessionId, left);
      return;
    }
    this.holds.delete(sessionId);
    const entry = this.sessions.get(sessionId);
    if (entry && !entry.pinned) this.drop(sessionId);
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
   * `failed` (not confirmed after one more try; the delivery is Not sent), `noLive`, or `detach` (/exit, /quit: nothing is written), or `refused` with a `reason` (`empty`, `waiting`).
   * `clientId` names the bubble in the panel; `answer: 'enter'` answers a dialog the command opens with Enter. A command that opens a dialog and is not answered reveals the terminal for that step.
   */
  async send(sessionId, rawText, { clientId, answer, retry = false } = {}) {
    // The gate and the frame look at the same string: sanitised and trimmed, so a leading space or control cannot hide a command.
    const text = logic.sanitize(rawText).trim();
    const parts = frames.pasteParts(text);
    if (!parts) return refused('empty');
    const verdict = await this.deps.checkText(sessionId, text);
    // /exit and /quit mean "leave": the panel closes its tab and the session keeps running. They are never typed (typed, they would detach the hidden terminal).
    if (verdict.cls === 'detach') return { status: 'detach' };
    // A command with an argument (/model sonnet) runs without a dialog; /add-dir may open the trust dialog.
    const dialog = (verdict.cls === 'dialog' && !/\s/.test(text)) || verdict.name === 'add-dir';
    return this.using(sessionId, () => this.serial(sessionId, async () => {
      const got = await this.ensure(sessionId, { refuseWaiting: true });
      if (got.error === 'waiting') return refused('waiting');
      if (got.error) return { status: got.error === 'noLive' ? 'noLive' : 'failed' };
      // The row read before the settle may be old: read it again before anything is written.
      const fresh = await this.deps.agentRow(sessionId, { maxAgeMs: 0 });
      if (isWaiting(fresh) || isWaiting(got.row)) return refused('waiting');
      got.row = fresh || got.row;
      const result = await this.deliver(sessionId, got, { parts, text, clientId, retry });
      if (dialog && result.status !== 'failed' && result.status !== 'queued') result.step = await this.step(sessionId, got.entry, answer);
      return result;
    }));
  }

  async deliver(sessionId, { entry, row }, { parts, text, clientId, retry }) {
    const queued = row.state === 'working';
    if (clientId && !(retry && this.delivery.get(clientId))) this.delivery.start(clientId, { text, queued, sessionId });
    if (!queued && probes.draftMayRemain(await this.records(sessionId), { nowMs: this.now(), minAgeMs: DRAFT_MIN_AGE_MS })) {
      this.write(entry, frames.KEYS.clearLine);
      await this.sleep(CLEAR_SETTLE_MS);
    }
    let sentAt = this.now();
    for (const part of parts) this.write(entry, part);
    if (queued) {
      // Written once, never repeated; the terminal is kept until the CLI has taken it (or CONFIRM_MS passes), then disposed by the caller.
      await this.until(() => this.arrived(sessionId, sentAt), CONFIRM_MS, POLL_MS);
      return { status: 'queued' };
    }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (await this.until(() => this.arrived(sessionId, sentAt), CONFIRM_MS, POLL_MS)) {
        if (clientId) this.delivery.seen(clientId);
        return { status: 'sent' };
      }
      if (attempt === 0) {
        // Before a second write: look again. A message that arrived late, a turn that started, or a prompt that now waits is not written twice.
        const row = await this.deps.agentRow(sessionId, { maxAgeMs: 0 });
        if (isWaiting(row)) break;
        if ((row && row.state === 'working') || await this.arrived(sessionId, sentAt)) {
          if (clientId) this.delivery.seen(clientId);
          return { status: 'sent' };
        }
        this.write(entry, frames.KEYS.clearLine);
        await this.sleep(CLEAR_SETTLE_MS);
        sentAt = this.now();
        for (const part of parts) this.write(entry, part);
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
  stop(sessionId) {
    return this.using(sessionId, () => this.stopHeld(sessionId));
  }

  async stopHeld(sessionId) {
    const got = await this.ensure(sessionId);
    if (got.error) return got.error === 'noLive' ? 'noLive' : 'unconfirmed';
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt) {
        // A second Esc on an idle empty prompt may open the rewind dialog: only when the turn still runs.
        const row = await this.deps.agentRow(sessionId, { maxAgeMs: 0 });
        if (!row || row.state !== 'working') return 'stopped';
      }
      const at = this.now();
      this.write(got.entry, frames.KEYS.escape);
      const done = await this.until(async () => {
        const row = await this.deps.agentRow(sessionId, { maxAgeMs: POLL_AGE_MS });
        return probes.interruptedSince(await this.records(sessionId), at) || (row && row.state !== 'working');
      }, STOP_RETRY_MS, POLL_MS);
      if (done) return 'stopped';
    }
    return 'unconfirmed';
  }

  /**
   * One Shift+Tab, nothing else. The result cannot be confirmed from outside the screen (observed 2026-12-22: the transcript shows a mode only with
   * the next prompt, `claude agents --json` and `claude logs` show none), so the caller treats the mode as unknown afterwards and never
   * presses again from the same reading. Resolves `sent`, `noLive` or `failed`.
   */
  pressMode(sessionId) {
    return this.using(sessionId, async () => {
      const got = await this.ensure(sessionId, { refuseWaiting: true });
      if (got.error === 'waiting') return 'waiting';
      if (got.error) return got.error === 'noLive' ? 'noLive' : 'failed';
      if (isWaiting(await this.deps.agentRow(sessionId, { maxAgeMs: 0 }))) return 'waiting';
      this.write(got.entry, frames.KEYS.cycleMode);
      await this.sleep(FLUSH_MS);
      return 'sent';
    });
  }

  /** Show the session's terminal because the user asked for it (Open in terminal): it is kept until the user closes it. Resolves `shown`, `noLive` or `failed`. */
  reveal(sessionId) {
    return this.using(sessionId, async () => {
      const got = await this.ensure(sessionId);
      if (got.error) return got.error === 'noLive' ? 'noLive' : 'failed';
      got.entry.pinned = true;
      got.entry.terminal.show();
      return 'shown';
    });
  }

  /**
   * Rewind (DV-3 terminal step): only for an idle session, never while it works or waits (a second Esc then stops the turn or answers a prompt).
   * Writes the rewind frames (Esc twice) and shows the terminal, where the user picks the point. The terminal stays until the user closes it.
   * One rewind per session at a time (a second call while one runs is `busy`, so two pairs never interleave), and the row is read again before
   * the second Esc (a turn that began in the gap is not stopped). UNVERIFIED: that Esc twice opens the rewind dialog, and what it does to an
   * unsent draft at the prompt; check in a real terminal. Resolves `shown`, `busy`, `waiting`, `noLive` or `failed`.
   */
  async rewind(sessionId) {
    if (this.rewinding.has(sessionId)) return 'busy';
    this.rewinding.add(sessionId);
    try {
      return await this.using(sessionId, () => this.rewindHeld(sessionId));
    } finally {
      this.rewinding.delete(sessionId);
    }
  }

  async rewindHeld(sessionId) {
    const got = await this.ensure(sessionId);
    if (got.error) return got.error === 'noLive' ? 'noLive' : 'failed';
    for (let n = 0; n < frames.REWIND.length; n += 1) {
      if (n) await this.sleep(frames.REWIND_GAP_MS);
      const row = await this.deps.agentRow(sessionId, { maxAgeMs: 0 });
      if (!row) return 'noLive';
      if (isWaiting(row)) return 'waiting';
      if (row.state === 'working') return 'busy';
      this.write(got.entry, frames.REWIND[n]);
    }
    got.entry.pinned = true;
    got.entry.terminal.show();
    this.deps.onStep(sessionId, 'shown');
    return 'shown';
  }

  // ---------- dialogs and folders ----------

  /** After a command that may open a dialog: nothing within DIALOG_WAIT_MS is `none`; Enter is `answered`; anything else is the terminal step (`terminal`). */
  async step(sessionId, entry, answer) {
    const open = await this.until(async () => isDialog(await this.deps.agentRow(sessionId, { maxAgeMs: POLL_AGE_MS })), DIALOG_WAIT_MS, DIALOG_POLL_MS);
    if (!open) return 'none';
    // Enter answers the dialog that /add-dir opened, and only that one: exactly "dialog open", and the session was not waiting before the paste (send refused it).
    const row = await this.deps.agentRow(sessionId, { maxAgeMs: 0 });
    if (answer === 'enter' && row && row.waitingFor === 'dialog open') {
      this.write(entry, frames.KEYS.enter);
      const gone = await this.until(async () => !isDialog(await this.deps.agentRow(sessionId, { maxAgeMs: POLL_AGE_MS })), DIALOG_WAIT_MS, DIALOG_POLL_MS);
      if (gone) return 'answered';
    }
    return this.terminalStep(sessionId, entry);
  }

  /**
   * DV-3: show the session's terminal until its dialog is closed, the user closes the terminal, or STEP_MAX_MS passes. The listing is read
   * every STEP_POLL_MS and then every STEP_BACKOFF_MS. The terminal is not hidden afterwards (hiding closes the user's whole terminal panel);
   * it is disposed when the send ends, unless the dialog is still open (STEP_MAX_MS passed), when it stays for the user.
   */
  async terminalStep(sessionId, entry) {
    entry.terminal.show();
    this.deps.onStep(sessionId, 'shown');
    const end = this.now() + STEP_MAX_MS;
    let wait = STEP_POLL_MS;
    try {
      while (!this.disposed && this.now() < end && !entry.terminal.isClosed()) {
        if (!isDialog(await this.deps.agentRow(sessionId, { maxAgeMs: POLL_AGE_MS }))) return 'terminal';
        await this.sleep(wait);
        wait = Math.min(STEP_BACKOFF_MS, wait * 2);
      }
      entry.pinned = true;
    } finally {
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
    const row = await this.deps.agentRow(sessionId, { maxAgeMs: 0 });
    if (!row || !row.jobId) return { status: 'noLive' };
    if (isWaiting(row)) return refused('waiting');
    const outside = !ids.isInside(folder, row.cwd);
    return this.send(sessionId, `/add-dir ${folder}`, { answer: outside ? 'enter' : undefined });
  }

  // ---------- teardown ----------

  /** End every sleep and terminal. Terminals are disposed; the background sessions keep running. */
  dispose() {
    this.disposed = true;
    for (const entry of this.sleeping) {
      this.timers.clear(entry.handle);
      entry.resolve(false);
    }
    this.sleeping.clear();
    for (const sessionId of [...this.sessions.keys()]) this.drop(sessionId);
  }
}

module.exports = {
  InputChannel, STATES, SETTLE_MS, CONFIRM_MS, FLUSH_MS, DIALOG_WAIT_MS, STEP_MAX_MS, STOP_RETRY_MS, TRACK_POLL_MS, isDialog, isWaiting,
};
