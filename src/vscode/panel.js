'use strict';
// The Familiar chat panel container (epic E2): one webview tab per session in the editor area, with its header (title, diff pill,
// bookmarks, history, add folder, new chat). Opening a session again reveals its tab; a window reload restores the tabs through
// the webview panel serializer. The panel renders and never owns a session: what it sends goes through the two interfaces below,
// which are stubs until the epic that fills them (E4 input); a header button whose backend is a stub stays disabled. History, New session
// and following a session across `/clear` and `/cd` are `PanelSessions` (panel-sessions.js).
// The container only opens, reveals, restores and disposes tabs; what a message does is the Router's table, and when the diff is read
// is the DiffPoller's business.
const os = require('os');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const vscode = require('vscode');
const { diffstat, host, ids, model } = require('../core');
const { CapabilityService } = require('../core/cli-capabilities');
const { PlanUsage } = require('../core/plan-usage');
const { LoginState } = require('../core/login-state');
const { findRefused } = require('../core/login-failure');
const { LoginHeld } = require('./login-held');
const { LoginOverride } = require('./login-override');
const { jobRecordId } = require('../core/resume-copy');
const sources = require('../core/sources');
const { watchLogin } = require('./login-watch');
const { figureText } = require('../core/usage-view');
const panelCopy = require('../core/panel-copy');
const { loginStamp } = require('../core/login-source');
const panelFollow = require('../core/panel-follow');
const panelHistory = require('../core/panel-history');
const panelHtml = require('../core/panel-html');
const panelProtocol = require('../core/panel-protocol');
const lineHeight = require('../core/line-height');
const { normalizeWidth } = require('../core/chat-width');
const { ChatWidths } = require('./chat-widths');
const panelTrust = require('../core/panel-trust');
const { BookmarkReader } = require('../core/bookmark-reader');
const { ChatWire } = require('../core/chat-wire');
const { Bookmarks } = require('../core/bookmarks');
const { isTrusted } = require('./cli');
const { focusTab, cfg } = require('./editor');
const { DiffPoller } = require('./diff-poller');
const { NOOP } = require('./lifecycle');
const notify = require('./notify');
const { BookmarkPicker } = require('./bookmark-picker');
const { BookmarkPanes } = require('./panel-bookmarks');
const { GitInfo } = require('./git-info');
const { PanelAgents } = require('./panel-agents');
const { PanelCards } = require('./panel-cards');
const { loadKeysBounded } = require('./hook-keys');
const { openChanges } = require('./panel-changes');
const { PanelRewind } = require('./panel-rewind');
const { RewoundWatch } = require('./panel-rewound');
const { PanelCommands } = require('./panel-commands');
const { PanelComposer } = require('./panel-composer');
const { PanelDigest } = require('./panel-digest');
const { currentFolder, folderOf } = require('../core/current-folder');
const { realpathNoShare } = require('../core/safe-path');
const { PanelChat } = require('./panel-chat');
const { ClientCopies } = require('./client-copies');
const { NeedWatch } = require('./panel-need-watch');
const { PanelBadge, waitingNeed } = require('./panel-badge');
const { PanelStatus } = require('./panel-status');
const { PanelStream } = require('./panel-stream');
const { PanelSideQuestion } = require('./panel-sq');
const { PanelDiffs } = require('./panel-diffs');
const { PanelSessions, plainLabel } = require('./panel-sessions');
const { Router } = require('./panel-router');
const { PanelSessionStates } = require('./panel-session-states');
const { Transcripts, openFile } = require('./panel-transcript');
const { PreviewPanel } = require('./panel-preview');
const { PlanReviewPanel } = require('./panel-plan');
const { ReviewStore } = require('../core/plan-review');
const { renderCsp } = require('../core/render-csp');
const { PanelMenu } = require('./panel-menu');
const { SessionFork } = require('./session-fork');
const { findTab } = require('./panel-changes');
const { SessionEvents, REASONS, TYPES } = require('../core/session-events');
const { PANEL_MESSAGES: REPORT_MESSAGES } = require('./report');

const VIEW_TYPE = 'familiar.panel';
const NONCE_BYTES = 18;
const MEDIA_DIR = ['media', 'panel'];
/** The page's bundled scripts and the diagram library (built by esbuild.js; not in the repository). */
const WEBVIEW_DIR = ['dist', 'webview'];
/** The composer's read of the live state (at each transcript growth) is newer than the views' snapshot for this long: a little over the default poll of 5 s. */
const WORKING_FRESH_MS = 6000;
/** The age of the listing a redraw of the views may bring to the open tabs. */
const SYNC_LISTING_MS = 2500;
/** How long an open waits for a restored tab it revealed to be revived by the editor (its page and entry come only then). */
const REVIVE_WAIT_MS = 1500;

/** What the composer says when the plugin panel could not be worked, by the result of input-channel.js `showPanel` and `pressPanel`. */
const PANEL_NOTE = Object.freeze({ waiting: ['plugin.waiting', 'wait'], gone: ['plugin.gone', 'info'], working: ['plugin.working', 'info'], noLive: ['cmp.note.noLive'] });
/** Stub of the input channel (E4): sending `/add-dir <path>` to the live session. `available` is false until E4 replaces the stub. */
const unavailableInput = Object.freeze({ available: false, addDir: async () => ({ status: 'unavailable' }) });
/** Stub of the session starter: until the extension gives a real one (`panel-newchat.startSession`), New session stays disabled. */
const unavailableStarter = Object.freeze({ available: false, start: async () => ({ ok: false, reason: 'cli' }) });

/** True when `row` is a session with a running process (a terminal, a panel or a background job). */
const isLive = (row) => Boolean(row.pid || model.isRunningJob(row));

/** The width of a session with no choice of its own. */
const widthSetting = () => normalizeWidth(cfg().get('chatWidth'));

/** One open panel: its webview, what the host knows about the session, and what to dispose with it. */
/** The chat line height setting, a number in range or the default. */
const lineHeightSetting = () => lineHeight.normalize(cfg().get('chatLineHeight'));

class Entry {
  constructor(key, panel, state) {
    this.key = key;
    this.panel = panel;
    this.state = state;
    this.ready = false;
    /** What the page of this tab holds already (chat-wire.js); one for each page. */
    this.wire = undefined;
    this.disposed = false;
    this.view = null;
    this.result = undefined;
    this.live = false;
    this.working = false;
    this.controls = undefined;
    this.changesTitle = undefined;
    this.opening = false;
    this.tx = undefined;
    /** Why the session of this draft tab did not start (one sentence, shown with Retry), else empty. */
    this.startError = '';
    /** The user just opened this tab: its first page focuses the message box (a restored or reshown tab keeps the focus where it is). */
    this.focusBox = false;
    this.picking = false;
    this.unnamed = false;
    this.poller = undefined;
    this.listeners = [];
    /** The sources that need the user now (`cards`, `waiting`, `digest`): the tab shows the badge while there is one (panel-badge.js). */
    this.needs = new Set();
  }
}

