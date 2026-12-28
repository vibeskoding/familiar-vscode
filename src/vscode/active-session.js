'use strict';
// The session the user is in, highlighted on every row it has in the sidebar (Projects, Background, Archived, Search).
// The mark is a file decoration: every row of a session carries one URI, so VS Code itself redraws the rows of the two sessions that
// changed. No tree is rebuilt (a rebuild loses a click, see render-signature.js), nothing is selected, revealed or scrolled, and a row
// drawn later (a folder expanded, a re-sort) gets the mark when it is drawn.
const vscode = require('vscode');
const { model } = require('../core');
const { isChatTab } = require('./editor');

const SCHEME = 'familiar-session';
/** The theme's own colour for a highlighted list label: readable on the sidebar of light, dark and high contrast themes, and none of the status colours. */
const COLOR = 'list.highlightForeground';
/** Points at the row, so that the mark is not colour alone (WCAG 1.4.1). */
const BADGE = '\u25C2';

/** The URI every row of session `sessionId` carries (`TreeItem.resourceUri`); undefined for a row without a session id. O(1). */
const uriOf = (sessionId) => (sessionId ? vscode.Uri.from({ scheme: SCHEME, path: `/${sessionId}` }) : undefined);

/** The session id in the URI of a row; undefined for any other URI. O(1). */
const sessionIdOf = (uri) => (uri.scheme === SCHEME ? uri.path.slice(1) : undefined);

/** The one session id of `rows`, or undefined when they name none or several. O(rows). */
function onlySession(rows) {
  const found = new Set(rows.map((s) => s.sessionId).filter(Boolean));
  return found.size === 1 ? [...found][0] : undefined;
}

class ActiveSession {
  /** `panels` (ChatPanels), `terminals` (Familiar's own, by key) and `data` (the views' data, for its session rows). */
  constructor({ panels, terminals, data }) {
    this.panels = panels;
    this.terminals = terminals;
    this.data = data;
    this.current = undefined;
    /** Process id of each terminal that was active once: `Terminal.processId` is a promise, and it never changes. */
    this.pids = new WeakMap();
    this.emitter = new vscode.EventEmitter();
    this.onDidChangeFileDecorations = this.emitter.event;
    this.decoration = new vscode.FileDecoration(BADGE, undefined, new vscode.ThemeColor(COLOR));
  }

  /** Register the decorations and follow the active tab; the returned disposables go to `context.subscriptions`. */
  register() {
    const update = () => this.update();
    const { window } = vscode;
    this.update();
    return [
      window.registerFileDecorationProvider(this),
      // Another tab of the group, another group, another terminal, another state of a Familiar tab, a tab that went on as another session.
      window.tabGroups.onDidChangeTabs(update),
      window.tabGroups.onDidChangeTabGroups(update),
      window.onDidChangeActiveTerminal(update),
      this.panels.onDidChangeActive(update),
      this.panels.onDidEmit(update),
      this.emitter,
    ];
  }

  /** VS Code asks for every URI it draws, those of the Explorer included. O(1). */
  provideFileDecoration(uri) {
    return this.current && sessionIdOf(uri) === this.current ? this.decoration : undefined;
  }

  /** Read the active session again and redraw the rows of the old and the new one, only when it changed. O(open panels + sessions). */
  update() {
    const next = this.read();
    if (next === this.current) return;
    const changed = [this.current, next].filter(Boolean).map(uriOf);
    this.current = next;
    this.emitter.fire(changed);
  }

  /**
   * The session of the active editor tab: a Familiar chat, a Claude Code chat or a terminal. Any other editor has none, so the mark
   * goes; the sidebar and the panel area are no editors, so a click there keeps it.
   */
  read() {
    const own = this.panels.activeSession();
    if (own) return own;
    const group = vscode.window.tabGroups.activeTabGroup;
    const tab = group && group.activeTab;
    if (!tab) return undefined;
    // A Claude Code tab is known by its title only: two chats of one title name none.
    if (isChatTab(tab)) return onlySession(this.data.sessions.filter((s) => s.inPanel && s.name === tab.label));
    return tab.input instanceof vscode.TabInputTerminal ? this.inTerminal(this.terminalOf(tab)) : undefined;
  }

  /**
   * The terminal in editor tab `tab`. The API does not link the two, and the active terminal can be one of the panel area, so it is known by
   * its title, which both show; two terminals of one title name none. O(open terminals).
   */
  terminalOf(tab) {
    const named = vscode.window.terminals.filter((t) => t.name === tab.label);
    return named.length === 1 ? named[0] : undefined;
  }

  /** The session that runs in `terminal`: by the process the listing names (it follows a `/clear`), else by what Familiar started there. O(sessions). */
  inTerminal(terminal) {
    if (!terminal) return undefined;
    const pid = this.pidOf(terminal);
    const listed = pid && onlySession(this.data.sessions.filter((s) => model.hasPid(s) && (s.pid === pid || s.ppid === pid)));
    if (listed) return listed;
    const { jobId, sessionId } = this.terminals.targetOf(terminal);
    return sessionId || (jobId ? onlySession(this.data.sessions.filter((s) => s.id === jobId)) : undefined);
  }

  /** The process id of `terminal` when it is known; the first call asks for it and reads the active session again once it came. */
  pidOf(terminal) {
    if (!this.pids.has(terminal)) {
      this.pids.set(terminal, undefined);
      Promise.resolve(terminal.processId).then((pid) => {
        this.pids.set(terminal, pid);
        this.update();
      }, () => undefined);
    }
    return this.pids.get(terminal);
  }
}

module.exports = { ActiveSession, uriOf, sessionIdOf, SCHEME };
