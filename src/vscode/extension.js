'use strict';
// Familiar: every Claude Code session in one accordion (Projects with Chat Panel on top, Background, Archived).
// A click, Open and every notification button open the session in the Familiar panel (a tab of this window), whatever its folder.
// Two features each have their own setting (switches.js): Open in Terminal (on by default), and the hand-off to the chat
// panel of the Claude Code extension (Retry in Chat Panel, Send to Background; closing a chat tab keeps its session running in
// the background, opening one hands it back). A session of another folder can be moved into this project (this window's folder).
// It calls only documented CLIs (`claude agents --json --all`, `attach`, `stop`, `rm`, `respawn`, `logs`, `--bg`,
// `--resume`), reads Claude Code's session files and the summary fields of agent-view job state files, and never reads
// or changes the official Claude Code extension; its chat tab is recognised by its public webview id.
const vscode = require('vscode');
const notify = require('./notify');
const os = require('os');
const path = require('path');
const { cliversion, grouping, host, ids, lock, model, pending, projects, search, sources, tasks, text, trash, windows } = require('../core');
const { AgentsSource } = sources;
const { ProjectsProvider, BackgroundProvider, ArchivedProvider, SearchProvider } = require('./views');
const { Lifecycle, Loop } = require('./lifecycle');
const { Store } = require('./store');
const { Removals, restoreWindowMs } = require('./removal');
const { Terminals } = require('./terminals');
const { Deletion } = require('./deletion');
const { Moving } = require('./moving');
const { GroupActions } = require('./batch');
const { SessionDrops } = require('./dragdrop');
const { createStopJob } = require('./stopjob');
const { ClaudeHold } = require('./claude-hold');
const { Handoff, tabsTitled, EXIT_TIMEOUT_MS, UNRESOLVABLE_KEY, panelRefused } = require('./handoff');
const { Heartbeat, NO_START_KEY } = require('./heartbeat');
const { createStatusIcons } = require('./status-icons');
const { stableRows } = require('./stable-rows');
const { Tabs } = require('./tabs');
const switches = require('./switches');
const { CliProbe, copyDiagnostics } = require('./diagnostics');
const agentViewState = require('./agent-view');
const safePath = require('../core/safe-path');
const { Reporter, SETTING: REPORT_SETTING } = require('./report');
const { Searching } = require('./searching');
const { ChatPanels } = require('./panel');
const { ActiveSession } = require('./active-session');
const { ActiveSessionMark, ActiveSessionColor } = require('./active-session-mark');
const { SessionEditor } = require('./session-editor');
const { SessionPicker } = require('./session-picker');
const terminalCards = require('./terminal-cards');
const { SessionEvents, TYPES, REASONS } = require('../core/session-events');
const { SessionWatch } = require('./session-watch');
const watchAllSessions = require('./watch-all');
const { PanelInput } = require('./input');
const panelNewchat = require('../core/panel-newchat');
const { contextText } = require('../core/link-copy');
const { SessionRenames, nameIsAuto } = require('./renaming');
const { locateTranscript } = require('../core/panel-follow');
const { handleRequest } = require('./requests');
const { NeedsNotice } = require('./needs-notice');
const { NoticeClaims, safeFolder } = require('../core/notice-owner');
const { cfg, claudePath, warmClaudePath, forgetClaudePath, chatTabs, cwdFor, focusTab, folders, hasClaudeExtension, isChatTab, status, RECENT_LIST_MS } = require('./editor');
const { openFolderTerminal, rowFolder } = require('./folder-terminal');
const { CliHealth, cliMessage, failureText, globalCwd, isMissing, isTrusted, jobCwd, requireTrust } = require('./cli');

const MS_PER_SECOND = 1000;
const MIB = 1024 * 1024;
const RECOVER_DELAY_MS = 12000;
const PANEL_SEEN_KEY = 'familiar.panelSeen';
const GROUP_FOLDER = 'folder';
const GROUP_CUSTOM = 'custom';
const CUSTOM_GROUPING_CONTEXT = 'familiar.grouping.custom';
const GROUPING_MIGRATED_KEY = 'familiar.groupingMigrated';
// The views with Expand All and Collapse All commands; every node of every view starts collapsed (views.js: DEFAULT_EXPANDED).
const EXPAND_VIEWS = ['projects', 'background', 'search'];
const PROJECTS_POLL_SECONDS = 30;
// Same ceiling as core's search index (HARD_MAX_BYTES), so the setting never promises more than the index keeps.
const INDEX_MB = { min: 8, max: 1024, fallback: 64 };
const MAX_POLL_SECONDS = 3600;
const POLL_LIMITS = { pollSeconds: { min: 2, fallback: 5 }, hiddenPollSeconds: { min: 10, fallback: 30 } };
// The commands that need agent view (`--bg`, `attach`, `stop`, `rm`, `respawn`, `logs`, `claude agents`). While it is off each says why in one line,
// and Open in Terminal continues the saved conversation as an interactive session instead (agent-view.js). Their menus stay: no background row is listed then.
const AGENT_VIEW_COMMANDS = new Set(['familiar.attach', 'familiar.sendToBackground', 'familiar.moveHere', 'familiar.moveToFolder',
  'familiar.group.moveHere', 'familiar.group.moveToFolder', 'familiar.stop', 'familiar.kill', 'familiar.respawn', 'familiar.remove', 'familiar.logs',
  'familiar.addDirectory', 'familiar.manageDirectory', 'familiar.openAgentView', 'familiar.group.stop', 'familiar.group.kill', 'familiar.group.remove',
  'familiar.group.removeArchived']);

/** A poll interval setting in seconds, coerced to a finite number and clamped (the schema minimum is not enforced on read). */
function pollSeconds(key) {
  const { min, fallback } = POLL_LIMITS[key];
  const n = Number(cfg().get(key));
  return Math.min(Math.max(Number.isFinite(n) ? n : fallback, min), MAX_POLL_SECONDS);
}

/** Transcript index limits from familiar.searchIndexMaxMB, kept inside the setting's own range. */
function indexLimits() {
  const mb = Number(cfg().get('searchIndexMaxMB'));
  const bounded = Number.isFinite(mb) ? Math.min(Math.max(mb, INDEX_MB.min), INDEX_MB.max) : INDEX_MB.fallback;
  return { maxBytes: bounded * MIB };
}

/** True when this window has the focus of the operating system (`window.state`). */
const windowFocused = () => Boolean(vscode.window.state && vscode.window.state.focused);

/** URI of folder `p` on the same machine as this window (local or remote); `p` must be absolute. */
function folderUri(p) {
  if (!ids.isAbsolutePath(p)) throw new Error(`"${p}" is not an absolute folder path`);
  const base = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
  const local = vscode.Uri.file(p);
  return base && base.uri.scheme !== 'file' ? base.uri.with({ path: local.path }) : local;
}

/** Write the text field `field` of a webview context menu's context to the clipboard; a context without it copies nothing. */
async function copyFromContext(context, field) {
  const text = contextText(context, field);
  if (text) await vscode.env.clipboard.writeText(text);
}

let teardownCurrent = () => undefined;

