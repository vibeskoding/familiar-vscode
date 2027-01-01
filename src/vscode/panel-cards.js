'use strict';
// The cards of the Familiar chat panel (epic E5): approval, question and plan cards. Every session that runs the approval hook (media/hook) writes
// its requests into ONE spool folder shared by all windows (E5b B7); this class listens to it for its window, routes each request to the tab of
// the request's session by the session id inside it, and writes the signed decision the hook prints. A request whose session has no tab here
// is kept until a tab for that session opens (the hook waits for a window, see media/hook), so a request that arrived while the tab was closed
// or the page was rebuilt becomes a card when the tab is ready. The hook is installed per session (`sessionSettings`, Familiar's own file) and,
// with the user's consent, also once for every session (src/core/watch-all.js). The panel owns no decision: it builds each one from the request
// the hook stored, and the page only sends a choice. The state of a session (watched, not watched, a request waits) goes to the header's approvals button (src/core/approvals.js).
// Complexity: O(cards of one session) per event; memory is the pending cards plus at most MAX_HISTORY resolved ones per open tab, and the
// requests of sessions with no tab (each is a live hook that waits; none is dropped).
const notify = require('./notify');
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const card = require('../core/card-model');
const cardProtocol = require('../core/card-protocol');
const hook = require('../core/hook-protocol');
const { HookSpool, ensureFolder } = require('../core/hook-spool');
const { SessionFiles } = require('../core/terminal-waiting');
const { TerminalCards } = require('./panel-terminal');
const { PlanFiles } = require('./panel-plan-edit');
const { PlanOutcomes } = require('../core/card-outcomes');
const hookSettings = require('../core/hook-settings');
const hookProgram = require('../core/hook-program');
const spoolAuth = require('../core/spool-auth');
const panelProtocol = require('../core/panel-protocol');
const { planKey, feedbackMessage } = require('../core/plan-review');
const copyTable = require('../core/card-copy');
const panelCopy = require('../core/panel-copy');
const approvals = require('../core/approvals');
const { WaitingCards, jobRow } = require('./panel-waiting');
const { HookAsked, TWIN_MS } = require('../core/hook-asked');
const { DecidedCalls, BY } = require('../core/decided-calls');
const { RequestGate } = require('../core/request-gate');
const { locateTranscript } = require('../core/panel-follow');

/** A decision that is not consumed by the hook within this time leaves the card "Not sent" with Retry (FC-CRD-09). */
const SEND_TIMEOUT_MS = 10000;
/** After a request file disappears, the hook's own end event is awaited this long before the card reads "Expired". */
const GONE_GRACE_MS = 1000;
/** The session events that expire what is still open, and the cause each lets a card name: a denial by the CLI is not a stopped turn. */
const TURN_ENDS = Object.freeze({ Stop: 'stopped', Interrupt: 'stopped', PermissionDenied: 'unknown' });
/** Spool folders and settings files untouched for this long belong to sessions that are gone. */
const STALE_FOLDER_MS = 14 * 24 * 60 * 60 * 1000;
const KEY = /^[A-Za-z0-9_-]{1,64}$/;
const BYPASS = 'bypassPermissions';
const PERMISSION_CHOICES = Object.freeze(['once', 'session', 'always', 'no', 'tell']);
const PLAN_CHOICES = Object.freeze(['approve', 'auto', 'revise', 'feedback']);
/** The outcome line of the CLI's first plan option, by the mode it switches to. */
const AUTO_OUTCOME = Object.freeze({ auto: 'auto', acceptEdits: 'autoEdits', bypassPermissions: 'autoBypass' });
const CLIENT = Object.freeze({ terminal: 'card.client.terminal', window: 'card.client.window' });
const APPROVALS = Object.freeze(['approve', 'auto']);

/** One open tab's cards: its store, its mode and its timers. */
class Rec {
  constructor(entry, now) {
    this.entry = entry;
    this.store = new card.CardStore({ now });
    this.sessionId = entry.state.sessionId;
    this.mode = undefined;
    /** True once the session was seen in Bypass: the CLI then offers Bypass as the first choice of a plan. */
    this.sawBypass = false;
    this.added = new Set();
    this.timers = new Map();
    this.cancelled = new Set();
    this.notice = 'none';
    /** The last `card.approvals` payload sent, as JSON: an equal one is not sent again. */
    this.approvals = '';
  }
}

/** The read-only cards of sessions in other terminals look at the CLI's session files at most this often per tab. */
const TERMINAL_LOOK_MS = 1000;