class ChatPanels {
  /**
   * `context` (extension context), `life` (Lifecycle), `data` (the views' data: sessions, projects, visible()), `folders()` (the open
   * workspace folders). Test seams: `readEdits(entry)` (the figures of the session's edits, default `PanelDiffs.summaryOf`), `input`, `starter`, `onChange()` (called when a tab opens or closes: the views mark the rows that have one), `configDir` (the folder of the session files), `jobs` (`{ run, claim, refresh }` for the session menu, see PanelMenu), `diffOptions` (see PanelDiffs), `gitOptions` (see GitInfo: a `lookup` for the pull request, `debounceMs`); `cli()` is the CLI version probe result.
   */
  constructor({ context, life, data, folders, cli, onChange, readEdits, input = unavailableInput, starter = unavailableStarter, allSessions, index, configDir = host.configDir(), diffOptions = {}, gitOptions = {}, capabilities, planUsage, loginChanged = NOOP, jobs, sessionEvents = new SessionEvents(), goneReason, openCli }) {
    this.context = context;
    /** Opens a terminal running the plain CLI in a folder (extension.js `Terminals`): the /mcp view's Approve. */
    this.openCli = openCli;
    this.sessionEvents = sessionEvents;
    this.goneReason = goneReason;
    /** The tabs a dismiss closed (session id to tab state), so that its undo brings them back. */
    this.dismissed = new Map();
    this.life = life;
    this.data = data;
    this.folders = folders;
    this.onChange = onChange;
    this.input = input;
    this.starter = starter;
    this.entries = new Map();
    /** The opens that wait for the editor to revive a restored tab (`nextRevive`). */
    this.reviveWaiters = new Set();
    this.counter = 0;
    this.sessions = new PanelSessions({ panels: this, life, data, folders, starter, memento: context.workspaceState, refreshList: () => { if (jobs && jobs.refresh) jobs.refresh(); }, allSessions, index, configDir, cardSettings: (key) => this.cards.sessionSettings(key) });
    this.badge = new PanelBadge({ icons: this.tabIcons() });
    this.needWatch = new NeedWatch({
      configDir,
      life,
      entries: () => this.entries.values(),
      mark: (entry, on) => this.badge.mark(entry, 'waiting', on),
      refresh: () => { if (jobs && jobs.refresh) jobs.refresh(); },
      looked: (entries) => this.rewound.checkAll(entries),
    });
    this.events = new vscode.EventEmitter();
    this.onDidEmit = this.events.event;
    /** Fires when a chat tab opens, closes, or becomes or stops being the active editor (active-session.js). */
    this.activeChanged = new vscode.EventEmitter();
    this.onDidChangeActive = this.activeChanged.event;
    this.bookmarks = new Bookmarks(context.globalState);
    this.widths = new ChatWidths(context.globalState);
    // The reply being written, read from the screen of a working session whose panel is visible (panel-stream.js).
    this.stream = new PanelStream({
      post: (entry, message) => this.post(entry, message),
      entries: this.entries,
      counted: (entry) => this.transcripts.syncWorking(entry),
      memento: context.globalState,
      loginStamp: () => loginStamp(configDir),
      look: (sessionId) => (typeof input.screenPluginPanel === 'function' ? input.screenPluginPanel(sessionId) : Promise.resolve(undefined)),
      show: typeof input.showPluginPanel === 'function' ? (sessionId) => input.showPluginPanel(sessionId) : undefined,
      press: typeof input.pressPluginButton === 'function' ? (sessionId, button) => input.pressPluginButton(sessionId, button) : undefined,
      refused: (entry, result, other) => this.composer.note(entry, ...(PANEL_NOTE[result] || [other])),
      waits: (entry) => entry.fileNeeds === true || waitingNeed(this.sessionRows(entry.state.sessionId)),
      claudePath: () => (typeof input.claudePath === 'function' ? input.claudePath() : undefined),
      cliVersion: () => { const probe = typeof cli === 'function' ? cli() : undefined; return probe && probe.ok ? probe.version : undefined; },
      enabled: () => isTrusted() && cfg().get('streaming.enabled') !== false,
      pidOf: (entry) => {
        const row = (this.rowsOf(new Set([entry.state.sessionId])).get(entry.state.sessionId) || []).find((r) => r.pid && r.id === entry.state.jobId);
        return row && row.pid;
      },
    });
    // The viewer tab: a picture, a block of a reply, or a file when a format draws it; one tab, reused for all of them.
    this.preview = new PreviewPanel({
      extensionPath: context.extensionPath, openEditor: openFile, walkOf: (entry) => this.transcripts.walkOf(entry),
      goneReason: async (sessionId) => this.goneReason && this.goneReason({ sessionId }),
    });
    const attachmentsDir = context.globalStorageUri ? path.join(context.globalStorageUri.fsPath, 'attachments') : undefined;
    this.transcripts = new Transcripts({
      stream: this.stream,
      viewer: this.preview,
      attachmentsDir,
      open: { plan: (text, entry) => this.planReview.show(entry, text) },
      post: (entry, message) => this.post(entry, message),
      update: (entry, patch) => this.update(entry, patch),
      rowsOf: (entry) => (entry.state.sessionId ? this.rowsOf(new Set([entry.state.sessionId])).get(entry.state.sessionId) || [] : []),
      configDir,
      store: context.globalState,
      bookmarks: this.bookmarks,
      beforeInit: (entry, tx) => Promise.all([this.rewound.beforeInit(entry, tx), this.composer.beforeInit(entry)]),
      onInit: (entry) => {
        this.rewound.check(entry).catch(NOOP);
        this.followFolder(entry).catch(NOOP);
        this.bookmarkPanes.flushReveal(entry);
        this.digest.onInit(entry);
        this.chat.onInit(entry);
      },
      chatKey: (entry) => this.copies.keyOf(entry.state.sessionId),
      onText: (entry, result) => this.chat.onText(entry, result),
      settle: (entry, inputs, options) => this.composer.settle(entry, inputs, options),
      onGrow: (entry) => {
        this.followFolder(entry).catch(NOOP);
        entry.poller.trigger().catch(NOOP);
        this.menu.refreshDirs(entry).catch(NOOP);
        this.digest.onGrow(entry);
        this.composer.onGrow(entry);
        this.preview.grown(entry.state.sessionId).catch(NOOP);
      },
    });
    // A rewind the transcript does not tell yet: made in the session's terminal, or in the panel.
    this.rewound = new RewoundWatch({ transcripts: this.transcripts, files: this.needWatch.files, input, memento: context.workspaceState, life });
    this.bookmarkPanes = new BookmarkPanes({
      post: (entry, message) => this.post(entry, message),
      bookmarks: this.bookmarks,
      reader: new BookmarkReader({ configDir, live: (sessionId) => this.liveSession(sessionId) }),
      titlesOf: (wanted) => this.titlesOf(wanted),
      entries: () => this.entries.values(),
      openSession: (sessionId) => this.open({ sessionId }),
    });
    this.picker = new BookmarkPicker({
      bookmarks: this.bookmarks,
      reader: this.bookmarkPanes.reader,
      titlesOf: (wanted) => this.titlesOf(wanted),
      open: (bookmark) => this.openBookmark(bookmark),
      afterChange: (bookmark) => this.bookmarkPanes.syncGlyphs(bookmark.session),
    });
    this.diffs = new PanelDiffs({ trustOf: (cwd) => this.trustOf(cwd), configDir: () => configDir, signal: life.signal, ...diffOptions });
    this.readEdits = readEdits || ((entry) => this.diffs.summaryOf(entry));
    // The copies of chats that clients keep: their names, which of them are gone, and Clear (docs/chat-panel/local-first.md).
    this.copies = new ClientCopies({ configDir, memento: context.globalState, form: context.extension && context.extension.packageJSON ? String(context.extension.packageJSON.version) : '', post: (entry, message) => this.post(entry, message) });
    this.router = this.diffs.handlers(new Router())
      .on('ready', (entry, msg) => this.onReady(entry, msg))
      .on('diff.open', (entry) => this.onDiffClick(entry))
      .on('plugin.fold', (entry, msg) => this.stream.fold(msg.folded, entry))
      .on('plugin.press', (entry, msg) => this.stream.press(entry, msg))
      .on('bookmarks.toggle', (entry, msg) => {
        this.update(entry, { bookmarksOpen: msg.open });
        this.bookmarkPanes.onPane(entry, msg.open);
      })
      .on('panel.setWidth', (entry, msg) => {
        // The width of the setting is no choice of its own: the session follows the setting again.
        const saved = msg.width === widthSetting() ? this.widths.forget(entry.key) : this.widths.set(entry.key, msg.width);
        this.tellWidth(entry);
        return saved;
      })
      .on('addDir.pick', (entry) => this.pickFolder(entry))
      .on('panel.reload', (entry) => this.reloadPage(entry))
      .on('panel.focus', (entry, msg) => { entry.pageFocused = msg.focused; })
      .on('transcript.retry', (entry) => (entry.startError ? this.sessions.retryStart(entry) : this.transcripts.retry(entry)))
      .on('chat.new', (entry) => this.sessions.newSession(entry));
    // Report Issue: the reporter of the extension (vscode/report.js) sets `this.reporter`; without one these do nothing.
    for (const type of REPORT_MESSAGES) this.router.on(type, (entry, msg) => this.reporter && this.reporter.fromPanel(entry, msg));
    const fork = new SessionFork({ panels: this, claudePath: () => (typeof input.claudePath === 'function' ? input.claudePath() : undefined), life, configDir });
    this.menu = new PanelMenu({ panels: this, jobs, fork, life, configDir }).register(this.router);
    this.copies.register(this.router);
    // ---- E3 ----
    this.transcripts.attach(this.router);
    // The Expand button of a diagram: one separate tab beside the chat, reused for every diagram.
    this.preview.register(this.router);
    new PanelSessionStates().attach(this.router);
    // ---- E7b ----
    this.bookmarkPanes.attach(this.router);
    // ---- Wave 3: agents ----
    this.agentsPanes = new PanelAgents({
      panels: { post: (entry, message) => this.post(entry, message), entries: this.entries, onEmit: (listener) => this.onDidEmit(listener) },
      fileOf: (entry) => (entry.tx && entry.tx.session ? entry.tx.session.file : undefined),
      factsOf: (entry) => {
        const facts = (entry.composer && entry.composer.facts) || {};
        return { live: Boolean(facts.live), working: Boolean(facts.working), waiting: Boolean(entry.needs && entry.needs.size), since: entry.composer ? entry.composer.startedAt : undefined, model: facts.model || undefined, ctx: facts.tokens ? facts.tokens.used : undefined };
      },
    }).attach(this.router);
    // What the CLI says it supports (models, effort levels, switches, commands): asked in the background, in the extension's own private storage folder (never a shared one:
    // the CLI reads project settings from its working folder), kept per CLI version; without a CLI to ask, the seed catalogue answers.
    this.caps = capabilities || (context.globalStorageUri && typeof input.claudePath === 'function' ? new CapabilityService({
      claudePath: () => input.claudePath(),
      discoveryDir: () => path.join(context.globalStorageUri.fsPath, 'cli-discovery'),
      memento: context.globalState,
      cliVersion: () => { const probe = typeof cli === 'function' ? cli() : undefined; return probe && probe.ok ? probe.version : undefined; },
    }) : undefined);
    // Off the activation path: one background ask per CLI version and at most one per 30 minutes after (the service decides when it is due).
    if (this.caps) setImmediate(() => this.caps.refresh().catch(NOOP));
    // Who is signed in and the plan limits, asked of the CLI for the /usage and /status views only (core/plan-usage.js).
    this.planUsage = planUsage || (context.globalStorageUri && typeof input.claudePath === 'function' ? new PlanUsage({
      claudePath: () => input.claudePath(),
      dir: path.join(context.globalStorageUri.fsPath, 'cli-account'),
      file: path.join(context.globalStorageUri.fsPath, 'plan-usage.json'),
      configDir,
      cliVersion: () => { const probe = typeof cli === 'function' ? cli() : undefined; return probe && probe.ok ? probe.version : undefined; },
      log: (line) => console.warn(`Familiar: ${line}`),
    }) : undefined);
    // A change of login is noticed from the files' times and asked of the CLI (core/login-state.js); what depends on it is read again at once.
    this.loginChanged = loginChanged;
    this.configDir = configDir;
    this.login = this.planUsage ? new LoginState({ configDir, memento: context.globalState, account: () => this.planUsage.freshAccount(), mark: (account) => this.planUsage.ownerOf(account) }) : undefined;
    if (this.login) {
      this.login.onChange((change) => this.onLogin(change));
      this.planUsage.onAccount((account) => this.login.answered(account));
    }
    this.loginHeld = this.heldOf(input);
    this.loginOverride = this.overrideOf(context, input);
    /** The refused turns already sent again, by their record: Retry sends a message once. */
    this.retried = new Set();
    this.composer = new PanelComposer({
      caps: this.caps,
      configDir,
      viewer: this.preview,
      status: new PanelStatus({
        panels: { post: (entry, message) => this.post(entry, message) },
        git: new GitInfo(gitOptions),
        agentRows: (entry, maxAgeMs) => this.agentsPanes.rows(entry, maxAgeMs),
        folders,
        onCounts: (entry) => this.composer.refresh(entry),
      }).register(this.router),
      agentsCount: (entry) => this.agentsPanes.count(entry),
      panels: { post: (entry, message) => this.post(entry, message), entries: this.entries, rowsOf: (wanted) => this.rowsOf(wanted), chatNames: (entry) => this.copies.namesOf(entry), fire: (e) => this.events.fire(e), syncControls: (entry) => this.syncControls(entry), syncWorking: (entry) => this.transcripts.syncWorking(entry), openReport: (entry) => Boolean(this.reporter && this.reporter.show({ entry, feature: 'other' })) },
      input, cli, folders, ringAt: () => cfg().get('contextRing.threshold'), claimsDir: context.globalStorageUri ? path.join(context.globalStorageUri.fsPath, 'auto-compact') : undefined, autoCompactOn: () => cfg().get('autoCompact') !== false, extensionVersion: context.extension && context.extension.packageJSON ? context.extension.packageJSON.version : '',
      storageDir: attachmentsDir,
      memento: context.globalState, life,
    }).register(this.router);
    // The words of this chat: the History popover and the Up-arrow recall, from one text index per panel.
    const rewind = new PanelRewind({ transcripts: this.transcripts, rewound: this.rewound, input, composer: this.composer, post: (entry, message) => this.post(entry, message) }).register(this.router);
    // The Usage row of the command menu shows the last known figure; the limits are not asked for it. A stored figure waits until the login is named, so
    // `figure()` asks the CLI who is signed in (`auth status`), at most once a minute (core/plan-usage.js).
    if (this.planUsage) {
      this.composer.planFigure = () => figureText(this.planUsage.figure());
      this.planUsage.onChange(() => { for (const entry of this.entries.values()) this.composer.refresh(entry).catch(NOOP); });
      setImmediate(() => this.planUsage.load().catch(NOOP));
    }
    // A bare slash command never ends on a screen only the terminal shows: the panel's own control or view instead.
    this.composer.answerTimes = () => (this.cards.spool ? this.cards.spool.answeredAt : []);
    this.composer.commands = new PanelCommands({
      post: (entry, message) => this.post(entry, message), composer: this.composer, rewind, input, configDir,
      pickFolder: (entry) => this.pickFolder(entry), canPickFolder: (entry) => this.controlsOf(entry).addDir === 'enabled', openChanges: (entry) => this.onDiffClick(entry),
      claudePath: () => (typeof input.claudePath === 'function' ? input.claudePath() : undefined),
      planUsage: this.planUsage,
      ...(typeof this.openCli === 'function' ? { openCli: this.openCli } : {}),
    }).register(this.router);
    this.router
      .on('login.signIn', (entry) => this.composer.commands.inTerminal(entry, 'login')?.run())
      .on('login.retry', (entry) => this.retry(entry))
      .on('login.seen', (entry) => this.loginHeld?.close(entry.state.sessionId));
    this.chat = new PanelChat({ post: (entry, message) => this.post(entry, message) }).register(this.router);
    // The decision digest: counts, inline cards and the dialog's rows from the transcript, and the one-click answers through the composer's send path.
    this.digest = new PanelDigest({
      panels: { post: (entry, message) => this.post(entry, message), entries: this.entries, update: (entry, patch) => this.update(entry, patch), mark: (entry, source, on) => this.badge.mark(entry, source, on), onEmit: (listener) => this.onDidEmit(listener) },
      composer: this.composer,
      enabled: () => cfg().get('digest.enabled') !== false,
      answerMode: () => (cfg().get('digest.answerMode') === 'draft' ? 'draft' : 'send'),
    }).register(this.router);
    // The side question popup (/btw): answered by a fork of the session that is never saved; the box and the menu raise its events.
    this.sideQuestions = new PanelSideQuestion({
      panels: { post: (entry, message) => this.post(entry, message), entries: this.entries, onEmit: (listener) => this.onDidEmit(listener) },
      composer: this.composer, claudePath: () => (typeof input.claudePath === 'function' ? input.claudePath() : undefined), trustOf: (cwd) => this.trustOf(cwd), life,
    }).register(this.router);
    // The Agents pane answers the chip and the Agents row of the Command menu.
    this.composer.handle('agents');
    // The approval, question and plan cards (E5). `cards.sessionSettings(key)` is what a session starter passes to the CLI.
    this.cards = new PanelCards({
      panels: { post: (entry, message) => this.post(entry, message), entries: this.entries, fire: (e) => this.events.fire(e), mark: (entry, source, on) => this.badge.mark(entry, source, on), onEmit: (listener) => this.onDidEmit(listener) },
      storageDir: context.globalStorageUri ? context.globalStorageUri.fsPath : undefined,
      hookDir: path.join(context.extensionPath, 'media', 'hook'),
      configDir,
      life,
      answers: input.answers,
      openTerminal: (sessionId) => {
        const entry = [...this.entries.values()].find((e) => e.state.sessionId === sessionId);
        return entry ? this.composer.terminal(entry) : undefined;
      },
      openPlan: (text, entry) => this.planReview.show(entry, text),
      planAuto: (entry) => this.composer.planAuto(entry),
    }).register(this.router);
    // The plan review tab: comments on a plan and the answers of its card (the plan card's own gates).
    this.cards.reviews = new ReviewStore({ memento: context.globalState });
    this.planReview = new PlanReviewPanel({
      extensionPath: context.extensionPath, store: this.cards.reviews, cards: this.cards, entries: this.entries,
      latestPlan: (entry) => this.transcripts.latestPlan(entry), note: (entry, key) => this.composer.note(entry, key, 'info'),
    }).register(this.router);
    this.cards.onPlanChange = (entry) => this.planReview.planChanged(entry);
    // How a plan was answered shows on its row of the transcript and in the review tab.
    this.transcripts.plans = this.cards.outcomes;
    this.cards.onPlanOutcome = (sessionId) => {
      for (const entry of this.entries.values()) {
        if (String(entry.state.sessionId).toLowerCase() !== sessionId) continue;
        this.transcripts.refreshPlan(entry).catch(NOOP);
        this.planReview.planChanged(entry);
      }
    };
    // The cards start once the signing key is known (a read of the secret storage); until then a session gets no hook and keeps its terminal dialog.
    if (context.secrets && context.globalStorageUri) {
      const lockFile = path.join(context.globalStorageUri.fsPath, 'hook', 'keys.lock');
      fs.promises.mkdir(path.dirname(lockFile), { recursive: true, mode: 0o700 }).then(() => loadKeysBounded(context.secrets, {
        lockFile,
        onKeys: (keys) => this.cards.setKeys(keys),
        onUnavailable: (reason) => {
          console.warn(`Familiar: approvals are unavailable, no signing key (${reason})`);
          this.cards.setKeysUnavailable();
        },
      })).catch(() => undefined);
    }
  }

