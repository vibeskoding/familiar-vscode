'use strict';
// Fork of the session menu: a copy of the tab's conversation as a new session, opened in a tab of its own. The CLI call and what was checked of
// it are in core/fork-session.js. The original is only read: it may run here, in a terminal or in another window, or be stopped.
const vscode = require('vscode');
const { host, text } = require('../core');
const { FORK_TIMEOUT_MS, forkName, forkArgs, forkResult } = require('../core/fork-session');
const { copy } = require('../core/panel-copy');
const { labelOf, untagged } = require('../core/panel-history');
const { conversationOf, findTranscript } = require('../core/transcript-file');
const { cliMessage, isTimeout, isTrusted, requireTrust } = require('./cli');
const notify = require('./notify');

const MS_PER_SECOND = 1000;

class SessionFork {
  /** `panels`: ChatPanels (open, syncControls, sessionRows, sessionEvents). `claudePath()`: the program. `life`: the Lifecycle. `runner` is a test seam. */
  constructor({ panels, claudePath, life, configDir, runner = host.run }) {
    Object.assign(this, { panels, claudePath, life, configDir, runner });
    /** Sessions a fork of which is being made now. */
    this.forking = new Set();
  }

  /** The `fork` control of a tab whose session has the listing rows `rows`. A row without a saved conversation is marked `empty`. O(rows). */
  stateOf(entry, rows) {
    const { sessionId } = entry.state;
    if (!sessionId || (rows.length > 0 && rows.every((r) => r.empty))) return 'none';
    if (!isTrusted()) return 'untrusted';
    return this.forking.has(sessionId) ? 'busy' : 'enabled';
  }

  /** Fork the session of `entry` and open the copy; a failure is one notification. A second call while the first runs does nothing. */
  async run(entry) {
    const { sessionId, cwd } = entry.state;
    if (!sessionId || this.forking.has(sessionId) || !requireTrust(copy('smn.fork.trust'))) return;
    const rows = this.panels.sessionRows(sessionId);
    const title = rows.length ? labelOf(rows) : untagged(entry.state.title, cwd);
    this.forking.add(sessionId);
    this.panels.syncControls(entry);
    let made;
    try {
      made = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: copy('smn.fork.running', { title: text.forNotice(title) }), cancellable: false },
        () => this.make(sessionId, cwd, forkName(title)),
      );
    } finally {
      this.forking.delete(sessionId);
      if (!entry.disposed) this.panels.syncControls(entry);
    }
    if (this.life.disposed) return;
    if (made.reason) {
      notify.error(copy('smn.fork.failed', { title, reason: made.reason }));
      return;
    }
    this.panels.sessionEvents.changed();
    await this.panels.open(made);
  }

  /** Make the copy. Resolves `{ sessionId, name, cwd }` of the new session, or `{ reason }`; never rejects. One lookup, one CLI call, one lookup. */
  async make(sessionId, listedCwd, name) {
    const { configDir } = this;
    try {
      if (!await findTranscript(sessionId, { configDir, hint: listedCwd })) return { reason: copy('smn.fork.empty') };
      // The CLI files the copy under the folder it runs in, so it runs in the one that keeps the original (a `/cd` or a worktree moves it).
      const { cwd } = await conversationOf(sessionId, listedCwd, configDir);
      if (!cwd || !await host.isDirectoryWithin(cwd)) return { reason: copy('smn.fork.noFolder') };
      const out = await this.runner(this.claudePath(), forkArgs(sessionId, name), { cwd, timeoutMs: FORK_TIMEOUT_MS, signal: this.life.signal, group: true });
      const result = forkResult(out, sessionId);
      if (!result.ok) return { reason: result.reason || copy('smn.fork.noAnswer') };
      if (!await findTranscript(result.sessionId, { configDir, hint: cwd })) return { reason: copy('smn.fork.notSaved') };
      return { sessionId: result.sessionId, name, cwd };
    } catch (e) {
      if (isTimeout(e)) return { reason: copy('smn.fork.timeout', { n: FORK_TIMEOUT_MS / MS_PER_SECOND }) };
      return { reason: forkResult(e.stdout, sessionId).reason || cliMessage(e) };
    }
  }
}

module.exports = { SessionFork };