class PanelCards {
  /**
   * `panels` is `{ post(entry, message), entries (Map), fire(event), onEmit(listener) }` of the container. `storageDir` is where the spool
   * folders and settings files live (undefined: cards are off and `sessionSettings` throws). `hookDir` holds media/hook; its two programs are
   * copied into `<storage>/hook/bin` and run from there, so a running session keeps its hook when the extension updates. `keys` is the key
   * pair that signs decisions (`{ publicKey, privateKey }`, from the host's secret storage; `setKeys` supplies it later): without it the
   * cards are off, because no hook would print an unsigned decision. Seams: `openTerminal(sessionId)`, `openPlan(markdown, entry)` (the review tab),
   * `openText(text)`, `now`, `life` (timers), `spoolOptions` (scan and lease timing for tests). `answers` is `{ gateway, records(sessionId),
   * enabled() }` of the key route (panel-waiting.js); without it only hook cards exist. `planAuto(entry)` says which mode the CLI's first
   * plan option switches the session to (a key of AUTO_OUTCOME). `configDir` (the CLI's config folder) lets the read-only
   * cards of sessions Familiar cannot answer exist (panel-terminal.js); `terminalFiles` replaces its reader in tests. With `configDir` a request that another hook
   * or the terminal decided gives no card (core/request-gate.js), and a plan card can be edited in its file (panel-plan-edit.js; `planEditor` and
   * `planWatch` replace the editor calls and the file watcher in tests).
   */
  constructor({ panels, storageDir, hookDir, keys, life, openTerminal, openPlan = () => undefined, openText = openTextDocument, now = Date.now, spoolOptions = {}, answers, configDir, terminalFiles, planAuto = () => 'auto', execPath = process.execPath, programRisk, planEditor, planWatch }) {
    this.planAuto = planAuto;
    this.execPath = execPath;
    this.programRisk = programRisk;
    this.panels = panels;
    this.storageDir = storageDir;
    this.hookDir = hookDir;
    this.signer = keys ? spoolAuth.signerOf(keys) : undefined;
    this.windowId = `w${process.pid}`;
    this.life = life;
    this.openTerminal = openTerminal || (() => undefined);
    this.openPlan = openPlan;
    this.openText = openText;
    this.now = now;
    this.spoolOptions = spoolOptions;
    this.recs = new Map();
    this.spool = undefined;
    this.starting = undefined;
    /** Resolves when the start-up work of `register` (old files swept, hook programs copied, the spool listening) is done. */
    this.ready = Promise.resolve();
    /** Requests whose session has no tab in this window (yet), by card id: `{ id, request, digest, stamp }`. */
    this.unclaimed = new Map();
    /** How "watch all sessions" stands (src/core/watch-all.js `inspect`): `on` means every session has the hook. */
    this.watchAll = 'off';
    /** The two buttons of the popover (watch-all.js wires them; each asks or only removes). */
    this.onWatchAll = undefined;
    this.onStopAll = undefined;
    this.subscription = undefined;
    /** The comments of plans (core/plan-review.js `ReviewStore`), and a listener for a change of a session's plan card; the panel wires both. */
    this.reviews = undefined;
    this.onPlanChange = undefined;
    this.plans = new PlanFiles({ configDir, life, push: (rec, item) => this.push(rec, item), ...(planEditor ? { editor: planEditor } : {}), ...(planWatch ? { watch: planWatch } : {}) });
    /** How plans were answered (core/card-outcomes.js), for the transcript's plan row; `onPlanOutcome(sessionId)` hears of a new record. */
    this.outcomes = storageDir ? new PlanOutcomes({ dir: path.join(this.root, 'plan-outcomes'), now }) : undefined;
    this.onPlanOutcome = undefined;
    /** Called once the signing key is known and the spool listens (the terminal environment waits for it). */
    this.onKeys = undefined;
    /** Called when a tab of the panel attaches (the first-run question about the terminal cards hangs on it). */
    this.onTab = undefined;
    /** The terminal setting, as `{ enabled(), state() }` (terminal-cards.js); until it is wired the terminals count as off. */
    this.terminals = { enabled: () => false, state: () => 'off' };
    /** Runs the first-run consent question again and, on Turn On, sets the terminal setting (terminal-cards.js). */
    this.onTurnOn = undefined;
    /** Opens the Familiar settings filtered to the approvals (a seam for tests). */
    this.openSettings = () => vscode.commands.executeCommand('workbench.action.openSettings', 'familiar.cards');
    this.keyAnswers = () => Boolean(answers && answers.enabled());
    const files = terminalFiles || (configDir ? new SessionFiles(configDir, { sleep: (ms) => life.sleep(ms) }) : undefined);
    this.terminalCards = answers && files ? new TerminalCards({ held: (rec) => this.heldPrints(rec), files, records: answers.records, open: answers.open, now, push: (rec, item) => this.push(rec, item), foldersOf: (rec, request) => this.foldersOf(rec, request) }) : undefined;
    this.openCalls = answers && answers.open;
    /** What the hook was asked, every session's (the waiting cards tell the call the CLI's dialog is about from the calls that run). */
    this.asked = new HookAsked();
    const evidence = configDir && new DecidedCalls({ configDir, asked: this.asked, locate: (sessionId, hint) => locateTranscript(sessionId, { configDir, hint }) });
    /** Holds a request until it is clear that nobody else decides it, and watches it while it waits; undefined: every request is a card at once. */
    this.gate = evidence ? new RequestGate({ evidence, life, onOpen: (found) => this.route(found), onDecided: (found, seen) => this.onDecided(found, seen) }) : undefined;
    this.waiting = answers ? new WaitingCards({
      ...answers, life, now, held: (rec) => this.heldPrints(rec), push: (rec, item) => this.push(rec, item), foldersOf: (rec, request) => this.foldersOf(rec, request),
      evidence: (rec) => ({ covered: this.watchAll === 'on' || rec.covered === true, asked: this.asked.of(rec.sessionId) }),
    }) : undefined;
    // Among several open calls a key that grants needs every other call settled by the hook, by tool_use id (answer-gateway.js, review KR-1).
    if (answers && answers.gateway && typeof answers.gateway.setEvidence === 'function') answers.gateway.setEvidence((sessionId, callIds) => this.asked.settled(sessionId, callIds));
  }

  /** Everything of the cards lives under one folder of the extension's own storage. */
  get root() {
    return path.join(this.storageDir, 'hook');
  }

  get spoolRoot() {
    return path.join(this.root, 'spool');
  }

  /** One small file per session that was started from a draft: `<sessionId>` holds the key of the spool folder made for that draft. */
  get bindRoot() {
    return path.join(this.root, 'bind');
  }

  get settingsRoot() {
    return path.join(this.root, 'settings');
  }

  /** The one spool folder every hook of this editor profile writes to and every window listens to. */
  get sharedDir() {
    return path.join(this.spoolRoot, 'shared');
  }

  /** The copy of the hook programs that sessions run (see the constructor). */
  get binDir() {
    return path.join(this.root, 'bin');
  }

  /** The key pair that signs decisions arrived (after the host read its secret storage): the cards of the open tabs start. */
  setKeys(keys) {
    this.signer = spoolAuth.signerOf(keys);
    this.keysUnavailable = false;
    this.ready = this.ready.then(() => this.startSpool()).then(() => {
      for (const entry of this.panels.entries.values()) this.refresh(entry);
      if (this.onKeys) this.onKeys();
    });
    return this.ready;
  }

  /** The secret storage did not give a signing key (it never answered, or failed): no hook can print a signed decision, so cards stay off and the panel says so. A key that arrives later (`setKeys`) turns them on. */
  setKeysUnavailable() {
    if (this.signer) return;
    this.keysUnavailable = true;
    for (const entry of this.panels.entries.values()) this.refresh(entry);
  }

  /**
   * What the terminal plugin needs (src/vscode/terminal-env.js): the shared spool folder, the folder of the copied hook programs and the public
   * key; undefined until the signing key is known. Waits for the start-up work, so the hook programs exist.
   */
  async terminalInputs() {
    if (!this.storageDir || !this.signer) return undefined;
    await this.ready;
    for (const dir of [this.root, this.spoolRoot, this.sharedDir]) await ensureFolder(dir);
    return { spoolDir: this.sharedDir, hookDir: this.binDir, publicKey: this.signer.publicKey };
  }

  /** The user-level hook changed: every tab recomputes what it says. A session Familiar starts keeps its own settings file too (it waits for a tab that reopens; the two hooks of one prompt give one card). */
  setWatchAll(state) {
    this.watchAll = state;
    for (const entry of this.panels.entries.values()) this.refresh(entry);
  }

  /** Copy the two hook programs into `binDir` when they differ (once at activation, with async fs, never on the request path). */
  async syncHookFiles() {
    await ensureFolder(this.root);
    await ensureFolder(this.binDir);
    for (const name of [hookSettings.NODE_HOOK, hookSettings.SH_HOOK]) {
      const from = path.join(this.hookDir, name);
      const to = path.join(this.binDir, name);
      const body = await fs.promises.readFile(from);
      const same = await fs.promises.readFile(to).then((had) => body.equals(had), () => false);
      if (!same) await fs.promises.writeFile(to, body, { mode: 0o600 });
    }
    await this.pointProgram();
  }

