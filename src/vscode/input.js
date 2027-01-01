'use strict';
// The input channel of the Familiar chat panel on Visual Studio Code (epic E4): the thin adapter that gives the core `InputChannel` its
// terminal, its transcript reads and its view of `claude agents --json`. All rules live in src/core/input-channel.js. The terminal is
// created with `hideFromUser: true` and runs `claude attach <job id>` through the same spawn plan as every other terminal of Familiar
// (a Windows shim resolved or refused). On POSIX it attaches at the size the session has now, so no other client's layout changes
// (core/attach-plan.js), and it is closed as soon as the session takes another size. It is shown only for a terminal step (DV-3).
const os = require('os');
const vscode = require('vscode');
const { Terminal } = require('@xterm/headless');
const { host, ids, model, sources } = require('../core');
const loginEnv = require('../core/login-env');
const { CommandRegistry, check } = require('../core/input-commands');
const { commandStamp } = require('../core/command-stamp');
const { InputChannel } = require('../core/input-channel');
const { AnswerGateway } = require('../core/answer-gateway');
const { OpenCalls } = require('../core/open-calls');
const { dialogReader } = require('../core/dialog-reader');
const { modeReader } = require('../core/mode-screen');
const { lookAtScreen } = require('../core/screen-snapshot');
const { driveRewind, rewindScreen } = require('../core/rewind-screen');
const { boxText } = require('../core/prompt-box');
const { readPanel, buttonAt } = require('../core/plugin-panel');
const { closableScreen } = require('../core/cli-screens');
const probes = require('../core/input-probe');
const { sessionScreen } = require('../core/session-screen');
const { FileOrder } = require('../core/delivery-match');
const { waitingPlan } = require('../core/waiting-plan');
const attachGroup = require('../core/attach-group');
const { attachLaunch } = require('../core/attach-plan');
const { sessionSize, sizeWatch } = require('../core/session-size');
const { watchAttachReady } = require('../core/attach-ready');
const panelTrust = require('../core/panel-trust');
const sessionState = require('../core/session-state');
const { RecordTail } = require('../core/record-tail');
const { locateTranscript } = require('../core/panel-follow');
const lock = require('../core/lock');
const { readLines } = require('../core/util');
const { isTrusted, requireTrust } = require('./cli');

const TERMINAL_NAME = 'Familiar input';
/** The outcomes of a send after which the message is on its way. */
const WENT_OUT = new Set(['sent', 'queued', 'unconfirmed']);
const TAIL_BYTES = 262144;
/** A line of a transcript that may be an input or a queue entry holds one of these. */
const INPUT_MARKS = ['"user"', '"queued_command"', '"local_command"', '"queue-operation"'];
/** How many transcripts keep a reader (each holds at most the window): enough for every open panel. */
const TAILS_KEPT = 16;
/** A session folder that does not answer a `stat` in this time (a dead share) is treated as gone: the terminal starts in the default folder. */
const FOLDER_CHECK_MS = 500;
/** `claude agents --json` is read fresh for a dialog or a stop, but not more often than this for the footer. */
const FOOTER_MAX_AGE_MS = 1500;
/** A confirm poll reads the transcript every 100 ms; the folder behind it changes only after `/cd`, so a listing this old is enough. */
const PROBE_MAX_AGE_MS = 5000;
/** How long a look waits for the CLI's effort line: an attach to type the command (about 2.5 s) and the CLI's answer. */
const EFFORT_LOOK_MS = 12000;
/** How often an open attach checks that the session still has its size. */
const SIZE_WATCH_MS = 1000;
/** A job without a process has no client to disturb: its attach wakes it at this size. */
const SLEEPING_SIZE = Object.freeze({ cols: 120, rows: 40 });

/** The longest piece Visual Studio Code 1.94 hands to the pty as it is; it cuts a longer input itself, even between the two halves of one character. */
const PIECE_CHARS = 50;
/** A character outside the Basic Multilingual Plane (an emoji): two UTF-16 units that must reach the terminal together. */
const SURROGATE = /[\ud800-\udbff]/;

/**
 * Write `bytes` to `terminal`. Visual Studio Code 1.94, the oldest supported, cuts an input into 50 units and encodes each on its own, so an emoji
 * on a cut arrives as two replacement characters: text that holds one is handed over in pieces that never split it. O(length).
 */