function activate(context) {
  warmClaudePath().catch(() => undefined);
  const life = new Lifecycle();
  const health = new CliHealth(life);
  const store = new Store(context.globalState);
  const pendingStore = new pending.PendingStore(path.join(context.globalStorageUri.fsPath, 'pending.json'));
  // Set once the chat panels exist: they hold the watch on the login (login-override.js).
  let prepareStart = async (args) => args;
  const beforeStart = (args, cwd) => prepareStart(args, cwd);
  const terminals = new Terminals({
    program: claudePath,
    before: beforeStart,
    onError: (e) => (isMissing(e) ? health.tell() : notify.error(cliMessage(e))),
  });
  const table = new host.ProcessTable();
  const registry = new windows.WindowRegistry(path.join(context.globalStorageUri.fsPath, 'windows.json'));
  const agents = new AgentsSource(claudePath, { table, configDir: host.configDir(), windows: () => registry.others(process.pid), sleep: (ms) => life.sleep(ms), watched: () => sessionWatch.isWatching() });
  const projectsSource = new projects.ProjectsSource({ configDir: host.configDir() });
  // The one session-change event (core/session-events.js): every action and every outside change is heard by every surface.
  const sessionEvents = new SessionEvents();
  const runClaude = async (args, cwd) => {
    try {
      const out = await host.run(claudePath(), await prepareStart(args, cwd), { cwd });
      health.observe();
      if (args[0] === 'rm') sessionEvents.jobRemoved(args[1]);
      return out;
    } catch (e) {
      health.observe(e);
      throw e;
    } finally {
      sessionEvents.changed();
    }
  };
  /**
   * `claude <verb> <job id>`; the id goes straight into argv, so anything but a hex job id is refused before any spawn. The
   * command names its job by id, so one whose folder is gone (renamed or deleted) runs from the home folder. `claude rm` erases the
   * job's folder, its `tmp/` scratch files included (CLI 2.1.357, checked 2026-12-25), so every removal (Dismiss, Remove All, the
   * panel's Dismiss Background, the tidy-ups of a hand-off, a move and Rename) moves those files to Familiar's trash first.
   */
  const runJob = async (verb, id, cwd) => {
    if (!ids.isJobId(id)) throw new Error('the background session has no valid id');
    const run = async () => runClaude([verb, id], await jobCwd(cwd));
    return verb === 'rm' ? trash.removeJobKeepingScratch({ configDir: host.configDir(), jobId: id, cwd, remove: run }) : run();
  };
  // `claude --version` from the home folder (never a workspace, so it also runs in Restricted Mode); it does not feed `health`. Reload Window or deactivation kills it (`life.signal`).
  const probe = new CliProbe({
    life,
    memento: context.globalState,
    run: async () => host.run(claudePath(), ['--version'], { cwd: globalCwd(), timeoutMs: cliversion.PROBE_TIMEOUT_MS, signal: life.signal }),
  });
  const rootFinder = new grouping.RootFinder();
  /** `folder` (the default) or `custom`: how Background and Archived group their sessions; any other value counts as `folder`. */
  const groupByMode = () => (cfg().get('background.groupBy') === GROUP_CUSTOM ? GROUP_CUSTOM : GROUP_FOLDER);
  let waiting = new Set();
  let first = true;
  let heartbeatReady = false;

  const renameReplaced = (name) => status(`"${name}" was not applied: the session has a newer name, which is kept`);
  // Renames the CLI does not show yet (renaming.js): kept in global state, tried again when their session changes.
  const renames = new SessionRenames({
    memento: context.globalState,
    rows: async (sessionId) => (await agents.list({ maxAgeMs: 0 })).filter((r) => r.sessionId === sessionId),
    locate: (sessionId, cwd) => locateTranscript(sessionId, { configDir: host.configDir(), hint: cwd }),
    send: (sessionId, line) => panelInput.send(sessionId, line),
    wake: (request) => wakeRename(request),
    // A session that is being moved or handed over, or whose job waits out a Dismiss, is left alone until that has ended.
    lock: async (sessionId) => (handoff.handing.has(sessionId) || data.sessions.some((r) => r.sessionId === sessionId && removals.hides(r)) ? undefined : lock.acquire(sessionId)),
    ready: () => isTrusted(),
    changed: () => refreshEverything(),
    applied: (name) => status(`renamed to "${name}"`),
    failed: (e) => notify.error(`Rename failed: ${cliMessage(e)}`),
    tabTitles: () => chatTabs().map((t) => t.label),
    replaced: renameReplaced,
    autoNamed: (id) => nameIsAuto(host.configDir(), id),
    sleep: (ms) => life.sleep(ms),
    stopped: () => life.disposed,
  });

  const data = {
    sessions: [],
    agentsLoaded: false,
    projects: [],
    projectsLoading: false,
    projectsLoaded: false,
    get folders() { return folders(); },
    store: () => store.get(),
    // Keep the previous list when the new one holds the same rows, so the views see "nothing changed" by identity (stable-rows.js).
    setSessions(rows) { data.sessions = stableRows(data.sessions, renames.overlay(rows)); },
    setProjects(rows) { data.projects = stableRows(data.projects, renames.overlay(rows)); },
    // Everything besides the two lists that the rows are built from; the views rebuild when this string changes (views.js `inputKey`).
    stateKey: () => JSON.stringify([cfg().get('sortBy'), cfg().get('archiveAfterDays'), groupByMode(), folders(), store.get(), context.globalState.get(UNRESOLVABLE_KEY), removals.hiddenKeys(), panels.openIds()]),
    // A background row without a transcript is a chat closed before its first message: nothing to show or open. A row whose
    // removal is waiting for its restore window is hidden everywhere (Background, the badge, the batch actions).
    // A stopped job of a conversation that Claude Code continued in a newer session after compacting it is superseded: hidden here,
    // shown grey ("continued") in Projects. Known only once Projects has listed the transcripts.
    background: () => {
      const superseded = new Set(data.projects.filter((p) => p.continued).map((p) => p.sessionId));
      return data.sessions.filter((s) => s.kind === 'background' && !(s.empty && !model.hasPid(s)) && !removals.hides(s)
        && !(superseded.has(s.sessionId) && !model.isRunningJob(s)));
    },
    // Every process of a chat panel, here or in another window. Background lists the ones that are chats (model.isOpenChat), view
    // only, and never a job row of a conversation any panel process holds.
    panelRows: () => data.sessions.filter((s) => (s.inPanel || s.inOtherWindow) && s.sessionId),
    // Every listed session except the background jobs waiting to be removed.
    visible: () => data.sessions.filter((s) => !removals.hides(s)),
    // A job waiting out its Dismiss restore window: Projects still lists its row (guards need it) but offers no second Dismiss.
    dismissing: (s) => removals.hides(s),
    // `snapshot` is one store.get() the caller took for a whole list; without it each call reads the store itself.
    archived: (s, snapshot = store.get()) => model.isArchived(s, snapshot, cfg().get('archiveAfterDays')),
    compare: () => model.comparator(cfg().get('sortBy')),
    groupBy: () => groupByMode(),
    // Background and Archived by folder: the folder rows in a fixed order (this window's first, then by name); only the
    // sessions inside them follow the view's sort.
    folderGroups: (sessions, aliases) => grouping.folderGroups(sessions, {
      folders: folders(), finder: rootFinder, compare: model.comparator(cfg().get('sortBy')), home: os.homedir(), aliases,
    }),
    // Retry in Chat Panel shows only for a session the chat panel refused since its last activity.
    retryable: (s) => panelRefused(context.globalState.get(UNRESOLVABLE_KEY), s),
    // A session with a tab in this window's Familiar panel: the registry of ChatPanels decides (a mark on the row, not a state).
    inFamiliarPanel: (s) => Boolean(s && s.sessionId) && panels.has(s.sessionId),
    // The Chat Panel group of Projects carries Familiar's own mark in orange (one file per theme brightness).
    chatPanelIcon: context.extensionPath ? {
      light: vscode.Uri.file(path.join(context.extensionPath, 'media', 'chat-panel-light.svg')),
      dark: vscode.Uri.file(path.join(context.extensionPath, 'media', 'chat-panel-dark.svg')),
    } : undefined,
    // The bullet images (media/status): Uris only, no file is read here.
    statusIcon: createStatusIcons(context.extensionPath),
  };
  // The Familiar chat panel (E2): one webview tab per session. Its titles and buttons follow the views' redraws.
  const panelInput = new PanelInput({
    life, claudePath, agents, folders, beforeAttach: beforeStart, cliVersion: () => (probe.result && probe.result.ok ? probe.result.version : undefined),
    onDelivery: (sessionId, clientId, state) => panels.composer.onDelivery(sessionId, clientId, state),
    onDrawn: (sessionId, clientId) => panels.composer.onDrawn(sessionId, clientId),
    onStep: (sessionId, what, command) => panels.composer.onStep(sessionId, what, command),
    // Open terminal shows the user's own attach (the one Open in Terminal of the list shows too), at the size of the editor's terminal. It opens in
    // the terminal panel, so the chat tab stays in view beside it: a command's screen step says there to close it here or press Esc there.
    showAttach: async ({ jobId, cwd, row }) => {
      const key = `attach:${jobId}`;
      const terminal = await terminals.open(key, `claude · ${model.labelOf(row || { id: jobId })}`, ['attach', jobId], cwd, { panel: true });
      return terminal ? { isClosed: () => terminal.exitStatus !== undefined || !terminals.has(key) } : undefined;
    },
  });
  // History lists the saved conversations of every folder, from a source of its own (a source's caches hold only what its last listing saw).
  const historySource = new projects.ProjectsSource({ configDir: host.configDir() });
  // New session: `claude --bg` in the chosen folder (no prompt: the session waits for its first message), then the wait for its row.
  const starter = {
    available: true,
    // While agent view is off in the chosen folder a new session cannot run in the background: it starts in a terminal there instead.
    off: (folder) => agentViewState.isOffAt(folder),
    fallback: (folder) => startInTerminal(folder),
    // A `--bg` that agent view refused although the folder's files said nothing: that folder is off for a while, and the card says so.
    refused: (folder, error) => agentView.noteRefusal(folder, error),
    start: (cwd, isCancelled, args) => panelNewchat.startSession({
      cwd, args, run: runClaude, list: () => agents.list({ maxAgeMs: 0 }), isDirectory: host.isDirectoryWithin, sleep: (ms) => life.sleep(ms), isCancelled,
    }),
  };
  const sessionWatch = new SessionWatch({
    events: sessionEvents, life, configDir: host.configDir(), list: () => agents.list({ maxAgeMs: 0 }),
    noted: () => agents.changed(),
    sessionOfJob: (jobId) => (data.sessions.find((s) => s.id === jobId) || {}).sessionId,
  });
  const panels = new ChatPanels({
    sessionEvents, goneReason: (state) => sessionWatch.goneReason(state),
    // A tab opened or closed: the views mark it, and the other windows learn at once where the session is now (needs-notice.js).
    context, life, data, folders, onChange: () => { redraw(); beatSoon(); }, input: panelInput, cli: () => probe.result, starter, allSessions: historySource, configDir: host.configDir(),
    jobs: { run: runJob, claim: (s) => removals.cancel(s), refresh: () => { forceFresh = true; tick(); } },
    index: { has: (file) => searchIndex.has(file), messages: (file) => searchIndex.messages(file) },
    // The /mcp view's Approve: the plain CLI in the session's folder, which asks to approve a pending .mcp.json server (mcp.md, "Server status").
    // No prompt and no flag: the user answers the CLI's own dialogs. One terminal per folder, shown again while it is open.
    openCli: (folder) => terminals.open(`cli:${folder}`, `claude · ${path.basename(folder)}`, [], folder),
    loginChanged: () => refreshEverything(),
  });
  prepareStart = (args, cwd) => panels.prepareStart(args, cwd);
  const activeSession = new ActiveSession({ panels, terminals, data });
  // Switch Session: the header's History popover lists this chat's messages, so sessions are switched, renamed, archived and deleted here and in the sidebar.
  const sessionPicker = new SessionPicker({
    list: () => panels.sessions.historyList(),
    rowOf: (entry) => [...data.visible(), ...data.projects].find((s) => s.sessionId === entry.sessionId) || { sessionId: entry.sessionId, cwd: entry.cwd, name: entry.label },
    open: (entry) => panels.open({ sessionId: entry.sessionId, name: entry.label, cwd: entry.cwd }),
    run: (command, row) => vscode.commands.executeCommand(command, { session: row }),
    iconOf: (row) => data.statusIcon(model.iconNameOf(row, { folders: folders(), archived: row.kind === 'background' && data.archived(row, store.get()) })),
  });
  const terminal = terminalCards.register({ context, cfg, panels, life, cliVersion: () => (probe.result && probe.result.ok ? probe.result.version : undefined) });
  const watch = watchAllSessions.register({ context, cfg, panels, life, configDir: host.configDir() });
  const providers = {
    search: new SearchProvider(data),
    projects: new ProjectsProvider(data),
    background: new BackgroundProvider(data),
    archived: new ArchivedProvider(data),
  };
  // Session rows can be dragged onto a folder to move them there; Search has no folders to drop on.
  const treeOptions = (k, p) => (k === 'search' ? { treeDataProvider: p } : {
    treeDataProvider: p,
    canSelectMany: true,
    dragAndDropController: new SessionDrops({ view: k, data, store, groupBy: groupByMode, redraw: () => redraw(), get moving() { return moving; } }),
  });
  const views = Object.fromEntries(Object.entries(providers).map(([k, p]) => [k,
    vscode.window.createTreeView(`familiar.${k}`, treeOptions(k, p))]));
  for (const [k, p] of Object.entries(providers)) p.isVisible = () => views[k].visible === true;
  const redraw = () => {
    Object.values(providers).forEach((p) => p.changed());
    panels.sync();
    activeSession.update();
    sessionPicker.refresh().catch(() => undefined);
  };
  const anyVisible = () => Object.values(views).some((v) => v.visible);
  // The project scan feeds Projects and Search, so it runs only while one of those two is on screen.
  const projectsWanted = () => views.projects.visible || views.search.visible;

  // ---------- refresh ----------
  const announceWaiting = () => {
    const snapshot = store.get();
    const now = data.background().filter((s) => model.needsUser(s) && !data.archived(s, snapshot));
    const fresh = now.filter((s) => !waiting.has(model.keyOf(s)));
    waiting = new Set(now.map(model.keyOf));
    views.background.badge = waiting.size ? { value: waiting.size, tooltip: `${text.plural(waiting.size, 'session')} ${waiting.size === 1 ? 'needs' : 'need'} input` } : undefined;
    // One window tells, and leads to the tab where the session already is, in this window or another (needs-notice.js).
    needsNotice.announce(first ? [] : fresh, waiting).catch(() => undefined);
  };

  let forceFresh = false;
  /** Set by everything but the poll's own timer: an event or a user's action always lists. */
  let asked = false;
  /** The listing the views show. */
  let shown;
  let backgroundBefore = new Set();
  // What each running background session still had in flight when last read: the notice below needs it after the move.
  const pendingTracker = new tasks.PendingTracker({ configDir: host.configDir() });

  /** A session archived by hand and used since is back in Background: its archive mark is deleted, so marks do not pile up. */
  const dropClearedArchiveMarks = () => {
    const state = store.get();
    const cleared = model.clearedArchiveMarks(data.sessions, state);
    if (cleared.length) store.update((st) => { for (const k of cleared) delete st.archived[k]; }).catch(() => undefined);
  };

  /**
   * Tell the user once when Claude Code itself (not Familiar) took a session from Background into a chat panel and that
   * ended background work: the row stays in Background (now as a chat-panel row), but the tasks it was running are gone and
   * nothing else shows it. A move that stopped nothing, or an unknown amount, needs no notice. Compares the session ids of
   * the background rows before with the panel rows now, O(n).
   */
  const noticeStoppedByPanel = (startedAt) => {
    const moved = model.movedToPanel(backgroundBefore, data.sessions).filter((s) => !handoff.isOwn(s.sessionId));
    backgroundBefore = model.backgroundIds(data.background());
    // A listing may be reused for up to RECENT_LIST_MS, so only hand-offs that ended before that are fully reflected.
    handoff.settle(startedAt - RECENT_LIST_MS);
    for (const s of moved) {
      const stopped = tasks.stoppedSuffix(pendingTracker.count(s.sessionId));
      if (stopped) notify.info(`"${text.forNotice(model.labelOf(s))}" is now open in the chat panel of ${s.inPanel ? 'this window' : 'another window'}${stopped}`);
    }
    pendingTracker.retain(backgroundBefore);
  };

  /** The timer's turn while nothing can have changed (sources.js `atRest`): no listing. The views and the panels still go over the rows they
   * have: ages, what other windows wrote, a working line that a read just before the end of the turn left on, the second look at a prompt that cannot be read. */
  async function restingPoll() {
    removals.load();
    redraw();
    await beat();
  }

  /** The cheap poll: the agents list, which feeds the "needs input" badge and the Background view. */
  async function pollAgents() {
    if (!asked && !forceFresh && agents.atRest(shown) && !renames.isConfirming()) {
      await restingPoll();
      return;
    }
    asked = false;
    const startedAt = Date.now();
    try {
      // A refresh within a second of the last listing reuses it: tab events and actions come in bursts, and a listing is a process snapshot.
      // While agent view is off every listing is a fresh run: a listing reused from before it was turned off would say "on" for a moment.
      const maxAgeMs = forceFresh || agentViewState.isOff() ? 0 : RECENT_LIST_MS;
      forceFresh = false;
      removals.load();
      const rows = await agents.list({ maxAgeMs });
      data.setSessions(rows);
      shown = rows;
      // Not awaited: applying a pending rename types into a session, and the poll does not wait for that.
      renames.observe(rows).catch(() => undefined);
      // Only a listing that began after a removal finished can tell whether its job is gone: a reused one is up to maxAgeMs old.
      removals.settle(startedAt - maxAgeMs, data.sessions);
      await agentView.observe(undefined, { startedAt });
      health.observe();
      providers.background.error = providers.projects.notice = undefined;
      announceWaiting();
      noticeStoppedByPanel(startedAt);
      dropClearedArchiveMarks();
      rememberPanel();
      // After the notice, so the count it reports is the one read before the move, and after the store snapshot of announceWaiting().
      await pendingTracker.observe(data.sessions.filter((s) => s.kind === 'background' && model.hasPid(s)));
      first = false;
    } catch (e) {
      if (await agentView.observe(e, { startedAt })) {
        // Agent view is off: nothing is listed, and the Background card says why instead of an error row (agent-view.js).
        data.setSessions([]);
        providers.background.error = providers.projects.notice = undefined;
      } else {
        health.observe(e);
        providers.background.error = providers.projects.notice = failureText(e, 'claude agents');
      }
    } finally {
      data.agentsLoaded = true;
      redraw();
      await beat();
    }
  }

  /** Scan the saved conversations of the open folders; the transcript index prebuild follows a successful scan. */
  async function scanProjects() {
    data.projectsLoading = true;
    providers.projects.changed();
    try {
      data.setProjects(await projectsSource.list(folders()));
      data.projectsLoaded = true;
      providers.projects.error = undefined;
      searching.prebuild();
    } catch (e) {
      providers.projects.error = `Could not list sessions: ${cliMessage(e)}`;
    } finally {
      data.projectsLoading = false;
      providers.projects.changed();
      // Background hides the superseded jobs that this listing found (data.background); it redraws only when its rows change.
      providers.background.changed();
    }
  }

  const secondsToMs = (s) => s * MS_PER_SECOND;
  /** Wait before the next agents poll: the visible rate while a view or a chat tab is open, else the hidden rate. */
  const nextPollMs = () => secondsToMs(pollSeconds(anyVisible() || chatTabs().length > 0 ? 'pollSeconds' : 'hiddenPollSeconds'));
  const agentsLoop = new Loop(life, pollAgents, nextPollMs);
  const projectsLoop = new Loop(life, scanProjects, () => (projectsWanted() ? secondsToMs(PROJECTS_POLL_SECONDS) : undefined));
  const tick = () => {
    asked = true;
    return agentsLoop.trigger();
  };
  /** Refresh the agents list, and the project scan when a view that shows it is visible. */
  const refreshAll = () => {
    tick();
    if (projectsWanted()) projectsLoop.trigger();
  };
  /** An explicit Refresh also scans the projects while their views are hidden. */
  const refreshEverything = () => {
    forceFresh = true;
    tick();
    projectsLoop.trigger();
  };
  // Dismiss waits out its restore window before `claude rm` runs; its rows stay hidden meanwhile.
  const removals = new Removals({
    life,
    memento: context.globalState,
    local: context.workspaceState,
    runJob,
    list: () => agents.list(),
    lock: (sessionId) => lock.acquire(sessionId),
    refresh: () => { forceFresh = true; tick(); },
    redraw,
    describe: cliMessage,
    status,
    events: sessionEvents,
    queuedOf: (sessionId) => panels.queuedCount(sessionId),
    windowMs: restoreWindowMs(process.env, { allowEnv: context.extensionMode !== vscode.ExtensionMode.Production }),
  });
  /** Any use of a session cancels its waiting Dismiss: the one hook, called where the work happens. */
  const claim = (s) => removals.cancel(s);
  /** Search needs the projects once, even when the user never opened the Projects view. */
  const ensureProjects = () => (data.projectsLoaded ? Promise.resolve() : projectsLoop.trigger());

  const onVisibility = () => {
    if (anyVisible()) tick();
    else agentsLoop.arm();
    if (projectsWanted()) projectsLoop.trigger();
    else projectsLoop.stop();
  };

  // ---------- other windows ----------
  /** What the last heartbeat did, for Copy Diagnostics: `pending` until the first one, then `ok`, `failed` or `no-start-key`. */
  const heartbeat = { status: 'pending', at: undefined };
  /** This extension host's start key, read once: the other windows need it to tell this process from a reused pid. */
  let ownStartKey;
  const ownKey = async () => {
    if (!ownStartKey) {
      const row = (await table.snapshot([process.pid], { fresh: true })).get(process.pid);
      ownStartKey = row && row.startKey;
    }
    return ownStartKey;
  };

  /**
   * Tell the other windows this one is alive, so a chat open here shows as "open in another window" there. Written with
   * every agents poll, with the poll interval: the others treat the entry as live for three intervals (at least 15 s). A
   * write that keeps failing is told once (see heartbeat.js); a missed beat alone only delays recognition until the next one.
   */
  const beater = new Heartbeat(async () => {
    try {
      const startKey = await ownKey();
      if (!startKey) {
        // Counts as a failed write: the window is never registered, so the one notice (heartbeat.js) must name it too.
        heartbeat.status = 'no-start-key';
        throw Object.assign(new Error('the start key of this window cannot be read'), { code: NO_START_KEY });
      }
      if (!life.disposed) {
        // What the other windows need to tell where a session is: its tabs here, the focus, the first folder (needs-notice.js).
        await registry.beat({ pid: process.pid, startKey, intervalMs: nextPollMs(), sessions: panels.openIds(), focused: windowFocused(), folder: folders()[0] });
        heartbeat.status = 'ok';
      }
    } catch (e) {
      if (e.code !== NO_START_KEY) heartbeat.status = 'failed';
      throw e;
    } finally {
      heartbeat.at = Date.now();
    }
  });
  function beat() {
    return beater.beat();
  }
  /** A beat outside the poll; before the heartbeat exists (tabs restored during activation) the first poll's beat carries it. */
  function beatSoon() {
    if (heartbeatReady) beat();
  }
  heartbeatReady = true;

  // ---------- expand / collapse all ----------
  const setContext = (key, value) => vscode.commands.executeCommand('setContext', key, value);
  // Agent view (background sessions) on or off, from every agents poll; its card, the chat tab's line and the guarded commands follow it.
  const agentView = new agentViewState.AgentView({ context, configDir: host.configDir(), life, setContext, folders, trusted: isTrusted, refresh: () => { forceFresh = true; tick(); } });
  const syncExpandContext = () => EXPAND_VIEWS.forEach((v) => setContext(`familiar.expanded.${v}`, providers[v].expandedOr()));
  // The Group/Ungroup menu items and the toggle button follow this key.
  const syncGroupingContext = () => setContext(CUSTOM_GROUPING_CONTEXT, groupByMode() === GROUP_CUSTOM);
  /**
   * Once, on the first start of a version with folder grouping: someone who made their own groups before (and never chose a
   * grouping) keeps seeing them, so their groups do not seem to have vanished.
   */
  const keepCustomGroups = async () => {
    if (context.globalState.get(GROUPING_MIGRATED_KEY)) return;
    await context.globalState.update(GROUPING_MIGRATED_KEY, true);
    const chosen = cfg().inspect('background.groupBy');
    const state = store.get();
    const hadGroups = state.groups.length > 0 || Object.keys(state.assign).length > 0;
    if (hadGroups && !(chosen && (chosen.globalValue !== undefined || chosen.workspaceValue !== undefined))) await setGrouping(GROUP_CUSTOM);
  };
  const setGrouping = async (mode) => {
    await cfg().update('background.groupBy', mode, vscode.ConfigurationTarget.Global);
    syncGroupingContext();
    redraw();
  };

  // ---------- search ----------
  const searchIndex = new search.SearchIndex(indexLimits());
  const searching = new Searching({
    life, data, provider: providers.search, view: views.search, index: searchIndex, setContext, ensureProjects, anyVisible,
  });

  // ---------- chats closed just before a reload ----------
  /** Remember this window's chat-panel sessions, so a chat closed right before a reload still moves to Background. */
  let recovered = false;
  let lastPanelSeen = '';
  const rememberPanel = () => {
    // A listing whose process query failed has no panel marks: it says nothing about which chats are open, so the last good set stays.
    if (!recovered || model.panelStateUnknown(data.sessions)) return;
    const seen = Object.fromEntries(data.sessions.filter((s) => s.inPanel && s.sessionId)
      .map((s) => [s.sessionId, { sessionId: s.sessionId, name: s.name, cwd: s.cwd, status: s.status, pid: s.pid }]));
    const serialised = JSON.stringify(seen);
    if (serialised === lastPanelSeen) return;
    lastPanelSeen = serialised;
    context.workspaceState.update(PANEL_SEEN_KEY, seen);
  };

  // ---------- open / move ----------
  /**
   * New chat in the Familiar panel: the one small interface New Session uses while the Claude Code panel is off. `folder` (optional)
   * is where the session starts; it goes to the panel, whose starter (epic E7) places the session, and the panel opens a draft tab now.
   */
  const openNewInFamiliar = (folder) => panels.openNew(folder);
  /** A new interactive session in a terminal of `folder`: what New Session does while agent view is off. */
  let terminalStarts = 0;
  const startInTerminal = (folder) => {
    status('Agent view is off here, so the new session runs in Claude TUI.');
    // Its own key each time: two clicks within one millisecond are two sessions, not one terminal shown twice.
    terminalStarts += 1;
    return terminals.open(`new:${Date.now()}:${terminalStarts}`, `claude · ${path.basename(folder || '') || 'new'}`, [], folder);
  };
  const pickSaved = async () => {
    const items = data.projects.filter((x) => ids.isSessionId(x.sessionId)).map((s) => ({ label: model.labelOf(s), description: model.describe(s), s }));
    if (!items.length) {
      notify.info('No saved session in the open folders.');
      return undefined;
    }
    const chosen = await vscode.window.showQuickPick(items, { placeHolder: 'Session' });
    return chosen && chosen.s;
  };
  /** Open in Terminal while agent view is off: the saved conversation continues as an interactive session (`claude --resume <id>`) in its folder. */
  const continueInTerminal = async (arg) => {
    if (switches.refuseIfOff(switches.ATTACH)) return;
    // Nothing is listed while agent view is off, so the palette offers the saved conversations of the open folders.
    const s = arg && arg.session ? arg.session : await pickSaved();
    if (!s || !ids.isSessionId(s.sessionId)) return;
    // The session's folder comes from its records: it is looked at only through realpathNoShare (open folders and home), never as written.
    const cwd = ids.isAbsolutePath(s.cwd) ? await safePath.realpathNoShare(s.cwd, [...folders(), os.homedir()]).catch(() => undefined) : undefined;
    await terminals.open(`resume:${s.sessionId}`, `claude · ${model.labelOf(s)}`, ['--resume', s.sessionId], cwd);
  };

  /** New Session in this window's folder: the Familiar panel, or with familiar.officialPanel.enabled on, the Claude Code panel (a terminal when that extension is missing). */
  const openNewChat = async () => {
    if (!requireTrust('New Session')) return;
    if (!switches.isOfficialPanelOn()) {
      await openNewInFamiliar(folders()[0]);
      return;
    }
    if (!hasClaudeExtension()) {
      terminals.open(`new:${Date.now()}`, 'claude', [], folders()[0]);
      return;
    }
    await vscode.env.openExternal(vscode.Uri.parse(model.panelUri(vscode.env.uriScheme)));
  };

  /** Ask the window of `folder` (opened or focused) to do `action`; this window if the folder is open here. */
  const inFolderWindow = async (folder, action) => {
    try {
      const uri = folderUri(folder);
      await pendingStore.add({ ...action, folder });
      await vscode.commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: true });
    } catch (e) {
      notify.error(`Could not open the window of that folder: ${cliMessage(e)}`);
    }
  };

  const stopJob = createStopJob({ runJob, cwdFor, agents, life, timeoutMs: EXIT_TIMEOUT_MS });
  const handoff = new Handoff({
    life, agents, data, stopJob, globalState: context.globalState, terminals, runClaude, runJob, inFolderWindow, tick, claim,
    openInFamiliarPanel: (s) => panels.open(s),
    askTimeoutMs: notify.CONFIRM_TIMEOUT_MS,
    moveHere: (s, options) => moving.run(s, options),
    moveToFolder: (s, options) => moving.runToFolder(s, options),
    acquireLock: (sessionId) => lock.acquire(sessionId),
  });
  panels.composer.claudeHold = new ClaudeHold({ handoff, agents, life });
  const tabs = new Tabs({ data, handoff, tick });

  // ---------- requests from other windows ----------
  /** A session of the current listing (agent view first, then saved conversations), by id. */
  const knownSession = async (sessionId) => {
    data.setSessions(await handoff.recentSessions().catch(() => data.sessions));
    await ensureProjects();
    return data.sessions.find((x) => x.sessionId === sessionId) || data.projects.find((x) => x.sessionId === sessionId);
  };

  const requestDeps = {
    trusted: isTrusted, folders, knownSession, chatTabs, focusTab, openNewChat, open: (s) => handoff.open(s), reveal: (sessionId) => panels.revealExisting(sessionId),
  };

  const needsNotice = new NeedsNotice({
    pid: process.pid,
    others: () => registry.others(process.pid),
    focused: () => windowFocused(),
    openIds: () => panels.openIds(),
    isVisible: (sessionId) => panels.isVisible(sessionId),
    claims: new NoticeClaims(path.join(context.globalStorageUri.fsPath, 'notices')),
    enabled: () => cfg().get('notify') !== false,
    stillWaits: (key) => waiting.has(key),
    show: (message, button) => notify.attention(message, button),
    open: (s) => handoff.open(s),
    revealHere: (sessionId) => panels.revealExisting(sessionId),
    isLive: (win) => host.sameProcess(win.pid, win.startKey),
    // The folders this window knows: its own and those of the listed sessions; any other must exist here, checked within a bound.
    safeFolder: (folder) => safeFolder(folder, {
      known: [...folders(), ...data.sessions.map((r) => r.cwd)],
      isDirectory: (dir) => host.isDirectoryWithin(dir),
    }),
    revealIn: async (win, s) => {
      if (win.folder) await inFolderWindow(win.folder, { action: 'reveal', sessionId: s.sessionId });
      else notify.info(`"${text.forNotice(model.labelOf(s))}" is open in another window that has no folder open; switch to that window to answer it.`);
    },
    status,
    labelOf: (s) => text.forNotice(model.labelOf(s)),
    summaryOf: (s) => text.forNotice(s.summary),
    life,
  });

  /** Requests from other windows are ignored in Restricted Mode and picked up after trust is granted. */
  const consumePending = async () => {
    if (life.disposed || !isTrusted()) return;
    try {
      const stuck = (e) => status(`a request from another window could not be removed and stays for the next check: ${cliMessage(e)}`);
      for (const p of await pendingStore.take(folders(), { onError: stuck })) await handleRequest(p, requestDeps);
    } catch (e) {
      status(`a request from another window failed: ${cliMessage(e)}`);
    }
  };

  // ---------- helpers for commands ----------
  /** The session behind a tree item, else the active chat tab's, else one picked from a list. */
  const pick = async (arg, filter = () => true) => {
    if (arg && arg.session) return arg.session;
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    if (tab && isChatTab(tab)) {
      const hit = data.visible().find((s) => s.inPanel && s.name === tab.label && filter(s));
      if (hit) return hit;
    }
    const snapshot = store.get();
    const items = data.visible().filter(filter).map((s) => ({
      label: model.labelOf(s), description: model.describe(s), s,
      iconPath: data.statusIcon(model.iconNameOf(s, { folders: folders(), archived: s.kind === 'background' && data.archived(s, snapshot) })),
    }));
    if (!items.length) {
      notify.info('No matching session.');
      return undefined;
    }
    const chosen = await vscode.window.showQuickPick(items, { placeHolder: 'Session' });
    if (!chosen) return undefined;
    // The list was made when the pick opened: a session deleted or dismissed since is not acted on.
    const key = model.keyOf(chosen.s);
    const current = data.visible().find((s) => model.keyOf(s) === key);
    if (!current) notify.info(`"${model.labelOf(chosen.s)}" is no longer listed.`);
    return current;
  };

  const act = async (args, cwd, done) => {
    try {
      const out = (await runClaude(args, cwd)).trim();
      status(out ? `${done}: ${out.split('\n')[0]}` : done);
    } catch (e) {
      notify.error(`claude ${args[0]} failed: ${cliMessage(e)}`);
    } finally {
      tick();
    }
  };

  /** `claude <verb> <job id>` for a background row; the id is validated first (it goes straight into argv). */
  const actOnJob = (verb, s, done) => {
    if (!ids.isJobId(s.id)) {
      notify.error(`"${model.labelOf(s)}" has no valid background id.`);
      return undefined;
    }
    return act([verb, s.id], cwdFor(s), done);
  };

  /** A confirmation as a VS Code notification (never a modal dialog): true only when `button` was chosen. */
  const confirm = (message, detail, button) => notify.confirm(message, detail, button, { life });

  const askGroup = async (current) => {
    const groups = store.get().groups.filter((g) => g !== current);
    const NEW = '$(add) New group…';
    const choice = await vscode.window.showQuickPick([...groups, NEW], { placeHolder: 'Move to group' });
    if (!choice) return undefined;
    if (choice !== NEW) return choice;
    const name = model.cleanName(await vscode.window.showInputBox({ title: 'New group', placeHolder: 'e.g. backend' }));
    return name || undefined;
  };

  const setGroup = (s, group) => store.update((st) => {
    if (group && !st.groups.includes(group)) st.groups.push(group);
    if (group) st.assign[model.keyOf(s)] = group;
    else delete st.assign[model.keyOf(s)];
  }).then(redraw);

  const bg = (x) => x.kind === 'background';

  /** The folder group (Background or Archived), Projects folder or custom group of Background behind a tree element, when it is one: the batch actions apply to its sessions. */
  const groupOf = (arg) => (arg && arg.folder && arg.folder.sessions.length ? arg.folder : undefined);

  // The view a batch command acts in when the "This Project's Sessions" submenu of a view title runs it (with no argument).
  const PROJECT_SECTION = {
    stop: 'background', kill: 'background', archive: 'background', moveToFolder: 'background', remove: 'background', delete: 'background',
    unarchive: 'archived', removeArchived: 'archived',
  };

  /**
   * This project's sessions in Background or Archived, as the folder group the batch actions take: the group of the window's
   * only folder, whose rows sit at the top of the view without a folder row. Undefined (after saying so) when there are none.
   * O(sessions) plus the grouping.
   */
  const projectGroup = (section) => {
    if (!section || folders().length !== 1) return undefined;
    const snapshot = store.get();
    const rows = data.background().filter((s) => (section === 'archived') === data.archived(s, snapshot));
    const g = data.folderGroups(rows, snapshot.alias).find((x) => x.workspace);
    if (!g) {
      notify.info(`No session of this project is in ${section === 'archived' ? 'Archived' : 'Background'}.`);
      return undefined;
    }
    return { section, path: g.root, key: g.key, label: g.label, unknown: false, sessions: g.items.map((i) => i.session) };
  };

  /** Run batch action `name` on the folder group of `arg`, or on this project's sessions when a view title's submenu ran it. */
  const batch = (name, arg, run) => {
    const folder = arg === undefined ? projectGroup(PROJECT_SECTION[name]) : groupOf(arg);
    if (folder) return run(folder);
    // A group whose sessions are all open in a chat panel has nothing a batch action may touch.
    if (arg && arg.folder) notify.info(`Nothing to do in "${arg.folder.label}": it has no background session this action applies to.`);
    return undefined;
  };

  /** The folder behind a folder node (Projects, or a Background or Archived group), or undefined for any other element or a group without a folder. */
  const folderOf = (arg) => (arg && arg.folder && arg.folder.path ? arg.folder : undefined);

  /** Give the folder of node `arg` the label `value` (one line, at most 60 characters), or reset it when `value` is empty. */
  const setAlias = async (arg, value) => {
    const folder = folderOf(arg);
    if (!folder) return;
    await store.update((st) => {
      if (value) st.alias[folder.key] = value;
      else delete st.alias[folder.key];
    });
    redraw();
  };

  /** Rename Alias…: an input box with the current label; an empty answer resets, Escape changes nothing. */
  const renameAlias = async (arg) => {
    const folder = folderOf(arg);
    if (!folder) return;
    const answer = await vscode.window.showInputBox({
      title: 'Rename folder alias',
      prompt: `A label for ${text.cleanDisplay(folder.path)}. Leave it empty to show the folder name again.`,
      value: folder.label,
      validateInput: (v) => grouping.cleanAlias(v).error,
    });
    if (answer === undefined) return;
    const cleaned = grouping.cleanAlias(answer);
    if (cleaned.error) {
      notify.warn(cleaned.error);
      return;
    }
    await setAlias(arg, cleaned.value);
  };

  const deletion = new Deletion({
    claim,
    handing: handoff.handing,
    acquireLock: (sessionId) => lock.acquire(sessionId),
    agents,
    jobRemoved: (id) => sessionEvents.jobRemoved(id),
    confirm,
    stopJob,
    refresh: refreshEverything,
    queuedOf: (sessionId) => panels.queuedCount(sessionId),
    // Called once a session's files have moved to the trash, by every delete.
    forget: (s) => {
      sessionEvents.gone(s.sessionId, REASONS.deleted, { purge: true });
      return store.update((st) => { const k = model.keyOf(s); delete st.assign[k]; delete st.archived[k]; delete st.unarchivedAt[k]; });
    },
  });

  const moving = new Moving({
    life, agents, runClaude, runJob, stopJob, handoff, globalState: context.globalState, refresh: refreshEverything, claim,
    knownFolders: () => data.folderGroups([...data.sessions, ...data.projects].filter((s) => s.cwd)).filter((g) => !g.unknown).map((g) => g.root),
  });

  const groupActions = new GroupActions({
    events: sessionEvents, queuedOf: (sessionId) => panels.queuedCount(sessionId),
    confirm, runJob, stopJob, store, isArchived: (s, snapshot) => data.archived(s, snapshot), deletion, moving, refresh: refreshEverything,
  });

  /**
   * Rename a job that has no process: stop what the CLI still lists as running, then wake the conversation under its id in the background, where it runs
   * the local `/rename` command (no model call). False, with nothing woken, when a stop would end work or a job did not stop.
   */
  const wakeRename = async ({ sessionId, cwd, name, rows }) => {
    const running = rows.filter((r) => model.isRunningJob(r));
    // `--resume --bg` on a session whose process is still alive forks a new id, so a job that did not stop is not renamed.
    if (await tasks.checkStopAll(running)) return false;
    for (const r of running) if (!await stopJob(r)) return false;
    await runClaude(model.renameArgs(sessionId, name), (rows.find((r) => r.cwd) || {}).cwd || cwd);
    return true;
  };

  /** Rename in every state: the chat panel's own rename for an open tab, else renaming.js picks the way that fits the session now. */
  const rename = async (arg) => {
    if (!requireTrust('Rename')) return;
    const s = await pick(arg, (x) => x.sessionId);
    if (!s) return;
    await claim(s);
    if (s.inPanel) {
      // Open in this window's chat panel: the Claude Code extension renames its own tab. That names no session, so with two chats of one title the name is
      // asked here instead and goes to this session by its id.
      const { tabs, sure } = tabsTitled(s, data.sessions);
      if (sure) {
        await focusTab(tabs[0]);
        await vscode.commands.executeCommand('claude-vscode.renameSessionTab');
        tick();
        return;
      }
    }
    const name = model.cleanName(await vscode.window.showInputBox({ title: 'Rename session', value: model.labelOf(s) }));
    if (!name || name === model.labelOf(s)) return;
    try {
      const outcome = await renames.request(s, name);
      if (outcome === 'gone') notify.error('Rename failed: the conversation is no longer there');
      else if (outcome === 'done') status(`renamed to "${name}"`);
      else if (outcome === 'replaced') renameReplaced(name);
      else if (outcome === 'hold') status(`renamed to "${name}"; the program that has the session open shows it after it opens the session again`);
      else status(`renamed to "${name}"; it is applied to the session as soon as it can take it`);
    } catch (e) {
      notify.error(`Rename failed: ${cliMessage(e)}`);
    } finally {
      refreshAll();
    }
  };

  /**
   * SIGKILL at once: the user chose Kill on this session, so it is not asked again (the owner's decision: Stop, Kill and
   * Restart act without a question). The process is checked against its start key so a reused pid is never hit.
   */
  const kill = async (arg) => {
    const s = await pick(arg, (x) => bg(x) && model.hasPid(x));
    if (!s) return;
    try {
      await host.killProcess(s.pid, s.startKey);
      status(`killed "${model.labelOf(s)}"`);
    } catch (e) {
      notify.warn(`"${model.labelOf(s)}" was not killed: ${cliMessage(e)}`);
    }
    sessionEvents.changed();
  };

  // ---------- commands ----------
  /**
   * A command of a feature that has its own switch. The menus and the Command Palette hide it while the switch is off; this is
   * the other half, for what still runs it (a keybinding, a task, a `command:` link, an old walkthrough): it is refused with a note
   * before anything is asked or started. The switch is read when the command runs, so a change applies at once.
   */
  function gated(which, run) {
    return (...args) => (switches.refuseIfOff(which) ? undefined : run(...args));
  }

  const commands = {
    'familiar.refresh': refreshEverything,
    'familiar.newSession': openNewChat,
    'familiar.newSessionIn': async () => {
      if (!requireTrust('New Session in Folder')) return;
      const picked = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, openLabel: 'Start a session here' });
      if (!picked) return;
      const dir = picked[0].fsPath;
      if (!switches.isOfficialPanelOn()) await openNewInFamiliar(dir);
      else if (folders().some((f) => path.resolve(f) === path.resolve(dir))) await openNewChat();
      else if (hasClaudeExtension()) await inFolderWindow(dir, { action: 'new' });
      else terminals.open(`new:${Date.now()}`, `claude · ${path.basename(dir)}`, [], dir);
    },
    'familiar.open': async (arg) => { const s = await pick(arg); if (s) await handoff.open(s); },
    'familiar.openPanel': async (arg) => {
      const s = await pick(arg, (x) => x.sessionId);
      if (s) await panels.open(s);
    },
    'familiar.addDirectory': async (arg) => {
      if (!requireTrust('Add Directory')) return;
      const s = await pick(arg, (x) => x.sessionId && bg(x) && model.hasPid(x));
      if (s) await panels.addDirectory(s);
    },
    'familiar.manageDirectory': async (arg) => {
      const s = await pick(arg, (x) => x.sessionId && bg(x) && model.hasPid(x));
      if (s) await panels.manageDirectory(s);
    },
    'familiar.bookmarks': () => panels.showBookmarks(),
    'familiar.switchSession': () => sessionPicker.show(),
    'familiar.panel.focusComposer': () => panels.focusActive('composer'),
    'familiar.panel.history': () => panels.focusActive('history'),
    'familiar.panel.escape': () => panels.escapeActive(),
    'familiar.panel.terminal': () => panels.terminalActive(),
    'familiar.openDrawingPreview': (uri) => panels.openDrawingPreview(uri),
    'familiar.openInChatPanel': gated(switches.OFFICIAL_PANEL, async (arg) => {
      const s = await pick(arg, (x) => x.sessionId && !x.inPanel && !x.inOtherWindow);
      if (s) await handoff.openInChatPanel(s);
    }),
    // The batch actions of a folder group: own commands with titles that name the sessions (never the folder on disk).
    'familiar.group.stop': (arg) => batch('stop', arg, (f) => groupActions.stop(f)),
    'familiar.group.kill': (arg) => batch('kill', arg, (f) => groupActions.kill(f)),
    'familiar.group.archive': (arg) => batch('archive', arg, (f) => groupActions.archive(f)),
    'familiar.group.unarchive': (arg) => batch('unarchive', arg, (f) => groupActions.unarchive(f)),
    'familiar.group.remove': (arg) => batch('remove', arg, (f) => groupActions.remove(f)),
    'familiar.group.removeArchived': (arg) => batch('removeArchived', arg, (f) => groupActions.remove(f)),
    'familiar.group.delete': (arg) => batch('delete', arg, (f) => groupActions.deletePermanently(f)),
    'familiar.group.moveHere': (arg) => batch('moveHere', arg, (f) => groupActions.moveHere(f)),
    'familiar.group.moveToFolder': (arg) => batch('moveToFolder', arg, (f) => groupActions.moveToFolder(f)),
    'familiar.moveToFolder': async (arg) => {
      const s = await pick(arg, (x) => x.sessionId && x.cwd && !x.inPanel && !x.inOtherWindow);
      if (s) await moving.runToFolder(s);
    },
    'familiar.moveHere': async (arg) => {
      const s = await pick(arg, (x) => model.isElsewhere(x, folders()));
      if (s) await moving.run(s);
    },
    'familiar.attach': gated(switches.ATTACH, async (arg) => { const s = await pick(arg, (x) => !x.inPanel && !x.inOtherWindow); if (s) await handoff.openInTerminal(s); }),
    'familiar.openTerminal': async (arg) => {
      const s = await pick(arg, (x) => ids.isAbsolutePath(x.cwd));
      if (s) await openFolderTerminal(() => rowFolder(s, { panels, configDir: host.configDir(), folders: folders() }), folders());
    },
    'familiar.sendToBackground': gated(switches.OFFICIAL_PANEL, async (arg) => { const s = await pick(arg, (x) => x.inPanel); if (s) await handoff.sendToBackground(s); }),
    'familiar.rename': rename,
    'familiar.fork': async (arg) => {
      if (!requireTrust('Fork')) return;
      const s = await pick(arg, (x) => x.sessionId && !x.empty);
      if (!s) return;
      await claim(s);
      await panels.forkSession(s);
    },
    'familiar.moveToGroup': async (arg) => {
      const s = await pick(arg, bg);
      if (!s) return;
      const group = await askGroup(store.get().assign[model.keyOf(s)]);
      if (group) await setGroup(s, group);
    },
    'familiar.ungroup': async (arg) => { const s = await pick(arg, bg); if (s) await setGroup(s, undefined); },
    'familiar.newGroup': async () => {
      if (groupByMode() === GROUP_FOLDER) {
        await setGrouping(GROUP_CUSTOM);
        status('Background now uses custom groups.');
      }
      const name = model.cleanName(await vscode.window.showInputBox({ title: 'New group', placeHolder: 'e.g. backend' }));
      if (!name) return;
      if (store.get().groups.includes(name)) {
        notify.info(`There is already a group named "${name}".`);
        return;
      }
      await store.update((st) => { if (!st.groups.includes(name)) st.groups.push(name); }).then(redraw);
    },
    'familiar.renameGroup': async (arg) => {
      const old = arg && arg.label;
      const name = model.cleanName(await vscode.window.showInputBox({ title: 'Rename group', value: old }));
      if (!old || !name || name === old) return;
      await store.update((st) => {
        st.groups = st.groups.map((g) => (g === old ? name : g)).filter((g, i, a) => a.indexOf(g) === i);
        for (const k of Object.keys(st.assign)) if (st.assign[k] === old) st.assign[k] = name;
      }).then(redraw);
    },
    'familiar.deleteGroup': async (arg) => {
      const old = arg && arg.label;
      if (!old || !await confirm(`Delete group "${old}"?`, 'Its sessions move to Ungrouped; no session is touched.', 'Delete Group')) return;
      await store.update((st) => {
        st.groups = st.groups.filter((g) => g !== old);
        for (const k of Object.keys(st.assign)) if (st.assign[k] === old) delete st.assign[k];
      }).then(redraw);
    },
    // Stop, Kill and Restart of one session act at once: choosing them is the decision (the conversation is kept).
    'familiar.stop': async (arg) => {
      const s = await pick(arg, (x) => bg(x) && model.hasPid(x));
      if (s) await actOnJob('stop', s, `stopped "${model.labelOf(s)}"`);
    },
    'familiar.kill': kill,
    'familiar.respawn': async (arg) => {
      if (!requireTrust('Restart')) return;
      const s = await pick(arg, (x) => bg(x) && model.hasPid(x));
      if (s) await claim(s);
      if (s) await actOnJob('respawn', s, `restarted "${model.labelOf(s)}"`);
    },
    // Remove acts at once like Stop, Kill and Restart: the row leaves Background, `claude rm` of its jobs runs when the restore window
    // ends, and Restore in the notification brings the row back untouched (see removal.js).
    'familiar.remove': async (arg) => {
      // The menus offer Dismiss only on a job that has ended (Stop and Kill are for a running one); the command itself still
      // takes a running job, and `claude rm` ends it.
      const s = await pick(arg, bg);
      if (!s) return;
      if (!bg(s)) {
        notify.warn(`"${model.labelOf(s)}" is not a background session (it is open in a chat panel or only saved), so there is nothing to dismiss.`);
        return;
      }
      await removals.remove(s);
    },
    'familiar.deletePermanently': async (arg) => {
      const s = await pick(arg, (x) => x.sessionId && !x.inPanel && !x.inOtherWindow);
      if (s) await deletion.run(s);
    },
    'familiar.restoreDeleted': () => deletion.pickAndRestore(),
    'familiar.archive': async (arg) => {
      const s = await pick(arg, bg);
      if (s) await store.update((st) => { st.archived[model.keyOf(s)] = Date.now(); }).then(redraw);
    },
    'familiar.unarchive': async (arg) => {
      const s = await pick(arg, (x) => bg(x) && data.archived(x));
      if (!s) return;
      await store.update((st) => {
        const k = model.keyOf(s);
        delete st.archived[k];
        delete st.assign[k];
        st.unarchivedAt[k] = Date.now();
      }).then(redraw);
    },
    'familiar.logs': async (arg) => {
      if (!requireTrust('Show Recent Output')) return;
      const s = await pick(arg, bg);
      if (s && ids.isJobId(s.id)) terminals.open(`logs:${s.id}:${Date.now()}`, `logs · ${model.labelOf(s)}`, ['logs', s.id], s.cwd, { panel: true });
    },
    'familiar.copyId': async (arg) => {
      const s = await pick(arg);
      if (s) await vscode.env.clipboard.writeText(s.sessionId || s.id);
    },
    // Copy Title: the title a row shows. Copy Directory: a session's folder, or the real path of a folder row (not its alias).
    'familiar.copyTitle': async (arg) => {
      const s = await pick(arg);
      if (s) await vscode.env.clipboard.writeText(model.labelOf(s));
    },
    'familiar.copyPath': async (arg) => {
      const dir = folderOf(arg) ? folderOf(arg).path : (await pick(arg, (x) => ids.isAbsolutePath(x.cwd)) || {}).cwd;
      if (dir) await vscode.env.clipboard.writeText(dir);
    },
    // The webview context menu on a link of the chat, plan or preview page: the text the page put in the link's `data-vscode-context` (link-copy.js).
    'familiar.copyLink': (context) => copyFromContext(context, 'familiarCopy'),
    'familiar.copyLinkPath': (context) => copyFromContext(context, 'familiarCopy'),
    'familiar.copyLinkRelativePath': (context) => copyFromContext(context, 'familiarCopyRelative'),
    'familiar.search': () => searching.openBox(),
    'familiar.clearSearch': () => searching.run(''),
    'familiar.sort': async () => {
      const current = model.sortKey(cfg().get('sortBy'));
      const items = Object.entries(model.SORTS).map(([key, s]) => ({ label: s.label, description: key === current ? 'current' : '', key }));
      const chosen = await vscode.window.showQuickPick(items, { placeHolder: 'Sort sessions in every section' });
      if (chosen) await cfg().update('sortBy', chosen.key, vscode.ConfigurationTarget.Global);
    },
    'familiar.renameAlias': renameAlias,
    'familiar.resetAlias': (arg) => setAlias(arg, ''),
    'familiar.groupByFolder.background': () => setGrouping(GROUP_FOLDER),
    'familiar.groupByCustom.background': () => setGrouping(GROUP_CUSTOM),
    ...Object.fromEntries(EXPAND_VIEWS.flatMap((v) => [
      [`familiar.expandAll.${v}`, () => { providers[v].setExpanded(true); syncExpandContext(); }],
      [`familiar.collapseAll.${v}`, () => { providers[v].setExpanded(false); syncExpandContext(); }],
    ])),
    ...terminal.commands,
    ...watch.commands,
    'familiar.copyDiagnostics': () => copyDiagnostics({ context, probe, health, heartbeat, data }),
    'familiar.clearSavedChats': () => panels.clearSavedChats(),
    'familiar.reportIssue': () => reporter.show(),
    'familiar.openSettings': () => vscode.commands.executeCommand('workbench.action.openSettings', `@ext:${context.extension.id}`),
    'familiar.openAgentView': () => {
      if (requireTrust('Open Agent View')) terminals.open('agentView', 'claude agents', ['agents'], folders()[0]);
    },
    'familiar.agentViewTurnOn': () => agentView.turnOn(),
    'familiar.agentViewKeepOff': () => agentView.keepOff(),
    'familiar.agentViewSetUp': () => agentView.setup(),
    'familiar.agentViewOpenFile': () => agentView.openFile(),
  };

  const reporter = new Reporter({ context, probe, panels });
  panels.reporter = reporter;

  const teardown = () => {
    reporter.dispose();
    life.dispose();
    registry.remove(process.pid).catch(() => undefined);
    searching.closeBox();
    terminals.dispose();
    panels.dispose();
    panelInput.dispose();
    Object.values(providers).forEach((p) => p.dispose());
  };
  teardownCurrent = teardown;

  const onConfigChanged = (e) => {
    if (e.affectsConfiguration('familiar.searchIndexMaxMB')) searchIndex.setLimits(indexLimits());
    if (e.affectsConfiguration('familiar.background.groupBy')) syncGroupingContext();
    if (e.affectsConfiguration('familiar.claudePath')) {
      forgetClaudePath();
      probe.start().then(() => terminal.apply());
    }
    terminal.onConfigChanged(e);
    watch.onConfigChanged(e);
    if (e.affectsConfiguration(`familiar.${REPORT_SETTING}`)) reporter.apply();
    if (e.affectsConfiguration('familiar')) refreshAll();
  };

  /** Read every list again after a change: the agents list, and the saved conversations when a view or a chat tab shows them. */
  const onSessionEvent = (event) => {
    if (event.type === TYPES.jobRemoved) return;
    forceFresh = true;
    tick();
    if (projectsWanted() || panels.size) projectsLoop.trigger();
  };
  context.subscriptions.push(sessionEvents.subscribe(onSessionEvent), ...sessionWatch.start());

  // The commands the user runs are the steps of a problem report; reporting itself is not one.
  const stepped = (id, fn) => (...args) => {
    if (id !== 'familiar.reportIssue') notify.step(`command:${id}`);
    return fn(...args);
  };
  const titles = new Map((((context.extension && context.extension.packageJSON) || {}).contributes || {}).commands?.map((c) => [c.command, c.title]) || []);
  // The state where the command acts: the session's folder when it names one (a folder's own settings can turn agent view off), else the home folder's.
  const guarded = (id, fn) => (AGENT_VIEW_COMMANDS.has(id) ? async (...args) => {
    const s = args[0] && args[0].session;
    const here = await agentViewState.offAt(s && typeof s.cwd === 'string' ? s.cwd : undefined);
    if (!agentViewState.isOffState(here)) return fn(...args);
    if (id === 'familiar.attach') return continueInTerminal(...args);
    return agentView.refuse(titles.get(id) || id, here.state);
  } : fn);
  for (const [id, fn] of Object.entries(commands)) context.subscriptions.push(vscode.commands.registerCommand(id, stepped(id, guarded(id, fn))));
  context.subscriptions.push(
    ...panels.register(),
    ...activeSession.register(),
    ...new ActiveSessionColor(activeSession).register(),
    ...Object.entries(views).flatMap(([k, view]) => new ActiveSessionMark({ view, rows: providers[k].drawn, active: activeSession }).register()),
    new SessionEditor({ data, saved: () => panels.sessions.historyList(), open: (session) => vscode.commands.executeCommand('familiar.open', { session }) }).register(),
    ...Object.values(views),
    ...Object.values(views).map((v) => v.onDidChangeVisibility(onVisibility)),
    vscode.window.onDidCloseTerminal((t) => terminals.closed(t)),
    vscode.window.tabGroups.onDidChangeTabs((e) => tabs.onTabs(e)),
    vscode.window.onDidChangeWindowState((w) => {
      if (w.focused) consumePending();
      beat();
    }),
    // The bullet images depend on the theme (status-icons.js).
    vscode.window.onDidChangeActiveColorTheme(() => redraw()),
    vscode.workspace.onDidChangeConfiguration(onConfigChanged),
    vscode.workspace.onDidChangeWorkspaceFolders(() => refreshAll()),
    vscode.workspace.onDidGrantWorkspaceTrust(() => { refreshAll(); redraw(); consumePending(); panels.refreshAll(); }),
    agentView,
    { dispose: teardown },
  );
  removals.start().catch(() => undefined);
  probe.start().then(() => terminal.apply());
  refreshAll();
  consumePending();
  syncExpandContext();
  syncGroupingContext();
  keepCustomGroups().catch(() => undefined);
  setContext('familiar.searching', false);
  // After the chat panel restored its tabs: a chat that was open before the reload and is now nowhere moves to Background.
  life.setTimeout(async () => {
    const seen = Object.values(context.workspaceState.get(PANEL_SEEN_KEY) || {});
    data.setSessions(await agents.list().catch(() => data.sessions));
    if (life.disposed) return;
    recovered = true;
    // Recovery is the same thing as continuing in Background on close: it follows the same setting.
    for (const s of switches.isOfficialPanelOn() && cfg().get('keepOnClose') && isTrusted() ? seen : []) {
      const live = data.sessions.some((x) => x.sessionId === s.sessionId && (x.inPanel || x.inOtherWindow || x.kind === 'background'));
      if (!live && s.cwd) handoff.toBackground({ ...s, pid: undefined }, s.name, s.status === 'busy');
    }
    rememberPanel();
  }, RECOVER_DELAY_MS);
}

function deactivate() {
  teardownCurrent();
}

module.exports = { activate, deactivate };
