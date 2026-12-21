'use strict';
// The Familiar chat panel container (epic E2): one webview tab per session in the editor area, with its header (title, diff pill,
// bookmarks, history, add folder, new chat). Opening a session again reveals its tab; a window reload restores the tabs through
// the webview panel serializer. The panel renders and never owns a session: what it sends goes through the two interfaces below,
// which are stubs until the epics that fill them (E4 input, E7 sessions).
const crypto = require('crypto');
const path = require('path');
const vscode = require('vscode');
const { diffstat, gitdiff, ids, model } = require('../core');
const panelCopy = require('../core/panel-copy');
const panelHistory = require('../core/panel-history');
const panelHtml = require('../core/panel-html');
const panelProtocol = require('../core/panel-protocol');
const panelTrust = require('../core/panel-trust');
const { Loop } = require('./lifecycle');
const notify = require('./notify');
const { BaseContent, SCHEME, openChanges } = require('./panel-changes');

const VIEW_TYPE = 'familiar.panel';
/** While a panel is visible its diff is read again this often, and never more often than MIN_DIFF_INTERVAL_MS (FC-HDR-06: about 2 s). */
const DIFF_POLL_MS = 5000;
const MIN_DIFF_INTERVAL_MS = 2000;
const NONCE_BYTES = 18;
const MEDIA_DIR = ['media', 'panel'];
const LABEL_ESCAPE = /\$\(/g;
const NOOP = () => undefined;

/** Stub of the input channel (E4): sending `/add-dir <path>` to the live session. Resolves what happened; nothing is sent yet. */
const unavailableInput = Object.freeze({ addDir: async () => ({ status: 'unavailable' }) });
/** Stub of the session starter (E7): starting the background session of an empty new chat. */
const unavailableStarter = Object.freeze({ start: async () => ({ status: 'unavailable' }) });

/** `label` for a quick pick item: `$(name)` would draw an icon, so a title cannot ask for one. */
const plainLabel = (label) => label.replace(LABEL_ESCAPE, '\\$(');

/** One open panel: its webview, what the host knows about the session, and the timers and listeners to dispose. */
class Entry {
  constructor(key, panel, state) {
    this.key = key;
    this.panel = panel;
    this.state = state;
    this.ready = false;
    this.disposed = false;
    this.view = null;
    this.result = undefined;
    this.at = 0;
    this.trust = panelTrust.TRUSTED;
    this.canAddDir = false;
    this.loop = undefined;
    this.listeners = [];
  }
}

class ChatPanels {
  /**
   * `context` (extension context), `life` (Lifecycle), `data` (the views' data: sessions, projects, visible()), `folders()` (the open
   * workspace folders). Test seams: `readDiff`, `readBase`, `input`, `starter`.
   */
  constructor({ context, life, data, folders, readDiff = gitdiff.readDiff, readBase = gitdiff.readBase, input = unavailableInput, starter = unavailableStarter }) {
    this.context = context;
    this.life = life;
    this.data = data;
    this.folders = folders;
    this.readDiff = readDiff;
    this.input = input;
    this.starter = starter;
    this.entries = new Map();
    this.counter = 0;
    this.picking = false;
    this.events = new vscode.EventEmitter();
    this.onDidEmit = this.events.event;
    this.content = new BaseContent({ life, trustOf: (cwd) => this.trustOf(cwd), readBase });
  }

  /** Register the panel serializer and the content provider of the changes view; the returned disposables go to `context.subscriptions`. */
  register() {
    return [
      vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, { deserializeWebviewPanel: (panel, state) => this.revive(panel, state) }),
      vscode.workspace.registerTextDocumentContentProvider(SCHEME, this.content),
      this.events,
    ];
  }

  trustOf(cwd) {
    return panelTrust.folderTrust(cwd, { workspaceTrusted: vscode.workspace.isTrusted !== false, folders: this.folders() });
  }

  // ---------- opening ----------

  /** Open the panel of session `session` (a listing or project row, or `{ sessionId, name, cwd }`); an open one is revealed. O(1). */
  async open(session) {
    if (!session || !ids.isSessionId(session.sessionId)) return undefined;
    const existing = this.entries.get(session.sessionId);
    if (existing) {
      existing.panel.reveal(undefined, false);
      this.refresh(existing, { force: true }).catch(NOOP);
      return existing;
    }
    const state = {
      v: panelProtocol.STATE_VERSION, sessionId: session.sessionId, title: panelProtocol.cleanTitle(model.labelOf(session), 'session'), bookmarksOpen: false,
    };
    if (ids.isAbsolutePath(session.cwd)) state.cwd = session.cwd;
    return this.attach(this.createPanel(state.title), state);
  }

  /** A new chat: always a new tab, whatever else is open. The background session behind it starts through the `starter` stub. */
  async openNew() {
    this.counter += 1;
    const draftId = `n${Date.now().toString(36)}${this.counter}`;
    const state = { v: panelProtocol.STATE_VERSION, draftId, title: panelCopy.copy('plc.tab.new'), bookmarksOpen: false };
    const entry = this.attach(this.createPanel(state.title), state);
    this.events.fire(panelProtocol.event(panelProtocol.EVENTS.newChatRequested, { draftId }));
    await this.starter.start(draftId).catch(NOOP);
    return entry;
  }

  /** The tab of a window reload: validate what the webview saved, then give the page back. An untrustworthy state closes the tab. */
  async revive(panel, saved) {
    const state = panelProtocol.parseState(saved);
    if (!state || this.entries.has(panelProtocol.keyOfState(state))) {
      panel.dispose();
      return;
    }
    panel.title = state.title;
    this.attach(panel, state);
  }

  /** A tab in the active editor group. Nothing is kept while it is hidden: the page is rebuilt from the host's state and `setState`. */
  createPanel(title) {
    return vscode.window.createWebviewPanel(VIEW_TYPE, title, { viewColumn: vscode.ViewColumn.Active }, { ...this.webviewOptions(), retainContextWhenHidden: false });
  }

  /** Scripts on, local files only from media/panel. A restored tab gets the same options through `webview.options`. */
  webviewOptions() {
    return { enableScripts: true, localResourceRoots: [vscode.Uri.file(path.join(this.context.extensionPath, ...MEDIA_DIR))] };
  }

  attach(panel, state) {
    const entry = new Entry(panelProtocol.keyOfState(state), panel, state);
    this.entries.set(entry.key, entry);
    panel.webview.options = this.webviewOptions();
    panel.webview.html = this.html(panel, state.title);
    entry.loop = new Loop(this.life, () => this.refresh(entry), () => (entry.panel.visible && !entry.disposed ? DIFF_POLL_MS : undefined));
    entry.listeners.push(
      panel.webview.onDidReceiveMessage((raw) => this.onMessage(entry, raw)),
      panel.onDidChangeViewState((e) => this.onViewState(entry, e.webviewPanel.visible)),
      panel.onDidDispose(() => this.drop(entry)),
    );
    this.updateLive(entry);
    return entry;
  }

  html(panel, title) {
    const media = (file) => panel.webview.asWebviewUri(vscode.Uri.file(path.join(this.context.extensionPath, ...MEDIA_DIR, file))).toString();
    return panelHtml.buildHtml({
      cspSource: panel.webview.cspSource, nonce: crypto.randomBytes(NONCE_BYTES).toString('hex'), scriptUri: media('panel.js'), styleUri: media('panel.css'), title,
    });
  }

  // ---------- messages ----------

  post(entry, message) {
    if (entry.disposed || !entry.ready) return;
    Promise.resolve(entry.panel.webview.postMessage(message)).catch(NOOP);
  }

  /** A message from the webview: validated, then acted on. A refused one is dropped (the webview is not trusted). */
  onMessage(entry, raw) {
    const parsed = panelProtocol.parseInbound(raw);
    if (entry.disposed || !parsed.ok) return;
    const { msg } = parsed;
    const actions = {
      ready: () => this.onReady(entry),
      'diff.open': () => this.onDiffClick(entry),
      'bookmarks.toggle': () => { entry.state = { ...entry.state, bookmarksOpen: msg.open }; },
      'history.open': () => this.showHistory(),
      'addDir.pick': () => this.pickFolder(entry),
      'chat.new': () => this.openNew(),
    };
    Promise.resolve().then(actions[msg.type]).catch((err) => notify.error(`The panel could not do that: ${err && err.message ? err.message : 'unknown error'}`));
  }

  onReady(entry) {
    entry.ready = true;
    this.post(entry, panelProtocol.message('init', { state: entry.state, diff: entry.view, canAddDir: entry.canAddDir }));
    entry.loop.trigger().catch(NOOP);
  }

  /** A panel that is hidden loses its page: it says `ready` again when it comes back. */
  onViewState(entry, visible) {
    if (!visible) {
      entry.ready = false;
      return;
    }
    entry.loop.trigger().catch(NOOP);
  }

  drop(entry) {
    this.detach(entry);
    this.entries.delete(entry.key);
  }

  // ---------- the diff pill ----------

  /**
   * Read the folder's diff and show it. Not read at all when the folder is not trusted (a repository's own files can name commands).
   * A read within MIN_DIFF_INTERVAL_MS of the last one reuses its result unless `force`; a failed read keeps the last figures.
   */
  async refresh(entry, { force = false } = {}) {
    const { cwd } = entry.state;
    if (entry.disposed || !cwd) return;
    entry.trust = this.trustOf(cwd);
    if (entry.trust !== panelTrust.TRUSTED) {
      entry.result = undefined;
      this.show(entry, diffstat.offView(entry.trust));
      return;
    }
    if (!force && entry.result && Date.now() - entry.at < MIN_DIFF_INTERVAL_MS) return;
    let result;
    try {
      result = await this.readDiff(cwd, { signal: this.life.signal, trustedRoots: this.folders() });
    } catch (err) {
      if (err && err.code === 'EUNSAFE') result = { repo: false };
      else return;
    }
    if (entry.disposed) return;
    entry.result = result;
    entry.at = Date.now();
    this.show(entry, result.repo ? diffstat.pillView(diffstat.summarize(result.entries), cwd) : null);
  }

  show(entry, view) {
    if (JSON.stringify(view) === JSON.stringify(entry.view)) return;
    entry.view = view;
    this.post(entry, panelProtocol.message('diff', { diff: view }));
  }

  /** A click on the pill: the multi-file changes view, or, where the count is off, the way to turn it on. */
  async onDiffClick(entry) {
    const { cwd } = entry.state;
    if (entry.trust === panelTrust.WINDOW_UNTRUSTED) {
      await vscode.commands.executeCommand('workbench.trust.manage');
      return;
    }
    if (!cwd || entry.trust !== panelTrust.TRUSTED) return;
    await this.refresh(entry, { force: true });
    const entries = entry.result && entry.result.repo ? entry.result.entries : [];
    if (entries.length) await openChanges({ cwd, entries, session: entry.state.title, content: this.content });
  }

  // ---------- the other header buttons ----------

  /** History: a quick pick of the known sessions, newest first; the choice opens in the panel. */
  async showHistory() {
    if (this.picking) return;
    this.picking = true;
    try {
      const entries = panelHistory.historyEntries([...this.data.projects, ...this.data.visible()]);
      if (!entries.length) {
        notify.info(panelCopy.copy('hist.empty'));
        return;
      }
      const items = entries.map((e) => ({ label: plainLabel(e.label), description: e.time, entry: e }));
      const chosen = await vscode.window.showQuickPick(items, { placeHolder: panelCopy.copy('hist.search') });
      if (chosen && !this.life.disposed) await this.open({ sessionId: chosen.entry.sessionId, name: chosen.entry.label, cwd: chosen.entry.cwd });
    } finally {
      this.picking = false;
    }
  }

  /** Add folder: the folder picker, then a typed event and the input stub. Only for a live session (the host checks, not the webview). */
  async pickFolder(entry) {
    const { sessionId, cwd } = entry.state;
    if (!entry.canAddDir || !sessionId) return;
    const picked = await vscode.window.showOpenDialog({
      canSelectFolders: true, canSelectFiles: false, canSelectMany: false, title: panelCopy.copy('addDir.pick.title'), openLabel: panelCopy.copy('addDir.pick.button'),
      defaultUri: ids.isAbsolutePath(cwd) ? vscode.Uri.file(cwd) : undefined,
    });
    const folder = picked && picked[0] && picked[0].fsPath;
    if (!ids.isAbsolutePath(folder) || entry.disposed) return;
    this.events.fire(panelProtocol.event(panelProtocol.EVENTS.addDirPicked, { sessionId, path: folder }));
    await this.input.addDir(sessionId, folder);
  }

  // ---------- keeping the panels current ----------

  /** The session row for `sessionId`: the live one if any, else the first. O(rows). */
  rowsOf(wanted) {
    const found = new Map();
    for (const row of [...this.data.visible(), ...this.data.projects]) {
      if (!wanted.has(row.sessionId)) continue;
      const seen = found.get(row.sessionId);
      if (!seen || (!(seen.pid || model.isRunningJob(seen)) && (row.pid || model.isRunningJob(row)))) found.set(row.sessionId, row);
    }
    return found;
  }

  /** Called when the views redraw: titles follow renames, and the add-folder button follows whether the session is live. O(rows + panels). */
  sync() {
    const wanted = new Set([...this.entries.values()].map((e) => e.state.sessionId).filter(Boolean));
    if (!wanted.size) return;
    const rows = this.rowsOf(wanted);
    for (const entry of this.entries.values()) {
      const row = rows.get(entry.state.sessionId);
      if (!row) continue;
      this.setTitle(entry, panelProtocol.cleanTitle(model.labelOf(row), entry.state.title));
      if (!entry.state.cwd && ids.isAbsolutePath(row.cwd)) {
        entry.state = { ...entry.state, cwd: row.cwd };
        entry.loop.trigger().catch(NOOP);
      }
      this.updateLive(entry, row);
    }
  }

  setTitle(entry, title) {
    if (title === entry.state.title) return;
    entry.state = { ...entry.state, title };
    entry.panel.title = title;
    this.post(entry, panelProtocol.message('title', { title }));
  }

  /** The add-folder button works for a session with a running process (FC-ADD-07). */
  updateLive(entry, row = entry.state.sessionId && this.rowsOf(new Set([entry.state.sessionId])).get(entry.state.sessionId)) {
    const live = Boolean(row && (row.pid || model.isRunningJob(row)));
    if (live === entry.canAddDir) return;
    entry.canAddDir = live;
    this.post(entry, panelProtocol.message('canAddDir', { value: live }));
  }

  /** Workspace trust changed: read every folder again. */
  refreshAll() {
    for (const entry of this.entries.values()) this.refresh(entry, { force: true }).catch(NOOP);
  }

  /** The number of open panels (for Copy Diagnostics and tests). */
  get size() {
    return this.entries.size;
  }

  // ---------- teardown ----------

  /** Stop the timers and listeners of a panel; the tab itself stays (see `dispose`). */
  detach(entry) {
    entry.disposed = true;
    if (entry.loop) entry.loop.stop();
    for (const listener of entry.listeners) listener.dispose();
    entry.listeners = [];
  }

  /**
   * Deactivation or a window reload: stop every timer and listener. The tabs are NOT disposed: VS Code keeps their saved state and
   * gives them back through the serializer after the reload, and disposing them here would close them.
   */
  dispose() {
    for (const entry of this.entries.values()) this.detach(entry);
    this.entries.clear();
  }
}

module.exports = { ChatPanels, VIEW_TYPE, DIFF_POLL_MS, MIN_DIFF_INTERVAL_MS, unavailableInput, unavailableStarter, plainLabel };