function writeWhole(terminal, bytes) {
  if (bytes.length <= PIECE_CHARS || !SURROGATE.test(bytes)) {
    terminal.sendText(bytes, false);
    return;
  }
  for (let at = 0; at < bytes.length;) {
    let end = Math.min(bytes.length, at + PIECE_CHARS);
    if (end < bytes.length && SURROGATE.test(bytes[end - 1])) end -= 1;
    terminal.sendText(bytes.slice(at, end), false);
    at = end;
  }
}

/** A VS Code terminal as the channel's `{ write, show, hide, dispose, isClosed }`; `signal` (core/attach-ready.js) gives it `ready`, the CLI's own sign that it started. */
function wrap(terminal, closed, signal) {
  return {
    write: (bytes) => writeWhole(terminal, bytes),
    // Resolves the process id once the process exists (undefined when it did not start): the channel writes nothing before.
    started: terminal.processId,
    show: () => terminal.show(false),
    hide: () => terminal.hide(),
    ready: signal ? signal.ready : undefined,
    dispose: () => {
      if (signal) signal.dispose();
      terminal.dispose();
    },
    isClosed: () => closed.has(terminal) || terminal.exitStatus !== undefined,
  };
}

/**
 * Closes `channelTerminal` once `sizeNow()` no longer answers `size`: another client resized the session or attached at its own size, and
 * an attach left at the old size would be the one the CLI falls back to when a further client detaches. Its end also ends the job's other
 * Familiar attaches, and theirs ends it (core/attach-group.js). A size that cannot be read is looked at again (`sizeWatch`), and never ends an
 * attach that is being written to. One timer at a time.
 */
function closedOnResize(channelTerminal, jobId, size, sizeNow, everyMs) {
  let timer;
  let ended = false;
  let leave;
  const end = () => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    channelTerminal.dispose();
    leave();
  };
  let shown = false;
  let busy = false;
  leave = attachGroup.join(jobId, end, () => shown || busy);
  const fits = sizeWatch(size, () => busy);
  const check = async () => {
    const now = await sizeNow().catch(() => undefined);
    if (ended) return;
    if (fits(now) && !channelTerminal.isClosed()) (timer = setTimeout(check, everyMs)).unref();
    else end();
  };
  (timer = setTimeout(check, everyMs)).unref();
  return {
    ...channelTerminal,
    show: () => { shown = true; channelTerminal.show(); },
    hide: () => { shown = false; channelTerminal.hide(); },
    inUse: (on) => { busy = on; },
    dispose: end,
    isClosed: () => ended || channelTerminal.isClosed(),
  };
}

