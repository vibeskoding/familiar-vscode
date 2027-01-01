'use strict';
// Fork of the session menu and of a sidebar row: a copy of the conversation as a new session, opened in a tab of its own. The CLI call and what
// was checked of it are in core/fork-session.js. The original is only read: it may run here, in a terminal or in another window, or be stopped.
const vscode = require('vscode');
const { host, text } = require('../core');
const loginEnv = require('../core/login-env');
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

  /**
   * Fork a session (`sessionId`, `cwd`, and the `title` of one that is not listed) and open the copy; a failure is one notification. A second call
   * while the first runs does nothing. `entry`: the session's open tab, if any; its menu item is off meanwhile.
   */
  async run({ sessionId, cwd, title: given }, entry) {
    if (this.forking.has(sessionId) || !requireTrust(copy('smn.fork.trust'))) return;
    if (!sessionId) {
      notify.error(copy('smn.fork.failed', { title: given, reason: copy('smn.fork.empty') }));
      return;
    }
    const rows = this.panels.sessionRows(sessionId);
    const title = rows.length ? labelOf(rows) : given;
    const sync = () => entry && !entry.disposed && this.panels.syncControls(entry);
    this.forking.add(sessionId);
    sync();
    let made;
    try {
      made = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: copy('smn.fork.running', { title: text.forNotice(title) }), cancellable: false },
        () => this.make(sessionId, cwd, forkName(title)),
      );
    } finally {
      this.forking.delete(sessionId);
      sync();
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
      const out = await this.runner(program, forkArgs(sessionId, name), { cwd, env: forkEnv(loginEnv.current()), timeoutMs: FORK_TIMEOUT_MS, signal: this.life.signal, group: true });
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
