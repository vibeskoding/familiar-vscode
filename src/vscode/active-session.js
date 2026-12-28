'use strict';
// The session the user is in: the one of the active editor tab. active-session-mark.js selects its rows in the sidebar.
const vscode = require('vscode');
const { model } = require('../core');
const { isChatTab } = require('./editor');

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
    /** Fires when `current` changed, also to none. */
    this.onDidChange = this.emitter.event;
  }

  /** Follow the active tab; the returned disposables go to `context.subscriptions`. */
  register() {
    const update = () => this.update();
    const { window } = vscode;
    this.update();
    return [
      // Another tab of the group, another group, another terminal, another state of a Familiar tab, a tab that went on as another session.
      window.tabGroups.onDidChangeTabs(update),
      window.tabGroups.onDidChangeTabGroups(update),
      window.onDidChangeActiveTerminal(update),
      this.panels.onDidChangeActive(update),
      this.panels.onDidEmit(update),
      this.emitter,
    ];
  }

  /** Read the active session again and tell when it changed. O(open panels + sessions). */
  update() {
    const next = this.read();
    if (next === this.current) return;
    this.current = next;
    this.emitter.fire();
  }

  /**
   * The session of the active editor tab: a Familiar chat, a Claude Code chat or a terminal. Any other editor has none;
   * the sidebar and the panel area are no editors, so a click there keeps it.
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

module.exports = { ActiveSession };
