'use strict';
// A small stand-in for the `vscode` module, enough to load and drive src/vscode/extension.js without an editor.
// `installFake(options)` hooks Module._load for the request 'vscode' and returns the fake plus an `uninstall()`.
const fs = require('fs');
const Module = require('module');
const path = require('path');

const REPO = path.resolve(__dirname, '..', '..');
const MANIFEST = require(path.join(REPO, 'package.json'));

class FakeEmitter {
  constructor() {
    this.listeners = new Set();
    this.disposed = false;
    this.event = (fn) => {
      this.listeners.add(fn);
      return { dispose: () => this.listeners.delete(fn) };
    };
  }

  fire(value) {
    for (const fn of [...this.listeners]) fn(value);
  }

  dispose() {
    this.disposed = true;
    this.listeners.clear();
  }
}

/** The part of vscode.MarkdownString the extension uses; appendText escapes Markdown tokens as the real one does. */
class FakeMarkdownString {
  constructor(value = '') {
    this.value = value;
    this.isTrusted = undefined;
    this.supportHtml = undefined;
  }

  appendText(text) {
    this.value += String(text).replace(/[\\`*_{}[\]()#+\-.!]/g, '\\$&').replace(/[ \t]+/g, (m) => '&nbsp;'.repeat(m.length)).replace(/>/g, '\\>').replace(/\n/g, '\\\n');
    return this;
  }

  appendMarkdown(text) {
    this.value += text;
    return this;
  }

  appendCodeblock(code, language = '') {
    this.value += `\n\`\`\`${language}\n${code}\n\`\`\`\n`;
    return this;
  }
}

/** vscode.DataTransferItem: a value that reads back as a string. */
class FakeDataTransferItem {
  constructor(value) {
    this.value = value;
  }

  async asString() {
    return String(this.value);
  }
}

class FakeTabInputWebview {
  constructor(viewType) {
    this.viewType = viewType;
  }
}

/**
 * A webview panel: what the extension sets (title, html, options) and receives is recorded; `send(message)` plays a message from the
 * page, `hide()` and `show()` play the tab leaving and coming back (its page is gone while hidden, so it says ready again).
 */
class FakeWebviewPanel {
  constructor(viewType, title, showOptions, options, cspSource) {
    this.viewType = viewType;
    this.title = title;
    this.showOptions = showOptions;
    this.creationOptions = options;
    this.visible = true;
    this.active = true;
    this.disposed = false;
    this.revealed = [];
    const disposeEmitter = new FakeEmitter();
    const viewStateEmitter = new FakeEmitter();
    const messageEmitter = new FakeEmitter();
    this.viewStateEmitter = viewStateEmitter;
    this.onDidDispose = disposeEmitter.event;
    this.onDidChangeViewState = viewStateEmitter.event;
    this.disposeEmitter = disposeEmitter;
    const panel = this;
    this.webview = {
      options, html: '', cspSource: cspSource || 'https://*.vscode-cdn.net', posted: [], messageEmitter,
      onDidReceiveMessage: messageEmitter.event,
      asWebviewUri: (uri) => FakeUri.parse(`https://fake.vscode-cdn.net${uri.path}`),
      postMessage: async (message) => {
        if (panel.disposed || !panel.visible) return false;
        panel.webview.posted.push(message);
        return true;
      },
    };
  }

  reveal(column, preserveFocus) {
    this.revealed.push([column, preserveFocus]);
    this.show();
  }

  /** A message from the page. */
  send(message) {
    this.webview.messageEmitter.fire(message);
  }

  hide() {
    this.visible = false;
    this.viewStateEmitter.fire({ webviewPanel: this });
  }

  show() {
    this.visible = true;
    this.viewStateEmitter.fire({ webviewPanel: this });
  }

  /** The messages the page received, of one type (or all). */
  got(type) {
    return type ? this.webview.posted.filter((m) => m.type === type) : this.webview.posted;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.disposeEmitter.fire();
  }
}

class FakeTabInputTerminal {}

class FakeUri {
  constructor(scheme, uriPath, text, fsPath = '') {
    this.scheme = scheme;
    this.path = uriPath;
    this.text = text;
    this.local = fsPath;
    this.query = '';
  }

  get fsPath() {
    return this.local;
  }

  with(change) {
    if (change.scheme === undefined && change.query === undefined) return new FakeUri(this.scheme, change.path === undefined ? this.path : change.path, this.text);
    const next = new FakeUri(change.scheme === undefined ? this.scheme : change.scheme, change.path === undefined ? this.path : change.path, undefined, this.local);
    next.query = change.query === undefined ? this.query : change.query;
    return next;
  }

  toString() {
    return this.text || `${this.scheme}://${this.path}${this.query ? `?${this.query}` : ''}`;
  }

  static file(p) {
    return new FakeUri('file', p.replace(/\\/g, '/').replace(/^([A-Za-z]:)/, '/$1'), undefined, p);
  }

  static from({ scheme, path: uriPath }) {
    return new FakeUri(scheme, uriPath);
  }

  static parse(text) {
    const m = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(text);
    return new FakeUri(m ? m[1] : 'file', m ? m[2] : text, text);
  }
}

/** Defaults of every contributed setting, read from the manifest, as VS Code would serve them. */
const settingDefaults = () => Object.fromEntries(Object.entries(MANIFEST.contributes.configuration.properties)
  .map(([key, def]) => [key, def.default]));

function makeConfiguration(state) {
  const defaults = settingDefaults();
  return (section) => ({
    get: (key) => {
      state.reads.push(`${section}.${key}`);
      const full = `${section}.${key}`;
      // VS Code's precedence: workspace over user over default.
      if (full in state.workspaceSettings) return state.workspaceSettings[full];
      return full in state.userSettings ? state.userSettings[full] : defaults[full];
    },
    inspect: (key) => {
      const full = `${section}.${key}`;
      return { key: full, defaultValue: defaults[full], globalValue: state.userSettings[full], workspaceValue: state.workspaceSettings[full] };
    },
    update: async (key, value) => { state.userSettings[`${section}.${key}`] = value; },
  });
}

/** Records messages (and the detail of a modal one) and answers their buttons from `state.answers` (button label to press, once per message). */
function makeMessenger(state, level) {
  return (message, ...rest) => {
    const items = rest.filter((r) => typeof r === 'string');
    const options = rest.find((r) => r && typeof r === 'object');
    state.messages.push({ level, message, items, detail: options && options.detail, modal: Boolean(options && options.modal) });
    const answer = state.answers.find((a) => items.includes(a));
    if (answer) state.answers.splice(state.answers.indexOf(answer), 1);
    return Promise.resolve(answer);
  };
}

function makeInputBox() {
  const emitters = { change: new FakeEmitter(), accept: new FakeEmitter(), hide: new FakeEmitter() };
  return {
    emitters,
    disposed: false,
    onDidChangeValue: emitters.change.event,
    onDidAccept: emitters.accept.event,
    onDidHide: emitters.hide.event,
    show() { this.shown = true; },
    hide() { emitters.hide.fire(); },
    dispose() { this.disposed = true; },
  };
}

function makeWindow(state) {
  return {
    createTreeView: (id, options) => {
      const visibility = new FakeEmitter();
      const [expand, collapse, selected] = [new FakeEmitter(), new FakeEmitter(), new FakeEmitter()];
      const view = {
        id, options, visible: false, onDidChangeVisibility: visibility.event, visibility, dispose() { this.disposed = true; },
        onDidExpandElement: expand.event, onDidCollapseElement: collapse.event, onDidChangeSelection: selected.event, expand, collapse, selection: [], revealed: [],
        /** The selection changes, by the user or the tree. */
        select(...rows) { this.selection = rows; selected.fire({ selection: rows }); },
        async reveal(row, options_) {
          if (typeof options.treeDataProvider.getParent !== 'function') throw new Error('reveal needs getParent');
          this.revealed.push({ row, options: options_ });
          this.select(row);
        },
      };
      state.views[id] = view;
      return view;
    },
    showErrorMessage: makeMessenger(state, 'error'),
    showWarningMessage: makeMessenger(state, 'warning'),
    showInformationMessage: makeMessenger(state, 'info'),
    setStatusBarMessage: (text) => { state.status.push(text); return { dispose() {} }; },
    // Records each progress notification: its options and every report; `open` is true while its task runs.
    withProgress: async (options, task) => {
      const entry = { options, reports: [], open: true };
      state.progress.push(entry);
      try {
        return await task({ report: (value) => entry.reports.push(value) }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) });
      } finally {
        entry.open = false;
      }
    },
    showQuickPick: async (items, options) => {
      state.quickPicks.push({ items, options });
      return state.quickPick ? state.quickPick(items, options) : undefined;
    },
    // A quick pick the code controls (createQuickPick): `accept.fire()` plays Enter on `selectedItems`, `button.fire({ item })` an end button.
    createQuickPick: () => {
      const accept = new FakeEmitter();
      const hidden = new FakeEmitter();
      const button = new FakeEmitter();
      const pick = {
        items: [], selectedItems: [], shown: false, disposed: false, accept, button,
        onDidAccept: accept.event, onDidHide: hidden.event, onDidTriggerItemButton: button.event,
        show() { this.shown = true; },
        hide() { this.shown = false; hidden.fire(); },
        dispose() { this.disposed = true; },
      };
      state.pickers.push(pick);
      return pick;
    },
    createWebviewPanel: (viewType, title, showOptions, options) => {
      const panel = new FakeWebviewPanel(viewType, title, showOptions, options, state.cspSource);
      state.panels.push(panel);
      return panel;
    },
    registerCustomEditorProvider: (viewType, provider) => {
      state.customEditors.set(viewType, provider);
      return { dispose: () => state.customEditors.delete(viewType) };
    },
    registerFileDecorationProvider: (provider) => {
      state.decorations.push(provider);
      return { dispose() {} };
    },
    registerWebviewPanelSerializer: (viewType, serializer) => {
      state.serializers.set(viewType, serializer);
      return { dispose: () => state.serializers.delete(viewType) };
    },
    showInputBox: async () => state.input,
    showOpenDialog: async (options) => (state.openDialog ? state.openDialog(options) : undefined),
    showSaveDialog: async (options) => (state.saveDialog ? state.saveDialog(options) : undefined),
    createInputBox: () => { const box = makeInputBox(); state.inputBoxes.push(box); return box; },
    get terminals() { return state.terminals; },
    createTerminal: (options) => {
      const terminal = { options, name: options.name, processId: Promise.resolve(1), show() {}, dispose() {} };
      state.terminals.push(terminal);
      return terminal;
    },
    onDidCloseTerminal: new FakeEmitter().event,
    activeTerminal: undefined,
    onDidChangeActiveTerminal: state.activeTerminalChanged.event,
    onDidChangeWindowState: state.windowState.event,
    onDidChangeActiveColorTheme: state.colorTheme.event,
    tabGroups: { all: state.tabGroups, activeTabGroup: { activeTab: undefined }, onDidChangeTabs: state.tabsChanged.event, onDidChangeTabGroups: state.tabGroupsChanged.event, close: async (tab) => { state.closedTabs.push(tab.label); return true; } },
  };
}

