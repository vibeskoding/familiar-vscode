'use strict';
// The input channel of the Familiar chat panel on Visual Studio Code (epic E4): the thin adapter that gives the core `InputChannel` its
// terminal, its transcript reads and its view of `claude agents --json`. All rules live in src/core/input-channel.js. The terminal is
// created with `hideFromUser: true` and runs `claude attach <job id>` through the same spawn plan as every other terminal of Familiar
// (a Windows shim resolved or refused) and, on POSIX, behind a `sh` that widens its pty so the panel never shrinks another client's layout
// (core/attach-plan.js). It lives only for the duration of a send; it is shown only for a terminal step (DV-3).
const vscode = require('vscode');
const { Terminal } = require('@xterm/headless');
const { host, ids, model, sources } = require('../core');
const { CommandRegistry, check } = require('../core/input-commands');
const { InputChannel } = require('../core/input-channel');
const { AnswerGateway } = require('../core/answer-gateway');
const { OpenCalls } = require('../core/open-calls');
const { dialogReader } = require('../core/dialog-reader');
const { modeReader } = require('../core/mode-screen');
const { attachLaunch } = require('../core/attach-plan');
const { watchAttachReady } = require('../core/attach-ready');
const panelTrust = require('../core/panel-trust');
const sessionState = require('../core/session-state');
const { RecordTail } = require('../core/record-tail');
const { locateTranscript } = require('../core/panel-follow');
const { readLines } = require('../core/util');
const { isTrusted, requireTrust } = require('./cli');

const TERMINAL_NAME = 'Familiar input';
const TAIL_BYTES = 262144;
/** How many transcripts keep a reader (each holds at most the window): enough for every open panel. */
const TAILS_KEPT = 16;
/** A session folder that does not answer a `stat` in this time (a dead share) is treated as gone: the terminal starts in the default folder. */
const FOLDER_CHECK_MS = 500;
/** `claude agents --json` is read fresh for a dialog or a stop, but not more often than this for the footer. */
const FOOTER_MAX_AGE_MS = 1500;
/** A confirm poll reads the transcript every 100 ms; the folder behind it changes only after `/cd`, so a listing this old is enough. */
const PROBE_MAX_AGE_MS = 5000;

