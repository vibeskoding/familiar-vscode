'use strict';
// Familiar: every Claude Code session in one accordion (Projects with Open in Chat on top, Background,
// Archived). A click opens the session in the Claude Code chat panel (a terminal when that extension is missing).
// Closing a chat tab keeps its session running in the background; opening it again hands it back to the panel.
// It calls only documented CLIs (`claude agents --json --all`, `attach`, `stop`, `rm`, `respawn`, `logs`, `--bg`,
// `--resume`) and ccrew (`sessions list|delete`), reads the summary fields of agent-view job state files, and never
// reads or changes the official Claude Code extension; its chat tab is recognised by its public webview id.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { host, model, sources, search } = require('../core');
const { AgentsSource, ProjectsSource, hasConversation, transcriptOf } = sources;
const { SearchIndex, searchEntries } = search;
const { ProjectsProvider, BackgroundProvider, ArchivedProvider, SearchProvider } = require('./views');

const CLAUDE_EXT = 'anthropic.claude-code';
const CHAT_VIEW_TYPE = 'claudeVSCodePanel';
const STORE_KEY = 'familiar.store';
const MS_PER_SECOND = 1000;
const EXIT_TIMEOUT_MS = 15000;
const CLOSE_EXIT_TIMEOUT_MS = 6000;
const REOPEN_GRACE_MS = 1500;
const SUPPRESS_MS = 15000;
const RENAME_TIMEOUT_MS = 20000;
const SEARCH_DEBOUNCE_MS = 250;
const INDEX_DELAY_MS = 20000;
const RECOVER_DELAY_MS = 12000;
const PANEL_SEEN_KEY = 'familiar.panelSeen';
// Default expansion per view with nodes: Projects folders start collapsed, groups and search results expanded.
const EXPAND_DEFAULT = { projects: false, background: true, search: true };
const PENDING_TTL_MS = 120000;
const PROJECTS_POLL_SECONDS = 30;
const VERIFY_TIMEOUT_MS = 8000;
const VERIFY_POLL_MS = 500;
const UNRESOLVABLE_KEY = 'familiar.unresolvable';
const FOCUS_GROUP = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'];
const CONTINUE_PROMPT = 'Your chat tab was closed while you were working. Continue the interrupted step from where it stopped.';

const cfg = () => vscode.workspace.getConfiguration('familiar');
const claudePath = () => host.resolveProgram(cfg().get('claudePath'), 'claude');
const ccrewPath = () => host.resolveProgram(cfg().get('ccrewPath'), 'ccrew');
const runClaude = (args, cwd) => host.run(claudePath(), args, cwd);
const folders = () => (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath);
const hasClaudeExtension = () => Boolean(vscode.extensions.getExtension(CLAUDE_EXT));
const isChatTab = (t) => t.input instanceof vscode.TabInputWebview && t.input.viewType.endsWith(CHAT_VIEW_TYPE);
const chatTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter(isChatTab);
const status = (text) => vscode.window.setStatusBarMessage(`Familiar: ${text}`, 4 * MS_PER_SECOND);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** URI of folder `p` on the same machine as this window (local or remote). */
function folderUri(p) {
  const base = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
  return base ? base.uri.with({ path: p }) : vscode.Uri.file(p);
}

/** Focus an existing editor tab: its group, then its position. */
async function focusTab(tab) {
  const group = vscode.window.tabGroups.all.find((g) => g.tabs.includes(tab));
  if (!group) return;
  const name = FOCUS_GROUP[group.viewColumn - 1];
  if (name) await vscode.commands.executeCommand(`workbench.action.focus${name}EditorGroup`);
  await vscode.commands.executeCommand('workbench.action.openEditorAtIndex', group.tabs.indexOf(tab));
}

/** Groups, assignments and archive marks, kept in global state so every window shares them. */
class Store {
  constructor(memento) {
    this.memento = memento;
  }

  get() {
    const s = this.memento.get(STORE_KEY) || {};
    return { groups: s.groups || [], assign: s.assign || {}, archived: s.archived || {}, unarchivedAt: s.unarchivedAt || {} };
  }

  async update(change) {
    const s = this.get();
    change(s);
    await this.memento.update(STORE_KEY, s);
  }
}

/** Requests for another window (open a session, start a chat), picked up by the window of that folder. */
class Pending {
  constructor(dir) {
    this.file = path.join(dir, 'pending.json');
    fs.mkdirSync(dir, { recursive: true });
  }

