'use strict';
// The input channel of the Familiar chat panel (no `vscode` import; epic E4). It types into a background session through a terminal
// that runs `claude attach <job id>`, following the rules of spikes/io/REPORT.md section 5 (2026-12-22):
//   1 wait SETTLE_MS (400 ms; see its comment) after the terminal exists, or, when the terminal gives a readiness signal, READY_FLOOR_MS and the signal; confirm the message in the transcript within 1.5 s, else Ctrl+U and send once more (a command is never written a second time);
//   2 one write per message: bracketed paste, sanitised text, end of paste, CR;
//   3 Stop is Esc, never Ctrl+C; confirm it, and send Esc once more after 1 s;
//   4 Ctrl+U, once for each row, before a paste when the last prompt has no reply and no interrupt marker (the restored prompt would be glued to the
//     text), and only when the screen shows that very prompt in the box: a draft typed in a terminal is never deleted (prompt-box.js);
//   5 never raw keys outside the frames (Left, Ctrl+Z, Ctrl+D, Ctrl+C: input-frames.js); /exit and /quit close the panel's tab instead of being typed; every other
//     command is sent as typed (owner rule 2026-12-22: no artificial limits);
//   6 the transcript is found again by session id on every read (`/clear` and `/cd` change it);
//   7 the only write into a session that waits is `answer` (decision D-9a): one key of the closed table of answer-keys.js, after two pre-flights;
//   8 a TUI dialog (`waitingFor: "dialog open"`) is answered with Enter only for /add-dir outside the folder (option 1, "for this
//     session", never option 2), otherwise the terminal is revealed for that step (DV-3) and hidden again after.
// Attach lifetime (owner rule 2026-12-22: Familiar never changes another client's layout): a shared session takes the size of the client
// that attached or resized last, so the adapter attaches at the session's own size, and the terminal exists only while an operation of the session is in flight (a send, a stop, a mode press)
// and is disposed as soon as the last one has finished and the CLI has taken its bytes. Operations that arrive while it is attached join it
// (one burst, one attach; the per-session chain keeps their order). Only a terminal the user asked to see (Open in terminal, rewind, a
// dialog left open) is kept. A terminal that someone detached can never turn into agent view and start a new session on the next paste.
// Non-blocking (owner rule 2026-12-22, audit B1 and B2): nothing here waits without a bound. The delivery state of a message starts when `send`
// is called, so the panel shows Sending at once; its clock runs from the moment its own write may begin (the sends before it are bounded too), and
// a message that was called Not sent, or is being sent again, is not typed any more by the try that was late. Every listing, probe and terminal open is raced against a
// deadline (ROW_MS, OPEN_MS), the whole send against SEND_MAX_MS, and a send past its limit is Not sent with Retry and can no longer write
// (its `job` is cancelled). A terminal that never opens cannot block the session's next send or Stop. Stop does not queue behind a send.
// Every dependency is injected: `openTerminal`, `probe`, `agentRow`, `checkText`; every timer is disposed in `dispose`.
const frames = require('./input-frames');
const logic = require('./composer-logic');
const ids = require('./ids');
const probes = require('./input-probe');
const { boxHolds } = require('./prompt-box');
const { isAnswerFrame } = require('./answer-keys');
const { startsTurn } = require('./input-commands');
const { DeliveryTracker, STATES, drainMs } = require('./input-delivery');
const { Deliveries, sourcesOf, sourceAt, commandKey, commandFate, isQueued, showsCopy } = require('./delivery-match');

/**
 * How long a new attach settles before the first byte. Measured 2026-12-22 (Linux, CLI 2.1.348, 20 trials per value, pty harness): a paste is lost
 * exactly when it is written before the CLI has drawn its first frame (first output 45 ms median, 85 ms at most in 120 trials); 50 ms lost 9 of
 * 20, 100, 150, 200, 300 and 500 ms lost none. 400 ms is 4 times the smallest clean value, and covers the start of the pseudoterminal in the
 * editor (a spike saw input lost within 150 ms of creation there). No readiness signal exists in the stable editor API (the terminal's own output
 * is a proposed API). A paste that is lost anyway is caught by the confirmation and written once more, and is never shown as Sent.
 */
const SETTLE_MS = 400;
/**
 * With a readiness signal from the terminal (`terminal.ready`, see attach-ready.js) the first byte goes out when the signal has come and at least this
 * long after the terminal was created, instead of after SETTLE_MS. 150 ms is the longest input loss seen right after the editor created a terminal
 * (spike 2026-12-22, input within 150 ms of createTerminal was lost); without a signal, or when it does not come in time, SETTLE_MS applies.
 */
const READY_FLOOR_MS = 150;
/** A `claude agents --json` read or a transcript read that takes longer than this is a failure of the step, not a wait (the CLI's own spawn limit is 30 s). */
const ROW_MS = 3000;
/** Creating the hidden terminal (a Windows pseudoterminal starts slower than a listing). */
const OPEN_MS = 5000;
/** One send from the call to the end of its confirmation: past this it is Not sent (retry shows). Worst honest case: row 3 s, open 5 s, settle 0.4 s, row 3 s, two confirms of 1.5 s and a row between. */
const SEND_MAX_MS = 20000;
/** The first listing of a send may be this old; the one right before the write is always fresh (the waiting rule). */
const ROW_AGE_MS = 2000;
/** The read that guards a write: no cached listing, and none that began before the read was asked for. */
const BEFORE_WRITE = Object.freeze({ maxAgeMs: 0, fresh: true });
/** While a turn runs and `keepWhileWorking` is on, the session is looked at this often to see whether its terminal may go (a listing this old will do). */
const WATCH_MS = 3000;
const WATCH_AGE_MS = 2000;
const CONFIRM_MS = 1500;
const POLL_MS = 100;
const CLEAR_SETTLE_MS = 50;
const DIALOG_WAIT_MS = 3000;
const DIALOG_POLL_MS = 150;
/** The plugin panel is on the screen this long after its keys at most; each look at the screen is an attach of its own. */
const PANEL_SHOWS_MS = 4000;
/** The CLI takes a click on the same cell within 400 ms of the last one for a double click and drops it (2.1.357, 2027-01-01). */
const CLICK_GAP_MS = 500;
/**
 * True when the CLI says that the session's process is idle: no turn and no agent of it runs. Only then is anything clicked. A click chooses the
 * option of a permission dialog it lands on, also beside its words (CLI 2.1.357, 2027-01-01), and only work can open one under the click.
 */
const isAtRest = ({ row }) => Boolean(row) && row.status === 'idle';
const STEP_POLL_MS = 500;
/** How long after a message the listing may still not show the turn it started. */
const TURN_SHOWS_MS = 8000;
/** The bound of a terminal step: the user may take this long over a dialog. */
const STEP_MAX_MS = 10 * 60 * 1000;
const STOP_RETRY_MS = 1000;
/** Closing a screen: /config needs two Esc (the first leaves its search box), one more covers a lost key. */
const CLOSE_ATTEMPTS = 3;
/** After an answer key is written: how long to wait for the call's result or for the row to leave the prompt. Past it the answer is `unconfirmed` and nothing is written again. */
const ANSWER_CONFIRM_MS = 3000;
/** The whole answer: row 3 s, open 5 s, settle 0.4 s, row and transcript 3 s each, confirm 3 s, with room to spare. */
const ANSWER_MAX_MS = 18000;
const TRACK_POLL_MS = 1000;

const isDialog = (row) => Boolean(row) && /dialog/i.test(String(row.waitingFor || ''));
/** A session that waits for the user (permission, question, plan, sandbox, dialog): nothing is typed into it, because Enter would answer. */
// A session waits for an ANSWER only when the CLI names what it waits for (`waitingFor`: a permission prompt, a question, a
// dialog) or reports `status: "waiting"`. `state: "blocked"` with `status: "idle"` and no `waitingFor` is the normal idle
// session waiting for its next message (seen on CLI 2.1.348): typing into it is the whole point, so it is not "waiting".
const isWaiting = (row) => Boolean(row) && (Boolean(row.waitingFor) || (Boolean(row.row) && row.row.status === 'waiting'));
/**
 * True while a turn runs, which is when the CLI would take a message into it or queue it. The job's `state` says so: a session whose turn has ended but that
 * still runs background tasks or agents reads `state: done, status: busy` (observed with CLI 2.1.348, 2026-12-22); the CLI is then at its prompt and its
 * queue has drained. The listing's own state counts such a session as working. An `idle` process runs no turn, though its job may still say `working`.
 */