class PanelInput {
  /**
   * `claudePath()` returns the program; `agents` is the `AgentsSource`; `configDir` the CLI's config folder; `onDelivery(sessionId, clientId,
   * state)` and `onStep(sessionId, 'shown' | 'returned')` report to the panels; `showAttach(target)` opens the user's own attach terminal (core/input-channel.js). `beforeAttach(args, cwd)` runs before an attach, which wakes a job that has no process. `runner`, `openTerminal`, `platform`, `sizeOf` and `sizeWatchMs` are test seams.
   */
  constructor({ life, claudePath, agents, configDir = host.configDir(), folders = () => [], beforeAttach = async () => undefined, cliVersion = () => undefined, onDelivery, onDrawn, onStep, showAttach, runner = host.run, openTerminal, platform = process.platform, sizeOf = sessionSize, sizeWatchMs = SIZE_WATCH_MS,
    acquireWalkLock = (sessionId) => lock.acquire(sessionId, { dir: `${lock.defaultDir()}-walk` }) }) {
    this.life = life;
    this.claudePath = claudePath;
    this.agents = agents;
    this.configDir = configDir;
    this.folders = folders;
    this.beforeAttach = beforeAttach;
    this.platform = platform;
    this.sizeOf = sizeOf;
    this.sizeWatchMs = sizeWatchMs;
    this.available = true;
    this.registry = new CommandRegistry(claudePath, { runner, stamp: (cwd) => commandStamp(cwd, this.configDir, { stops: [...this.folders(), os.homedir()] }) });
    this.closed = new WeakSet();
    this.tails = new Map();
    this.subscription = vscode.window.onDidCloseTerminal((terminal) => this.closed.add(terminal));
    this.channel = new InputChannel({
      openTerminal: openTerminal || ((target) => this.open(target)),
      // On POSIX the attach has the session's size and closes when that changes, so it may stay while a turn runs and Stop is then immediate.
      keepWhileWorking: platform !== 'win32',
      probe: (sessionId) => this.records(sessionId, { maxAgeMs: PROBE_MAX_AGE_MS }),
      // `fresh` marks the read that guards a write; it must reach the listing.
      agentRow: (sessionId, options) => this.agentRow(sessionId, { fresh: Boolean(options && options.fresh) }),
      // Read before every rewind key; a job file that cannot be read refuses the key.
      jobNeeds: async (jobId) => {
        const read = await sources.readJobState(this.configDir, jobId);
        if (!read) throw new Error('the job file cannot be read');
        return read.job.needs;
      },
      checkText: async (sessionId, text) => this.checkText(sessionId, text),
      readBox: (sessionId) => this.boxScreen(sessionId, () => boxText),
      onDelivery,
      onDrawn,
      onStep,
      showAttach,
      acquireWalkLock,
    });
    const records = (sessionId) => this.records(sessionId, { maxAgeMs: PROBE_MAX_AGE_MS });
    this.openCalls = new OpenCalls({ locate: (sessionId) => this.locate(sessionId) });
    // The dialog on the screen, read right before a key (condition B5): without it no key is written.
    const screen = dialogReader({ row: (sessionId) => this.agentRow(sessionId, { maxAgeMs: PROBE_MAX_AGE_MS }), claudePath, cliVersion, Terminal, platform });
    this.rewinder = rewindScreen({ row: (sessionId) => this.agentRow(sessionId, { maxAgeMs: PROBE_MAX_AGE_MS }), claudePath, cliVersion, Terminal, platform });
    // Waits for the line of a level: the look starts before the command is typed, and the typing needs an attach of its own.
    this.effortScreen = sessionScreen({ row: (sessionId) => this.agentRow(sessionId, { maxAgeMs: PROBE_MAX_AGE_MS }), claudePath, Terminal, platform, look: (options) => lookAtScreen({ ...options, waitMs: EFFORT_LOOK_MS }) });
    this.boxScreen = sessionScreen({ row: (sessionId) => this.agentRow(sessionId, { maxAgeMs: PROBE_MAX_AGE_MS }), claudePath, Terminal, platform });
    this.modes = modeReader({ row: (sessionId) => this.agentRow(sessionId, { maxAgeMs: PROBE_MAX_AGE_MS }), claudePath, Terminal, platform });
    // The key route of the approval cards (decision D-9a): the only caller of `channel.answer`. Off unless the user setting is on.
    this.gateway = new AnswerGateway({
      channel: this.channel,
      enabled: () => this.keyAnswers(),
      needs: (sessionId) => this.needs(sessionId),
      cliVersion,
      signature: (sessionId, call) => screen.read(sessionId, call),
      shown: (sessionId, calls) => screen.readAny(sessionId, calls),
      readable: screen.supported,
      open: this.openCalls,
    });
    this.answers = { gateway: this.gateway, records, enabled: () => this.keyAnswers(), open: this.openCalls, needs: (sessionId) => this.needs(sessionId), plan: async (sessionId) => waitingPlan(await records(sessionId), this.configDir) };
  }

  /** The setting `familiar.cards.keyAnswers` (a user setting only: its scope is `machine`, so a workspace cannot turn it on). */
  keyAnswers() {
    return vscode.workspace.getConfiguration('familiar').get('cards.keyAnswers') === true;
  }

  /** The `needs` line of the session's job file (undocumented; one optional signal of the pre-flight), or undefined. */
  async needs(sessionId) {
    const row = await this.agentRow(sessionId, { maxAgeMs: this.timedAge(PROBE_MAX_AGE_MS) });
    const read = row && await sources.readJobState(this.configDir, row.jobId);
    return read && read.job && typeof read.job.needs === 'string' ? read.job.needs : undefined;
  }