function makeWorkspace(state, configuration) {
  return {
    getConfiguration: configuration,
    get workspaceFolders() { return state.folders.map((f) => ({ uri: FakeUri.file(f), name: path.basename(f) })); },
    get isTrusted() { return state.trusted; },
    onDidChangeConfiguration: state.configChanged.event,
    onDidChangeWorkspaceFolders: new FakeEmitter().event,
    onDidGrantWorkspaceTrust: state.trustGranted.event,
    onDidSaveTextDocument: state.saved.event,
    // A local file is written for real; what goes to any other file system is kept in `state.written`, as its text by address.
    fs: { writeFile: async (uri, content) => (uri.scheme === 'file' ? fs.promises.writeFile(uri.fsPath, content) : void state.written.set(uri.toString(), Buffer.from(content).toString('utf8'))) },
    createFileSystemWatcher: (pattern) => {
      const watcher = { pattern, changed: new FakeEmitter(), created: new FakeEmitter(), deleted: new FakeEmitter(), disposed: false };
      watcher.onDidChange = watcher.changed.event;
      watcher.onDidCreate = watcher.created.event;
      watcher.onDidDelete = watcher.deleted.event;
      watcher.dispose = () => { watcher.disposed = true; };
      state.watchers.push(watcher);
      return watcher;
    },
    onDidCloseTextDocument: state.closedDocs.event,
    registerTextDocumentContentProvider: (scheme, provider) => {
      state.contentProviders.set(scheme, provider);
      return { dispose: () => state.contentProviders.delete(scheme) };
    },
  };
}