/** A VS Code terminal as the channel's `{ write, show, hide, dispose, isClosed }`; `signal` (core/attach-ready.js) gives it `ready`, the CLI's own sign that it started. */
function wrap(terminal, closed, signal) {
  return {
    write: (bytes) => terminal.sendText(bytes, false),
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

class PanelInput {
  /**
   * `claudePath()` returns the program; `agents` is the `AgentsSource`; `configDir` the CLI's config folder; `onDelivery(sessionId, clientId,
   * state)` and `onStep(sessionId, 'shown' | 'returned')` report to the panels. `runner`, `openTerminal` and `platform` are test seams.
   */
  constructor({ life, claudePath, agents, configDir = host.configDir(), folders = () => [], cliVersion = () => undefined, onDelivery, onStep, runner = host.run, openTerminal, platform = process.platform }) {
    this.life = life;
    this.claudePath = claudePath;
    this.agents = agents;
    this.configDir = configDir;
    this.folders = folders;
    this.platform = platform;
    this.available = true;
    this.registry = new CommandRegistry(claudePath, { runner });
    this.closed = new WeakSet();
    this.tails = new Map();
    this.subscription = vscode.window.onDidCloseTerminal((terminal) => this.closed.add(terminal));
    this.channel = new InputChannel({
      openTerminal: openTerminal || ((target) => this.open(target)),
      // Wide on POSIX (attach-plan): the terminal cannot shrink another client, so it may stay while a turn runs and Stop is then immediate.
      keepWhileWorking: platform !== 'win32',
      probe: (sessionId) => this.records(sessionId, { maxAgeMs: PROBE_MAX_AGE_MS }),
      // `fresh` marks the read that guards a write; it must reach the listing.
      agentRow: (sessionId, options) => this.agentRow(sessionId, { fresh: Boolean(options && options.fresh) }),
      checkText: async (sessionId, text) => this.checkText(sessionId, text),
      onDelivery,
      onStep,
    });
    const records = (sessionId) => this.records(sessionId, { maxAgeMs: PROBE_MAX_AGE_MS });
    this.openCalls = new OpenCalls({ locate: (sessionId) => this.locate(sessionId) });
    // The dialog on the screen, read right before a key (condition B5): without it no key is written.
    const screen = dialogReader({ row: (sessionId) => this.agentRow(sessionId, { maxAgeMs: PROBE_MAX_AGE_MS }), claudePath, cliVersion, Terminal, platform });
    this.modes = modeReader({ row: (sessionId) => this.agentRow(sessionId, { maxAgeMs: PROBE_MAX_AGE_MS }), claudePath, Terminal, platform });
    // The key route of the approval cards (decision D-9a): the only caller of `channel.answer`. Off unless the user setting is on.
    this.gateway = new AnswerGateway({
      channel: this.channel,
      enabled: () => this.keyAnswers(),
      needs: (sessionId) => this.needs(sessionId),
      cliVersion,
      signature: (sessionId, call) => screen.read(sessionId, call),
      readable: screen.supported,
      open: this.openCalls,
    });
    this.answers = { gateway: this.gateway, records, enabled: () => this.keyAnswers(), open: this.openCalls, needs: (sessionId) => this.needs(sessionId) };
  }

  /** The setting `familiar.cards.keyAnswers` (a user setting only: its scope is `machine`, so a workspace cannot turn it on). */
  keyAnswers() {
    return vscode.workspace.getConfiguration('familiar').get('cards.keyAnswers') === true;
  }

  /** The `needs` line of the session's job file (undocumented; one optional signal of the pre-flight), or undefined. */
  async needs(sessionId) {
    const row = await this.agentRow(sessionId, { maxAgeMs: PROBE_MAX_AGE_MS });
    const read = row && await sources.readJobState(this.configDir, row.jobId);
    return read && read.job && typeof read.job.needs === 'string' ? read.job.needs : undefined;
  }

  /** The attached, hidden terminal of a job. Refused in Restricted Mode (a terminal runs the CLI in a folder). */
  async open({ jobId, cwd }) {
    if (!ids.isJobId(jobId) || !requireTrust('Typing into a session')) throw new Error('the session cannot be attached');
    const launch = attachLaunch(await host.spawnPlan(this.claudePath(), ['attach', jobId]), { platform: this.platform });
    const folder = cwd && await host.isDirectoryWithin(cwd, FOLDER_CHECK_MS) ? cwd : undefined;
    // The watch starts right before the terminal, so the attach's own file is the first new one; it never fails the open.
    const signal = await watchAttachReady(this.configDir).catch(() => undefined);
    const terminal = vscode.window.createTerminal({
      name: TERMINAL_NAME, shellPath: launch.file, shellArgs: launch.args, cwd: folder, hideFromUser: true, isTransient: true,
    });
    return wrap(terminal, this.closed, signal);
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
    const row = await this.agentRow(sessionId, { maxAgeMs });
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
   * The commands of the session's folder, read without a model turn; undefined when they cannot be read. The probe runs the CLI in that folder
   * (its hooks and MCP servers start), so it runs only in a trusted window and for a folder that passes the same rule as the diff count
   * (E2, panel-trust); otherwise nothing is spawned and the static lists stand in.
   */
  async commands(sessionId) {
    const row = await this.agentRow(sessionId, { maxAgeMs: FOOTER_MAX_AGE_MS });
    if (!row) return undefined;
    const trust = panelTrust.folderTrust(row.cwd, { workspaceTrusted: isTrusted(), folders: this.folders() });
    if (!isTrusted() || trust !== panelTrust.TRUSTED) return undefined;
    return this.registry.commands(row.cwd).catch(() => undefined);
  }

  /** What a typed text is (see `check`): no command is refused, so no list is needed here. */
  async checkText(sessionId, text) {
    return check(text);
  }

  async send(sessionId, text, options) {
    const result = await this.channel.send(sessionId, text, options);
    // These commands change the list of commands: read it again next time.
    if (/^\s*\/(reload-skills|reload-plugins|add-dir)\b/.test(text)) this.registry.byFolder.clear();
    return result;
  }

  drawn(sessionId, items) {
    return this.channel.drawn(sessionId, items);
  }

  adopt(sessionId, clientId, text, sentAt) {
    this.channel.adopt(sessionId, clientId, text, sentAt);
  }

  /**
   * The ids of `items` (`{ id, text, sentAt }`) whose prompt the whole transcript shows, one record per item: used once, after a reload, when the
   * record may be far above the tail. A stream, O(file) time and one line of memory.
   */
  async delivered(sessionId, items) {
    const found = new Set();
    const row = await this.agentRow(sessionId, { maxAgeMs: FOOTER_MAX_AGE_MS }).catch(() => undefined);
    const file = await locateTranscript(sessionId, { configDir: this.configDir, hint: row && row.cwd });
    if (!file) return found;
    const waiting = items.map((i) => ({ ...i, key: probes.matchKey(i.text) }));
    try {
      for await (const line of readLines(file)) {
        if (!waiting.length) break;
        if (!line.includes('"user"') && !line.includes('"queued_command"')) continue;
        for (const record of probes.parseTail(line)) {
          if (probes.inputKind(record) !== 'prompt') continue;
          const says = probes.matchKey(probes.userText(record));
          // One record can hold several queued messages (the CLI joins them).
          for (let at = waiting.length - 1; at >= 0; at -= 1) {
            const w = waiting[at];
            if (Date.parse(record.timestamp) >= w.sentAt && w.key && says.includes(w.key)) found.add(waiting.splice(at, 1)[0].id);
          }
        }
      }
    } catch {
      return found;
    }
    return found;
  }

  stop(sessionId) {
    return this.channel.stop(sessionId);
  }

  retry(clientId) {
    return this.channel.retry(clientId);
  }

  pressMode(sessionId) {
    return this.channel.pressMode(sessionId);
  }

  modeScreenSupported() {
    return this.modes.supported();
  }

  /** The permission mode on the session's screen, or undefined. */
  screenMode(sessionId) {
    return this.modes.read(sessionId);
  }

  addDir(sessionId, folder) {
    return this.channel.addDir(sessionId, folder);
  }

  reveal(sessionId) {
    return this.channel.reveal(sessionId);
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
