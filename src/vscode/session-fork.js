'use strict';
// Fork of the session menu: a copy of the tab's conversation as a new session, opened in a tab of its own. The CLI call and what was checked of
// it are in core/fork-session.js. The original is only read: it may run here, in a terminal or in another window, or be stopped.
const vscode = require('vscode');
const { host, text } = require('../core');
const { FORK_TIMEOUT_MS, forkName, forkArgs, forkEnv, forkResult } = require('../core/fork-session');
const { copy } = require('../core/panel-copy');
const { labelOf } = require('../core/panel-history');
const { TRUSTED, OUTSIDE } = require('../core/panel-trust');
const { conversationOf, findTranscript } = require('../core/transcript-file');
const { cliMessage, isMissing, isTimeout, requireTrust } = require('./cli');
const notify = require('./notify');

const MS_PER_SECOND = 1000;

class SessionFork {
  /** `panels`: ChatPanels (open, syncControls, sessionRows, trustOf, sessionEvents). `claudePath()`: the program. `life`: the Lifecycle. `runner` is a test seam. */
  constructor({ panels, claudePath, life, configDir, runner = host.run }) {
    Object.assign(this, { panels, claudePath, life, configDir, runner });
    /** Sessions a fork of which is being made now. */
    this.forking = new Set();
  }

  /**
   * The `fork` control of a tab whose session has the listing rows `rows`. A row without a saved conversation is marked `empty`. The call runs the CLI
   * with `-p`, which skips its own trust dialog, so it needs a trusted window and a trusted folder, as the side question does. O(rows + folders).
   */
  stateOf(entry, rows) {
    const { sessionId, cwd } = entry.state;
    if (!sessionId || (rows.length > 0 && rows.every((r) => r.empty))) return 'none';
    const trust = this.panels.trustOf(cwd);
    if (trust !== TRUSTED) return trust === OUTSIDE ? 'outside' : 'untrusted';
    return this.forking.has(sessionId) ? 'busy' : 'enabled';
  }

  /** Fork the session of `entry` and open the copy; a failure is one notification. A second call while the first runs does nothing. */
  async run(entry) {
    const { sessionId, cwd } = entry.state;
    if (!sessionId || this.forking.has(sessionId) || !requireTrust(copy('smn.fork.trust'))) return;
    const rows = this.panels.sessionRows(sessionId);
    const title = rows.length ? labelOf(rows) : entry.state.title;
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
    // Also after a failure: the CLI may have saved the copy before it failed or was stopped.
    this.panels.sessionEvents.changed();
    if (made.reason) notify.error(copy(made.started ? 'smn.fork.unsure' : 'smn.fork.failed', { title, reason: made.reason }));
    else await this.panels.open(made);
  }

  /**
   * Make the copy. Resolves `{ sessionId, name, cwd }` of the new session, or `{ reason, started }` (`started`: the CLI ran, so a copy may exist);
   * never rejects. One lookup, one CLI call, one lookup.
   */
  async make(sessionId, listedCwd, name) {
    const { configDir } = this;
    let started = false;
    try {
      if (!await findTranscript(sessionId, { configDir, hint: listedCwd })) return { reason: copy('smn.fork.empty') };
      // The CLI files the copy under the folder it runs in, so it runs in the one that keeps the original (a `/cd` or a worktree moves it).
      const { cwd } = await conversationOf(sessionId, listedCwd, configDir);
      if (!cwd || !await host.isDirectoryWithin(cwd)) return { reason: copy('smn.fork.noFolder') };
      if (this.panels.trustOf(cwd) !== TRUSTED) return { reason: copy('smn.fork.outside') };
      const program = this.claudePath();
      started = true;
      const out = await this.runner(program, forkArgs(sessionId, name), { cwd, env: forkEnv(process.env), timeoutMs: FORK_TIMEOUT_MS, signal: this.life.signal, group: true });
      const result = forkResult(out, sessionId);
      if (!result.ok) return { reason: result.reason || copy('smn.fork.noAnswer'), started };
      if (!await findTranscript(result.sessionId, { configDir, hint: cwd })) return { reason: copy('smn.fork.notSaved'), started };
      return { sessionId: result.sessionId, name, cwd };
    } catch (e) {
      if (isTimeout(e)) return { reason: copy('smn.fork.timeout', { n: FORK_TIMEOUT_MS / MS_PER_SECOND }), started };
      return { reason: forkResult(e.stdout, sessionId).reason || cliMessage(e), started: started && !isMissing(e) };
    }
  }
}

module.exports = { SessionFork };