const turnRunning = (row) => Boolean(row) && (row.row && typeof row.row.state === 'string' ? row.row.state === 'working' && row.row.status !== 'idle' : row.state === 'working');
/** A key press that cannot be confirmed from outside gets this long to reach the CLI before its terminal is disposed (a paste takes 150 to 200 ms: spikes/io/REPORT.md). */
const FLUSH_MS = 250;
/** Without a Stop from here, Ctrl+U is sent only for a prompt at least this old: a normal turn or a quick second send never gets it. */
const DRAFT_MIN_AGE_MS = 2000;
/** Polls inside a step or a stop may use a listing this old. */
const POLL_AGE_MS = 300;
/** A Queued message of an idle session older than this is no longer in the CLI's queue (the queue drains at turn end). */
const QUEUE_STALE_MS = 15000;
const STEP_BACKOFF_MS = 2000;
/** A command the CLI queued behind a turn may open its dialog a moment after the turn ends: this many quiet looks before it is forgotten. */
const QUEUED_DIALOG_LOOKS = 2;
const refused = (reason) => ({ status: 'refused', reason });
const CANCELLED = Object.freeze({ cancelled: true });
/** Without a lock across processes: this window alone walks. */
const OWN_LOCK = async () => async () => undefined;

class InputChannel {
  /**
   * `openTerminal({ jobId, cwd })` resolves a terminal `{ write(bytes), show(), hide(), dispose(), isClosed() }` running `claude attach`;
   * `probe(sessionId)` resolves the records of the session's transcript tail (found again by id each time); `agentRow(sessionId)`
   * resolves `{ jobId, cwd, state, waitingFor }` from a fresh `claude agents --json`, or undefined when no live job exists;
   * `checkText(sessionId, text)` resolves `{ ok, name?, cls? }` (input-commands.check against the session's own list);
   * `readBox(sessionId)` resolves the text in the CLI's prompt box ('' when empty), or undefined when it cannot be read;
   * `onDelivery(sessionId, clientId, state)` and `onStep(sessionId, 'shown' | 'returned')` report to the panel; `onDrawn(sessionId, clientId)` says
   * that the page was already given the record of a message it still shows as waiting (normally the page hears it with the record: `drawn`).
   * `keepWhileWorking`: keep a terminal that cannot change another client (POSIX: it has the session's size and closes itself when that changes) while its session runs a turn, so Stop writes Esc
   * at once instead of opening one (audit R2); it goes when the turn has ended. Off, the terminal goes with the last operation.
   * `showAttach({ sessionId, jobId, cwd, row })` shows the user's own attach of the job (a terminal at the size of the editor's terminal, which
   * follows it) and resolves `{ isClosed() }`, or undefined when none opened; without it the hidden attach itself is shown.
   * `acquireWalkLock(sessionId)` is the lock of a mode walk across windows (core/lock.js): a release function, or undefined while another holds it.
   * `sleep(ms)`, `now()` and `timers` are test seams.
   */
  constructor({ openTerminal, probe, agentRow, jobNeeds, checkText = async () => ({ ok: true }), readBox = async () => undefined, onDelivery = () => {}, onDrawn = () => {}, onStep = () => {}, showAttach, now = Date.now,
    acquireWalkLock = OWN_LOCK, keepWhileWorking = false, sleep, timers = { set: setTimeout, clear: clearTimeout } }) {
    this.deps = { openTerminal, probe, agentRow, jobNeeds, checkText, readBox, onDelivery, onDrawn, onStep, showAttach, acquireWalkLock };
    /** When something that starts a turn was last typed into each session. */
    this.typedAt = new Map();
    /** How many walks of each session ended in a mode that may be looser than asked. */
    this.strays = new Map();
    this.now = now;
    this.timers = timers;
    this.sleeping = new Set();
    this.wakers = new Map();
    this.disposed = false;
    this.sleep = sleep || ((ms) => this.realSleep(ms));
    this.sessions = new Map();
    this.chains = new Map();
    this.opening = new Map();
    /** The sessions in which a plugin's button is being pressed. */
    this.pressing = new Set();
    this.holds = new Map();
    this.rewinding = new Set();
    /** What each session's transcript holds of the messages sent from here (delivery-match.js), and the ids of the inputs its page was given. */
    this.ledgers = new Map();
    this.given = new Map();
    /** The command a session was last sent, when its last send was one; and the sessions a Stop was written to, with that command (cleared by the next send). */
    this.commanded = new Map();
    this.stopped = new Map();
    this.limits = new Map();
    this.keepWhileWorking = keepWhileWorking;
    this.watching = new Map();
    this.known = new Map();
    this.inflight = new Map();
    this.answering = new Set();
    this.delivery = new DeliveryTracker((clientId, state) => this.report(clientId, state), { now });
  }