  /** The watch for sessions that still have a removed login (login-held.js), or undefined in a host without one. */
  heldOf(input) {
    if (!this.login || typeof input.useLoginNotice !== 'function') return undefined;
    const held = new LoginHeld({
      configDir: this.configDir, removedSince: (since) => this.login.removedSince(since), agents: input.agents, trusted: isTrusted,
      say: (sessionId) => this.sayOldLogin(sessionId),
    });
    input.useLoginNotice(held);
    return held;
  }

  /** Keeps a removed login out of the sessions Familiar starts or wakes (login-override.js), or undefined in a host without the watch on the login. */
  overrideOf(context, input) {
    if (!this.login) return undefined;
    const rows = async () => (input.agents ? input.agents.listLight({ maxAgeMs: 10000 }).catch(() => []) : []);
    return new LoginOverride({
      login: this.login, own: path.join(context.globalStorageUri.fsPath, 'login-settings'), log: (line) => console.warn(`Familiar: ${line}`),
      trust: (cwd) => this.trustOf(cwd), warn: () => notify.warn(panelCopy.copy('login.unwritten')),
      cards: () => (this.cards && this.cards.storageDir ? this.cards.settingsRoot : undefined),
      jobs: {
        of: async (sessionId) => jobRecordId(await rows(), sessionId, this.configDir),
        record: async (jobId) => { const read = await sources.readJobState(this.configDir, jobId); return read && read.job; },
      },
    });
  }

