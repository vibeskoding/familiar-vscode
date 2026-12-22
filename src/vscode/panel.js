'use strict';
// The Familiar chat panel container (epic E2): one webview tab per session in the editor area, with its header (title, diff pill,
// bookmarks, history, add folder, new chat). Opening a session again reveals its tab; a window reload restores the tabs through
// the webview panel serializer. The panel renders and never owns a session: what it sends goes through the two interfaces below,
// which are stubs until the epics that fill them (E4 input, E7 sessions); a header button whose backend is a stub stays disabled.
// The container only opens, reveals, restores and disposes tabs; what a message does is the Router's table, and when the diff is read
// is the DiffPoller's business.
const crypto = require('crypto');
const path = require('path');
const vscode = require('vscode');
const { diffstat, gitdiff, host, ids, model } = require('../core');
const panelCopy = require('../core/panel-copy');
const panelHistory = require('../core/panel-history');
const panelHtml = require('../core/panel-html');
const panelProtocol = require('../core/panel-protocol');
const panelTrust = require('../core/panel-trust');
const { BookmarkReader } = require('../core/bookmark-reader');
const { Bookmarks } = require('../core/bookmarks');
const { isTrusted } = require('./cli');
const { DiffPoller } = require('./diff-poller');
const { NOOP } = require('./lifecycle');
const notify = require('./notify');
const { BookmarkPicker } = require('./bookmark-picker');
const { BookmarkPanes } = require('./panel-bookmarks');
const { BaseContent, SCHEME, openChanges } = require('./panel-changes');
const { Router } = require('./panel-router');
const { Transcripts } = require('./panel-transcript');