/** The fake module and its recordings: `options` = { trusted, folders, settings (user scope), workspaceSettings, answers (buttons to press), claudeInstalled, quickPick }. */
/**
 * The two feature switches of epic E8 (Attach to Terminal, the hand-off to the Claude Code panel) are off in the manifest. The suites
 * written before E8 test those retained features, so the fake turns them on unless a test passes `manifestDefaults: true` (the real
 * defaults) or sets them itself in `settings`.
 */
const SWITCHES_ON = Object.freeze({ 'familiar.attachInTerminal.enabled': true, 'familiar.officialPanel.enabled': true });

function createFake(options = {}) {
  const state = {
    trusted: options.trusted !== false,
    folders: options.folders || [],
    userSettings: { ...(options.manifestDefaults ? {} : SWITCHES_ON), ...(options.settings || {}) },
    workspaceSettings: { ...(options.workspaceSettings || {}) },
    answers: [...(options.answers || [])],
    quickPick: options.quickPick,
    openDialog: options.openDialog,
    saveDialog: options.saveDialog,
    claudeInstalled: Boolean(options.claudeInstalled),
    input: options.input,
    trustGranted: new FakeEmitter(),
    configChanged: new FakeEmitter(),
    colorTheme: new FakeEmitter(), windowState: new FakeEmitter(),
    tabsChanged: new FakeEmitter(), tabGroupsChanged: new FakeEmitter(), activeTerminalChanged: new FakeEmitter(),
    customEditors: new Map(),
    saved: new FakeEmitter(),
    closedDocs: new FakeEmitter(),
    cspSource: options.cspSource,
    tabGroups: options.tabGroups || [],
    closedTabs: [],
    clipboard: [],
    written: new Map(),
    watchers: [],
    panels: [], serializers: new Map(), decorations: [], contentProviders: new Map(), quickPicks: [], pickers: [],
    reads: [], messages: [], progress: [], status: [], views: {}, inputBoxes: [], terminals: [], opened: [], executed: [], registered: new Map(),
  };
  const configuration = makeConfiguration(state);
  const commands = {
    registerCommand: (id, fn) => {
      state.registered.set(id, fn);
      return { dispose: () => state.registered.delete(id) };
    },
    executeCommand: async (id, ...args) => {
      state.executed.push([id, ...args]);
      return state.registered.has(id) ? state.registered.get(id)(...args) : undefined;
    },
  };
  const vscode = {
    version: '1.99.0',
    Uri: FakeUri,
    RelativePattern: class { constructor(base, pattern) { this.base = base; this.pattern = pattern; } },
    EventEmitter: FakeEmitter,
    MarkdownString: FakeMarkdownString,
    DataTransferItem: FakeDataTransferItem,
    TreeItem: class { constructor(label, collapsibleState) { this.label = label; this.collapsibleState = collapsibleState; } },
    Range: class { constructor(line, character, endLine, endCharacter) { this.start = { line, character }; this.end = { line: endLine, character: endCharacter }; } },
    ViewColumn: { Active: -1, Beside: -2, One: 1, Two: 2 },
    ThemeIcon: class { constructor(id, color) { this.id = id; this.color = color; } },
    ThemeColor: class { constructor(id) { this.id = id; } },
    FileDecoration: class { constructor(badge, tooltip, color) { this.badge = badge; this.tooltip = tooltip; this.color = color; } },
    TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
    ExtensionMode: { Production: 1, Development: 2, Test: 3 },
    TabInputWebview: FakeTabInputWebview,
    TabInputTerminal: FakeTabInputTerminal,
    TerminalLocation: { Panel: 1, Editor: 2 },
    ConfigurationTarget: { Global: 1 },
    ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 },
    window: makeWindow(state),
    workspace: makeWorkspace(state, configuration),
    commands,
    extensions: { getExtension: () => (state.claudeInstalled ? { id: 'anthropic.claude-code' } : undefined) },
    env: {
      uriScheme: 'vscode',
      openExternal: async (uri) => { state.opened.push(String(uri)); return true; },
      appName: 'Visual Studio Code',
      remoteName: options.remoteName,
      clipboard: { writeText: async (text) => { state.clipboard.push(text); } },
    },
  };
  /** Give the serializer of `viewType` a new panel with the page's saved `webviewState`, as VS Code does after a reload; resolves the panel. */
  const restorePanel = async (viewType, webviewState) => {
    const panel = new FakeWebviewPanel(viewType, 'restored', { viewColumn: 1 }, {}, state.cspSource);
    state.panels.push(panel);
    await state.serializers.get(viewType).deserializeWebviewPanel(panel, webviewState);
    return panel;
  };
  return { vscode, state, restorePanel };
}