  /**
   * The size the job's session has now: `SLEEPING_SIZE` when the job has no process, undefined when its terminal cannot be read. A listing
   * that shows no process is read again fresh before that is believed.
   */
  async attachSize(jobId) {
    const read = async (options) => {
      const rows = await (typeof this.agents.listLight === 'function' ? this.agents.listLight(options) : this.agents.list(options));
      return rows.find((r) => r.id === jobId && r.pid);
    };
    const live = await read({ maxAgeMs: PROBE_MAX_AGE_MS }) || await read({ maxAgeMs: 0, fresh: true });
    return live ? this.sizeOf(live.pid, { platform: this.platform }) : SLEEPING_SIZE;
  }

  /** The attached, hidden terminal of a job. Refused in Restricted Mode (a terminal runs the CLI in a folder). */
  async open({ jobId, cwd }) {
    if (!ids.isJobId(jobId) || !requireTrust('Typing into a session')) throw new Error('the session cannot be attached');
    await this.beforeAttach(['attach', jobId], cwd);
    const plan = await host.spawnPlan(this.claudePath(), ['attach', jobId]);
    const sized = this.platform !== 'win32';
    const size = sized ? await this.attachSize(jobId) : undefined;
    const launch = attachLaunch(plan, size, { platform: this.platform });
    if (!launch) throw new Error('the size of the session cannot be read, so it is not attached');
    // Hidden and only an attach, which works from any folder: one VS Code would rewrite is left out, as a missing one is.
    const folder = cwd && !ids.holdsVariable(cwd) && await host.isDirectoryWithin(cwd, FOLDER_CHECK_MS) ? cwd : undefined;
    // The watch starts right before the terminal, so the attach's own file is the first new one; it never fails the open.
    const signal = await watchAttachReady(this.configDir).catch(() => undefined);
    const terminal = vscode.window.createTerminal({
      name: TERMINAL_NAME, shellPath: launch.file, shellArgs: launch.args, env: loginEnv.terminalEnv(launch.env), cwd: folder, hideFromUser: true, isTransient: true,
    });
    const attached = wrap(terminal, this.closed, signal);
    return sized ? closedOnResize(attached, jobId, size, () => this.attachSize(jobId), this.sizeWatchMs) : attached;
  }

  /** `{ jobId, cwd, state, waitingFor }` of the session's live background job from a fresh listing, or undefined. */
  async agentRow(sessionId, { maxAgeMs = 0, fresh = false } = {}) {
    // Typing needs no process marks: the light listing skips the process snapshot (a PowerShell query on Windows).
    const rows = await (typeof this.agents.listLight === 'function' ? this.agents.listLight({ maxAgeMs, fresh }) : this.agents.list({ maxAgeMs }));
    const mine = rows.filter((r) => r.sessionId === sessionId && r.kind === 'background' && ids.isJobId(r.id));
    const row = mine.find((r) => r.pid) || mine.find((r) => model.isRunningJob(r));
    if (!row) return undefined;
    return { jobId: row.id, cwd: row.cwd, state: model.stateOf({ ...row, inPanel: false, inOtherWindow: false }), waitingFor: typeof row.waitingFor === 'string' ? row.waitingFor : undefined, row };
  }

  /** The listing age a timer may accept (`AgentsSource.timedAge`). */
  timedAge(ms) {
    return typeof this.agents.timedAge === 'function' ? this.agents.timedAge(ms) : ms;
  }

  /** Who holds the session outside Familiar (`session-state.holderOf`): a name for the read-only line, or null. A listing that fails says nobody. */
  async holder(sessionId, { maxAgeMs = 0 } = {}) {
    const rows = await this.agents.list({ maxAgeMs }).catch(() => []);
    return sessionState.holderOf(rows, sessionId);
  }

  /** The incremental reader of a transcript's end (one per file, the least recently used dropped beyond TAILS_KEPT so memory stays bounded). */
  tailOf(file) {
    let tail = this.tails.get(file);
    this.tails.delete(file);
    if (!tail) tail = new RecordTail(file, { windowBytes: TAIL_BYTES });
    this.tails.set(file, tail);
    if (this.tails.size > TAILS_KEPT) this.tails.delete(this.tails.keys().next().value);
    return tail;
  }