const VIEW_TYPE = 'familiar.panel';
/** At most this many panel tabs at once, and a second New chat within NEW_CHAT_GAP_MS of the first is a double click. */
const MAX_PANELS = 30;
const NEW_CHAT_GAP_MS = 300;
const NONCE_BYTES = 18;
const MEDIA_DIR = ['media', 'panel'];
/** The page's bundled scripts and the diagram library (built by esbuild.js; not in the repository). */
const WEBVIEW_DIR = ['dist', 'webview'];
const LABEL_ESCAPE = /\$\(/g;

/** Stub of the input channel (E4): sending `/add-dir <path>` to the live session. `available` is false until E4 replaces the stub. */
const unavailableInput = Object.freeze({ available: false, addDir: async () => ({ status: 'unavailable' }) });
/** Stub of the session starter (E7): starting the background session of an empty new chat. */
const unavailableStarter = Object.freeze({ available: false, start: async () => ({ status: 'unavailable' }) });

/** `label` for a quick pick item: `$(name)` would draw an icon, so a title cannot ask for one. */
const plainLabel = (label) => label.replace(LABEL_ESCAPE, '\\$(');

/** True when `row` is a session with a running process (a terminal, a panel or a background job). */
const isLive = (row) => Boolean(row.pid || model.isRunningJob(row));

/** One open panel: its webview, what the host knows about the session, and what to dispose with it. */
class Entry {
  constructor(key, panel, state) {
    this.key = key;
    this.panel = panel;
    this.state = state;
    this.ready = false;
    this.disposed = false;
    this.view = null;
    this.result = undefined;
    this.trust = panelTrust.TRUSTED;
    this.live = false;
    this.controls = undefined;
    this.changesTitle = undefined;
    this.opening = false;
    this.tx = undefined;
    this.picking = false;
    this.poller = undefined;
    this.listeners = [];
  }
}

class ChatPanels {
  /**
   * `context` (extension context), `life` (Lifecycle), `data` (the views' data: sessions, projects, visible()), `folders()` (the open
   * workspace folders). Test seams: `readDiff`, `readBase`, `input`, `starter`, `configDir` (the folder of the session files).
   */
  constructor({ context, life, data, folders, readDiff = gitdiff.readDiff, readBase = gitdiff.readBase, input = unavailableInput, starter = unavailableStarter, configDir = host.configDir() }) {
    this.context = context;
    this.life = life;
    this.data = data;
    this.folders = folders;
    this.readDiff = readDiff;
    this.input = input;
    this.starter = starter;
    this.entries = new Map();
    this.counter = 0;
    this.lastNewChatAt = 0;
    this.picking = false;
    this.events = new vscode.EventEmitter();
    this.onDidEmit = this.events.event;
    this.content = new BaseContent({ life, trustOf: (cwd) => this.trustOf(cwd), folders, readBase });
    this.bookmarks = new Bookmarks(context.globalState);
    this.transcripts = new Transcripts({
      post: (entry, message) => this.post(entry, message),
      update: (entry, patch) => this.update(entry, patch),
      rowsOf: (entry) => (entry.state.sessionId ? this.rowsOf(new Set([entry.state.sessionId])).get(entry.state.sessionId) || [] : []),
      configDir,
      store: context.globalState,
      bookmarks: this.bookmarks,
      onInit: (entry) => this.bookmarkPanes.flushReveal(entry),
    });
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
    this.router = new Router()
      .on('ready', (entry) => this.onReady(entry))
      .on('diff.open', (entry) => this.onDiffClick(entry))
      .on('bookmarks.toggle', (entry, msg) => {
        this.update(entry, { bookmarksOpen: msg.open });
        this.bookmarkPanes.onPane(entry, msg.open);
      })
      .on('history.open', () => this.showHistory())
      .on('addDir.pick', (entry) => this.pickFolder(entry))
      .on('chat.new', () => this.onNewChat());
    // ---- E3 ----
    this.transcripts.attach(this.router);
    // ---- E7b ----
    this.bookmarkPanes.attach(this.router);
  }

  /** Register the panel serializer, the content provider of the changes view and the save listener; the returned disposables go to `context.subscriptions`. */
  register() {
    return [
      vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, { deserializeWebviewPanel: (panel, state) => this.revive(panel, state) }),
      vscode.workspace.registerTextDocumentContentProvider(SCHEME, this.content),
      vscode.workspace.onDidSaveTextDocument((doc) => this.onSave(doc)),
      this.events,
      // ---- E3 ----
      ...this.transcripts.register(),
    ];
  }

  trustOf(cwd) {
    return panelTrust.folderTrust(cwd, { workspaceTrusted: isTrusted(), folders: this.folders() });
  }

  /** `entry.state` with `patch` applied. */
  update(entry, patch) {
    entry.state = { ...entry.state, ...patch };
  }

  // ---------- opening ----------

  /** Open the panel of session `session` (a listing or project row, or `{ sessionId, name, cwd }`); an open one is revealed. O(rows). */
  async open(session) {
    if (!session || !ids.isSessionId(session.sessionId)) return undefined;
    const existing = this.entries.get(session.sessionId);
    if (existing) {
      existing.panel.reveal(undefined, false);
      existing.poller.trigger().catch(NOOP);
      return existing;
    }
    const known = this.rowsOf(new Set([session.sessionId])).get(session.sessionId) || [];
    const rows = [session, ...known];
    const state = {
      v: panelProtocol.STATE_VERSION, sessionId: session.sessionId, title: panelProtocol.cleanTitle(panelHistory.labelOf(rows), 'session'), bookmarksOpen: false,
    };
    const cwd = rows.map((r) => r.cwd).find((c) => ids.isAbsolutePath(c));
    if (cwd) state.cwd = cwd;
    return this.create(state);
  }

  /** A new chat: always a new tab, whatever else is open (up to MAX_PANELS). The background session behind it starts through the `starter` stub. */
  async openNew() {
    this.counter += 1;
    const draftId = `n${Date.now().toString(36)}${this.counter}`;
    const entry = this.create({ v: panelProtocol.STATE_VERSION, draftId, title: panelCopy.copy('plc.tab.new'), bookmarksOpen: false });
    if (!entry) return undefined;
    this.events.fire(panelProtocol.event(panelProtocol.EVENTS.newChatRequested, { draftId }));
    await this.starter.start(draftId).catch(NOOP);
    return entry;
  }

  /** The tab of a window reload: validate what the webview saved (an older version is migrated), then give the page back. A state that cannot be trusted closes the tab. */
  async revive(panel, saved) {
    const state = panelProtocol.parseState(saved);
    if (!state || this.entries.has(panelProtocol.keyOfState(state))) {
      panel.dispose();
      return;
    }
    try {
      panel.title = state.title;
      this.attach(panel, state);
    } catch (e) {
      panel.dispose();
      console.error('Familiar panel: a restored tab could not load:', e && e.message);
      notify.error(panelCopy.copy('err.load'));
    }
  }

  /** A new tab for `state`, or undefined (and one notice) when the limit is reached or the page cannot be built. */
  create(state) {
    if (this.entries.size >= MAX_PANELS) {
      notify.warn(panelCopy.copy('plc.limit'));
      return undefined;
    }
    let panel;
    try {
      panel = vscode.window.createWebviewPanel(VIEW_TYPE, state.title, { viewColumn: vscode.ViewColumn.Active }, { ...this.webviewOptions(), retainContextWhenHidden: false });
      return this.attach(panel, state);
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

  /** Give `panel` its page and register it. The page is built first: when that throws, nothing is registered and the caller closes the tab. */
  attach(panel, state) {
    const html = this.html(panel, state.title);
    const entry = new Entry(panelProtocol.keyOfState(state), panel, state);
    panel.webview.options = this.webviewOptions();
    panel.webview.html = html;
    entry.poller = new DiffPoller({
      life: this.life,
      read: (signal) => this.read(entry, signal),
      apply: (result) => this.apply(entry, result),
      visible: () => !entry.disposed && entry.panel.visible,
    });
    entry.listeners.push(
      panel.webview.onDidReceiveMessage((raw) => this.onMessage(entry, raw)),
      panel.onDidChangeViewState((e) => this.onViewState(entry, e.webviewPanel.visible)),
      panel.onDidDispose(() => this.drop(entry)),
    );
    this.entries.set(entry.key, entry);
    this.updateLive(entry, state.sessionId ? this.rowsOf(new Set([state.sessionId])).get(state.sessionId) || [] : []);
    return entry;
  }

  html(panel, title) {
    const uri = (dir, file) => panel.webview.asWebviewUri(vscode.Uri.file(path.join(this.context.extensionPath, ...dir, file))).toString();
    return panelHtml.buildHtml({
      cspSource: panel.webview.cspSource, nonce: crypto.randomBytes(NONCE_BYTES).toString('hex'), scriptUri: uri(MEDIA_DIR, 'panel.js'), styleUri: uri(MEDIA_DIR, 'panel.css'), title,
      // ---- E3 ----
      csp: { 'img-src': ['data:'] },
      transcript: { scriptUri: uri(WEBVIEW_DIR, 'transcript.js'), styleUri: uri(MEDIA_DIR, 'transcript.css'), assetBase: uri(WEBVIEW_DIR, '') },
    });
  }

  // ---------- messages ----------

  post(entry, message) {
    if (entry.disposed || !entry.ready) return;
    Promise.resolve(entry.panel.webview.postMessage(message)).catch(NOOP);
  }

  /** A message from the webview: the Router validates it and runs its handler. A refused one is dropped; a failing handler shows one fixed notice. */
  onMessage(entry, raw) {
    if (entry.disposed) return;
    this.router.dispatch(entry, raw).catch(() => notify.error(panelCopy.copy('err.action')));
  }

  onReady(entry) {
    entry.ready = true;
    this.post(entry, panelProtocol.message('init', { state: entry.state, diff: entry.view, controls: this.controlsOf(entry) }));
    if (entry.state.cwd) entry.poller.trigger().catch(NOOP);
    // ---- E3 ----
    this.transcripts.onReady(entry).catch(NOOP);
  }

  /** A hidden tab loses its page (it says `ready` again when it comes back) and stops its poll at once. */
  onViewState(entry, visible) {
    if (!visible) {
      entry.ready = false;
      entry.poller.pause();
      this.transcripts.onVisible(entry, false);
      return;
    }
    if (entry.state.cwd) entry.poller.trigger().catch(NOOP);
  }

  drop(entry) {
    this.detach(entry);
    this.entries.delete(entry.key);
  }

  // ---------- the diff pill ----------

  /**
   * One read for the poller: not at all when the folder is not trusted (a repository's own files can name commands), and not when git's
   * repository lies outside the trusted folders. Resolves what `apply` shows; a failure rejects, and the poller keeps the last figures.
   */
  async read(entry, signal) {
    const { cwd } = entry.state;
    entry.trust = this.trustOf(cwd);
    if (entry.trust !== panelTrust.TRUSTED) return { off: entry.trust };
    try {
      return await this.readDiff(cwd, { signal, trustedRoots: this.folders() });
    } catch (err) {
      if (err && err.code === 'EUNSAFE') return { repo: false };
      if (err && err.code === 'EOUTSIDE') {
        entry.trust = panelTrust.OUTSIDE;
        return { off: panelTrust.OUTSIDE };
      }
      throw err;
    }
  }

  apply(entry, result) {
    entry.result = result;
    const cwd = entry.state.cwd;
    if (result.off) this.show(entry, diffstat.offView(result.off));
    else this.show(entry, result.repo ? diffstat.pillView(diffstat.summarize(result.entries), cwd) : null);
  }

  show(entry, view) {
    if (JSON.stringify(view) === JSON.stringify(entry.view)) return;
    entry.view = view;
    this.post(entry, panelProtocol.message('diff', { diff: view }));
  }

  /**
   * A click on the pill: the multi-file changes view (one tab per session: an open one is closed and opened again with the current
   * files), or, where the count is off, the way to turn it on. A click while one is being opened is ignored, and the read behind it
   * is the poller's: a result newer than 2 s is reused.
   */
  async onDiffClick(entry) {
    const { cwd } = entry.state;
    if (entry.opening) return;
    entry.opening = true;
    try {
      if (entry.trust === panelTrust.WINDOW_UNTRUSTED) {
        await vscode.commands.executeCommand('workbench.trust.manage');
        return;
      }
      if (!cwd || entry.trust !== panelTrust.TRUSTED) return;
      await entry.poller.trigger();
      const { result } = entry;
      if (!result || !result.repo || !result.entries.length || entry.disposed) return;
      entry.changesTitle = await openChanges({
        cwd, dirs: result.dirs, entries: result.entries, session: entry.state.title, content: this.content, previousTitle: entry.changesTitle,
      }) || entry.changesTitle;
    } finally {
      entry.opening = false;
    }
  }

  /** A file was saved: a panel whose folder holds it reads again soon. */
  onSave(doc) {
    const file = doc && doc.uri && doc.uri.scheme === 'file' ? doc.uri.fsPath : undefined;
    if (!file) return;
    for (const entry of this.entries.values()) {
      if (entry.state.cwd && entry.panel.visible && ids.isInside(file, entry.state.cwd)) entry.poller.touch();
    }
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

  /** Add folder: the folder picker, then a typed event and the input channel. Only while the button is enabled (the host checks, not the page). */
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
      await this.input.addDir(sessionId, folder);
    } finally {
      entry.picking = false;
    }
  }

  /** New chat from the page: only while its backend exists, and not twice for one double click. */
  async onNewChat() {
    const now = Date.now();
    if (!this.starter.available || now - this.lastNewChatAt < NEW_CHAT_GAP_MS) return;
    this.lastNewChatAt = now;
    await this.openNew();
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

  /** The states of the two buttons whose backend is a later epic: `soon` while it is a stub, `noLive` for Add folder without a live chat. */
  controlsOf(entry) {
    return {
      addDir: !this.input.available ? 'soon' : entry.live ? 'enabled' : 'noLive',
      newChat: this.starter.available ? 'enabled' : 'soon',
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
    this.syncControls(entry);
    this.transcripts.syncWorking(entry);
  }

  /** Called when the views redraw: titles follow renames (one label rule for the tab, the History list and a rename), the folder follows the rows, and the buttons follow whether a process runs. O(rows + panels). */
  sync() {
    const wanted = new Set([...this.entries.values()].map((e) => e.state.sessionId).filter(Boolean));
    const rowsById = this.rowsOf(wanted);
    for (const entry of this.entries.values()) {
      const rows = rowsById.get(entry.state.sessionId);
      if (!rows) continue;
      this.setTitle(entry, panelProtocol.cleanTitle(panelHistory.labelOf(rows), entry.state.title));
      const cwd = rows.map((r) => r.cwd).find((c) => ids.isAbsolutePath(c));
      if (!entry.state.cwd && cwd) {
        this.update(entry, { cwd });
        entry.poller.trigger().catch(NOOP);
      }
      this.updateLive(entry, rows);
    }
  }

  setTitle(entry, title) {
    if (title === entry.state.title) return;
    this.update(entry, { title });
    entry.panel.title = title;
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

  /** The number of open panels (for Copy Diagnostics and tests). */
  get size() {
    return this.entries.size;
  }

  // ---------- teardown ----------

  /** Stop the poller (a read in progress is aborted) and the listeners of a panel; the tab itself stays (see `dispose`). */
  detach(entry) {
    entry.disposed = true;
    entry.poller.dispose();
    this.transcripts.drop(entry);
    for (const listener of entry.listeners) listener.dispose();
    entry.listeners = [];
  }

  /**
   * Deactivation or a window reload: stop every timer, read and listener. The tabs are NOT disposed: VS Code keeps their saved state
   * and gives them back through the serializer after the reload, and disposing them here would close them.
   */
  dispose() {
    this.bookmarkPanes.dispose();
    for (const entry of this.entries.values()) this.detach(entry);
    this.entries.clear();
  }
}

module.exports = { ChatPanels, VIEW_TYPE, MAX_PANELS, unavailableInput, unavailableStarter, plainLabel };