  read() {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8')).filter((p) => Date.now() - p.at < PENDING_TTL_MS);
    } catch {
      return [];
    }
  }

  add(entry) {
    fs.writeFileSync(this.file, JSON.stringify([...this.read(), { ...entry, at: Date.now() }]), 'utf8');
  }

  /** Remove and return the requests addressed to one of `mine` (open folders). */
  take(mine) {
    const all = this.read();
    const own = all.filter((p) => mine.some((f) => path.resolve(f) === path.resolve(p.folder)));
    if (own.length) fs.writeFileSync(this.file, JSON.stringify(all.filter((p) => !own.includes(p))), 'utf8');
    return own;
  }
}

/** Opens and reuses one terminal per key. */
class Terminals {
  constructor() {
    this.byKey = new Map();
  }

  open(key, title, args, cwd, panel = false) {
    const existing = this.byKey.get(key);
    if (existing) {
      existing.show();
      return;
    }
    const terminal = vscode.window.createTerminal({
      name: title, shellPath: claudePath(), shellArgs: args, cwd: cwd && fs.existsSync(cwd) ? cwd : undefined,
      iconPath: new vscode.ThemeIcon('terminal'),
      location: panel ? vscode.TerminalLocation.Panel : vscode.TerminalLocation.Editor,
    });
    this.byKey.set(key, terminal);
    terminal.show();
  }

  closed(terminal) {
    for (const [key, t] of this.byKey) if (t === terminal) this.byKey.delete(key);
  }
}