  /** The parsed tail of the session's transcript, found again by session id from the listing's current folder (`/cd` moves the file). */
  async locate(sessionId, { cwd, maxAgeMs = FOOTER_MAX_AGE_MS } = {}) {
    const row = await this.agentRow(sessionId, { maxAgeMs: maxAgeMs > 0 ? this.timedAge(maxAgeMs) : 0 });
    // A session can work in another folder than the one it was started in (`/cd`, a worktree): the file is then found by its id.
    return locateTranscript(sessionId, { configDir: this.configDir, hint: (row && row.cwd) || cwd });
  }

  async records(sessionId, options) {
    const file = await this.locate(sessionId, options);
    if (!file) return [];
    try {
      return await this.tailOf(file).read();
    } catch {
      return [];
    }
  }

  /**
   * The commands and skills of folder `cwd`, read without a model turn and without a session; undefined when they cannot be read. The probe
   * runs the CLI in that folder (its hooks and MCP servers start), so it runs only in a trusted window and for a folder that passes the same
   * rule as the diff count (E2, panel-trust); otherwise nothing is spawned and the static lists stand in. `refresh` (the `/` menu opened)
   * reads the list again when a skill or command folder changed since.
   */
  async commands(cwd, { refresh = false } = {}) {
    const trust = panelTrust.folderTrust(cwd, { workspaceTrusted: isTrusted(), folders: this.folders() });
    if (trust !== panelTrust.TRUSTED) return undefined;
    return (refresh ? this.registry.refresh(cwd) : this.registry.commands(cwd)).catch(() => undefined);
  }

  /** What a typed text is (see `check`): no command is refused, so no list is needed here. */
  async checkText(sessionId, text) {
    return check(text);
  }

  /** `held` (login-held.js) says in the chat when the session a message went to still has a removed login. */
  useLoginNotice(held) {
    this.loginHeld = held;
  }

  async send(sessionId, text, options) {
    const result = await this.channel.send(sessionId, text, options);
    // Not waited for: no message is held back for the look at its login.
    if (this.loginHeld && WENT_OUT.has(result.status)) this.loginHeld.tell(sessionId);
    // These commands change the list of commands: read it again next time.
    if (/^\s*\/(reload-skills|reload-plugins|add-dir)\b/.test(text)) this.registry.byFolder.clear();
    return result;
  }

  /** What the page is about to be given of the session's inputs, and which waiting messages they hold (input-channel.js `drawn`). */
  drawn(sessionId, inputs, options) {
    return this.channel.drawn(sessionId, inputs, options);
  }

  /** Messages an earlier page of the chat left, from now on taken by the records that hold them. */
  expect(sessionId, messages) {
    this.channel.expect(sessionId, messages);
  }

  /** The user changed or removed a message that was never seen: no record is given to it any more (input-channel.js `unfollow`). */
  unfollow(clientId) {
    this.channel.unfollow(clientId);
  }

  /** The session was deleted: what is known of its transcript goes. */
  leave(sessionId) {
    this.channel.leave(sessionId);
  }

  adopt(sessionId, clientId, text, sentAt) {
    this.channel.adopt(sessionId, clientId, text, sentAt);
  }

  /** The job's session id changed: the messages still waiting go along (input-channel.js `moved`). */
  moved(from, to) {
    return this.channel.moved(from, to);
  }

  /**
   * The ids of `items` (`{ id, text, sentAt, unconfirmed }`; `text` as it was typed, with its mentions) that a record of the session's whole transcript took:
   * asked once, after a reload, when the record may be far above the tail. The others are waited for from now on, unless the user changed or removed one
   * meanwhile. A stream, O(file) time and one line of memory.
   */
  async delivered(sessionId, items) {
    this.channel.expect(sessionId, items.map(({ id, text, sentAt, unconfirmed }) => ({ clientId: id, text, sentAt, lost: unconfirmed === true })));
    const row = await this.agentRow(sessionId, { maxAgeMs: FOOTER_MAX_AGE_MS }).catch(() => undefined);
    const file = await locateTranscript(sessionId, { configDir: this.configDir, hint: row && row.cwd });
    if (file) await this.offerFile(sessionId, file).catch(() => undefined);
    return new Set(items.filter((i) => this.channel.isTaken(sessionId, i.id)).map((i) => i.id));
  }