  /** The arguments a CLI call of the extension in `cwd` is to be run with. */
  prepareStart(args, cwd) {
    return this.loginOverride ? this.loginOverride.prepare(args, cwd) : Promise.resolve(args);
  }

  /** The line about the old login in the chat of the session; false when no such chat is on screen, where it would be lost. */
  sayOldLogin(sessionId) {
    const shown = [...this.entries.values()].filter((entry) => entry.state.sessionId === sessionId && entry.ready && entry.panel.visible);
    for (const entry of shown) this.composer.note(entry, 'login.old', 'info', undefined, 'fork');
    return shown.length > 0;
  }

  /** The records the tab last read. */
  recordsOf(entry) {
    return this.composer.state(entry).records || [];
  }

  /** Send the message the refused login left unanswered, once, as the box would. */
  async retry(entry) {
    const failed = findRefused(this.recordsOf(entry));
    if (!failed || !failed.prompt || this.retried.has(failed.key)) return;
    this.retried.add(failed.key);
    await this.composer.send(entry, { text: failed.prompt, clientId: `retry-${failed.key}`.slice(0, 64), attachments: [] });
  }

  /** What an open chat is told after a change: that its session keeps the old login, else that a message it refused can be sent again. */
  async tellLogin(entry) {
    const { sessionId } = entry.state;
    if (!sessionId) return;
    // A session that keeps the old login would refuse the message again: it gets that line, not Retry.
    if (this.loginHeld && await this.loginHeld.tell(sessionId)) return;
    const failed = findRefused(this.recordsOf(entry));
    if (failed && failed.prompt && !this.retried.has(failed.key)) this.composer.note(entry, 'login.retry.offer', 'info', undefined, 'retry');
  }

  /** Another login, or other variables in the settings: the model list, the limits, the footers and the session list are the ones of the login now. */
  onLogin({ account, names }) {
    if (names && this.loginHeld) {
      this.loginHeld.forget();
      // A line said for the names before goes; a session that still holds a removed one says it again.
      for (const entry of this.entries.values()) this.post(entry, panelProtocol.message('composer.notice', { text: '', tone: 'info', action: 'fork' }));
    }
    // Each write of the settings or the sign-in file: a token replaced under its name changes neither the account nor a name, and may let a refused message through.
    for (const entry of this.entries.values()) this.tellLogin(entry).catch(NOOP);
    if (names && this.loginOverride) this.loginOverride.apply().catch(NOOP);
    if (!account && !names) return;
    if (this.caps) this.caps.refresh({ force: true }).catch(NOOP);
    this.planUsage.reset();
    this.stream.forgetPanels();
    for (const entry of this.entries.values()) {
      this.composer.refresh(entry).catch(NOOP);
      this.composer.commands.redraw(entry);
    }
    this.loginChanged();
  }