/** Make `require('vscode')` return `fake.vscode` until `uninstall()`; forget src/vscode modules so they bind to it. */
function installFake(fake) {
  const original = Module._load;
  Module._load = function load(request, ...rest) {
    return request === 'vscode' ? fake.vscode : original.call(this, request, ...rest);
  };
  const forget = () => {
    for (const key of Object.keys(require.cache)) if (key.startsWith(path.join(REPO, 'src', 'vscode') + path.sep)) delete require.cache[key];
  };
  forget();
  return { uninstall: () => { Module._load = original; forget(); } };
}

/** A context like the one VS Code passes to `activate`. */
function createContext(storageDir, seed = {}) {
  const memento = (initial = {}) => {
    const map = new Map(Object.entries(initial));
    return { get: (k) => map.get(k), keys: () => [...map.keys()], update: async (k, v) => { if (v === undefined) map.delete(k); else map.set(k, v); } };
  };
  return {
    subscriptions: [],
    globalState: memento(seed),
    workspaceState: memento(),
    globalStorageUri: FakeUri.file(storageDir),
    extensionPath: REPO,
    extension: { id: 'vibeskoding.familiar', packageJSON: MANIFEST },
  };
}

module.exports = { SWITCHES_ON, createFake, installFake, createContext, FakeEmitter, FakeTabInputTerminal, FakeTabInputWebview, FakeWebviewPanel, REPO, MANIFEST };