  /** Hand every input of `file` to the session's ledger, in file order and one line at a time (a line may hold a megabyte), until no message waits. */
  async offerFile(sessionId, file) {
    const order = new FileOrder();
    for await (const line of readLines(file)) {
      if (!this.channel.awaits(sessionId)) return;
      if (INPUT_MARKS.some((mark) => line.includes(mark))) this.channel.offer(sessionId, order.sources(probes.parseTail(line)));
    }
  }

  stop(sessionId) {
    return this.channel.stop(sessionId);
  }

  retry(clientId) {
    return this.channel.retry(clientId);
  }

  pressMode(sessionId, wanted) {
    return this.channel.pressMode(sessionId, wanted);
  }

  /** Run `task` as one write of the session (input-channel.js `exclusive`). */
  exclusive(sessionId, task, maxMs) {
    return this.channel.exclusive(sessionId, task, maxMs);
  }

  turnStarting(sessionId) {
    return this.channel.turnStarting(sessionId);
  }

  modeScreenSupported() {
    return this.modes.supported();
  }

  /** The permission mode on the session's screen, or undefined. */
  screenMode(sessionId) {
    return this.modes.read(sessionId);
  }

  /** The plugin panel as one read of the session's screen shows it (plugin-panel.js `readPanel`), undefined where it cannot be read. */
  screenPluginPanel(sessionId) {
    return this.boxScreen(sessionId, () => (rows, _cols, term) => readPanel(rows, term)).catch(() => undefined);
  }

  /** Show the plugin panel that was hidden in the CLI (input-channel.js `showPanel`). Where no screen can be read, nothing is written. */
  showPluginPanel(sessionId) {
    return this.channel.showPanel(sessionId, () => this.screenPluginPanel(sessionId));
  }

  /** Press the `n`-th button named `label` that a plugin drew, while its panel still says what the user saw (`sign`; input-channel.js `pressPanel`). */
  pressPluginButton(sessionId, { label, n, sign }) {
    const match = (rows, _cols, term) => {
      const panel = readPanel(rows, term);
      return panel === undefined ? undefined : { panel, button: panel && panel.sign === sign ? buttonAt(rows, term, label, n) : undefined };
    };
    return this.channel.pressPanel(sessionId, () => this.boxScreen(sessionId, () => match).catch(() => undefined));
  }

  addDir(sessionId, folder) {
    return this.channel.addDir(sessionId, folder);
  }

  /**
   * True when the session's screen shows that the CLI set the effort to `level`, waiting for it: the only sign of a `/effort` typed while a turn
   * works (CLI 2.1.357 writes no record then). False where no screen can be read.
   */
  async effortShown(sessionId, level) {
    const match = () => (rows) => (probes.effortOnScreen(rows) === level ? true : undefined);
    return Boolean(await this.effortScreen(sessionId, match).catch(() => undefined));
  }

  rewindSupported() {
    return this.rewinder.supported();
  }

  /** Rewind to the prompt `plan` names (rewind-screen.js `driveRewind`), with the keys gated by the channel. */
  rewind(sessionId, plan) {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    return this.channel.rewind(sessionId, (press) => driveRewind({ press, sleep, now: Date.now, look: (match) => this.rewinder.look(sessionId, match) }, plan));
  }

  reveal(sessionId) {
    return this.channel.reveal(sessionId);
  }

  /** Close the screen a command left open (input-channel.js `closeScreen`). Where no screen can be read, nothing is written. */
  closeScreen(sessionId) {
    return this.channel.closeScreen(sessionId, async () => await this.rewinder.look(sessionId, closableScreen) !== undefined);
  }

  poll() {
    return this.channel.poll();
  }

  /** The session's transcript grew: a send that waits to see its message reads the transcript now. */
  wake(sessionId) {
    this.channel.wake(sessionId);
  }

  get tracking() {
    return this.channel.tracking;
  }

  /** Dispose every terminal and timer. The background sessions keep running. */
  dispose() {
    this.channel.dispose();
    this.subscription.dispose();
  }
}

module.exports = { PanelInput, wrap, TERMINAL_NAME };