  /** Register the panel serializer and the providers of the diff views; the returned disposables go to `context.subscriptions`. */
  register() {
    // Pasted files stay while a transcript can show them; only old files that no session names are removed (30 days).
    this.composer.sweep().catch(NOOP);
    // A name that came back, or that the environment now carries, while no window was open is taken out of the session settings.
    if (this.loginOverride) setImmediate(() => this.loginOverride.apply().catch(NOOP));
    return [
      ...(this.login ? watchLogin(this.login, this.configDir) : []),
      vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, { deserializeWebviewPanel: (panel, state) => this.revive(panel, state) }),
      ...this.diffs.register(),
      this.preview.serialize(),
      this.planReview.serialize(),
      vscode.window.tabGroups.onDidChangeTabs((e) => this.composer.onTabs(e).catch(NOOP)),
      vscode.workspace.onDidChangeConfiguration((e) => this.onSettings(e)),
      vscode.window.onDidChangeWindowState(({ focused }) => {
        for (const entry of this.entries.values()) {
          this.post(entry, panelProtocol.message('window.focus', { focused }));
          // Another window may have chosen a width for the session meanwhile; a hidden tab gets its page in it, so it is not seen changing.
          this.tellWidth(entry);
          if (focused) this.renewPage(entry);
        }
      }),
      this.events,
      this.activeChanged,
      this.stream,
      this.sessionEvents.subscribe((event) => this.onSessionEvent(event)),
      // ---- E3 ----
    ];
  }

  /**
   * A settings change, in one listener: the modifier that opens a link follows the editor's multi-cursor setting, streaming follows its
   * switch, and the chat line height and chat width apply to every open panel (a page opened later builds with it), all at once. O(open panels).
   */
  onSettings(e) {
    if (e.affectsConfiguration('editor.multiCursorModifier')) for (const entry of this.entries.values()) this.transcripts.sendPaths(entry);
    if (e.affectsConfiguration('familiar.streaming')) this.stream.syncAll();
    if (e.affectsConfiguration('familiar.chatLineHeight')) {
      const message = panelProtocol.message('panel.lineHeight', { percent: Math.round(lineHeightSetting() * 100) });
      for (const entry of this.entries.values()) this.post(entry, message);
    }
    if (e.affectsConfiguration('familiar.chatWidth')) {
      for (const entry of this.entries.values()) {
        this.tellWidth(entry);
        this.renewPage(entry);
      }
    }
  }

  /** The session's own choice, else the setting. */
  widthOf(entry) {
    return this.widths.of(entry.key) || widthSetting();
  }

  /** Send the page its width when it shows another one (the setting, a choice, or another window's choice read now). O(1). */
  tellWidth(entry) {
    const width = this.widthOf(entry);
    if (!entry.ready || entry.told === width) return;
    entry.told = width;
    this.post(entry, panelProtocol.message('panel.width', { width }));
  }

  trustOf(cwd) {
    return panelTrust.folderTrust(cwd, { workspaceTrusted: isTrusted(), folders: this.folders() });
  }

  /** `entry.state` with `patch` applied. */
  update(entry, patch) {
    const moved = 'cwd' in patch && patch.cwd !== entry.state.cwd;
    // Another session, or a job moved to another folder (`/cd`): what the old records said no longer counts.
    const switched = 'sessionId' in patch && patch.sessionId !== entry.state.sessionId;
    if (switched || (moved && entry.state.cwd)) {
      entry.current = undefined;
      entry.movedAt = switched ? undefined : Date.now();
    }
    entry.state = { ...entry.state, ...patch };
    if (moved) {
      this.menu.refreshDirs(entry).catch(NOOP);
      this.folderChanged(entry);
    }
  }

  /** What shows the folder the session works in: the paths the page writes against it, and the header's folder and git tags. */
  folderChanged(entry) {
    this.transcripts.sendPaths(entry);
    if (this.composer && this.composer.status) this.composer.status.onFolder(entry).catch(NOOP);
  }

  /**
   * The session may have changed folder with its own `cd` (the job's folder in the agent view does not follow): read it from the newest transcript
   * record. Called at every transcript growth; one read at a time, and a growth during a read is read once more after it.
   */
  async followFolder(entry) {
    if (entry.folderBusy) {
      entry.folderAgain = true;
      return;
    }
    entry.folderBusy = true;
    try {
      do {
        entry.folderAgain = false;
        const session = entry.tx && entry.tx.session;
        const sessionId = entry.state.sessionId;
        const newest = session && session.file ? await currentFolder(session.file) : undefined;
        if (entry.disposed || !newest || entry.state.sessionId !== sessionId || (entry.movedAt && newest.at < entry.movedAt)) continue;
        const before = folderOf(entry);
        // A folder that is gone (a removed worktree) is not where the session works: the job's folder stands.
        // The folder comes from the transcript (a `cd` the model ran): a network one is not even looked at unless the user's own folder holds it.
        const reached = await realpathNoShare(newest.cwd, [entry.state.cwd, os.homedir()]).catch(() => undefined);
        entry.current = reached && await host.isDirectory(reached) ? newest.cwd : undefined;
        if (entry.disposed || entry.state.sessionId !== sessionId) continue;
        if (folderOf(entry) !== before) this.folderChanged(entry);
      } while (entry.folderAgain);
    } finally {
      entry.folderBusy = false;
    }
  }

  // ---------- opening ----------

  /** Open the panel of session `session` (a listing or project row, or `{ sessionId, name, cwd }`); an open one is revealed. O(rows). */
  async open(session) {
    if (!session || !ids.isSessionId(session.sessionId)) return undefined;
    const known = this.rowsOf(new Set([session.sessionId])).get(session.sessionId) || [];
    const rows = [session, ...known];
    const jobId = panelFollow.jobIdOf(rows);
    const state = {
      v: panelProtocol.STATE_VERSION, sessionId: session.sessionId, title: panelProtocol.cleanTitle(panelHistory.tabTitle(rows, this.folders()), 'session'), bookmarksOpen: false,
    };
    const existing = this.tabOf(session.sessionId, jobId) || await this.reviveTabOf(session.sessionId, jobId, state.title);
    if (existing) return this.reveal(existing);
    const cwd = rows.map((r) => r.cwd).find((c) => ids.isAbsolutePath(c));
    if (cwd) state.cwd = cwd;
    if (jobId) state.jobId = jobId;
    return this.create(state);
  }

  /**
   * The open tab of session `sessionId`, else the tab of its job `jobId` (the job went on under this id after a `/clear`, a resume or a fork, and
   * the tab follows it at the next redraw), else undefined. O(open tabs).
   */
  tabOf(sessionId, jobId) {
    const own = this.entries.get(sessionId);
    if (own || !jobId) return own;
    return [...this.entries.values()].find((e) => !e.disposed && e.state.sessionId && e.state.jobId === jobId);
  }

  /** Show the tab this window has of `sessionId` (a restored one included); undefined, and nothing opens, when it has none. */
  async revealExisting(sessionId) {
    if (!ids.isSessionId(sessionId)) return undefined;
    const known = this.rowsOf(new Set([sessionId])).get(sessionId) || [];
    const rows = known.length ? known : [{ sessionId }];
    const jobId = panelFollow.jobIdOf(rows);
    const title = panelProtocol.cleanTitle(panelHistory.tabTitle(rows, this.folders()), 'session');
    const entry = this.tabOf(sessionId, jobId) || await this.reviveTabOf(sessionId, jobId, title);
    return entry ? this.reveal(entry) : undefined;
  }

  /** True when the tab of `sessionId` is on screen in this window. O(1). */
  isVisible(sessionId) {
    const entry = this.entries.get(sessionId);
    return Boolean(entry && !entry.disposed && entry.panel.visible);
  }

  /** Bring `entry`'s tab to the front with the focus, follow its job when it moved on, and read its figures again. */
  reveal(entry) {
    entry.panel.reveal(undefined, false);
    if (entry.state.jobId) this.sessions.followAll();
    entry.poller.trigger().catch(NOOP);
    return entry;
  }

  /**
   * A tab restored by a reload is revived by the editor only when it is first shown, so until then it has no entry, only its title, and an open
   * that missed it made a second tab of the session. Show each Familiar tab titled `title` while live tabs do not account for all of them, one at
   * a time, and wait for the editor to revive it; the entry of `sessionId` (or of its job) once one of them was its tab, else undefined. O(tabs) plus one bounded wait per candidate.
   */
  async reviveTabOf(sessionId, jobId, title) {
    const tabs = this.familiarTabs().filter((t) => t.label === title);
    const live = [...this.entries.values()].filter((e) => e.panel.title === title).length;
    if (tabs.length <= live) return undefined;
    for (const tab of tabs) {
      const revived = this.nextRevive();
      await focusTab(tab).catch(NOOP);
      await revived;
      const found = this.tabOf(sessionId, jobId);
      if (found || this.life.disposed) return found;
    }
    return undefined;
  }

  /** The editor tabs of Familiar chat panels, in every group. O(tabs). */
  familiarTabs() {
    return vscode.window.tabGroups.all.flatMap((g) => g.tabs || []).filter((t) => t.input && String(t.input.viewType).endsWith(VIEW_TYPE));
  }

  /** Resolves when the editor next revives a tab or shows a live one, or after REVIVE_WAIT_MS. */
  nextRevive() {
    return new Promise((resolve) => {
      const done = () => {
        this.reviveWaiters.delete(done);
        this.life.clearTimeout(timer);
        resolve();
      };
      const timer = this.life.setTimeout(done, REVIVE_WAIT_MS);
      this.reviveWaiters.add(done);
    });
  }

  /** A tab was revived or shown: every open that waits for one looks again. */
  revived() {
    for (const done of [...this.reviveWaiters]) done();
  }

  /** New session from a command or request: in `folder` (no folder pick when it is an absolute path), else the usual pick. */
  openNew(folder) {
    return this.sessions.newSession(undefined, folder);
  }

  /** The tab of a new session (a draft): always a new tab, whatever else is open. `PanelSessions` starts the session behind it. */
  openDraft(cwd) {
    this.counter += 1;
    const draftId = `n${Date.now().toString(36)}${this.counter}`;
    const state = { v: panelProtocol.STATE_VERSION, draftId, title: panelCopy.copy('plc.tab.new'), bookmarksOpen: false };
    if (ids.isAbsolutePath(cwd)) state.cwd = cwd;
    const entry = this.create(state);
    if (entry) this.events.fire(panelProtocol.event(panelProtocol.EVENTS.newChatRequested, { draftId, ...(state.cwd ? { cwd: state.cwd } : {}) }));
    return entry;
  }

  /** The session behind a draft is listed: the draft tab becomes the tab of that session (same page, same place). Closes it when that session has a tab already. */
  attachDraft(entry, { sessionId, jobId, row }) {
    const { draftId, ...rest } = entry.state;
    const draftKey = entry.key;
    if (!this.rekey(entry, sessionId)) {
      entry.panel.dispose();
      return;
    }
    entry.state = { ...rest, sessionId, jobId, ...(ids.isAbsolutePath(row.cwd) ? { cwd: row.cwd } : {}) };
    entry.unnamed = true;
    this.updateLive(entry, this.rowsOf(new Set([sessionId])).get(sessionId) || [row]);
    this.cards.adopt(entry, draftKey, draftId);
    this.sendInit(entry);
    if (entry.state.cwd) entry.poller.trigger().catch(NOOP);
    this.composer.queue.attached(entry, draftId);
    this.renewPage(entry);
    // The page is already there and says "starting": give it the new session's transcript and footer now, not at the next tab switch.
    if (entry.ready) {
      this.transcripts.onReady(entry).catch(NOOP);
      this.composer.refresh(entry).catch(NOOP);
    }
    this.events.fire(panelProtocol.event(panelProtocol.EVENTS.newChatStarted, { draftId, sessionId, jobId }));
  }

  /** The draft's session did not start: the tab stays, with the sentence and Retry in place of the bar, and the typed text in the box. */
  failDraft(entry, sentence) {
    entry.startError = sentence;
    notify.record('start.failed');
    this.post(entry, panelProtocol.message('transcript.status', { epoch: 0, status: 'startFailed', note: sentence }));
  }

  /** A retried draft is starting again. */
  restartDraft(entry) {
    entry.startError = '';
    this.post(entry, panelProtocol.message('transcript.status', { epoch: 0, status: 'starting' }));
  }

  /** File `entry` under `key` (its new session id). False, and nothing changes, when another tab holds that key. */
  rekey(entry, key) {
    const holder = this.entries.get(key);
    if (holder && holder !== entry) return false;
    // The tab keeps its width under its new id.
    this.widths.move(entry.key, key).catch(NOOP);
    this.entries.delete(entry.key);
    entry.key = key;
    this.entries.set(key, entry);
    this.tellWidth(entry);
    return true;
  }

  /** The tab of a window reload: validate what the webview saved (an older version is migrated), then give the page back. A state that cannot be trusted closes the tab. */
  async revive(panel, saved) {
    try {
      this.reviveTab(panel, saved);
    } finally {
      this.revived();
    }
  }

  reviveTab(panel, saved) {
    const state = panelProtocol.parseState(saved);
    const holder = state && this.entries.get(panelProtocol.keyOfState(state));
    if (!state || holder) {
      // A second tab of a session that is open already: it closes, and the user, who just clicked it, sees the open one.
      panel.dispose();
      if (holder && !holder.disposed) holder.panel.reveal(undefined, false);
      return;
    }
    try {
      panel.title = state.title;
      const entry = this.attach(panel, state);
      // The start of a new session ran in the window that was reloaded: nothing will attach it, so the tab offers Retry.
      if (state.draftId && !state.sessionId) entry.startError = panelCopy.copy('new.err.interrupted');
      if (state.sessionId) this.closeIfGone(entry).catch(NOOP);
    } catch (e) {
      panel.dispose();
      console.error('Familiar panel: a restored tab could not load:', e && e.message);
      notify.error(panelCopy.copy('err.load'));
    }
  }

  // ---------- the session-change event ----------

  onSessionEvent(event) {
    if (event.type === TYPES.gone) this.sessionGone(event);
    else if (event.type === TYPES.back) this.sessionBack(event.sessionId);
    else if (event.type === TYPES.jobRemoved) this.forgetJob(event.jobId);
  }

  /**
   * A restored tab whose session was deleted or dismissed while no window was looking closes as soon as that is known. Only a delete discards what was
   * held for it: a dismissed session's conversation is still there, and another window may just have tidied its job up after a hand-off.
   */
  async closeIfGone(entry) {
    if (!this.goneReason) return;
    const { sessionId } = entry.state;
    const reason = await this.goneReason(entry.state);
    if (reason && !entry.disposed && entry.state.sessionId === sessionId) this.sessionEvents.gone(sessionId, reason, { purge: reason === REASONS.deleted });
  }

  /** The session was deleted or dismissed: its tab, the viewers opened from it and its changes tab close; `purge` also discards what was held. */
  sessionGone({ sessionId, purge, reason }) {
    if (reason === REASONS.deleted) this.widths.forget(sessionId).catch(NOOP);
    const entry = this.entries.get(sessionId);
    if (entry) {
      if (!purge) this.dismissed.set(sessionId, entry.state);
      if (entry.changesTitle) this.closeTab(findTab(entry.changesTitle));
      entry.panel.dispose();
    } else {
      this.closeUnrevived(sessionId);
    }
    this.preview.closeOf(sessionId);
    this.planReview.closeOf(sessionId, purge);
    if (!purge) return;
    this.dismissed.delete(sessionId);
    this.composer.queue.discard(sessionId);
  }

  /**
   * A tab restored by a reload and not looked at since has no page and no entry yet, only its title: close it when that title is this session's
   * and no open tab carries it too. (One that stays is checked when the editor restores it, `closeIfGone`.) O(tabs + rows).
   */
  closeUnrevived(sessionId) {
    // Every listed row, a dismissed one included: the views hide it already, its title is still the tab's.
    const rows = [...(this.data.sessions || []), ...(this.data.projects || [])].filter((r) => r && r.sessionId === sessionId);
    if (!rows.length) return;
    const title = panelProtocol.cleanTitle(panelHistory.tabTitle(rows, this.folders()), 'session');
    if ([...this.entries.values()].some((e) => e.state.title === title)) return;
    const tabs = this.familiarTabs().filter((t) => t.label === title);
    if (tabs.length === 1) this.closeTab(tabs[0]);
  }

  closeTab(tab) {
    if (tab) Promise.resolve(vscode.window.tabGroups.close(tab)).catch(NOOP);
  }

  sessionBack(sessionId) {
    const state = this.dismissed.get(sessionId);
    this.dismissed.delete(sessionId);
    if (state && !this.entries.has(sessionId)) this.create(state);
  }

  /** Familiar removed this job itself: a tab that carried it must not read its absence later as a dismiss. */
  forgetJob(jobId) {
    for (const entry of this.entries.values()) {
      if (entry.state.jobId !== jobId) continue;
      const { jobId: _removed, ...state } = entry.state;
      entry.state = state;
      this.post(entry, panelProtocol.message('state', { state }));
    }
  }

  /** The messages still held for the chat tab of a session, for the delete and dismiss questions. */
  queuedCount(sessionId) {
    return this.composer.queue.countOf(sessionId);
  }

  /** The page again, with fresh addresses of its files: the Reload panel button of a page that could not load them. */
  reloadPage(entry) {
    entry.ready = false;
    entry.panel.webview.options = this.webviewOptions();
    entry.names = this.namesIn(entry);
    entry.drawn = this.widthOf(entry);
    entry.panel.webview.html = this.html(entry.panel, entry.state, entry.draftKey);
  }

  /** What the page of `entry` is told about its copy, as one text. */
  namesIn(entry) {
    return JSON.stringify(this.copies.pageFacts(entry.state, entry.draftKey));
  }

  /**
   * The page a hidden tab gets when it is shown is the last one it was given: when the tab shows another session by now, that would draw the old chat and hand
   * over its messages; the same for a page drawn in another width. A page on screen is told by messages, and is renewed when it is hidden.
   */
  renewPage(entry) {
    if (!entry.disposed && !entry.panel.visible && (entry.names !== this.namesIn(entry) || entry.drawn !== this.widthOf(entry))) this.reloadPage(entry);
  }

  /** A new tab for `state`, or undefined (and one notice) when the page cannot be built. */
  create(state) {
    let panel;
    try {
      panel = vscode.window.createWebviewPanel(VIEW_TYPE, state.title, { viewColumn: vscode.ViewColumn.Active }, { ...this.webviewOptions(), retainContextWhenHidden: false });
      const entry = this.attach(panel, state);
      entry.focusBox = true;
      return entry;
    } catch (e) {
      if (panel) panel.dispose();
      console.error('Familiar panel: a tab could not load:', e && e.message);
      notify.error(panelCopy.copy('err.load'));
      return undefined;
    }
  }

  /** Scripts on, local files only from media/panel. Nothing is kept while a tab is hidden: its page is rebuilt from the host's state and `setState`. */
  webviewOptions() {
    return { enableScripts: true, localResourceRoots: [MEDIA_DIR, WEBVIEW_DIR].map((dir) => vscode.Uri.file(path.join(this.context.extensionPath, ...dir))) };
  }

  /** Familiar's own mark for the tab and the same mark with the needs-you dot (one file per theme brightness). */
  tabIcons() {
    const file = (name) => vscode.Uri.file(path.join(this.context.extensionPath, 'media', name));
    return {
      plain: { light: file('chat-panel-light.svg'), dark: file('chat-panel-dark.svg') },
      badged: { light: file('chat-panel-needs-light.svg'), dark: file('chat-panel-needs-dark.svg') },
    };
  }

  /** Give `panel` its page and register it. The page is built first: when that throws, nothing is registered and the caller closes the tab. */
  attach(panel, state) {
    const html = this.html(panel, state);
    const entry = new Entry(panelProtocol.keyOfState(state), panel, state);
    entry.names = this.namesIn(entry);
    entry.drawn = this.widthOf(entry);
    panel.webview.options = this.webviewOptions();
    panel.iconPath = this.badge.iconOf(entry);
    panel.webview.html = html;
    entry.poller = new DiffPoller({
      life: this.life,
      read: (signal) => this.readEdits(entry, signal),
      apply: (result) => this.apply(entry, result),
      visible: () => !entry.disposed && entry.panel.visible,
    });
    entry.listeners.push(
      panel.webview.onDidReceiveMessage((raw) => this.onMessage(entry, raw)),
      panel.onDidChangeViewState((e) => {
        this.syncActiveContext();
        this.onViewState(entry, e.webviewPanel.visible);
      }),
      panel.onDidDispose(() => this.drop(entry)),
    );
    this.entries.set(entry.key, entry);
    this.syncActiveContext();
    this.needWatch.start();
    this.cards.attach(entry);
    this.updateLive(entry, state.sessionId ? this.rowsOf(new Set([state.sessionId])).get(state.sessionId) || [] : []);
    this.badge.apply(entry);
    if (this.onChange) this.onChange();
    return entry;
  }

  /** The page of `state`; the room of the approvals button, which the host names a moment later, is kept from the start. */
  html(panel, state, draftKey) {
    const { title } = state;
    const uri = (dir, file) => panel.webview.asWebviewUri(vscode.Uri.file(path.join(this.context.extensionPath, ...dir, file))).toString();
    return panelHtml.buildHtml({
      cspSource: panel.webview.cspSource, nonce: crypto.randomBytes(NONCE_BYTES).toString('hex'), scriptUri: uri(MEDIA_DIR, 'panel.js'), historyUri: uri(MEDIA_DIR, 'history.js'), styleUri: uri(MEDIA_DIR, 'panel.css'), motionUri: uri(MEDIA_DIR, 'motion.css'), agentsStyleUri: uri(MEDIA_DIR, 'agents.css'), title,
      cardUris: { logic: uri(MEDIA_DIR, 'card-logic.js'), script: uri(MEDIA_DIR, 'cards.js'), style: uri(MEDIA_DIR, 'cards.css') },
      // ---- E3 ----
      composerUris: { logic: uri(MEDIA_DIR, 'composer-logic.js'), recall: uri(MEDIA_DIR, 'composer-recall.js'), outbox: uri(MEDIA_DIR, 'composer-outbox.js'), script: uri(MEDIA_DIR, 'composer.js'), style: uri(MEDIA_DIR, 'composer.css') },
      sqStyleUri: uri(MEDIA_DIR, 'sq.css'),
      reserveApprovals: true,
      starting: Boolean(state.draftId && !state.sessionId),
      csp: renderCsp(),
      lineHeight: lineHeightSetting(),
      width: this.widths.of(panelProtocol.keyOfState(state)) || widthSetting(),
      client: this.copies.pageFacts(state, draftKey),
      transcript: { scriptUri: uri(WEBVIEW_DIR, 'transcript.js'), styleUri: uri(MEDIA_DIR, 'transcript.css'), assetBase: uri(WEBVIEW_DIR, '') },
    });
  }

  // ---------- messages ----------

  post(entry, message) {
    if (entry.disposed || !entry.ready) return;
    const news = entry.wire ? entry.wire.out(message) : message;
    if (news) Promise.resolve(entry.panel.webview.postMessage(news)).catch(NOOP);
  }

  /**
   * The keybinding commands: the focused Familiar tab gets `target` (`composer`: focus the box; `history`: open or close the History popover).
   * Returns false when no Familiar tab is the active one. O(open tabs).
   */
  focusActive(target) {
    const entry = this.frontEntry();
    if (!entry) return false;
    this.post(entry, panelProtocol.message(target === 'history' ? 'history.toggle' : 'composer.focus'));
    return true;
  }

  /** The Ctrl+Shift+T keybinding: the session of the active Familiar tab in a terminal; nothing when no Familiar tab is the active one. O(open tabs). */
  terminalActive() {
    const entry = this.frontEntry();
    return entry ? this.menu.openTerminal(entry) : undefined;
  }

  /**
   * The context key `familiar.panelActive` of the Esc keybinding: a Familiar tab is the active editor. VS Code's `activeWebviewPanelId` is an
   * editor group value that the keybinding did not see with the focus on the tab title (e2e panel-stop-keys, VS Code 1.151.1, 2026-12-25). O(open tabs).
   */
  syncActiveContext() {
    this.activeChanged.fire();
    const active = Boolean(this.frontEntry());
    if (active === this.activeContext) return;
    this.activeContext = active;
    Promise.resolve(vscode.commands.executeCommand('setContext', 'familiar.panelActive', active)).catch(NOOP);
  }

  /**
   * The Esc keybinding: the active Familiar tab gets one Esc press when its page does not have the keyboard focus (the tab title, the webview's
   * frame right after it was revealed); a page with the focus handles the key itself, so nothing is sent twice. Returns true when it acted. O(open tabs).
   */
  escapeActive() {
    const entry = this.frontEntry();
    if (!entry || (entry.ready && entry.pageFocused === true)) return false;
    // The page is drawn anew each time the tab is shown (it keeps no context while hidden): until it is up, Esc stops a running turn from here.
    if (!entry.ready) {
      const facts = entry.composer && entry.composer.facts;
      if (!facts || !facts.working || !facts.live || facts.readOnly) return false;
      this.composer.stop(entry).catch(NOOP);
      return true;
    }
    this.post(entry, panelProtocol.message('composer.escape'));
    return true;
  }

  /** The chat tab that is the active editor, or undefined. O(open tabs). */
  frontEntry() {
    return [...this.entries.values()].find((e) => !e.disposed && e.panel.active);
  }

  /** The session of the active chat tab; undefined when another editor is active or the tab's new session has no id yet. O(open tabs). */
  activeSession() {
    const entry = this.frontEntry();
    return entry && entry.state.sessionId;
  }

  /** The chat tab the user is in and whose page is up, or undefined. O(open tabs). */
  activeEntry() {
    const entry = this.frontEntry();
    return entry && entry.ready ? entry : undefined;
  }

  /** A message from the webview: the Router validates it and runs its handler. A refused one is dropped; a failing handler shows one fixed notice. */
  onMessage(entry, raw) {
    if (entry.disposed) return;
    if (raw && typeof raw.type === 'string') notify.step(raw.type);
    this.router.dispatch(entry, raw).catch(() => notify.error(panelCopy.copy('err.action')));
  }

  /** The whole page again from what the host knows: the first answer to `ready`, and a tab that moved to another session. */
  sendInit(entry) {
    this.post(entry, panelProtocol.message('init', { state: entry.state, diff: entry.view, controls: this.controlsOf(entry) }));
  }

  onReady(entry, held) {
    entry.ready = true;
    entry.wire = new ChatWire(held);
    entry.handed = held && held.sent;
    this.sendInit(entry);
    // The width may have changed after this page was built, here or in another window.
    entry.told = entry.drawn;
    this.tellWidth(entry);
    // A page starts as one that is looked at; `state` is not there in every test editor.
    if (vscode.window.state && !vscode.window.state.focused) this.post(entry, panelProtocol.message('window.focus', { focused: false }));
    if (this.reporter) this.reporter.tellPanel(entry);
    if (entry.state.cwd) entry.poller.trigger().catch(NOOP);
    // ---- E3 ----
    this.transcripts.onReady(entry).catch(NOOP);
    this.composer.onReady(entry).catch(NOOP);
    this.digest.onReady(entry);
    this.cards.onReady(entry).catch(NOOP);
    if (this.loginHeld && entry.state.sessionId) this.loginHeld.again(entry.state.sessionId);
    if (entry.showDirs) {
      entry.showDirs = false;
      this.post(entry, panelProtocol.message('dirs.show', {}));
    }
    if (entry.focusBox) this.post(entry, panelProtocol.message('composer.focus', { onOpen: true }));
    entry.focusBox = false;
  }

  /** A hidden tab loses its page (it says `ready` again when it comes back) and stops its poll at once. */
  onViewState(entry, visible) {
    if (visible) {
      this.revived();
      this.tellWidth(entry);
    }
    this.composer.onVisible(entry, visible);
    this.agentsPanes.onVisible(entry, visible);
    if (!visible) {
      entry.ready = false;
      entry.pageFocused = false;
      entry.dirs = undefined;
      this.chat.closeHistory(entry);
      entry.poller.pause();
      this.transcripts.onVisible(entry, false);
      this.renewPage(entry);
      return;
    }
    if (entry.state.cwd) entry.poller.trigger().catch(NOOP);
  }

  drop(entry) {
    this.sessions.forgetStarted(entry);
    // A draft that never got a session: nothing will ask for its choice again.
    if (entry.key.startsWith('draft:')) this.widths.forget(entry.key).catch(NOOP);
    this.composer.drop(entry);
    this.digest.drop(entry);
    this.chat.drop(entry);
    this.agentsPanes.drop(entry);
    this.cards.drop(entry);
    this.detach(entry);
    this.entries.delete(entry.key);
    this.syncActiveContext();
    if (!this.entries.size) this.needWatch.stop();
    if (this.onChange) this.onChange();
  }

  /** True when a tab of this window shows session `sessionId`: the registry the "open in Familiar panel" mark is derived from. O(1). */
  has(sessionId) {
    return this.entries.has(sessionId);
  }

  /** The ids of the sessions with a tab here, sorted (a stable string for the views' change check). O(n log n), n = open tabs. */
  openIds() {
    return [...this.entries.values()].map((e) => e.state.sessionId).filter(Boolean).sort();
  }

  // ---------- the diff pill ----------

  /**
   * What the poller shows: the lines the session's own Edit, MultiEdit and Write calls added and removed, counted from its transcript
   * (no git, no folder read, so no trust gate). Nothing is shown for a session without edits.
   */
  apply(entry, summary) {
    entry.result = summary;
    this.show(entry, diffstat.pillView(summary, entry.state.cwd || ''));
  }

  show(entry, view) {
    if (JSON.stringify(view) === JSON.stringify(entry.view)) return;
    entry.view = view;
    this.post(entry, panelProtocol.message('diff', { diff: view }));
  }

  /**
   * A click on the pill: the multi-file changes view of the session's edits (one tab per session: an open one is closed and opened
   * again with the current files). A click while one is being opened is ignored.
   */
  async onDiffClick(entry) {
    if (entry.opening) return;
    entry.opening = true;
    try {
      const changes = await this.diffs.changesOf(entry);
      if (!changes || entry.disposed) return;
      entry.changesTitle = await openChanges({ ...changes, session: entry.state.title, previousTitle: entry.changesTitle }) || entry.changesTitle;
    } finally {
      entry.opening = false;
    }
  }

  // ---------- add folder ----------

  /** Add Directory: the folder picker, then a typed event and the input channel. Only while the button is enabled (the host checks, not the page). */
  async pickFolder(entry) {
    const { sessionId, cwd } = entry.state;
    if (entry.picking || !sessionId || this.controlsOf(entry).addDir !== 'enabled') return;
    entry.picking = true;
    try {
      const picked = await vscode.window.showOpenDialog({
        canSelectFolders: true, canSelectFiles: false, canSelectMany: false, title: panelCopy.copy('addDir.pick.title'), openLabel: panelCopy.copy('addDir.pick.button'),
        defaultUri: ids.isAbsolutePath(cwd) ? vscode.Uri.file(cwd) : undefined,
      });
      const folder = picked && picked[0] && picked[0].fsPath;
      if (!ids.isAbsolutePath(folder) || entry.disposed) return;
      this.events.fire(panelProtocol.event(panelProtocol.EVENTS.addDirPicked, { sessionId, path: folder }));
      const result = await this.input.addDir(sessionId, folder);
      if (result && !entry.disposed) this.composer.noteAddDir(entry, folder, result);
    } finally {
      entry.picking = false;
    }
  }

  // ---------- directory commands of the sidebar ----------

  /** Fork a session of the sidebar, with or without a tab here, and open the copy. */
  forkSession(session) {
    return this.menu.fork.run({ sessionId: session.sessionId, cwd: session.cwd, title: model.labelOf(session) }, this.entries.get(session.sessionId));
  }

  /** Open the tab of `session` and ask for a folder to add to it (the sidebar's Add Directory…). */
  async addDirectory(session) {
    const entry = await this.open(session);
    if (entry) await this.pickFolder(entry);
  }

  /** Open the tab of `session` and show its directory list (the sidebar's Manage Directory…): the page asks for it once it is ready. */
  async manageDirectory(session) {
    const entry = await this.open(session);
    if (!entry) return;
    if (entry.ready) this.post(entry, panelProtocol.message('dirs.show', {}));
    else entry.showDirs = true;
  }

  // ---------- keeping the panels current ----------

  /** Every row of each session in `wanted` (a Set of session ids): a Map from id to rows. O(rows). */
  rowsOf(wanted) {
    const found = new Map();
    if (!wanted.size) return found;
    for (const row of [...this.data.visible(), ...this.data.projects]) {
      if (!row || !wanted.has(row.sessionId)) continue;
      if (!found.has(row.sessionId)) found.set(row.sessionId, []);
      found.get(row.sessionId).push(row);
    }
    return found;
  }

  /** Every row of one session (agent view and saved conversations). O(rows). */
  sessionRows(sessionId) {
    return this.rowsOf(new Set([sessionId])).get(sessionId) || [];
  }

  /** The states of the header buttons and menu items: `soon` while a backend is a stub, `noLive` for Add Directory without a live chat, and the menu's own (PanelMenu.controls). */
  controlsOf(entry) {
    return {
      addDir: !this.input.available ? 'soon' : entry.live ? 'enabled' : 'noLive',
      newChat: this.starter.available ? 'enabled' : 'soon',
      ...this.menu.controls(entry),
    };
  }

  syncControls(entry) {
    const controls = this.controlsOf(entry);
    if (entry.controls && JSON.stringify(controls) === JSON.stringify(entry.controls)) return;
    entry.controls = controls;
    this.post(entry, panelProtocol.message('controls', controls));
  }

  /** Whether any row of the session has a running process, and what the buttons make of it. */
  updateLive(entry, rows) {
    entry.live = rows.some(isLive);
    this.badge.mark(entry, 'waiting', entry.fileNeeds === true || waitingNeed(rows));
    // The composer reads the live state at every transcript growth; its answer is newer than this snapshot of the views' poll.
    if (!(entry.workingAt && Date.now() - entry.workingAt < WORKING_FRESH_MS)) entry.working = rows.some(model.isWorkingJob);
    this.syncControls(entry);
    this.transcripts.syncWorking(entry);
  }

  /** Called when the views redraw: titles follow renames (one label rule for the tab, the History list and a rename), the folder follows the rows, and the buttons follow whether a process runs. O(rows + panels). */
  sync() {
    this.sessions.followAll();
    const wanted = new Set([...this.entries.values()].map((e) => e.state.sessionId).filter(Boolean));
    const rowsById = this.rowsOf(wanted);
    for (const entry of this.entries.values()) {
      const rows = rowsById.get(entry.state.sessionId);
      if (!rows) {
        // No listing row (a session of another terminal that the CLI does not list): the cards still look at its own session file.
        this.cards.refresh(entry);
        continue;
      }
      // A session that was just started keeps the title of a new session until it has a name or a title of its own (FC-HDR-11).
      if (entry.unnamed && panelHistory.isNamed(rows)) entry.unnamed = false;
      if (!entry.unnamed) this.setTitle(entry, panelProtocol.cleanTitle(panelHistory.tabTitle(rows, this.folders()), entry.state.title));
      const cwd = rows.map((r) => r.cwd).find((c) => ids.isAbsolutePath(c));
      const jobId = entry.state.jobId ? undefined : panelFollow.jobIdOf(rows);
      if ((!entry.state.cwd && cwd) || jobId) {
        this.update(entry, { ...(!entry.state.cwd && cwd ? { cwd } : {}), ...(jobId ? { jobId } : {}) });
        this.post(entry, panelProtocol.message('state', { state: entry.state }));
        if (cwd) entry.poller.trigger().catch(NOOP);
      }
      this.updateLive(entry, rows);
      // The rows come from a listing made a moment ago: the footer reads that one, not two more.
      this.composer.refresh(entry, { maxAgeMs: this.composer.timedAge(SYNC_LISTING_MS) }).catch(NOOP);
      this.cards.refresh(entry, rows);
    }
  }

  setTitle(entry, title) {
    if (title === entry.state.title) return;
    this.update(entry, { title });
    this.badge.apply(entry);
    this.post(entry, panelProtocol.message('title', { title }));
  }

  /** Workspace trust changed: read every folder again. */
  refreshAll() {
    for (const entry of this.entries.values()) {
      entry.poller.invalidate();
      entry.poller.trigger({ force: true }).catch(NOOP);
    }
  }

  /** The bookmarks picker of every session (the command and the sessions view's title action, FC-BMK-17). */
  showBookmarks() {
    return this.picker.show();
  }

  /** Open or reveal the tab of the bookmark's session and scroll to its reply (a gone reply opens the session without a jump). */
  async openBookmark(bookmark) {
    const entry = await this.open({ sessionId: bookmark.session });
    if (entry) this.bookmarkPanes.reveal(entry, bookmark.id);
  }

  /** The TranscriptSession of the open panel of `sessionId` once its page has the list, else undefined (the bookmark reader reads through it). */
  liveSession(sessionId) {
    const entry = this.entries.get(sessionId);
    return entry && !entry.disposed && entry.tx && entry.tx.inited ? entry.tx.session : undefined;
  }

  /** The labels of the sessions in `wanted` (a Set of ids): a Map from id to the label the History list would show, else the title of an open tab. O(rows). */
  titlesOf(wanted) {
    const titles = new Map();
    for (const [sessionId, rows] of this.rowsOf(wanted)) titles.set(sessionId, panelHistory.labelOf(rows));
    for (const entry of this.entries.values()) {
      if (wanted.has(entry.state.sessionId) && !titles.get(entry.state.sessionId)) titles.set(entry.state.sessionId, entry.state.title);
    }
    return titles;
  }

  /** The transcript file of the session a tab shows, found by session id, so a `/cd` that moved it does not lose it; undefined when there is none. */
  transcriptOf(entry) {
    return this.sessions.transcriptOf(entry);
  }

  /** Clear Saved Chats on This Device. Only a page can reach the client's storage: with none on screen the copies go when the next one starts. */
  async clearSavedChats() {
    const entries = [...this.entries.values()];
    const shown = entries.filter((entry) => entry.ready);
    await this.copies.clear(shown);
    for (const entry of entries) this.renewPage(entry);
    notify.info(panelCopy.copy(shown.length ? 'copies.cleared' : 'copies.clearing'));
  }

  /** The number of open panels (for Copy Diagnostics and tests). */
  get size() {
    return this.entries.size;
  }

  // ---------- teardown ----------

  /** Stop the poller (a read in progress is aborted) and the listeners of a panel; the tab itself stays (see `dispose`). */
  detach(entry) {
    entry.disposed = true;
    entry.poller.dispose();
    this.agentsPanes.drop(entry);
    this.transcripts.drop(entry);
    for (const listener of entry.listeners) listener.dispose();
    entry.listeners = [];
  }

  /**
   * Deactivation or a window reload: stop every timer, read and listener. The tabs are NOT disposed: VS Code keeps their saved state
   * and gives them back through the serializer after the reload, and disposing them here would close them.
   */
  /** The editor title's Open Preview on a drawing file (the editor shows its XML or JSON): the drawing in the preview tab. */
  async openDrawingPreview(uri) {
    const target = uri || (vscode.window.activeTextEditor && vscode.window.activeTextEditor.document.uri);
    if (!target || target.scheme !== 'file') return;
    if (!await this.preview.openFile(target.fsPath, [path.dirname(target.fsPath)])) notify.warn(panelCopy.copy('code.openFailed'));
  }

  dispose() {
    this.bookmarkPanes.dispose();
    this.sideQuestions.dispose();
    this.preview.dispose();
    this.planReview.dispose();
    this.digest.dispose();
    this.composer.dispose();
    if (this.caps) this.caps.dispose();
    if (this.planUsage) this.planUsage.dispose();
    this.cards.dispose();
    for (const entry of this.entries.values()) this.detach(entry);
    this.entries.clear();
  }
}

module.exports = { ChatPanels, VIEW_TYPE, unavailableInput, unavailableStarter, plainLabel };