function activate(context) {
  const store = new Store(context.globalState);
  const pending = new Pending(context.globalStorageUri.fsPath);
  const terminals = new Terminals();
  const agents = new AgentsSource(claudePath);
  const projectsSource = new ProjectsSource(ccrewPath);
  const handing = new Set();
  // Tabs this extension closes itself, by label: VS Code's close event does not hand back the same Tab object.
  const suppressed = new Map();
  const closeOwnTab = async (tab) => {
    suppressed.set(tab.label, Date.now() + SUPPRESS_MS);
    await vscode.window.tabGroups.close(tab);
  };
  const closedByUs = (tab) => (suppressed.get(tab.label) || 0) > Date.now();
  let waiting = new Set();
  let first = true;
  let agentsTimer;
  let projectsTimer;
  let busy = false;

  const data = {
    sessions: [],
    projects: [],
    projectsLoading: false,
    get folders() { return folders(); },
    store: () => store.get(),
    // A background row without a transcript is a chat closed before its first message: nothing to show or open.
    background: () => data.sessions.filter((s) => s.kind === 'background' && !(s.empty && !s.pid)),
    archived: (s) => model.isArchived(s, store.get(), cfg().get('archiveAfterDays')),
    compare: () => model.comparator(cfg().get('sortBy')),
  };
  const providers = {
    search: new SearchProvider(data),
    projects: new ProjectsProvider(data),
    background: new BackgroundProvider(data),
    archived: new ArchivedProvider(data),
  };
  const views = Object.fromEntries(Object.entries(providers).map(([k, p]) => [k,
    vscode.window.createTreeView(`familiar.${k}`, { treeDataProvider: p })]));
  const redraw = () => Object.values(providers).forEach((p) => p.changed());
  const anyVisible = () => Object.values(views).some((v) => v.visible);

  // ---------- refresh ----------
  const notify = () => {
    const now = data.background().filter((s) => model.stateOf(s) === 'waiting' && !data.archived(s));
    const fresh = now.filter((s) => !waiting.has(model.keyOf(s)));
    waiting = new Set(now.map(model.keyOf));
    views.background.badge = waiting.size ? { value: waiting.size, tooltip: `${waiting.size} session(s) need input` } : undefined;
    if (first || !cfg().get('notify')) return;
    for (const s of fresh) {
      vscode.window.showInformationMessage(`Claude "${model.labelOf(s)}" needs input${s.summary ? `: ${s.summary}` : ''}`, 'Open')
        .then((c) => { if (c === 'Open') open(s); });
    }
  };

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      data.sessions = await agents.list();
      Object.values(providers).forEach((p) => { p.error = undefined; });
      notify();
      rememberPanel();
      first = false;
    } catch (e) {
      providers.projects.error = providers.background.error = `claude agents failed: ${e.message}`;
    } finally {
      busy = false;
      redraw();
      clearTimeout(agentsTimer);
      const fast = anyVisible() || chatTabs().length > 0;
      agentsTimer = setTimeout(tick, (fast ? cfg().get('pollSeconds') : cfg().get('hiddenPollSeconds')) * MS_PER_SECOND);
    }
  }

  let projectsScanned = false;
  async function refreshProjects() {
    clearTimeout(projectsTimer);
    if (projectsScanned && !views.projects.visible) return;
    projectsScanned = true;
    data.projectsLoading = true;
    providers.projects.changed();
    try {
      data.projects = await projectsSource.list(folders());
      providers.projects.error = undefined;
      prebuildIndex();
    } catch (e) {
      providers.projects.error = `ccrew sessions list failed: ${e.message} (setting familiar.ccrewPath)`;
    } finally {
      data.projectsLoading = false;
      providers.projects.changed();
      projectsTimer = setTimeout(refreshProjects, PROJECTS_POLL_SECONDS * MS_PER_SECOND);
    }
  }

  const refreshAll = () => { tick(); refreshProjects(); };

  // ---------- expand / collapse all ----------
  const setContext = (key, value) => vscode.commands.executeCommand('setContext', key, value);
  const syncExpandContext = () => Object.keys(EXPAND_DEFAULT)
    .forEach((v) => setContext(`familiar.expanded.${v}`, providers[v].expandedOr(EXPAND_DEFAULT[v])));

  // ---------- search ----------
  const searchIndex = new SearchIndex();
  let searchQuery = '';
  let searchSeq = 0;

  /** Every session the views know (projects, agent view, chat panels), once per conversation, with its transcript file. */
  const searchable = () => {
    const byId = new Map();
    for (const p of data.projects) byId.set(p.sessionId, { ...p });
    for (const s of data.sessions) {
      if (!s.sessionId || s.empty) continue;
      const known = byId.get(s.sessionId) || {};
      byId.set(s.sessionId, { ...known, ...s, title: known.title });
    }
    return [...byId.values()].filter((s) => s.cwd).map((s) => ({ session: s, file: transcriptOf(s.sessionId, s.cwd) }));
  };

  const runSearch = async (query) => {
    const seq = ++searchSeq;
    searchQuery = query;
    const active = Boolean(query.trim());
    await setContext('familiar.searching', active);
    if (!active) {
      providers.search.results = [];
      providers.search.changed();
      return;
    }
    const list = searchable();
    await searchIndex.build(list, (done, total) => {
      if (seq === searchSeq && done < total) views.search.message = `Indexing transcripts ${done} / ${total}…`;
    });
    if (seq !== searchSeq) return;
    views.search.message = undefined;
    const entries = await Promise.all(list.map(async ({ session, file }) => ({
      key: model.keyOf(session), title: model.labelOf(session), session, messages: await searchIndex.messages(file),
    })));
    if (seq !== searchSeq) return;
    const byKey = new Map(entries.map((e) => [e.key, e.session]));
    providers.search.results = searchEntries(entries, query).map((r) => ({ session: byKey.get(r.key), hits: r.hits, count: r.count }));
    views.search.description = `"${query.trim()}" · ${providers.search.results.length} session(s)`;
    providers.search.changed();
  };

  /** Build the transcript index once in the background after start, so the first search is instant. */
  let indexStarted = false;
  const prebuildIndex = () => {
    if (indexStarted) return;
    indexStarted = true;
    setTimeout(() => searchIndex.build(searchable()).catch(() => undefined), INDEX_DELAY_MS);
  };

  // ---------- chats closed just before a reload ----------
  /** Remember this window's chat-panel sessions, so a chat closed right before a reload still moves to Background. */
  let recovered = false;
  const rememberPanel = () => {
    if (!recovered) return;
    const seen = Object.fromEntries(data.sessions.filter((s) => s.inPanel && s.sessionId)
      .map((s) => [s.sessionId, { sessionId: s.sessionId, name: s.name, cwd: s.cwd, status: s.status, pid: s.pid }]));
    context.workspaceState.update(PANEL_SEEN_KEY, seen);
  };

  // ---------- open / move ----------
  const openNewChat = async () => {
    if (!hasClaudeExtension()) {
      terminals.open(`new:${Date.now()}`, 'claude', [], folders()[0]);
      return;
    }
    await vscode.env.openExternal(vscode.Uri.parse(model.panelUri(vscode.env.uriScheme)));
  };

  /** Ask the window of `folder` (opened or focused) to do `action`; this window if the folder is open here. */
  const inFolderWindow = async (folder, action) => {
    pending.add({ ...action, folder });
    await vscode.commands.executeCommand('vscode.openFolder', folderUri(folder), { forceNewWindow: true });
  };

  const unresolvable = () => context.globalState.get(UNRESOLVABLE_KEY) || {};
  const markUnresolvable = (id) => context.globalState.update(UNRESOLVABLE_KEY, { ...unresolvable(), [id]: Date.now() });
  // A failure is remembered only until the conversation changes again; then the chat panel gets another try.
  const panelFailedBefore = (s) => (unresolvable()[s.sessionId] || 0) > (s.lastActivity || 0);
  const panelPids = () => new Set(data.sessions.filter((x) => x.inPanel && x.pid).map((x) => x.pid));

  /**
   * True once the chat panel shows `s` (its process, or a new tab with its title); false when the panel started a
   * fresh conversation instead ("Couldn't open that session here, so this is a new one"). A resumed conversation can
   * come back under a new id, so the title counts as a match too.
   */
  const verifyPanel = async (s, beforePids, beforeTabs) => {
    const title = model.labelOf(s);
    const end = Date.now() + VERIFY_TIMEOUT_MS;
    let strangers = [];
    while (Date.now() < end) {
      await sleep(VERIFY_POLL_MS);
      if (chatTabs().some((t) => !beforeTabs.includes(t) && t.label === title)) return { ok: true };
      const now = await agents.list().catch(() => []);
      const fresh = now.filter((x) => x.inPanel && x.pid && !beforePids.has(x.pid));
      if (fresh.some((x) => x.sessionId === s.sessionId || x.name === title)) return { ok: true };
      strangers = fresh;
    }
    const tab = chatTabs().find((t) => !beforeTabs.includes(t));
    return strangers.length ? { ok: false, tab } : { ok: true };
  };

  /** Open `sessionId` in the chat panel by its documented URL and check the panel really resumed it. */
  const panelOpen = async (s) => {
    const beforePids = panelPids();
    const beforeTabs = chatTabs();
    const opened = await vscode.env.openExternal(vscode.Uri.parse(model.panelUri(vscode.env.uriScheme, s.sessionId)));
    if (!opened) return false;
    const check = await verifyPanel(s, beforePids, beforeTabs);
    if (check.ok) return true;
    if (check.tab) await closeOwnTab(check.tab);
    await markUnresolvable(s.sessionId);
    return false;
  };

  /**
   * The session in a terminal tab of this window that survives closing it: a background session is attached; a
   * saved one is first continued in the background under its id (waiting for input), then attached.
   */
  /** A session without a transcript (closed before its first message) cannot be opened: offer to remove its row. */
  const refuseEmpty = async (s) => {
    const choice = await vscode.window.showInformationMessage(
      `"${model.labelOf(s)}" is an empty chat: no message was sent, so there is nothing to open.`, 'Remove');
    if (choice === 'Remove' && s.id) await runClaude(['rm', s.id], s.cwd).catch(() => undefined);
    tick();
  };

  const openInTerminal = async (s) => {
    if (s.kind === 'background' && s.empty && !s.pid) {
      await refuseEmpty(s);
      return;
    }
    if (s.inPanel || s.inOtherWindow) {
      vscode.window.showInformationMessage(`"${model.labelOf(s)}" is open in a chat panel; send it to Background first.`);
      return;
    }
    let id = s.kind === 'background' ? s.id : undefined;
    try {
      if (!id) {
        const out = await runClaude(model.moveToBackgroundArgs({ ...s, name: s.name || s.title }), s.cwd);
        id = model.attachIdFrom(out) || String(s.sessionId).slice(0, 8);
      }
      terminals.open(`attach:${id}`, `claude · ${model.labelOf(s)}`, ['attach', id], s.cwd);
    } catch (e) {
      vscode.window.showErrorMessage(`Could not open "${model.labelOf(s)}" in a terminal: ${e.message}`);
    } finally {
      tick();
    }
  };

  /** Background -> chat panel: stop the background process (the panel refuses a running one), reopen, drop the agent-view row. */
  const handToPanel = async (s, failedTab) => {
    if (handing.has(s.sessionId)) return;
    handing.add(s.sessionId);
    try {
      if (s.pid) {
        if (model.stateOf(s) === 'working') {
          const ok = await vscode.window.showWarningMessage(`"${model.labelOf(s)}" is working in the background.`,
            { modal: true, detail: 'Opening it in the chat panel stops the current turn; the conversation so far moves to the panel.' },
            'Open in Chat Panel');
          if (ok !== 'Open in Chat Panel') return;
        }
        await runClaude(['stop', s.id], s.cwd);
        if (!await host.waitForExit(s.pid, EXIT_TIMEOUT_MS)) {
          vscode.window.showWarningMessage(`"${model.labelOf(s)}" did not stop, so it stays in the background.`);
          return;
        }
      }
      for (const t of failedTab ? [failedTab] : chatTabs().filter((x) => x.label === s.name)) await closeOwnTab(t);
      if (await panelOpen(s)) {
        if (s.id) await runClaude(['rm', s.id], s.cwd).catch(() => undefined);
      } else {
        status(`the chat panel could not open "${model.labelOf(s)}"; it stays in Background, attached in a terminal`);
        await openInTerminal({ ...s, pid: undefined });
      }
    } catch (e) {
      vscode.window.showErrorMessage(`Could not open "${model.labelOf(s)}" in the chat panel: ${e.message}`);
    } finally {
      handing.delete(s.sessionId);
      tick();
    }
  };

  /** Chat panel -> background, after its process ended: same id, the interrupted step continues when it was working. */
  const toBackground = async (s, label, wasBusy) => {
    if (handing.has(s.sessionId)) return;
    handing.add(s.sessionId);
    try {
      await sleep(REOPEN_GRACE_MS);
      const now = await agents.list();
      if (now.some((x) => x.sessionId === s.sessionId && x.pid && x.pid !== s.pid) || chatTabs().some((t) => t.label === label)) return;
      if (!await hasConversation(s.sessionId, s.cwd)) return;
      const prompt = wasBusy && cfg().get('continueOnClose') ? CONTINUE_PROMPT : undefined;
      await runClaude(model.moveToBackgroundArgs({ ...s, name: s.name || label }, prompt), s.cwd);
      status(`"${s.name || label}" ${prompt ? 'keeps working' : 'waits'} in Background`);
    } catch (e) {
      vscode.window.showErrorMessage(`Could not keep "${s.name || label}" in Background: ${e.message}`);
    } finally {
      handing.delete(s.sessionId);
      tick();
    }
  };

  /**
   * Default action (click, Open): the chat panel of this window. The panel only resumes conversations of the folder
   * open here, so another folder's session opens in a terminal tab of this window (or that folder's window, setting
   * otherFolderOpen); so does one the panel failed on before, and every session when the Claude Code extension is missing.
   */
  const open = async (s) => {
    if (s.inPanel) {
      const tab = chatTabs().find((t) => t.label === s.name);
      if (tab) await focusTab(tab);
      return;
    }
    if (s.inOtherWindow) {
      await inFolderWindow(s.cwd, { action: 'focus', name: s.name, sessionId: s.sessionId });
      return;
    }
    if (s.kind === 'background' && s.empty && !s.pid) {
      await refuseEmpty(s);
      return;
    }
    if (!hasClaudeExtension() || panelFailedBefore(s)) {
      await openInTerminal(s);
      return;
    }
    if (!model.canOpenInPanel(s, folders())) {
      if (cfg().get('otherFolderOpen') === 'folderWindow') await inFolderWindow(s.cwd, { action: 'open', sessionId: s.sessionId });
      else await openInTerminal(s);
      return;
    }
    if (s.kind === 'background') {
      await handToPanel(s);
      return;
    }
    if (!await panelOpen(s)) {
      status(`the chat panel could not open "${model.labelOf(s)}"; opened in a terminal instead`);
      await openInTerminal(s);
    }
  };

  const attach = openInTerminal;

  /** Close a chat tab and continue its session in the background. */
  const sendToBackground = async (s) => {
    const tab = chatTabs().find((t) => t.label === s.name);
    const wasBusy = s.status === 'busy';
    if (tab) await closeOwnTab(tab);
    if (!await host.waitForExit(s.pid, EXIT_TIMEOUT_MS)) {
      vscode.window.showWarningMessage(`Close the chat of "${model.labelOf(s)}" first (it is not in a tab).`);
      return;
    }
    await toBackground(s, s.name || (tab && tab.label), wasBusy);
  };

  // ---------- chat tab events ----------
  const onChatClosed = async (tabs) => {
    const before = data.sessions.filter((s) => s.inPanel && !handing.has(s.sessionId));
    if (!before.length) return;
    const labels = tabs.map((t) => t.label);
    const exited = await Promise.all(before.map((s) => host.waitForExit(s.pid, CLOSE_EXIT_TIMEOUT_MS)));
    const gone = before.filter((_, i) => exited[i]);
    for (const s of gone) {
      const label = labels.find((l) => l === s.name) || (gone.length === 1 && labels.length === 1 ? labels[0] : s.name);
      toBackground(s, label, s.status === 'busy');
    }
  };

  const onChatOpened = async (tabs) => {
    data.sessions = await agents.list().catch(() => data.sessions);
    for (const t of tabs) {
      const s = model.backgroundForTab(data.sessions, t.label, folders());
      if (s) await handToPanel(s, t);
    }
    tick();
  };

  const onTabs = (e) => {
    const closed = e.closed.filter((t) => isChatTab(t) && !closedByUs(t));
    const opened = [...e.opened, ...e.changed].filter(isChatTab);
    if (closed.length && cfg().get('keepOnClose')) onChatClosed(closed);
    if (opened.length && cfg().get('autoHandoff')) onChatOpened(opened);
    else if (opened.length || closed.length) tick();
  };

  const consumePending = async () => {
    for (const p of pending.take(folders())) {
      if (p.action === 'new') await openNewChat();
      if (p.action === 'focus') {
        const tab = chatTabs().find((t) => t.label === p.name);
        if (tab) await focusTab(tab);
      }
      if (p.action === 'open') {
        data.sessions = await agents.list().catch(() => data.sessions);
        const s = data.sessions.find((x) => x.sessionId === p.sessionId) || { sessionId: p.sessionId, cwd: p.folder };
        await open(s);
      }
    }
  };

  // ---------- helpers for commands ----------
  /** The session behind a tree item, else the active chat tab's, else one picked from a list. */
  const pick = async (arg, filter = () => true) => {
    if (arg && arg.session) return arg.session;
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    if (tab && isChatTab(tab)) {
      const hit = data.sessions.find((s) => s.inPanel && s.name === tab.label && filter(s));
      if (hit) return hit;
    }
    const items = data.sessions.filter(filter).map((s) => ({ label: model.labelOf(s), description: model.describe(s), s }));
    if (!items.length) {
      vscode.window.showInformationMessage('No matching Claude session.');
      return undefined;
    }
    const chosen = await vscode.window.showQuickPick(items, { placeHolder: 'Claude session' });
    return chosen && chosen.s;
  };

  const act = async (args, cwd, done) => {
    try {
      const out = (await runClaude(args, cwd)).trim();
      status(out ? `${done}: ${out.split('\n')[0]}` : done);
    } catch (e) {
      vscode.window.showErrorMessage(`claude ${args[0]} failed: ${e.message}`);
    } finally {
      tick();
    }
  };

  const confirm = async (message, detail, button) =>
    (await vscode.window.showWarningMessage(message, { modal: true, detail }, button)) === button;

  const askGroup = async (current) => {
    const groups = store.get().groups.filter((g) => g !== current);
    const NEW = '$(add) New group…';
    const choice = await vscode.window.showQuickPick([...groups, NEW], { placeHolder: 'Move to group' });
    if (!choice) return undefined;
    if (choice !== NEW) return choice;
    const name = model.cleanName(await vscode.window.showInputBox({ title: 'New group', placeHolder: 'e.g. finops' }));
    return name || undefined;
  };

  const setGroup = (s, group) => store.update((st) => {
    if (group && !st.groups.includes(group)) st.groups.push(group);
    if (group) st.assign[model.keyOf(s)] = group;
    else delete st.assign[model.keyOf(s)];
  }).then(redraw);

  const bg = (x) => x.kind === 'background';

  /** Resolves once agent view lists session `sessionId` under `name`, or after RENAME_TIMEOUT_MS. */
  const waitForName = async (sessionId, name) => {
    const end = Date.now() + RENAME_TIMEOUT_MS;
    while (Date.now() < end) {
      const now = await agents.list().catch(() => []);
      if (now.some((x) => x.sessionId === sessionId && x.name === name)) return;
      await sleep(VERIFY_POLL_MS);
    }
  };

  // ---------- commands ----------
  const commands = {
    'familiar.refresh': refreshAll,
    'familiar.newSession': openNewChat,
    'familiar.newSessionIn': async () => {
      const picked = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, openLabel: 'Start Claude here' });
      if (!picked) return;
      const dir = picked[0].fsPath;
      if (folders().some((f) => path.resolve(f) === path.resolve(dir))) await openNewChat();
      else if (hasClaudeExtension()) await inFolderWindow(dir, { action: 'new' });
      else terminals.open(`new:${Date.now()}`, `claude · ${path.basename(dir)}`, [], dir);
    },
    'familiar.open': async (arg) => { const s = await pick(arg); if (s) await open(s); },
    'familiar.openInChatPanel': async (arg) => {
      const s = await pick(arg, (x) => x.sessionId && !x.inPanel && !x.inOtherWindow);
      if (!s) return;
      await context.globalState.update(UNRESOLVABLE_KEY, { ...unresolvable(), [s.sessionId]: 0 });
      if (!model.canOpenInPanel(s, folders())) {
        vscode.window.showInformationMessage(`"${model.labelOf(s)}" belongs to ${s.cwd}; the chat panel only opens sessions of the folder open in this window.`);
        return;
      }
      if (s.kind === 'background') await handToPanel(s);
      else if (!await panelOpen(s)) {
        vscode.window.showWarningMessage(`The Claude Code chat panel refused "${model.labelOf(s)}". Check whether it is under Archived sessions in Claude Code's own Sessions list.`);
        await openInTerminal(s);
      }
    },
    'familiar.attach': async (arg) => { const s = await pick(arg, (x) => !x.inPanel && !x.inOtherWindow); if (s) attach(s); },
    'familiar.sendToBackground': async (arg) => { const s = await pick(arg, (x) => x.inPanel); if (s) await sendToBackground(s); },
    'familiar.rename': async (arg) => {
      const s = await pick(arg, (x) => !x.inOtherWindow && x.sessionId);
      if (!s) return;
      if (s.inPanel) {
        // Open in this window's chat panel: the Claude Code extension renames its own tab.
        const tab = chatTabs().find((t) => t.label === s.name);
        if (tab) await focusTab(tab);
        await vscode.commands.executeCommand('claude-vscode.renameSessionTab');
        tick();
        return;
      }
      const name = model.cleanName(await vscode.window.showInputBox({ title: 'Rename session', value: model.labelOf(s) }));
      if (!name || name === model.labelOf(s)) return;
      if (model.stateOf(s) === 'working') {
        vscode.window.showWarningMessage(`"${model.labelOf(s)}" is working; rename it once it is idle.`);
        return;
      }
      try {
        const saved = s.kind !== 'background';
        if (s.pid) {
          await runClaude(['stop', s.id], s.cwd);
          await host.waitForExit(s.pid, EXIT_TIMEOUT_MS);
        }
        // Wakes the conversation under its id in the background and runs the local /rename command (no model call).
        const out = await runClaude(model.renameArgs(s.sessionId, name), s.cwd);
        const id = model.attachIdFrom(out) || String(s.sessionId).slice(0, 8);
        if (saved) {
          // A saved conversation stays saved: once the new title is written, drop the temporary background row.
          await waitForName(s.sessionId, name);
          await runClaude(['stop', id], s.cwd).catch(() => undefined);
          await runClaude(['rm', id], s.cwd).catch(() => undefined);
        }
        status(`renamed to "${name}"`);
      } catch (e) {
        vscode.window.showErrorMessage(`Rename failed: ${e.message}`);
      } finally {
        refreshAll();
      }
    },
    'familiar.moveToGroup': async (arg) => {
      const s = await pick(arg, bg);
      if (!s) return;
      const group = await askGroup(store.get().assign[model.keyOf(s)]);
      if (group) await setGroup(s, group);
    },
    'familiar.ungroup': async (arg) => { const s = await pick(arg, bg); if (s) await setGroup(s, undefined); },
    'familiar.newGroup': async () => {
      const name = model.cleanName(await vscode.window.showInputBox({ title: 'New group', placeHolder: 'e.g. finops' }));
      if (name) await store.update((st) => { if (!st.groups.includes(name)) st.groups.push(name); }).then(redraw);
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
    'familiar.stop': async (arg) => {
      const s = await pick(arg, (x) => bg(x) && x.pid);
      if (s) await act(['stop', s.id], s.cwd, `stopped "${model.labelOf(s)}"`);
    },
    'familiar.kill': async (arg) => {
      const s = await pick(arg, (x) => bg(x) && x.pid);
      if (!s || !await confirm(`Kill "${model.labelOf(s)}"?`, `SIGKILL to pid ${s.pid}: the process ends at once, mid-step. The conversation saved so far is kept.`, 'Kill')) return;
      try {
        process.kill(s.pid, 'SIGKILL');
        status(`killed "${model.labelOf(s)}"`);
      } catch (e) {
        vscode.window.showErrorMessage(`Kill failed: ${e.message}`);
      }
      tick();
    },
    'familiar.respawn': async (arg) => {
      const s = await pick(arg, (x) => bg(x) && x.pid);
      if (s) await act(['respawn', s.id], s.cwd, `restarted "${model.labelOf(s)}"`);
    },
    'familiar.remove': async (arg) => {
      const s = await pick(arg, bg);
      if (!s || !await confirm(`Remove "${model.labelOf(s)}" from Background?`,
        'The conversation stays in Projects and claude --resume. Its worktree is deleted only when that is safe.', 'Remove')) return;
      await act(['rm', s.id], s.cwd, `removed "${model.labelOf(s)}"`);
    },
    'familiar.deletePermanently': async (arg) => {
      const s = await pick(arg, (x) => x.sessionId && !x.inPanel && !x.inOtherWindow);
      if (!s) return;
      let plan;
      try {
        plan = JSON.parse(await host.run(ccrewPath(), ['sessions', 'delete', s.sessionId, '--from', s.cwd, '--dry-run', '--json']));
      } catch (e) {
        vscode.window.showErrorMessage(`ccrew sessions delete failed: ${e.message}`);
        return;
      }
      const steps = (plan.steps || []).length;
      if (!await confirm(`Delete "${model.labelOf(s)}" permanently?`,
        `${s.pid ? 'Its background process stops. ' : ''}ccrew moves ${steps} file(s) of this conversation (transcript, session folder, job state) to the Claude trash and writes a backup; it disappears from every list.`,
        'Delete Permanently')) return;
      try {
        if (s.pid) {
          await runClaude(['stop', s.id], s.cwd);
          await host.waitForExit(s.pid, EXIT_TIMEOUT_MS);
        }
        if (s.id && s.kind === 'background') await runClaude(['rm', s.id], s.cwd).catch(() => undefined);
        const done = JSON.parse(await host.run(ccrewPath(), ['sessions', 'delete', s.sessionId, '--from', s.cwd, '--json']));
        await store.update((st) => { const k = model.keyOf(s); delete st.assign[k]; delete st.archived[k]; delete st.unarchivedAt[k]; });
        const undo = done.restore_command ? ` Undo: ${done.restore_command}` : '';
        vscode.window.showInformationMessage(`Deleted "${model.labelOf(s)}".${undo}`);
      } catch (e) {
        vscode.window.showErrorMessage(`Delete failed: ${e.message}`);
      } finally {
        refreshAll();
      }
    },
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
      const s = await pick(arg, bg);
      if (s) terminals.open(`logs:${s.id}:${Date.now()}`, `logs · ${model.labelOf(s)}`, ['logs', s.id], s.cwd, true);
    },
    'familiar.copyId': async (arg) => {
      const s = await pick(arg);
      if (s) await vscode.env.clipboard.writeText(s.sessionId || s.id);
    },
    'familiar.search': () => {
      const box = vscode.window.createInputBox();
      box.title = 'Search Claude sessions';
      box.placeholder = 'Words from a title, your prompts or Claude\'s replies';
      box.value = searchQuery;
      let timer;
      box.onDidChangeValue((v) => { clearTimeout(timer); timer = setTimeout(() => runSearch(v), SEARCH_DEBOUNCE_MS); });
      box.onDidAccept(() => { clearTimeout(timer); runSearch(box.value); box.hide(); });
      box.onDidHide(() => box.dispose());
      box.show();
    },
    'familiar.clearSearch': () => runSearch(''),
    'familiar.sort': async () => {
      const current = model.sortKey(cfg().get('sortBy'));
      const items = Object.entries(model.SORTS).map(([key, s]) => ({ label: s.label, description: key === current ? 'current' : '', key }));
      const chosen = await vscode.window.showQuickPick(items, { placeHolder: 'Sort sessions in every section' });
      if (chosen) await cfg().update('sortBy', chosen.key, vscode.ConfigurationTarget.Global);
    },
    ...Object.fromEntries(Object.keys(EXPAND_DEFAULT).flatMap((v) => [
      [`familiar.expandAll.${v}`, () => { providers[v].setExpanded(true); syncExpandContext(); }],
      [`familiar.collapseAll.${v}`, () => { providers[v].setExpanded(false); syncExpandContext(); }],
    ])),
    'familiar.openSettings': () => vscode.commands.executeCommand('workbench.action.openSettings', `@ext:${context.extension.id}`),
    'familiar.openAgentView': () => terminals.open('agentView', 'claude agents', ['agents'], folders()[0]),
  };

  for (const [id, fn] of Object.entries(commands)) context.subscriptions.push(vscode.commands.registerCommand(id, fn));
  context.subscriptions.push(
    ...Object.values(views),
    views.projects.onDidChangeVisibility(() => { if (views.projects.visible) refreshProjects(); }),
    ...Object.values(views).map((v) => v.onDidChangeVisibility(() => { if (v.visible) tick(); })),
    vscode.window.onDidCloseTerminal((t) => terminals.closed(t)),
    vscode.window.tabGroups.onDidChangeTabs(onTabs),
    vscode.window.onDidChangeWindowState((w) => { if (w.focused) consumePending(); }),
    vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('familiar')) refreshAll(); }),
    vscode.workspace.onDidChangeWorkspaceFolders(refreshAll),
    { dispose: () => { clearTimeout(agentsTimer); clearTimeout(projectsTimer); } },
  );
  refreshAll();
  consumePending();
  syncExpandContext();
  setContext('familiar.searching', false);
  // After the chat panel restored its tabs: a chat that was open before the reload and is now nowhere moves to Background.
  setTimeout(async () => {
    const seen = Object.values(context.workspaceState.get(PANEL_SEEN_KEY) || {});
    data.sessions = await agents.list().catch(() => data.sessions);
    recovered = true;
    for (const s of seen) {
      const live = data.sessions.some((x) => x.sessionId === s.sessionId && (x.inPanel || x.inOtherWindow || x.kind === 'background'));
      if (!live && s.cwd) toBackground({ ...s, pid: undefined }, s.name, s.status === 'busy');
    }
    rememberPanel();
  }, RECOVER_DELAY_MS);
}

function deactivate() {}

module.exports = { activate, deactivate };