  /** The link to the editor's program (hook-program.js), pointed at the running one; undefined when it may not be linked. */
  pointProgram() {
    return hookProgram.point(this.binDir, this.execPath, { risk: this.programRisk });
  }

  /** Add the handlers of the `card.*` messages to the router, and follow the folders a session gets added. */
  register(router) {
    router
      .on('card.answer', (entry, msg) => this.answer(entry, msg))
      .on('card.retry', (entry, msg) => this.retry(entry, msg))
      .on('card.terminal', (entry, msg) => this.terminal(entry, msg))
      .on('card.open', (entry, msg) => this.open(entry, msg))
      .on('card.plan.edit', (entry, msg) => this.editPlan(entry, msg))
      .on('plan.note', (entry, msg) => this.setNote(entry, msg))
      .on('approvals.turnOn', () => this.turnOn())
      .on('approvals.settings', () => this.openApprovalSettings())
      .on('approvals.watchAll', () => (this.onWatchAll ? this.onWatchAll() : undefined))
      .on('approvals.stopAll', () => (this.onStopAll ? this.onStopAll() : undefined))
      .on('approvals.openTerminal', (entry) => this.approvalsTerminal(entry));
    if (this.panels.onEmit) {
      this.subscription = this.panels.onEmit((event) => {
        if (event && event.type === 'addDir.picked') this.noteFolder(event.sessionId, event.path);
      });
    }
    if (this.storageDir) this.ready = this.prepare();
    return this;
  }

  /** The start-up work: sweep old files, copy the hook programs, start listening. A failure leaves the terminal dialogs as they are. */
  async prepare() {
    await this.sweepOld();
    if (this.outcomes) await this.outcomes.sweep();
    await this.syncHookFiles().catch(() => {
      // The programs could not be copied: sessions started later get no hook.
    });
    await this.startSpool();
  }

  // ---------- starting a session with the hook ----------

  /**
   * The settings file that puts the approval hook into the one session `key` (its session id when known, else its draft id), and the CLI
   * arguments that apply it: `{ file, args, spoolDir }`. The file is Familiar's own; the owner's settings are never touched.
   */
  async sessionSettings(key) {
    if (!this.storageDir || !this.signer) throw new Error('the approval cards are not available');
    if (typeof key !== 'string' || !KEY.test(key)) throw new Error('the session key must be letters, digits, underscore and dash');
    const spoolDir = this.sharedDir;
    for (const dir of [this.root, this.spoolRoot, spoolDir]) await ensureFolder(dir);
    // A session outlives an editor update: it names the link, guarded. A program that may not be linked keeps its own path, as before.
    const link = await this.pointProgram();
    const program = link ? { execPath: link, guarded: true } : { execPath: this.execPath };
    const file = await hookSettings.writeSettingsFile({ dir: this.settingsRoot, key, spoolDir, hookDir: this.binDir, publicKey: this.signer.publicKey, ...program });
    for (const entry of this.panels.entries.values()) {
      if (entry.state.sessionId !== key && entry.state.draftId !== key) continue;
      const rec = this.attach(entry);
      rec.covered = true;
      this.refresh(entry);
    }
    return { file, args: hookSettings.settingsArgs(file), spoolDir };
  }

  async sweepOld() {
    for (const root of [this.spoolRoot, this.settingsRoot, this.bindRoot]) {
      let names = [];
      try {
        names = await fs.promises.readdir(root);
      } catch {
        continue;
      }
      for (const name of names) {
        const target = path.join(root, name);
        try {
          if (name === 'shared' || !KEY.test(name.replace(/\.json$/, '')) || this.now() - (await fs.promises.lstat(target)).mtimeMs < STALE_FOLDER_MS) continue;
          await fs.promises.rm(target, { recursive: true, force: true });
        } catch {
          // Not removable now: the next start tries again.
        }
      }
    }
  }

  // ---------- tabs ----------

  /** True when a settings file of Familiar exists for one of the keys of `entry`'s session (started through the panel, even before a reload). */
  async hasSettingsFile(entry) {
    return (await this.settingsKey(entry.state)) !== undefined;
  }

  /** The key of the settings file that arms the hook for a session: its own id, its draft's, or the one linked to it; undefined when none does. */
  async settingsKey({ sessionId, draftId }) {
    if (!this.storageDir) return undefined;
    for (const key of [sessionId, draftId, await this.boundKey(sessionId)]) {
      if (typeof key !== 'string' || !KEY.test(key)) continue;
      if (await this.settingsArmed(path.join(this.settingsRoot, `${key}.json`))) return key;
    }
    return undefined;
  }

  /** True when the settings file at `file` arms the hook for THIS window: it names this window's signing key and the shared spool folder (a file of an older key or another storage would leave a request unanswerable). O(file size). */
  async settingsArmed(file) {
    if (!this.signer) return false;
    try {
      const text = JSON.stringify(JSON.parse(await fs.promises.readFile(file, 'utf8')));
      const escaped = (value) => JSON.stringify(value).slice(1, -1);
      return text.includes(escaped(this.signer.publicKey)) && text.includes(escaped(this.sharedDir));
    } catch {
      return false;
    }
  }