  report(clientId, state) {
    const item = this.delivery.get(clientId);
    if (!item) return;
    if (state === STATES.FAILED) this.ledgerOf(item.sessionId).lose(clientId);
    this.deps.onDelivery(item.sessionId, clientId, state);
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

  /**
   * Poll `fn` every `pollMs` until it returns something truthy or `maxMs` passes; resolves that value or undefined. With `wakeFor` (a session id) a
   * `wake(sessionId)` ends the wait at once, so a confirmation is read the moment the transcript grows instead of at the next poll (latency).
   */
  async until(fn, maxMs, pollMs, wakeFor) {
    const end = this.now() + maxMs;
    for (;;) {
      const value = await fn();
      if (value) return value;
      if (this.disposed || this.now() >= end) return undefined;
      await (wakeFor === undefined ? this.sleep(pollMs) : this.nap(wakeFor, pollMs));
    }
  }

  /** Sleep `ms`, or until `wake(sessionId)`: whichever comes first. O(1); the sleep's timer is the one `realSleep` already disposes. */
  nap(sessionId, ms) {
    return new Promise((resolve) => {
      const set = this.wakers.get(sessionId) || new Set();
      this.wakers.set(sessionId, set);
      const finish = () => {
        set.delete(finish);
        if (!set.size && this.wakers.get(sessionId) === set) this.wakers.delete(sessionId);
        resolve();
      };
      set.add(finish);
      this.sleep(ms).then(finish, finish);
    });
  }

  /** The session's transcript has grown: end the naps of its confirmations now. */
  wake(sessionId) {
    for (const finish of [...(this.wakers.get(sessionId) || [])]) finish();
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

  /**
   * Run `task(job)` as one write of the session: in its chain, so that nothing else of this window enters between two of its key presses, and under
   * the walk lock, tried once and not waited for. Resolves what `task` resolves, `{ status: 'locked' }` while another window walks, or
   * `{ status: 'failed' }` when it threw or did not end within `maxMs`; then `job.cancelled` is set, and `task` presses nothing more.
   */
  exclusive(sessionId, task, maxMs) {
    return this.using(sessionId, () => this.serial(sessionId, async () => {
      const release = await this.deps.acquireWalkLock(sessionId);
      if (!release) return { status: 'locked' };
      try {
        const result = await this.bounded(task, maxMs);
        // What waits behind such a walk was sent for another mode: it comes back as Not sent, once.
        if (result.mayBeLooser || result.status === 'failed') this.strays.set(sessionId, (this.strays.get(sessionId) || 0) + 1);
        return result;
      } finally {
        await release();
      }
    }));
  }

  /**
   * True while a message just typed may still be starting its turn, which the listing shows only after a moment: until the end of that turn is
   * on record, for TURN_SHOWS_MS at most. A transcript that cannot be read says nothing, so it counts. O(records).
   */
  async turnStarting(sessionId) {
    const at = this.typedAt.get(sessionId);
    if (at === undefined || this.now() - at >= TURN_SHOWS_MS) return false;
    return !probes.turnEndedSince(await this.records(sessionId), at);
  }

  /** Race `promise` against `ms`: rejects with a timeout error (the timer is always cleared; `dispose` rejects what is left). O(1). */
  within(promise, ms) {
    return new Promise((resolve, reject) => {
      const handle = this.timers.set(() => {
        this.limits.delete(handle);
        reject(new Error(`timed out after ${ms} ms`));
      }, ms);
      this.limits.set(handle, reject);
      const done = (settle) => (value) => {
        this.timers.clear(handle);
        this.limits.delete(handle);
        settle(value);
      };
      Promise.resolve(promise).then(done(resolve), done(reject));
    });
  }

  /** The agent row of the session from the listing, bounded by ROW_MS; remembers the last live row (Stop uses it when a listing hangs). */
  async row(sessionId, options) {
    const row = await this.within(this.deps.agentRow(sessionId, options), ROW_MS);
    if (row && row.jobId) this.known.set(sessionId, row);
    return row;
  }

  // ---------- the terminal ----------

  /**
   * The attached terminal of the session (created once, settled for SETTLE_MS), or `{ error }`. A closed one is replaced. With
   * `refuseWaiting`, a session that waits for the user is refused (`error: 'waiting'`) before anything is attached. With `fallback`
   * (Stop), a listing that fails or hangs falls back to the last row seen. `maxAgeMs` is the age of listing that will do.
   */
  async ensure(sessionId, { refuseWaiting = false, fallback = false, maxAgeMs } = {}) {
    try {
      return await this.ensureTerminal(sessionId, { refuseWaiting, fallback, maxAgeMs });
    } catch {
      return { error: 'failed' };
    }
  }

  async ensureTerminal(sessionId, { refuseWaiting, fallback, maxAgeMs }) {
    if (this.disposed) return { error: 'disposed' };
    const row = await this.row(sessionId, maxAgeMs === undefined ? undefined : { maxAgeMs }).catch((err) => {
      if (fallback && this.known.has(sessionId)) return this.known.get(sessionId);
      throw err;
    });
    if (!row || !row.jobId) return { error: 'noLive' };
    if (refuseWaiting && isWaiting(row)) return { error: 'waiting' };
    let entry = this.sessions.get(sessionId);
    if (entry && (entry.jobId !== row.jobId || entry.terminal.isClosed())) {
      this.drop(sessionId);
      entry = undefined;
    }
    if (!entry) entry = await this.attach(sessionId, row);
    await this.settled(entry);
    if (this.disposed) return { error: 'disposed' };
    return { entry, row };
  }

  /** Wait until the first byte may be written: the signal and READY_FLOOR_MS, or the full SETTLE_MS, whichever is first. Never longer than SETTLE_MS after the open. */
  async settled(entry) {
    const wait = entry.readyAt - this.now();
    if (wait <= 0) return;
    if (!entry.ready) {
      await this.sleep(wait);
      return;
    }
    const signalled = await Promise.race([Promise.resolve(entry.ready).then(() => true, () => false), this.sleep(wait).then(() => false)]);
    const rest = (signalled ? entry.floorAt : entry.readyAt) - this.now();
    if (rest > 0) await this.sleep(rest);
  }

  /**
   * One open per session at a time, bounded by OPEN_MS: a terminal that never comes is an error here, and one that comes late is disposed
   * at once (nobody waits for it), so a hung open can neither block the session for good nor leave an attach behind. A terminal is there
   * before its process is (`terminal.started`, the process id): what is sent then is kept by the editor and delivered when the process
   * starts, after every check that allowed it and before the CLI reads raw input. So the open is over only when the process exists, the
   * settle time counts from there and every check of a write comes after; no process id is a failed open.
   */
  attach(sessionId, row) {
    let opening = this.opening.get(sessionId);
    if (!opening) {
      const open = Promise.resolve(this.deps.openTerminal({ jobId: row.jobId, cwd: row.cwd }));
      let late = false;
      let made;
      const started = open.then(async (terminal) => {
        made = terminal;
        if (late) terminal.dispose();
        // In use from its first moment: another attach of the job that ends while this one starts would take it along (attach-group).
        else if (terminal.inUse) terminal.inUse(true);
        if (!late && terminal.started && (await terminal.started) === undefined) {
          terminal.dispose();
          throw new Error('the terminal process did not start');
        }
        return terminal;
      });
      opening = this.within(started, OPEN_MS).then((terminal) => {
        if (this.disposed || !this.holds.get(sessionId)) {
          terminal.dispose();
          throw new Error('nobody needs the terminal any more');
        }
        const entry = { terminal, jobId: row.jobId, readyAt: this.now() + SETTLE_MS, floorAt: this.now() + READY_FLOOR_MS, ready: terminal.ready };
        this.sessions.set(sessionId, entry);
        return entry;
      }, (err) => {
        late = true;
        if (made) made.dispose();
        throw err;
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
    this.unwatch(sessionId);
    this.holds.set(sessionId, (this.holds.get(sessionId) || 0) + 1);
    this.markInUse(sessionId, true);
    try {
      return await task();
    } finally {
      this.unhold(sessionId);
    }
  }

  /** While an operation runs, the end of another attach of the job must not end this one under its write (core/attach-group.js). */
  markInUse(sessionId, on) {
    const entry = this.sessions.get(sessionId);
    if (entry && entry.terminal.inUse) entry.terminal.inUse(on);
  }

  unhold(sessionId) {
    const left = (this.holds.get(sessionId) || 1) - 1;
    if (left > 0) {
      this.holds.set(sessionId, left);
      return;
    }
    this.holds.delete(sessionId);
    this.markInUse(sessionId, false);
    const entry = this.sessions.get(sessionId);
    if (!entry || entry.pinned) return;
    const known = this.known.get(sessionId);
    const needed = entry.command || (this.keepWhileWorking && (entry.expectWorking || (known && known.state === 'working')));
    if (needed && !this.disposed && (entry.command || !entry.terminal.isClosed())) this.watch(sessionId);
    else this.drop(sessionId);
  }

  /** Keep the terminal of a session whose turn runs, and look again in WATCH_MS. */
  watch(sessionId) {
    this.unwatch(sessionId);
    this.watching.set(sessionId, this.timers.set(() => {
      this.watching.delete(sessionId);
      this.recheck(sessionId).catch(() => this.holds.get(sessionId) || this.drop(sessionId));
    }, WATCH_MS));
  }

  unwatch(sessionId) {
    const handle = this.watching.get(sessionId);
    if (handle !== undefined) this.timers.clear(handle);
    this.watching.delete(sessionId);
  }

  /** The turn may have ended: the terminal goes unless the session still works or waits, or an operation has taken it meanwhile. */
  async recheck(sessionId) {
    if (this.disposed || this.holds.get(sessionId)) return;
    const row = await this.row(sessionId, { maxAgeMs: WATCH_AGE_MS });
    const entry = this.sessions.get(sessionId);
    if (this.disposed || this.holds.get(sessionId) || !entry || entry.pinned) return;
    if (entry.command && isDialog(row)) {
      // The command the CLI had queued ran when the turn ended and opened its dialog: it is shown now, never left in the hidden terminal.
      // The reader of the reply being written ends with the turn and takes this attach with it (core/attach-group.js): a new one is opened.
      const { clientId } = entry.command;
      const { screen } = entry;
      entry.command = undefined;
      if (clientId) {
        this.delivery.seen(clientId);
        this.ledgerOf(sessionId).drop(clientId);
      }
      await this.using(sessionId, async () => {
        const got = await this.ensure(sessionId);
        if (got.error) return;
        got.entry.screen = screen;
        await this.terminalStep(sessionId, got.entry);
      });
      return;
    }
    const busy = row && (row.state === 'working' || isWaiting(row));
    if (entry.command && !busy) {
      entry.command.looks += 1;
      if (entry.command.looks >= QUEUED_DIALOG_LOOKS) entry.command = undefined;
    }
    // A queued command is still looked for when its attach was ended: the dialog stays in the session.
    if (entry.command || (busy && !entry.terminal.isClosed())) {
      entry.expectWorking = false;
      this.watch(sessionId);
    } else this.drop(sessionId);
  }

  // ---------- sending ----------

  /** The records of the session's transcript tail; a read that fails reads as no records. */
  async records(sessionId) {
    try {
      return (await this.within(this.deps.probe(sessionId), ROW_MS)) || [];
    } catch {
      return [];
    }
  }

  /** True when anything typed at or after `sentAt` shows in the transcript (a prompt, a command record or the CLI's queue entry): then nothing is written a second time. */
  async arrived(sessionId, sentAt) {
    const records = await this.records(sessionId);
    this.offer(sessionId, sourcesOf(records));
    return probes.inputsSince(records, sentAt) > 0;
  }

  /**
   * Send `text` to the session. Resolves `{ status }`: `sent`, `queued` (the agent was working: written once, never repeated),
   * `failed` (not confirmed after one more try; `wrote` says whether any of it was typed, by this try or an earlier one, and nothing is typed after it), `replaced` (the
   * message is being sent again: that send reports), `noLive`, or `detach` (/exit, /quit: nothing is written), or `refused` with a `reason` (`empty`, `waiting`).
   * `clientId` names the bubble in the panel; `answer: 'enter'` answers a dialog the command opens with Enter. A command that opens a dialog and is not answered reveals the terminal for that step.
   */
  async send(sessionId, rawText, { clientId, answer, retry = false, typedAt } = {}) {
    // The gate and the frame look at the same string: sanitised and trimmed, so a leading space or control cannot hide a command.
    const text = logic.sanitize(rawText).trim();
    const parts = frames.pasteParts(text);
    if (!parts) return refused('empty');
    // The bubble is tracked from here: Sending shows at once, whatever the later steps do.
    const resend = retry && Boolean(clientId) && Boolean(this.delivery.get(clientId));
    if (resend) this.ledgerOf(sessionId).add({ clientId, text, sentAt: this.delivery.get(clientId).sentAt });
    else if (clientId) this.track(clientId, { text, queued: false, sessionId });
    const ticket = clientId && this.delivery.attempt(clientId);
    // Typed before a reload (the saved item says when): this try looks for that copy too, and a failure keeps the message followed.
    if (ticket && typedAt !== undefined && ticket.item.typedAt === undefined) ticket.item.typedAt = typedAt;
    this.inflight.set(sessionId, (this.inflight.get(sessionId) || 0) + 1);
    let result;
    try {
      result = await this.sendTracked(sessionId, { parts, text, clientId, answer, ticket });
    } catch {
      result = { status: 'failed' };
    }
    const left = (this.inflight.get(sessionId) || 1) - 1;
    if (left > 0) this.inflight.set(sessionId, left);
    else this.inflight.delete(sessionId);
    if (this.delivery.replaced(ticket)) return { status: 'replaced' };
    this.settle(clientId, result, resend);
    return result;
  }

  /**
   * The delivery state after a send that did not reach `deliver`: a refusal writes nothing (the panel takes the bubble back), a failure is Not sent.
   * A message an earlier try typed stays Not sent over a refusal too: forgotten, its next send would not look for that copy.
   */
  settle(clientId, result, resend) {
    const item = clientId && this.delivery.get(clientId);
    if (!item) return;
    if (result.status === 'failed') {
      this.delivery.failed(clientId);
      // No try of it typed anything: a record with its words is someone else's.
      if (item.typedAt === undefined) this.unfollow(clientId);
    } else if (['refused', 'noLive', 'detach'].includes(result.status)) {
      if (resend || item.typedAt !== undefined) this.delivery.failed(clientId);
      else {
        this.delivery.take(clientId);
        this.unfollow(clientId);
      }
    }
  }

  async sendTracked(sessionId, { parts, text, clientId, answer, ticket }) {
    const strays = this.strays.get(sessionId);
    const verdict = await this.within(Promise.resolve(this.deps.checkText(sessionId, text)), ROW_MS);
    // /exit and /quit mean "leave": the panel closes its tab and the session keeps running. They are never typed (typed, they would detach the hidden terminal).
    if (verdict.cls === 'detach') return { status: 'detach' };
    const command = Boolean(verdict.name);
    // A command with an argument (/model sonnet) runs without a dialog; /add-dir may open the trust dialog.
    const dialog = command && verdict.cls === 'dialog' && !/\s/.test(text);
    const addDir = verdict.name === 'add-dir';
    let terminal;
    let wrote = false;
    const run = () => this.bounded(async (job) => {
      if (this.strays.get(sessionId) !== strays) return { status: 'failed', reason: 'looser' };
      this.delivery.begin(ticket);
      const stillWanted = () => {
        if (job.cancelled || this.delivery.lapsed(ticket)) throw CANCELLED;
      };
      const got = await this.ensure(sessionId, { refuseWaiting: true, maxAgeMs: ROW_AGE_MS });
      if (got.error === 'waiting') return refused('waiting');
      if (got.error) return { status: got.error === 'noLive' ? 'noLive' : 'failed' };
      const put = (bytes) => {
        stillWanted();
        if (!frames.isClear(bytes)) {
          wrote = true;
          this.delivery.typing(ticket);
        }
        this.write(got.entry, bytes);
      };
      // The transcript is read before the row, so nothing slow lies between the last look at the prompt and the write.
      const typedAt = ticket && ticket.item.typedAt;
      const records = await this.records(sessionId);
      // An earlier try whose Enter was lost left this very message in the box. The listing does not decide: after a stop it can say `working` for a long
      // time (background work), and a message typed behind what the stop put back would be one with it.
      const left = [typedAt === undefined ? undefined : text, this.leftInBox(sessionId, records)].filter((typed) => typed !== undefined);
      // The row read before the settle may be old: read it again before anything is written.
      const fresh = await this.row(sessionId, BEFORE_WRITE);
      if (isWaiting(fresh) || isWaiting(got.row)) return refused('waiting');
      got.row = fresh || got.row;
      stillWanted();
      // An earlier try typed it and the transcript has that copy by now.
      if (typedAt !== undefined && showsCopy(records, text, typedAt)) {
        this.delivery.seen(clientId);
        return { status: 'sent' };
      }
      // Seen meanwhile, in the copy an earlier try typed: `deliver` says so, whatever the box holds.
      const box = left.length && !this.alreadySeen(clientId) ? await this.emptyBox(sessionId, put, left) : 'empty';
      if ((box === 'waiting' || box === 'draft') && !this.alreadySeen(clientId)) return refused(box);
      const stoppedHere = this.stopped.has(sessionId);
      const { dialogOpen, ...sent } = await this.deliver(sessionId, got, { parts, text, clientId, command, dialog, turn: startsTurn(verdict) }, put);
      // During a turn nothing is left there as a rule: a look that failed is worth a word only after a Stop from here.
      if (box === 'unread' && (stoppedHere || !turnRunning(got.row))) sent.boxUnread = true;
      // Any command that was seen to open a dialog, and a dialog-class command (or /add-dir) whose dialog may still be coming.
      if (dialogOpen || ((dialog || addDir) && sent.status === 'sent')) {
        sent.step = await this.openedDialog(sessionId, got.entry, { answer, put, seen: dialogOpen });
        if (sent.step === 'open') terminal = got.entry;
      }
      return sent;
    }, SEND_MAX_MS + 2 * drainMs(text));
    return this.using(sessionId, async () => {
      const result = await this.serial(sessionId, run);
      if (result.status === 'failed') result.wrote = wrote || Boolean(ticket && ticket.item.typedAt !== undefined);
      // The user may take minutes over a dialog: the step is outside the send's time limit and outside the session's chain.
      if (terminal) result.step = await this.terminalStep(sessionId, terminal);
      return result;
    });
  }

  /**
   * Run `task(job)` for at most `maxMs`. Past it the result is `failed` (Not sent, Retry) at once, so the session's chain moves on, and `job.cancelled`
   * stops the late task from writing anything. An error of the task is a failure of the send as well.
   */
  async bounded(task, maxMs) {
    const job = { cancelled: false };
    const running = Promise.resolve().then(() => task(job));
    running.catch(() => undefined);
    try {
      return await this.within(running, maxMs);
    } catch {
      job.cancelled = true;
      return { status: 'failed' };
    }
  }

  /** How the CLI took message `clientId` typed at `sentAt`: 'record' (its own, not another client's), 'queued' (its queue entry; the record follows), or false. */
  async messageTaken(sessionId, { text, clientId }, sentAt) {
    const records = await this.records(sessionId);
    this.offer(sessionId, sourcesOf(records));
    if (this.alreadySeen(clientId)) return 'record';
    return isQueued(records, text, sentAt) ? 'queued' : false;
  }

  /**
   * How the CLI took a command: its record, or the dialog it opened (a command with a dialog writes NO record until the dialog closes, and some write
   * none at all, seen on CLI 2.1.348). Resolves 'record', 'dialog' or false. Text that no bubble waits for is only ever a record.
   */
  async taken(sessionId, sentAt, command) {
    if (await this.arrived(sessionId, sentAt)) return 'record';
    return command && isDialog(await this.row(sessionId, { maxAgeMs: POLL_AGE_MS }).catch(() => undefined)) ? 'dialog' : false;
  }

  /** How the CLI took a command written while a turn ran: 'record', 'queued' (commandFate), 'dialog' (it opened a screen), or false (none yet). */
  async commandTaken(sessionId, text, sentAt) {
    const fate = commandFate(await this.records(sessionId), text, sentAt);
    if (fate) return fate;
    return isDialog(await this.row(sessionId, { maxAgeMs: POLL_AGE_MS }).catch(() => undefined)) ? 'dialog' : false;
  }

  /**
   * The text the CLI may have put back into its box, or undefined: a stopped command, else the last prompt when it has no reply and no interrupt
   * marker (a stop before the first token leaves neither, CLI 2.1.357). After a Stop from here the prompt's age does not matter. O(records).
   */
  leftInBox(sessionId, records) {
    const stopped = this.stopped.get(sessionId);
    if (stopped && stopped.command) return stopped.command;
    const remains = probes.draftMayRemain(records, { nowMs: this.now(), minAgeMs: stopped ? 0 : DRAFT_MIN_AGE_MS });
    return remains ? probes.lastPrompt(records) || '' : undefined;
  }

  /**
   * Empty the box when it holds one of `texts` (at least one) and nothing else, looked at right before the keys; then read the row once more: a
   * prompt that opened meanwhile would take the paste's Enter as its answer. Resolves what boxHolds found, or 'waiting'.
   */
  async emptyBox(sessionId, put, texts) {
    const box = await this.within(Promise.resolve(this.deps.readBox(sessionId)), ROW_MS).catch(() => undefined);
    const own = texts.find((text) => boxHolds(box, text) === 'ours');
    const holds = boxHolds(box, own === undefined ? texts[0] : own);
    if (holds === 'draft') return holds;
    if (holds === 'ours') {
      put(frames.clearFrame(own));
      await this.sleep(CLEAR_SETTLE_MS);
    }
    return isWaiting(await this.row(sessionId, BEFORE_WRITE)) ? 'waiting' : holds;
  }

  /** True when the message was tracked and the transcript has shown it since. */
  alreadySeen(clientId) {
    return Boolean(clientId) && !this.delivery.get(clientId);
  }

  async deliver(sessionId, { entry, row }, { parts, text, clientId, command, dialog, turn }, put) {
    // Background agents that go on after the turn do not count: the CLI is at its prompt and takes the message at once.
    const queued = turnRunning(row);
    // Seen meanwhile, in the copy an earlier try typed: a second one would enter it twice.
    if (this.alreadySeen(clientId)) return { status: 'sent' };
    if (queued && clientId) this.delivery.queued(clientId);
    if (!queued) this.stopped.delete(sessionId);
    let sentAt = this.now();
    if (command) this.commanded.set(sessionId, text);
    else this.commanded.delete(sessionId);
    entry.command = undefined;
    entry.screen = command ? text.split(/\s/, 1)[0] : undefined;
    for (const part of parts) put(part);
    if (turn) this.typedAt.set(sessionId, sentAt);
    let how = false;
    const taken = async () => {
      how = await (clientId && !command ? this.messageTaken(sessionId, { text, clientId }, sentAt) : this.taken(sessionId, sentAt, command));
      return how;
    };
    const sent = () => {
      if (clientId) this.delivery.seen(clientId);
      // A command seen by its screen may never have a record, so no drawn item may ever claim it.
      if (how === 'dialog') this.ledgerOf(sessionId).drop(clientId);
      entry.expectWorking = true;
      return how === 'dialog' ? { status: 'sent', dialogOpen: true } : { status: 'sent' };
    };
    // The CLI has it, or something was typed that may be it: it is Queued until the transcript shows it, and never written again.
    const inQueue = () => {
      if (clientId) this.delivery.queued(clientId);
      entry.expectWorking = true;
      return { status: 'queued' };
    };
    /** Something was typed since: this message when its own record shows; else nobody can say yet (another client may have typed). */
    const landed = () => (command || !clientId || this.alreadySeen(clientId) ? sent() : inQueue());
    if (queued) {
      // Written once, never repeated; the terminal is kept until the CLI has taken it (or the window passes), then disposed by the caller.
      // Some commands run at once while a turn works (/mcp, /rename); the others are queued and run when it ends, and their dialog is shown then.
      const waitMs = (command ? 2 * CONFIRM_MS : CONFIRM_MS) + drainMs(text);
      await this.until(command ? async () => (how = await this.commandTaken(sessionId, text, sentAt)) : taken, waitMs, POLL_MS, sessionId);
      if (how === 'dialog' || (command && how === 'record')) return sent();
      entry.expectWorking = true;
      if (command && !how) {
        // Neither its record nor its queue entry: the CLI ran it at once and keeps no record of it, so no transcript item will ever settle it.
        if (clientId) {
          this.delivery.unrecorded(clientId);
          this.ledgerOf(sessionId).drop(clientId);
        }
        return { status: 'sent' };
      }
      if (command) entry.command = { clientId, looks: 0 };
      return { status: 'queued' };
    }
    // A command is written once, whatever it does: one that only looks lost (a slow attach takes the bytes after the window) would run a second time
    // (/compact ran twice on the macOS and VS Code 1.94 runners), and a second paste would type into a dialog that is still opening. It gets the two
    // windows of a message to show itself, and is Not sent otherwise, with Retry.
    const attempts = command ? 1 : 2;
    const windowMs = dialog ? DIALOG_WAIT_MS : CONFIRM_MS * (command ? 2 : 1);
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (await this.until(taken, windowMs + drainMs(text), POLL_MS, sessionId)) return how === 'queued' ? inQueue() : sent();
      if (attempt === 0) {
        // Before a second write: look again. A message that arrived late, a turn that started, or a prompt that now waits is not written twice.
        const row = await this.row(sessionId, BEFORE_WRITE);
        if (command && isDialog(row)) {
          how = 'dialog';
          return sent();
        }
        if (isWaiting(row)) break;
        // A command typed at an idle prompt is what started a turn; /clear moves the job to a new session id, so the old one is no longer listed.
        if (command && (!row || row.state === 'working')) return sent();
        if (await this.arrived(sessionId, sentAt)) return landed();
        // A turn that started is no proof that it took this message.
        if (row && row.state === 'working') return inQueue();
        if (command) break;
        // Over a draft, or a box that cannot be read, nothing is written again: it is Not sent, with Retry.
        if (!['ours', 'empty'].includes(await this.emptyBox(sessionId, put, [text]))) break;
        // The first write may have been taken meanwhile.
        if (await this.arrived(sessionId, sentAt)) return landed();
        sentAt = this.now();
        for (const part of parts) put(part);
      }
    }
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

  /** Match what the session's transcript tail shows against the messages still waiting (Sending, Queued, Not sent); see delivery-match.js. */
  async reconcile(sessionId) {
    if (this.waitingOf(sessionId).length) this.offer(sessionId, sourcesOf(await this.records(sessionId)));
  }

  /** The messages of the session whose delivery is not known yet, oldest first. */
  waitingOf(sessionId) {
    return this.delivery.pending().map((p) => this.delivery.get(p.clientId)).filter((i) => i.sessionId === sessionId).sort((a, b) => a.sentAt - b.sentAt);
  }

  ledgerOf(sessionId) {
    if (!this.ledgers.has(sessionId)) this.ledgers.set(sessionId, new Deliveries());
    return this.ledgers.get(sessionId);
  }

  /** The session's transcript was read apart from its page: the messages that `sources` (delivery-match.js) hold are Sent. */
  offer(sessionId, sources) {
    const { taken, back } = this.ledgerOf(sessionId).match(sources);
    const given = this.given.get(sessionId);
    for (const { clientId, record } of taken) {
      this.markSent(sessionId, clientId);
      // The page drew it before the message was followed here (a window that was reloaded): no later item will name this bubble.
      if (given && given.has(record)) this.deps.onDrawn(sessionId, clientId);
    }
    // The CLI put it back into its input box: it is not on its way any more, and no record of it follows.
    for (const clientId of back) this.delivery.failed(clientId);
  }

  /** The transcript holds `clientId`: Sent, whoever followed it until now. */
  markSent(sessionId, clientId) {
    if (this.delivery.get(clientId)) this.delivery.seen(clientId);
    else this.deps.onDelivery(sessionId, clientId, STATES.SENT);
  }

  /**
   * The page is about to be given `inputs` (transcript-session.js `inputsOf`): `{ ids, done }`, the messages they hold, so that the page takes their
   * bubbles away in the step that draws them, and what to call once the page has been told: they count as Sent. The answer for a record never
   * changes, so a page that lost one is told again with the next. `fresh`: a new list, the page holds nothing of the old one. O(inputs * waiting).
   */
  drawn(sessionId, inputs, { fresh = false } = {}) {
    const ledger = this.ledgerOf(sessionId);
    const sources = inputs.map(sourceAt).filter(Boolean);
    const { taken } = ledger.match(sources);
    if (fresh || !this.given.has(sessionId)) this.given.set(sessionId, new Set());
    for (const { id } of sources) this.given.get(sessionId).add(id);
    return { ids: sources.flatMap(({ id }) => ledger.heldBy(id)), done: () => taken.forEach(({ clientId }) => this.markSent(sessionId, clientId)) };
  }

  /**
   * Look for messages an earlier page or window sent (`[{ clientId, text, sentAt, lost }]`) in the session's transcript from now on; nothing is typed and no
   * state is shown for them. One that is followed already stays as it is: the channel knows what it typed.
   */
  expect(sessionId, messages) {
    const ledger = this.ledgerOf(sessionId);
    for (const message of messages) if (!ledger.isWaiting(message.clientId)) ledger.add(message);
  }

  /** True when a record of the session has taken the message. */
  isTaken(sessionId, clientId) {
    return this.ledgerOf(sessionId).isTaken(clientId);
  }

  /** True while a message of the session waits for its record. */
  awaits(sessionId) {
    return this.ledgerOf(sessionId).waiting.length > 0;
  }

  /**
   * No record is this message's any more: the user changed or removed it. What is known of its earlier tries stays: the next one must still look for the copy
   * they typed, in the transcript and in the CLI's box.
   */
  unfollow(clientId) {
    for (const ledger of this.ledgers.values()) ledger.drop(clientId);
  }

  /** The session is gone, or its chat goes on under another id: what its transcript held is not asked for again. */
  leave(sessionId) {
    this.typedAt.delete(sessionId);
    this.ledgers.delete(sessionId);
    this.given.delete(sessionId);
  }

  track(clientId, fields) {
    const { sentAt } = this.delivery.start(clientId, fields);
    this.ledgerOf(fields.sessionId).add({ clientId, text: fields.text, sentAt });
  }

  /** A message written before a reload and not yet seen: tracked again, so the transcript settles it (Sent, or Not confirmed once the session is idle). */
  adopt(sessionId, clientId, text, sentAt) {
    if (!this.delivery.get(clientId)) this.track(clientId, { text, queued: true, sessionId, sentAt });
  }

  /**
   * The job went on under session id `to` (`/clear`): the messages of `from` still waiting are followed there, because one the CLI held behind
   * the command runs in the new session. One that the old transcript already shows is Sent, and no item of the new one will come for it. O(waiting + records).
   */
  async moved(from, to) {
    for (const { clientId } of this.waitingOf(from)) this.delivery.get(clientId).sessionId = to;
    const old = this.ledgerOf(from);
    const { waiting } = old;
    if (!waiting.length) {
      this.leave(from);
      return;
    }
    this.expect(to, waiting);
    const { taken } = old.match(sourcesOf(await this.records(from)));
    for (const { clientId } of waiting) old.drop(clientId);
    // Another tab may have sent into the old session meanwhile.
    if (!this.awaits(from)) this.leave(from);
    for (const { clientId } of taken) {
      this.ledgerOf(to).drop(clientId);
      this.markSent(to, clientId);
    }
  }

  /**
   * A Queued message of a session whose turn has ended cannot still be in the CLI's queue (it drains when the turn ends, background agents or not), so
   * once it is older than QUEUE_STALE_MS and its prompt was not matched it is Not sent: never dropped silently (the panel keeps it with its actions).
   * The same holds while a turn runs once a message sent later was taken, for the queue keeps its order; a record that comes after all still makes it Sent.
   * A command left the queue too, and ran: it is Unrecorded, never Not sent, because a Retry would run it a second time. O(queued).
   */
  async settleQueued(sessionId) {
    const queued = this.delivery.queuedOf(sessionId).filter((q) => this.now() - q.sentAt >= QUEUE_STALE_MS);
    if (!queued.length) return;
    const row = await this.row(sessionId, { maxAgeMs: POLL_AGE_MS });
    const busy = turnRunning(row) || isWaiting(row);
    const ledger = this.ledgerOf(sessionId);
    // A command waits for the end of the turn, behind messages that a running turn takes.
    for (const item of busy ? queued.filter((q) => !commandKey(q.text) && ledger.isPassed(q.sentAt)) : queued) {
      if (commandKey(item.text)) {
        this.delivery.unrecorded(item.clientId);
        ledger.drop(item.clientId);
      } else this.delivery.failed(item.clientId);
    }
  }

  /** Apply the Sending timeout, match what the transcript shows and let go of stale queued messages; the panel calls this about once a second while any wait. */
  async poll() {
    // A slow read must not stack a second poll on the first.
    if (this.polling) return;
    this.polling = true;
    try {
      await this.pollOnce();
    } finally {
      this.polling = false;
    }
  }

  async pollOnce() {
    this.delivery.tick();
    const sessions = new Set(this.delivery.pending().map((p) => this.delivery.get(p.clientId).sessionId));
    for (const sessionId of sessions) {
      await this.reconcile(sessionId);
      await this.settleQueued(sessionId);
    }
  }

  /** True while any message may still show by itself (the panel keeps its poll timer only then); one that is Not sent waits for the user. */
  get tracking() {
    return this.delivery.pending().some((p) => p.state !== STATES.FAILED);
  }

  // ---------- answering a prompt (D-9a) ----------

  /**
   * The ONE write into a session that waits for an answer (decision D-9a). `planned` is `{ frame, precondition }` from `planAnswer`: the frame must
   * be an entry of the closed table of answer-keys.js. `preflight({ maxAgeMs, fresh })` re-reads the session and resolves `{ ok, reason?, jobId? }`;
   * it runs before anything is attached and again right before the byte is written, inside the session's chain, and the key goes out only when
   * both say ok and the second one read the very job the terminal is attached to. `confirm()` resolves true once the prompt is gone; it is polled
   * for ANSWER_CONFIRM_MS. One key per call, never repeated here: a key that is not confirmed ends `unconfirmed` and the caller must run a new
   * pre-flight (a new call) to send another. One answer per session at a time. Resolves `{ status }`: `answered`, `unconfirmed` (written, not
   * confirmed), `refused` with a `reason` (nothing written), `noLive` or `failed` (nothing written).
   */
  async answer(sessionId, planned, { preflight, confirm } = {}) {
    if (!planned || !planned.precondition || !isAnswerFrame(planned.frame) || typeof preflight !== 'function' || typeof confirm !== 'function') return refused('frame');
    if (this.answering.has(sessionId)) return refused('busy');
    this.answering.add(sessionId);
    const wrote = { done: false };
    try {
      const result = await this.using(sessionId, () => this.serial(sessionId, () => this.bounded((job) => this.answerHeld(sessionId, planned, { preflight, confirm }, job, wrote), ANSWER_MAX_MS)));
      return result.status === 'failed' && wrote.done ? { status: 'unconfirmed' } : result;
    } finally {
      this.answering.delete(sessionId);
    }
  }

  async answerHeld(sessionId, planned, { preflight, confirm }, job, wrote) {
    const first = await preflight({ maxAgeMs: POLL_AGE_MS });
    if (!first.ok) return refused(first.reason || 'stale');
    const got = await this.ensure(sessionId, { maxAgeMs: POLL_AGE_MS });
    if (got.error) return { status: got.error === 'noLive' ? 'noLive' : 'failed' };
    // The settle is over: read the prompt again, strictly fresh, right before the byte. The terminal must be attached to the job that was read.
    const last = await preflight(BEFORE_WRITE);
    if (!last.ok) return refused(last.reason || 'stale');
    if (last.jobId !== got.entry.jobId) return refused('session');
    if (job.cancelled) throw CANCELLED;
    got.entry.terminal.write(planned.frame);
    wrote.done = true;
    const gone = await this.until(() => confirm(), ANSWER_CONFIRM_MS, POLL_MS);
    return { status: gone ? 'answered' : 'unconfirmed' };
  }

  // ---------- stopping and modes ----------

  /** Stop the turn: Esc, confirmed by an interrupt record or by the agent leaving `working`; Esc once more after 1 s. Resolves `stopped`, `unconfirmed` or `noLive`. */
  stop(sessionId) {
    // A stopped command, and a message stopped before its first token, are put back into the CLI's input box: the next send clears it first, or it would be glued to them.
    const command = this.commanded.get(sessionId);
    if (command || !this.stopped.has(sessionId)) this.stopped.set(sessionId, { command });
    this.commanded.delete(sessionId);
    return this.using(sessionId, () => this.stopHeld(sessionId).catch(() => 'unconfirmed'));
  }

  /**
   * Stop never queues behind a send and never waits on a listing: an attached terminal gets Esc at once (once its settle is over), a missing one
   * is opened for it with the last known row if the listing hangs, and the open is bounded (OPEN_MS).
   */
  async stopHeld(sessionId) {
    // An attached terminal, or one that is being opened, is used as it is: no listing is read first.
    let attached = this.sessions.get(sessionId);
    if (!attached && this.opening.has(sessionId)) attached = await this.opening.get(sessionId).catch(() => undefined);
    const got = attached && !attached.terminal.isClosed() ? { entry: attached } : await this.ensure(sessionId, { fallback: true });
    if (got.error) return got.error === 'noLive' ? 'noLive' : 'unconfirmed';
    const wait = got.entry.readyAt - this.now();
    if (wait > 0) await this.sleep(wait);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt) {
        // A second Esc on an idle empty prompt may open the rewind dialog: only when the turn still runs.
        const row = await this.row(sessionId, BEFORE_WRITE);
        if (!turnRunning(row)) return 'stopped';
      }
      const at = this.now();
      this.write(got.entry, frames.KEYS.escape);
      const done = await this.until(async () => {
        const row = await this.row(sessionId, { maxAgeMs: POLL_AGE_MS });
        // A turn that ended while background agents run reads `state: done, status: busy`: the stop is done, the agents go on.
        return probes.interruptedSince(await this.records(sessionId), at) || (row && !turnRunning(row));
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
  pressMode(sessionId, wanted = () => true) {
    return this.using(sessionId, () => this.pressHeld(sessionId, wanted).catch(() => 'failed'));
  }

  async pressHeld(sessionId, wanted) {
    const got = await this.ensure(sessionId, { refuseWaiting: true });
    if (got.error === 'waiting') return 'waiting';
    if (got.error) return got.error === 'noLive' ? 'noLive' : 'failed';
    if (isWaiting(await this.row(sessionId, BEFORE_WRITE))) return 'waiting';
    // The walk may have run out of time while the terminal was opened.
    if (!wanted()) return 'failed';
    this.write(got.entry, frames.KEYS.cycleMode);
    await this.sleep(FLUSH_MS);
    return 'sent';
  }

  /**
   * Show the session's terminal because the user asked for it (Open in terminal): it is kept until the user closes it. Resolves `shown`, `noLive` or `failed`.
   * With `showAttach` it is the user's own attach: the hidden one keeps the size the session had when it attached (attach-plan.js) and, shown,
   * would draw the CLI at that size in the user's terminal. The hidden attach goes first, unless an operation is using it, so the user's
   * attach is the last client and the session takes its size; a later hidden attach takes that size again and changes nothing on screen.
   */
  async reveal(sessionId) {
    if (typeof this.deps.showAttach === 'function') {
      const row = await this.row(sessionId).catch(() => undefined);
      if (!row || !row.jobId) return 'noLive';
      return await this.showOwn(sessionId, row) ? 'shown' : 'failed';
    }
    return this.using(sessionId, async () => {
      const got = await this.ensure(sessionId);
      if (got.error) return got.error === 'noLive' ? 'noLive' : 'failed';
      got.entry.pinned = true;
      got.entry.terminal.show();
      return 'shown';
    });
  }

  /**
   * Run `drive(press)` against the session's terminal: the rewind of rewind-screen.js. Only an idle session is started on; before each key the
   * row is read again and a turn that began stops the drive, as does anything that waits other than the CLI's own dialog. A prompt the CLI
   * listed as that dialog is caught by two more looks: the job's `needs` line (`jobNeeds(jobId)`) must not ask for an approval, and a key other
   * than Esc is written only while `press(bytes, onScreen)` still finds the screen it acts on. Any look that fails refuses. Sends queue behind
   * it. Resolves what `drive` resolves, or `busy`, `waiting`, `noLive` or `failed`.
   */
  async rewind(sessionId, drive) {
    if (this.rewinding.has(sessionId)) return 'busy';
    this.rewinding.add(sessionId);
    try {
      return await this.using(sessionId, () => this.serial(sessionId, () => this.rewindHeld(sessionId, drive).catch((err) => (err && err.refusal) || 'failed')));
    } finally {
      this.rewinding.delete(sessionId);
    }
  }

  async rewindHeld(sessionId, drive) {
    const got = await this.ensure(sessionId);
    if (got.error) return got.error === 'noLive' ? 'noLive' : 'failed';
    const refuse = (refusal) => Object.assign(new Error(refusal), { refusal });
    let started = false;
    return drive(async (bytes, onScreen) => {
      const row = await this.row(sessionId, BEFORE_WRITE);
      if (!row) throw refuse('noLive');
      if (row.state === 'working') throw refuse('busy');
      // After the first key only the rewind's own dialog may be what waits (CLI 2.1.348 reports it as "dialog open" on every screen of it): a
      // permission prompt or a question that opens meanwhile would take Enter or a digit as its answer.
      if (isWaiting(row) && (!started || row.waitingFor !== 'dialog open')) throw refuse('waiting');
      const needs = await this.within(this.deps.jobNeeds(row.jobId), ROW_MS).catch(() => { throw refuse('waiting'); });
      if (String(needs || '').startsWith('approve ')) throw refuse('waiting');
      // Esc only ever rejects; Enter, a digit or an arrow needs the rewind screen it was meant for, looked at last, right before the write.
      if (bytes !== frames.KEYS.escape && !(onScreen && await onScreen())) throw refuse('waiting');
      started = true;
      this.write(got.entry, bytes);
    });
  }

  // ---------- closing a screen ----------

  /**
   * Close the screen a slash command left open, on a click of the user. Before each Esc the row must say exactly "dialog open", no turn may run,
   * the job must not ask for an approval, and `screen()`, looked at last, must still find a screen that Esc only closes (cli-screens.js).
   * Resolves `closed`, `none` (nothing is open), `unverified` (something else waits, or the screen is not one that is read), `busy`, `noLive`,
   * `unconfirmed` or `failed`. At most CLOSE_ATTEMPTS keys.
   */
  closeScreen(sessionId, screen) {
    return this.using(sessionId, () => this.serial(sessionId, () => this.closeHeld(sessionId, screen).catch(() => 'failed')));
  }

  async closeHeld(sessionId, screen) {
    const got = await this.ensure(sessionId);
    if (got.error) return got.error === 'noLive' ? 'noLive' : 'failed';
    const isOpen = (row) => Boolean(row) && row.waitingFor === 'dialog open';
    for (let pressed = 0; ; pressed += 1) {
      const row = await this.row(sessionId, BEFORE_WRITE);
      if (!row) return 'noLive';
      if (!isOpen(row)) {
        if (isWaiting(row)) return 'unverified';
        return pressed ? 'closed' : 'none';
      }
      if (row.state === 'working') return 'busy';
      if (pressed === CLOSE_ATTEMPTS) return 'unconfirmed';
      const needs = await this.within(this.deps.jobNeeds(row.jobId), ROW_MS);
      if (String(needs || '').startsWith('approve ') || !await screen()) return 'unverified';
      this.write(got.entry, frames.KEYS.escape);
      await this.until(async () => !isOpen(await this.row(sessionId, { maxAgeMs: POLL_AGE_MS })), STOP_RETRY_MS, DIALOG_POLL_MS);
    }
  }

  // ---------- the plugin panel ----------

  /**
   * Show the plugin panel the user hid in the CLI, on a click of the user. `look()` is one read of the screen: what plugin-panel.js reads there,
   * undefined where it cannot be read. The CLI's two keys (also while a turn runs) hide a panel that shows, so they are written once, and only
   * while the look right before them finds the CLI's own "hidden" row with those keys on it (`shut: 'keys'`). On a dialog they do nothing. Where
   * the row names others it is clicked, in a session at rest (`isAtRest`). The row stands above the input box, which no dialog shows. Resolves
   * `{ result, panel? }`: `shown` (also when it was shown already), `waiting`, `working`, `noLive`, `unconfirmed` or `failed`. At most one
   * write. CLI 2.1.348 and 2.1.357, 2027-01-01.
   */
  showPanel(sessionId, look) {
    return this.onPanel(sessionId, async (entry, row) => {
      let panel = await look();
      if (panel === undefined) return { result: 'failed' };
      if (!panel || !panel.shut) return { result: 'shown', panel };
      if (panel.shut !== 'keys' && !isAtRest(row)) return { result: 'working', panel };
      if (panel.shut !== 'keys' && !panel.at) return { result: 'failed', panel };
      this.write(entry, panel.shut === 'keys' ? frames.KEYS.pluginPanel : frames.clickAt(panel.at));
      const shown = await this.until(async () => {
        panel = await look();
        return panel !== undefined && !(panel && panel.shut);
      }, PANEL_SHOWS_MS, DIALOG_POLL_MS);
      return shown ? { result: 'shown', panel } : { result: 'unconfirmed' };
    });
  }

  /**
   * Press a button a plugin drew, on a click of the user: one click on the cell where the look right before it finds that button. `look()` is one
   * read of the screen, `{ panel, button }` with the cell of the button (null where no clicks are taken), undefined where it cannot be read. Resolves `{ result, panel? }`:
   * `pressed`, `gone` (the panel is not the one the user saw), `busy` (another press is on its way: a second one could answer what comes
   * next), `working` (see `isAtRest`), `waiting`, `noLive` or `failed`. One write.
   */
  async pressPanel(sessionId, look) {
    if (this.pressing.has(sessionId)) return { result: 'busy' };
    this.pressing.add(sessionId);
    try {
      return await this.onPanel(sessionId, (entry, row) => (isAtRest(row) ? this.pressHeldButton(entry, look) : { result: 'working' }));
    } finally {
      this.pressing.delete(sessionId);
    }
  }

  async pressHeldButton(entry, look) {
    const seen = await look();
    if (!seen || seen.button === null) return { result: 'failed' };
    if (!seen.button) return { result: 'gone', panel: seen.panel };
    this.write(entry, frames.clickAt(seen.button));
    await this.sleep(CLICK_GAP_MS);
    const after = await look();
    return { result: 'pressed', panel: after && after.panel };
  }

  /** `act(entry, row)` in the session's turn, with its terminal there and nothing waiting for an answer. */
  onPanel(sessionId, act) {
    const held = async () => {
      const got = await this.ensure(sessionId, { refuseWaiting: true });
      if (got.error) return { result: ['waiting', 'noLive'].includes(got.error) ? got.error : 'failed' };
      const row = await this.row(sessionId, BEFORE_WRITE);
      if (!row) return { result: 'noLive' };
      const needs = await this.within(this.deps.jobNeeds(row.jobId), ROW_MS);
      if (isWaiting(row) || String(needs || '').startsWith('approve ')) return { result: 'waiting' };
      return act(got.entry, row);
    };
    return this.using(sessionId, () => this.serial(sessionId, () => held().catch(() => ({ result: 'failed' }))));
  }

  // ---------- dialogs and folders ----------

  /** After a command that may open a dialog: nothing within DIALOG_WAIT_MS is `none`; Enter (add-dir only) is `answered`; a dialog that stays is `open` (the caller runs the terminal step). */
  async openedDialog(sessionId, entry, { answer, put = (bytes) => this.write(entry, bytes), seen = false } = {}) {
    const open = seen || await this.until(async () => isDialog(await this.row(sessionId, { maxAgeMs: POLL_AGE_MS })), DIALOG_WAIT_MS, DIALOG_POLL_MS);
    if (!open) return 'none';
    // Enter answers the dialog that /add-dir opened, and only that one: exactly "dialog open", and the session was not waiting before the paste (send refused it).
    const row = await this.row(sessionId, BEFORE_WRITE);
    if (answer === 'enter' && row && row.waitingFor === 'dialog open') {
      put(frames.KEYS.enter);
      const gone = await this.until(async () => !isDialog(await this.row(sessionId, { maxAgeMs: POLL_AGE_MS })), DIALOG_WAIT_MS, DIALOG_POLL_MS);
      if (gone) return 'answered';
    }
    return 'open';
  }

  /** Show the user's own attach of `row`'s job; the hidden one of the session goes first unless an operation holds it. The handle, or undefined. */
  async showOwn(sessionId, row) {
    if (!this.holds.get(sessionId)) {
      this.unwatch(sessionId);
      this.drop(sessionId);
    }
    return Promise.resolve(this.deps.showAttach({ sessionId, jobId: row.jobId, cwd: row.cwd, row: row.row })).catch(() => undefined);
  }

  /**
   * DV-3: show the session's terminal until its dialog is closed, the user closes the terminal, or STEP_MAX_MS passes. The listing is read
   * every STEP_POLL_MS and then every STEP_BACKOFF_MS. The terminal is not hidden afterwards (hiding closes the user's whole terminal panel);
   * it is disposed when the send ends, unless the dialog is still open (STEP_MAX_MS passed), when it stays for the user.
   */
  async terminalStep(sessionId, entry) {
    const own = typeof this.deps.showAttach === 'function' ? await this.showOwn(sessionId, this.known.get(sessionId) || { jobId: entry.jobId }) : undefined;
    const shown = own || entry.terminal;
    if (!own) entry.terminal.show();
    this.deps.onStep(sessionId, 'shown', entry.screen);
    const end = this.now() + STEP_MAX_MS;
    let wait = STEP_POLL_MS;
    try {
      while (!this.disposed && this.now() < end && !shown.isClosed()) {
        if (!isDialog(await this.row(sessionId, { maxAgeMs: POLL_AGE_MS }))) return 'terminal';
        await this.sleep(wait);
        wait = Math.min(STEP_BACKOFF_MS, wait * 2);
      }
      // The user's own attach stays open by itself; only a hidden one shown in its place is kept for them.
      if (!own) entry.pinned = true;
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
    if (!ids.isAbsolutePath(folder) || /[\u0000-\u001f\u007f-\u009f]/.test(folder) || logic.sanitize(folder) !== folder) return refused('path');
    const row = await this.row(sessionId, BEFORE_WRITE);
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
    for (const handle of this.watching.values()) this.timers.clear(handle);
    this.watching.clear();
    for (const [handle, reject] of [...this.limits]) {
      this.timers.clear(handle);
      reject(new Error('the channel was disposed'));
    }
    this.limits.clear();
    for (const sessionId of [...this.sessions.keys()]) this.drop(sessionId);
  }
}

module.exports = {
  InputChannel, STATES, SETTLE_MS, READY_FLOOR_MS, CONFIRM_MS, ANSWER_CONFIRM_MS, ANSWER_MAX_MS, FLUSH_MS, ROW_MS, OPEN_MS, SEND_MAX_MS, DIALOG_WAIT_MS, STEP_MAX_MS, STOP_RETRY_MS, TRACK_POLL_MS, isDialog, isWaiting, turnRunning,
};