  /** The settings key that `adopt` linked to `sessionId`, or undefined. O(1): one small read. */
  async boundKey(sessionId) {
    if (typeof sessionId !== 'string' || !KEY.test(sessionId)) return undefined;
    try {
      const key = (await fs.promises.readFile(path.join(this.bindRoot, sessionId), 'utf8')).trim();
      return KEY.test(key) ? key : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * A draft tab became the tab of its session (the CLI picks the session id, so the settings made for the draft are linked to it, and the link
   * survives a window reload). The record of the draft moves to the tab's new key at once; the link is written after.
   */
  async adopt(entry, oldKey, launchKey) {
    const rec = this.moveRec(entry, oldKey);
    if (await this.link(entry.state.sessionId, launchKey) && rec) rec.covered = true;
    if (!entry.disposed) this.refresh(entry);
  }

  /**
   * The job of a tab went on under a new session id (`/clear`): the same process, so the same hook. The record moves at once, with its open cards,
   * and the new session is linked to the settings the process was started with.
   */
  async follow(entry, from) {
    this.moveRec(entry, from);
    await this.link(entry.state.sessionId, await this.settingsKey({ sessionId: from }));
    if (!entry.disposed) this.refresh(entry);
  }

  /** File the record of `oldKey` under the key and the session `entry` has now; the record, or undefined when there was none. */
  moveRec(entry, oldKey) {
    const rec = this.recs.get(oldKey);
    if (!rec) return undefined;
    this.recs.delete(oldKey);
    this.recs.set(entry.key, rec);
    rec.sessionId = entry.state.sessionId;
    return rec;
  }

  /** Link `sessionId` to the settings file `launchKey`, for after a reload. True when the link was written. */
  async link(sessionId, launchKey) {
    if (!this.storageDir || !KEY.test(sessionId || '') || !KEY.test(launchKey || '')) return false;
    try {
      await ensureFolder(this.bindRoot);
      await fs.promises.writeFile(path.join(this.bindRoot, sessionId), launchKey, { mode: 0o600 });
      return true;
    } catch {
      // No link: after a reload the header button says the session is not watched until a request arrives; nothing else is lost.
      return false;
    }
  }

  /** The record of `entry`; the requests waiting for its session are claimed when the session id is known. */
  attach(entry) {
    let rec = this.recs.get(entry.key);
    if (!rec) {
      rec = new Rec(entry, this.now);
      rec.covered = false;
      this.recs.set(entry.key, rec);
    }
    if (!rec.sessionId && entry.state.sessionId) rec.sessionId = entry.state.sessionId;
    this.claim(rec);
    if (this.onTab) Promise.resolve(this.onTab()).catch(() => undefined);
    return rec;
  }

  /** Start listening to the shared spool for this window (once the signing key is known). An unsafe folder is not used: sessions keep their terminal dialogs. */
  async startSpool() {
    if (this.spool || !this.storageDir || !this.signer) return;
    if (this.starting) {
      await this.starting;
      return;
    }
    const spool = new HookSpool(this.sharedDir, {
      onRequest: (found) => this.onRequest(found),
      onResolved: (id) => this.onResolved(id),
      onEvent: (event) => this.onEvent(event),
      signer: this.signer,
      windowId: this.windowId,
      ...this.spoolOptions,
    });
    this.starting = (async () => {
      try {
        for (const dir of [this.root, this.spoolRoot]) await ensureFolder(dir);
        await spool.start();
        this.spool = spool;
      } catch {
        await spool.stop();
      }
    })().finally(() => {
      this.starting = undefined;
      this.syncAllApprovals();
    });
    await this.starting;
  }

  /** The record of the tab whose session is `sessionId`, or undefined. O(open tabs). */
  recOfSession(sessionId) {
    if (typeof sessionId !== 'string') return undefined;
    const wanted = sessionId.toLowerCase();
    for (const rec of this.recs.values()) if (typeof rec.sessionId === 'string' && rec.sessionId.toLowerCase() === wanted) return rec;
    return undefined;
  }

  /** The record that holds card `id`, or undefined. */
  recOfCard(id) {
    for (const rec of this.recs.values()) if (rec.store.get(id)) return rec;
    return undefined;
  }

  /** Give `rec` the kept requests of its session: a tab that opened after the request, or a page that was rebuilt, still gets the card. */
  claim(rec) {
    if (!this.unclaimed.size || !rec.sessionId) return;
    for (const [id, found] of this.unclaimed) {
      if (found.request.sessionId !== rec.sessionId.toLowerCase()) continue;
      this.unclaimed.delete(id);
      this.deliver(rec, found);
    }
  }

  seeMode(rec, mode) {
    rec.mode = mode;
    if (mode === BYPASS) rec.sawBypass = true;
  }

  noticeOf(rec) {
    if (rec.mode === BYPASS) return 'bypass';
    return this.keysUnavailable && !this.signer ? 'nokey' : 'none';
  }

  /** Why this window cannot answer a request now (`nokey`, `nospool`), or undefined: the button says "watching" only when it can. */
  unavailable() {
    if (!this.signer) return 'nokey';
    return this.spool && this.spool.running ? undefined : 'nospool';
  }

  /** The payload of the header button of `rec`'s tab: what the session is, why, and whether the key route is on. O(1). */
  approvalsOf(rec) {
    return approvals.describe({
      pending: rec.store.pendingCount(),
      bypass: rec.mode === BYPASS,
      covered: this.watchAll === 'on' || rec.covered === true,
      all: this.watchAll,
      unavailable: this.unavailable(),
      terminals: approvals.terminalsOf(this.terminals.enabled(), this.terminals.state()),
      keys: this.keyAnswers(),
      attachable: rec.attachable,
    });
  }

  /** Tell the page how the button stands; an unchanged state (or `force`, a page that was just built) is sent once only. */
  syncApprovals(rec, force = false) {
    if (rec.disposed) return;
    // The tab's badge and the header button read the same rule (approvals.needsYou) at the same moment, so they cannot disagree.
    if (this.panels.mark) this.panels.mark(rec.entry, 'cards', approvals.needsYou(rec.store.pendingCount()));
    const payload = this.approvalsOf(rec);
    const key = JSON.stringify(payload);
    if (!force && key === rec.approvals) return;
    rec.approvals = key;
    this.panels.post(rec.entry, panelProtocol.message('card.approvals', payload));
  }

  /** A setting or the terminal environment changed: every open tab recomputes. O(open tabs). */
  syncAllApprovals() {
    for (const rec of this.recs.values()) this.syncApprovals(rec);
  }

  /** The popover's first button: the consent question of the terminal cards, with its own text; nothing is written unless the user says Turn On. */
  async turnOn() {
    if (this.onTurnOn) await this.onTurnOn();
  }

  /** The approvals popover's Open terminal: the session's own, as the card's button does. */
  approvalsTerminal(entry) {
    const rec = this.recOf(entry);
    return rec && rec.sessionId ? this.showTerminal(rec.sessionId) : undefined;
  }

  openApprovalSettings() {
    return Promise.resolve(this.openSettings()).catch(() => undefined);
  }

  /** The page is ready (again): its list starts empty, so send the notice and every card. */
  async onReady(entry) {
    const rec = this.attach(entry);
    rec.covered = rec.covered || (await this.hasSettingsFile(entry));
    if (rec.disposed) return;
    rec.notice = this.noticeOf(rec);
    this.panels.post(entry, panelProtocol.message('card.init', { notice: rec.notice }));
    this.syncApprovals(rec, true);
    for (const item of rec.store.all()) this.push(rec, item);
  }

  /** The views redrew (a session id or a folder may be known now): claim the session's kept requests, refresh the notice, and give the key route the session's rows. */
  refresh(entry, rows) {
    const rec = this.attach(entry);
    if (rows) rec.attachable = Boolean((jobRow(rows) || {}).pid);
    this.syncNotice(rec);
    if (!rec.covered && !rec.checking) {
      rec.checking = this.hasSettingsFile(entry).then((found) => {
        rec.checking = undefined;
        if (found && !rec.disposed) {
          rec.covered = true;
          this.syncNotice(rec);
        }
      }, () => {
        rec.checking = undefined;
      });
    }
    if (this.waiting && rows) this.waiting.consider(rec, rows);
    if (this.terminalCards && this.now() - (rec.terminalLookAt || 0) >= TERMINAL_LOOK_MS) {
      rec.terminalLookAt = this.now();
      this.terminalCards.consider(rec, rows);
    }
  }

  syncNotice(rec) {
    this.syncApprovals(rec);
    const notice = this.noticeOf(rec);
    if (notice === rec.notice) return;
    rec.notice = notice;
    this.panels.post(rec.entry, panelProtocol.message('card.notice', { notice }));
  }

  /**
   * The tab closed. Nothing is cancelled: a request still waiting for an answer goes back to the kept requests, so a tab that opens again for
   * the session shows its card (the hook waits for a window, and the CLI's own dialog stays meanwhile). The timers stop.
   */
  drop(entry) {
    const rec = this.recs.get(entry.key);
    if (!rec) return;
    this.recs.delete(entry.key);
    rec.disposed = true;
    for (const item of rec.store.pending()) {
      // Only a request of a hook is kept: a card of the key route or the read-only terminal card has no request file and no digest, and as a kept request it would come back as a card with answer buttons (review F-9).
      if (item.source !== 'waiting' && item.source !== 'terminal' && item.digest && (item.state === 'pending' || item.state === 'notSent')) this.unclaimed.set(item.id, { id: item.id, request: item.request, digest: item.digest, stamp: item.stamp, planSaved: item.planSaved });
      this.plans.release(item);
    }
    for (const timer of rec.timers.values()) this.life.clearTimeout(timer);
    rec.timers.clear();
  }

  /** The window closes: the lease ends (a hook waits for another window for a while), and nothing is cancelled. Resolves when the last lease is written. */
  dispose() {
    if (this.subscription) this.subscription.dispose();
    this.subscription = undefined;
    for (const entry of [...this.panels.entries.values()]) this.drop(entry);
    this.recs.clear();
    this.unclaimed.clear();
    this.plans.dispose();
    if (this.gate) this.gate.dispose();
    return this.ready.catch(() => {}).then(() => {
      const spool = this.spool;
      this.spool = undefined;
      return spool ? spool.stop() : undefined;
    });
  }

  noteFolder(sessionId, folder) {
    for (const rec of this.recs.values()) if (rec.sessionId === sessionId && typeof folder === 'string') rec.added.add(folder);
  }

  foldersOf(rec, request) {
    return [rec.entry.state.cwd, request.cwd, ...rec.added].filter(Boolean);
  }

  // ---------- what the spool reports ----------

  push(rec, item) {
    const message = item.state === 'dropped'
      ? panelProtocol.message('card.remove', { id: item.id })
      : panelProtocol.message('card.upsert', { card: this.presented(rec, item) });
    this.panels.post(rec.entry, message);
    this.syncApprovals(rec);
    if (item.kind === 'plan' && !card.PENDING_STATES.includes(item.state)) this.plans.release(item);
    if (item.kind === 'plan' && this.onPlanChange) this.onPlanChange(rec.entry);
  }

  /** The card as the page draws it; a plan also carries what "Send feedback" would send (comments and note of the review). */
  presented(rec, item) {
    const shown = card.present(item);
    if (item.kind === 'plan') shown.autoMode = this.autoModeShown(rec, item);
    // Comments belong to the plan as it was asked about: an edit keeps them.
    if (item.kind === 'plan' && this.reviews) shown.review = this.reviews.summary(rec.sessionId, item.request.toolInput.plan);
    return shown;
  }

  // ---------- plan review ----------

  /** The plan card of `entry` that names `key`, by the text asked about or the edited one (any state); without a key the newest one still open. O(cards of the session). */
  planCard(entry, key) {
    const rec = this.recOf(entry);
    if (!rec) return undefined;
    const plans = rec.store.all().filter((c) => c.kind === 'plan' && typeof c.request.toolInput.plan === 'string');
    const found = key === undefined ? plans.filter((c) => card.PENDING_STATES.includes(c.state)) : plans.filter((c) => planKey(c.request.toolInput.plan) === key || c.planRev === key);
    return found[found.length - 1];
  }

  /** The mode the first plan option of `rec`'s session switches to, as the session stands now. */
  autoModeOf(rec) {
    return rec.sawBypass ? BYPASS : this.planAuto(rec.entry);
  }

  /** The mode as drawn for `item`, remembered: an answer is sent only while the label on screen still says what it does. */
  autoModeShown(rec, item) {
    item.autoShown = this.autoModeOf(rec);
    return item.autoShown;
  }

  /** `autoModeShown` for the review tab, by its tab. */
  shownAutoMode(entry, item) {
    const rec = this.recOf(entry);
    return rec && this.autoModeShown(rec, item);
  }

  /** The comments of a plan changed: its card shows the new count and message. */
  redrawPlan(entry, key) {
    const item = this.planCard(entry, key);
    if (item && card.PENDING_STATES.includes(item.state)) this.push(this.recOf(entry), item);
  }

  /** The general note typed on a plan card is kept with the plan's comments, so the review tab shows the same one. */
  setNote(entry, msg) {
    const rec = this.recOf(entry);
    const item = rec && rec.store.get(msg.id);
    if (!item || item.kind !== 'plan' || !this.reviews) return;
    this.reviews.setNote(rec.sessionId, planKey(item.request.toolInput.plan), msg.note);
    if (this.onPlanChange) this.onPlanChange(entry);
  }

  /** The whole plan was on screen: a large plan's approval unlocks, as for "Open full text". */
  markOpened(entry, id, rev) {
    const rec = this.recOf(entry);
    const item = rec && rec.store.get(id);
    // `rev` marks the text that was drawn: a plan that changed since has not been read.
    if (!item || !item.large || item.opened || (rev !== undefined && rev !== item.planRev)) return;
    item.opened = true;
    if (item.state === 'pending') this.push(rec, item);
  }

  /** Ask the hook of request `id` to stop waiting (its terminal dialog stays). `own` is the record that asked, for its own `cancelled` set. */
  cancel(own, id) {
    if (own) own.cancelled.add(id);
    if (this.spool) this.spool.cancel(id).catch(() => {});
  }

  /** A request file appeared: it is held for a moment (another hook may decide it), then routed. A request that is not valid is cancelled at once. */
  onRequest(found) {
    if (!found.request) {
      this.cancel(undefined, found.id);
      return;
    }
    this.asked.asked(found.id, found.request);
    if (!this.gate || !found.digest) {
      this.route(found);
      return;
    }
    // The terminal plugin's hook waits only a short time for a sign of life, so a window that will show the card says so before the hold.
    if (this.recOfSession(found.request.sessionId)) this.acknowledge(found);
    this.gate.add(found);
  }

  /** A card in the tab of the request's session, or kept until that tab exists. */
  route(found) {
    const rec = this.recOfSession(found.request.sessionId);
    if (rec) this.deliver(rec, found);
    else this.unclaimed.set(found.id, found);
  }

  /** This window shows a card for the request: a hook that waits for a sign of life (the terminal plugin) may keep waiting for the answer. Once per request. */
  acknowledge(found) {
    if (!this.spool || found.acknowledged) return;
    found.acknowledged = true;
    this.spool.acknowledge(found.id, found.digest).catch(() => undefined);
  }

  /**
   * The CLI's own records say that request `id` was decided elsewhere: its hook stops waiting, and its card, if there is one, goes: without a
   * row when another hook decided (nobody was asked), else as answered in the terminal. False while an answer from here is on its way.
   */
  onDecided({ id, request }, { by, callId }) {
    const rec = this.recOfCard(id);
    const item = rec && rec.store.get(id);
    if (item && item.state === 'sending') return false;
    // A plan another hook answered: its row says so (core/card-outcomes.js), whether or not a card was on screen.
    if (by === BY.hook && request && request.toolName === 'ExitPlanMode' && typeof request.toolInput.plan === 'string') {
      this.keepOutcome(request.sessionId, { by, plan: planKey(request.toolInput.plan), call: callId, asked: Boolean(item) });
    }
    this.asked.settle(id, callId);
    this.unclaimed.delete(id);
    this.cancel(rec, id);
    if (item) this.finish(rec, id, () => (by === BY.hook ? rec.store.drop(id) : rec.store.elsewhere(id, copyTable.copy(CLIENT.terminal))));
    return true;
  }

  /** Keep how a plan was answered, and say so: the transcript may already show the row. */
  async keepOutcome(sessionId, record) {
    if (!this.outcomes) return;
    await this.outcomes.add(sessionId, record);
    if (this.onPlanOutcome) this.onPlanOutcome(sessionId);
  }

  /** Keep this window's answer of a plan card, before its decision is written: a window that sees the CLI's record then finds it. */
  async recordAnswer(item) {
    if (!item.pendingRecord || !this.outcomes) return;
    item.recordNo = (item.recordNo || 0) + 1;
    item.recordRef = `${item.id}.${item.recordNo}`;
    await this.outcomes.add(item.sessionId, { ...item.pendingRecord, by: 'you', plan: planKey(item.request.toolInput.plan), ref: item.recordRef });
  }

  /** An answer that was not delivered says nothing about the plan. */
  withdrawAnswer(item) {
    if (!item.recordRef) return;
    this.outcomes.withdraw(item.sessionId, item.recordRef).catch(() => undefined);
    item.recordRef = undefined;
  }

  /**
   * Twin of a request: the same tool with the same input, asked at the same moment, already waiting in this tab (the hook runs twice for a session
   * that has both the user-scope hook and its own settings file). An equal request asked later is about another call and has its own card.
   */
  twinOf(rec, item) {
    return rec.store.pending().find((c) => c.source !== 'waiting' && c.id !== item.id && c.state === 'pending' && Math.abs(c.t - item.t) <= TWIN_MS && c.toolName === item.toolName && c.inputDigest === item.inputDigest
      && c.request.agentId === item.request.agentId && c.request.cwd === item.request.cwd);
  }

  deliver(rec, found) {
    const { request } = found;
    if (!found.digest) {
      // No bytes were read for this request, so no decision could be bound to it: no card with buttons.
      this.cancel(rec, found.id);
      return;
    }
    if (request.mode) this.seeMode(rec, request.mode);
    const item = card.build({ id: found.id, request, folders: this.foldersOf(rec, request) });
    item.digest = found.digest;
    item.stamp = found.stamp;
    item.inputDigest = spoolAuth.digestOf(JSON.stringify(request.toolInput));
    item.agent = request.agentType;
    const twin = this.twinOf(rec, item);
    if (twin) {
      this.cancel(rec, found.id);
      return;
    }
    rec.store.add(item);
    this.push(rec, item);
    if (item.kind === 'plan') this.plans.attach(rec, item, found.planSaved);
    if (request.agentId) this.nameAgent(rec, item).catch(() => undefined);
    this.acknowledge(found);
    this.syncNotice(rec);
    this.panels.fire(panelProtocol.event(cardProtocol.EVENTS.cardPending, { sessionId: request.sessionId, id: found.id }));
  }

  /** Show the sub-agent by the name it was given, once its file is read (until then its type). */
  async nameAgent(rec, item) {
    const name = this.openCalls && await this.openCalls.agentName(item.sessionId, item.request.agentId);
    if (!name || rec.disposed) return;
    item.agent = name;
    this.push(rec, item);
  }

  /** A request file is gone: the card of a decision we wrote reads Answered when the hook took it, else the hook's own end event decides. */
  async onResolved(id) {
    this.unclaimed.delete(id);
    if (this.gate) this.gate.remove(id);
    const rec = this.recOfCard(id);
    const item = rec && rec.store.get(id);
    if (!item) return;
    if (item.state === 'sending' && this.spool.wrote(id)) {
      const taken = await fs.promises.access(this.spool.paths.dec(id)).then(() => false, () => true);
      this.finish(rec, id, taken ? () => rec.store.answered(id, item.pendingOutcome) : () => rec.store.expired(id, 'unknown'));
      return;
    }
    const timer = this.life.setTimeout(() => {
      rec.timers.delete(`gone:${id}`);
      this.finish(rec, id, () => rec.store.expired(id, 'unknown'));
    }, GONE_GRACE_MS);
    if (timer) rec.timers.set(`gone:${id}`, timer);
  }

  /** Apply `move()` to card `id`, stop its timers and show the result. */
  finish(rec, id, move) {
    for (const name of [id, `gone:${id}`]) {
      this.life.clearTimeout(rec.timers.get(name));
      rec.timers.delete(name);
    }
    const moved = move();
    if (!moved) return;
    if (moved.state !== 'answered') this.withdrawAnswer(moved);
    this.push(rec, moved);
  }

  /** One line of the shared events file: a hook ended (routed by its card id) or a session's state changed (routed by its session id). */
  onEvent(event) {
    if (event.what === 'end' && event.id !== '-') {
      this.asked.ended(event.id, event.reason);
      this.unclaimed.delete(event.id);
      if (this.gate) this.gate.remove(event.id);
      const rec = this.recOfCard(event.id);
      if (rec) this.onEnd(rec, event);
      return;
    }
    const rec = this.recOfSession(event.session);
    if (!rec) return;
    if (event.mode) this.seeMode(rec, event.mode);
    this.syncNotice(rec);
    if (event.what === 'state') this.onState(rec, event);
  }

  /** The hook ended: why decides the card's line. */
  onEnd(rec, event) {
    const item = rec.store.get(event.id);
    if (!item) return;
    const ours = item.state === 'sending' && this.spool.wrote(item.id);
    if (event.reason === 'decided') this.finish(rec, item.id, () => (ours ? rec.store.answered(item.id, item.pendingOutcome) : rec.store.elsewhere(item.id, copyTable.copy(CLIENT.window))));
    else if (event.reason === 'cancelled' && rec.cancelled.has(item.id)) return;
    // Only the hook's own wait running out is a known cause; a signal, a lost lease or a cancel from elsewhere is not one the card can name.
    else this.finish(rec, item.id, () => rec.store.expired(item.id, event.reason === 'timeout' ? 'timeout' : 'unknown'));
  }

  /** A state event of the session: a tool that ran means someone answered in the terminal; a stopped turn expires what is still open. */
  onState(rec, event) {
    if ((event.ev === 'PostToolUse' || event.ev === 'PostToolUseFailure') && event.tool) {
      const open = rec.store.oldestOpen(event.tool, event.t === undefined ? this.now() : Math.floor(event.t / 1e6), event.agent);
      // The event names no call, and another call of the same tool may have ended: the transcript tells, when it knows the request's call.
      if (open && !(this.gate && this.gate.nudge(open.id))) {
        this.cancel(rec, open.id);
        this.finish(rec, open.id, () => rec.store.elsewhere(open.id, copyTable.copy(CLIENT.terminal)));
      }
    } else if (Object.prototype.hasOwnProperty.call(TURN_ENDS, event.ev)) {
      this.dropHeld(rec, event);
      for (const open of rec.store.pending()) {
        // The main turn can end while a background agent still waits, so only the asker's own end expires its card.
        if (open.state !== 'pending' || open.source === 'waiting' || open.request.agentId !== event.agent) continue;
        this.cancel(rec, open.id);
        this.finish(rec, open.id, () => rec.store.expired(open.id, TURN_ENDS[event.ev]));
      }
    }
  }

  /** The fingerprints of the calls of `rec`'s session whose request is held. O(held requests). */
  heldPrints(rec) {
    const held = this.gate ? this.gate.heldOf(rec.sessionId) : [];
    return new Set(held.map(({ id }) => (this.asked.get(id) || {}).fingerprint));
  }

  /** The turn of a thread ended while a request of it was held: nobody can answer it any more, so it never becomes a card. A denial ends one call, not the turn. */
  dropHeld(rec, { ev, agent, t }) {
    if (!this.gate || TURN_ENDS[ev] !== 'stopped') return;
    for (const { id, request } of this.gate.heldOf(rec.sessionId)) {
      // An end that is read late may be of the turn before the request.
      if (request.agentId !== agent || (t !== undefined && card.idMs(id) > t / 1e6)) continue;
      this.gate.remove(id);
      this.cancel(rec, id);
    }
  }

  // ---------- what the page sends ----------

  recOf(entry) {
    return entry.disposed ? undefined : this.recs.get(entry.key);
  }

  /** The answer object for `item` from the page's message, or undefined when it does not fit the card. */
  answerOf(item, msg, sessionId) {
    if (item.kind === 'permission') {
      const offered = (item.view.options || []).map((o) => o.key);
      return PERMISSION_CHOICES.includes(msg.choice) && offered.includes(msg.choice) ? { choice: msg.choice, note: msg.note } : undefined;
    }
    if (item.kind === 'plan') return PLAN_CHOICES.includes(msg.choice) ? this.planAnswerOf(item, msg, sessionId) : undefined;
    if (msg.choice === 'skip') return { skip: true };
    if (msg.choice !== 'answer') return undefined;
    const parsed = card.parsePicks(msg.picks, msg.others);
    const answers = parsed && card.questionAnswers(item, parsed.picks, parsed.others);
    return answers ? { answers } : undefined;
  }

  /** "Send feedback" is composed here from the stored comments and note; the page never supplies the message. */
  planAnswerOf(item, msg, sessionId) {
    if (msg.choice !== 'feedback') return { choice: msg.choice, note: msg.note };
    if (!this.reviews) return undefined;
    const { comments, note } = this.reviews.read(sessionId, planKey(item.request.toolInput.plan));
    const message = feedbackMessage(comments, note);
    return message ? { choice: 'feedback', message } : undefined;
  }

  /** A choice from a card: build the decision from the stored request, write it once, and wait for the hook to take it. */
  answer(entry, msg) {
    const rec = this.recOf(entry);
    const waiting = rec && this.waiting && rec.store.get(msg.id);
    if (waiting && waiting.source === 'waiting') return this.waiting.answer(rec, waiting, msg);
    const item = rec && this.spool && rec.store.get(msg.id);
    if (!item || item.state !== 'pending' || item.source === 'waiting' || item.source === 'terminal' || card.grantLocked(item, msg.choice)) return undefined;
    const answer = this.answerOf(item, msg, rec.sessionId);
    if (!answer) return undefined;
    // Every approval of a plan, from the card or the review tab, passes one gate: the mark of the text drawn there, and the file read again.
    if (item.kind === 'plan' && APPROVALS.includes(answer.choice)) return this.approvePlan(rec, item, answer, msg.rev);
    return this.send(rec, item, answer, msg.rev);
  }

  send(rec, item, answer, rev) {
    return item.kind === 'plan' && answer.choice === 'auto' ? this.answerAuto(rec, item, answer, rev) : this.commit(rec, item, answer, rev);
  }

  /** Approve only the text that was on screen (`rev` marks it); else the card says why and asks again. One check per card at a time. */
  async approvePlan(rec, item, answer, rev) {
    if (item.checking) return undefined;
    item.checking = true;
    let stands;
    // The guard covers the read only: while the Bypass question stands, the other approval may still be pressed.
    try {
      stands = await this.plans.approvable(rec, item, rev);
    } finally {
      item.checking = false;
    }
    return stands ? this.send(rec, item, answer, rev) : undefined;
  }

  /** "Edit plan": the plan's own file in the editor beside the chat; which file is the host's, from the stored request. */
  editPlan(entry, msg) {
    const rec = this.recOf(entry);
    const item = rec && rec.store.get(msg.id);
    return item && item.kind === 'plan' && item.state === 'pending' ? this.plans.open(item) : undefined;
  }

  /**
   * The CLI's first plan option loosens the permission mode: at once, except to Bypass, which the HOST asks first, a question the page cannot
   * answer. Nothing is written on no, when the card was resolved while the question stood, or when the label on screen no longer says what
   * would be sent.
   */
  async answerAuto(rec, item, answer, rev) {
    if (item.confirming) return undefined;
    const mode = this.autoModeOf(rec);
    if (mode !== item.autoShown) return this.push(rec, item);
    if (mode === BYPASS) {
      const yes = await this.confirmBypass(item);
      if (rec.disposed || item.state !== 'pending') return undefined;
      // On no, the card is drawn again: the click had switched its buttons off.
      if (!yes) return this.push(rec, item);
      // The question can stand for a minute: the plan's file may have changed under it.
      if (!(await this.plans.approvable(rec, item, rev))) return undefined;
    }
    return this.commit(rec, item, { ...answer, mode }, rev);
  }

  /** The HOST's question before a plan approval switches to Bypass; while it stands a second click on the card asks nothing. */
  async confirmBypass(item) {
    item.confirming = true;
    try {
      const question = copyTable.copy('card.plan.confirm', { mode: panelCopy.copy('mode.bypassPermissions.full') });
      return await notify.confirm(question, panelCopy.copy('mode.bypassPermissions.hint'), copyTable.copy('card.plan.confirm.button'), { life: this.life });
    } finally {
      item.confirming = false;
    }
  }

  /** Build the decision of `answer` from the stored request and write it once. */
  commit(rec, item, answer, rev) {
    const plan = item.kind === 'plan';
    const approval = plan && APPROVALS.includes(answer.choice);
    // The file may have been read again since the gate: only the text that was on screen goes.
    if (approval && rev !== item.planRev) return this.push(rec, item);
    const edited = approval && item.planText !== item.request.toolInput.plan;
    const decision = hook.buildDecision(item.kind, item.request, edited ? { ...answer, plan: item.planText } : answer);
    if (!decision) return undefined;
    if (plan) item.pendingRecord = { how: answer.choice, ...(approval ? { mode: answer.mode || 'default' } : {}), ...(edited ? { edited: item.planSource } : {}) };
    // What a retry needs to pass the gate again.
    item.planApproval = approval ? { answer, rev } : undefined;
    item.pendingDecision = decision;
    item.pendingOutcome = answer.mode ? AUTO_OUTCOME[answer.mode] : card.outcomeOf(item.kind, answer);
    this.push(rec, rec.store.move(item.id, 'sending'));
    return this.write(rec, item);
  }

  /**
   * Write the decision. Of two writers only one wins; this one losing means another client answered. A request file that is no longer the
   * one that was shown (replaced or gone) is never answered: the card expires and the hook is told to stop waiting.
   */
  async write(rec, item) {
    await this.recordAnswer(item);
    let result;
    try {
      result = await this.spool.answer(item.id, item.pendingDecision, item.digest, item.stamp);
    } catch (e) {
      if (e && e.code === 'CHANGED') {
        this.cancel(rec, item.id);
        this.finish(rec, item.id, () => rec.store.expired(item.id, 'changed'));
      } else this.notSent(rec, item.id);
      return;
    }
    if (rec.disposed) return;
    if (result === 'lost') {
      this.finish(rec, item.id, () => rec.store.elsewhere(item.id, copyTable.copy(CLIENT.window)));
      return;
    }
    this.armSend(rec, item.id);
  }

  armSend(rec, id) {
    const timer = this.life.setTimeout(() => {
      rec.timers.delete(id);
      this.notSent(rec, id);
    }, SEND_TIMEOUT_MS);
    if (timer) rec.timers.set(id, timer);
  }

  notSent(rec, id) {
    const moved = rec.store.move(id, 'notSent');
    if (!moved) return;
    // An approval of a plan does not stay on disk while its file can change: a retry asks the file again and writes it anew.
    if (moved.planApproval) moved.withdrawal = this.takeBack(id);
    notify.record('card.failed');
    this.withdrawAnswer(moved);
    this.push(rec, moved);
  }

  /** Retry sends the same answer once more, a plan approval only after its file is read again; answered elsewhere meanwhile, the card says so. */
  retry(entry, msg) {
    const rec = this.recOf(entry);
    const waiting = rec && this.waiting && rec.store.get(msg.id);
    if (waiting && waiting.source === 'waiting') return this.waiting.retry(rec, waiting);
    const item = rec && this.spool && rec.store.get(msg.id);
    if (!item || item.state !== 'notSent' || !item.pendingDecision) return undefined;
    return item.planApproval ? this.retryApproval(rec, item) : this.resend(rec, item);
  }

  /** Take the written decision off the disk: 'back' when none of ours is left, 'read' when the hook has it, 'stuck' when it cannot be removed. */
  takeBack(id) {
    return this.spool.withdraw(id).then((back) => (back ? 'back' : 'read'), () => 'stuck');
  }

  resend(rec, item) {
    this.push(rec, rec.store.move(item.id, 'sending'));
    if (this.spool.wrote(item.id)) {
      this.armSend(rec, item.id);
      return this.recordAnswer(item);
    }
    return this.write(rec, item);
  }

  /**
   * A plan approval is never sent again as it was. Its decision was taken back when it was not sent; the card waits for an answer again, and
   * the same answer passes the same read of the plan's file as the first time: a changed, unsafe or unsaved file stops it there.
   */
  async retryApproval(rec, item) {
    if (item.checking) return undefined;
    item.checking = true;
    try {
      const { answer, rev } = item.planApproval;
      let taken = await item.withdrawal;
      if (taken === 'stuck') taken = await (item.withdrawal = this.takeBack(item.id));
      if (rec.disposed || item.state !== 'notSent') return undefined;
      // Still on disk, and it cannot be checked against the file again: nothing more is sent.
      item.planNote = taken === 'stuck' ? 'stuck' : undefined;
      if (taken === 'stuck') return this.push(rec, item);
      // The hook read it after all, and only its end is left to hear.
      if (taken === 'read') return this.resend(rec, item);
      if (!rec.store.move(item.id, 'pending')) return undefined;
      item.pendingDecision = undefined;
      return (await this.plans.approvable(rec, item, rev)) ? await this.commit(rec, item, answer, rev) : undefined;
    } finally {
      item.checking = false;
    }
  }

  terminal(entry, msg) {
    const rec = this.recOf(entry);
    const item = rec && rec.store.get(msg.id);
    if (!item || !rec.sessionId) return;
    return this.showTerminal(rec.sessionId);
  }

  showTerminal(sessionId) {
    this.panels.fire(panelProtocol.event(cardProtocol.EVENTS.openTerminal, { sessionId }));
    return this.openTerminal(sessionId);
  }

  /**
   * "Open plan", "Open in editor" and "Open full text": the whole text of a plan, of an edit request or of any request, in an editor tab. Built
   * from the stored request. Opening the text of a large card unlocks its grants (the user can now read all of it) and the card is redrawn.
   */
  open(entry, msg) {
    const rec = this.recOf(entry);
    const item = rec && rec.store.get(msg.id);
    if (!item) return undefined;
    const { toolName, toolInput } = item.request;
    let shown;
    if (item.kind === 'plan' && typeof toolInput.plan === 'string') shown = this.openPlan(toolInput.plan, entry);
    else if (item.kind === 'permission' && hook.EDIT_TOOLS.includes(toolName)) shown = this.openText(card.editDocument(toolName, toolInput));
    else if (item.kind === 'permission' && item.view.canOpen) shown = this.openText(card.requestDocument(toolName, toolInput));
    else return undefined;
    // A plan is unlocked by its tab, once the text is in view there (markOpened); the other requests open a document at once.
    if (item.large && !item.opened && item.kind !== 'plan') {
      item.opened = true;
      if (item.state === 'pending') this.push(rec, item);
    }
    return shown;
  }
}

/** The change of an edit request as an untitled plain text tab; its text is shown, never run. */
async function openTextDocument(content) {
  const doc = await vscode.workspace.openTextDocument({ language: 'plaintext', content });
  await vscode.window.showTextDocument(doc, { preview: true });
}

module.exports = { PanelCards, SEND_TIMEOUT_MS, GONE_GRACE_MS };
