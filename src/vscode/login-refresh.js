'use strict';
// After a login variable is taken out of the settings, Claude Code's background service still hands the old login to the sessions it starts, until it
// is restarted (docs/chat-panel/spikes/login-change.md). Before Familiar starts a background session, it restarts that service, once per removal. The
// running sessions stay as long as the start follows: it brings the new service up, and without one they stop after about a minute
// (https://code.claude.com/docs/en/agent-view#the-supervisor-process, read 2027-01-01). So the restart is made only here, right before a start.
const vscode = require('vscode');
const notify = require('./notify');
const { cliMessage } = require('./cli');
const { copy } = require('../core/panel-copy');
const ids = require('../core/ids');

/** The time of the removal the service was last restarted for. */
const STORE_KEY = 'familiar.loginServiceRestarted';
const STOP_ARGS = Object.freeze(['daemon', 'stop', '--any', '--keep-workers']);
const STOP_COMMAND = `claude ${STOP_ARGS.join(' ')}`;
/** Agent view starts a service when none runs: what the user is told to run when Familiar could not bring one back. */
const VIEW_COMMAND = 'claude agents';
const STOP_TIMEOUT_MS = 10000;

const NOOP = () => undefined;

class ServiceRefresh {
  /** `login()` (a LoginState, or undefined in a host without one), `memento`, `claudePath()`, `run(file, args, { timeoutMs })` (host.run). */
  constructor({ login, memento, claudePath, run, timeoutMs = STOP_TIMEOUT_MS }) {
    Object.assign(this, { login, memento, claudePath, run, timeoutMs });
    this.pending = undefined;
  }

  /**
   * Resolves when the CLI may be run with `args`: at once, unless they start a background session and a login variable was removed since the last
   * restart. Resolves true when the service was restarted for this start: should the start fail, `bringBack` is due. Rejects, after saying why, when
   * the service could not be restarted: nothing is started then.
   */
  async beforeStart(args) {
    const state = args.includes('--bg') ? this.login() : undefined;
    if (!state) return false;
    await state.check();
    const removal = state.latestRemoval();
    if (removal <= (Number(this.memento.get(STORE_KEY)) || 0)) return false;
    // Starts made at the same moment share one restart.
    this.pending = this.pending || this.restart(removal).finally(() => { this.pending = undefined; });
    await this.pending;
    return true;
  }

  /**
   * The start after a restart failed, and a refused start brings no service up: the running sessions would stop after about a minute. A restart of one
   * idle session does bring it up (measured, docs/chat-panel/spikes/login-change.md); without one, the user is told the command. Never rejects.
   */
  async bringBack() {
    try {
      const rows = JSON.parse(await this.run(this.claudePath(), ['agents', '--json', '--all'], { timeoutMs: this.timeoutMs }));
      const running = rows.filter((row) => row.kind === 'background' && row.pid);
      if (!running.length) return;
      const idle = running.find((row) => row.status === 'idle' && ids.isJobId(row.id));
      if (!idle) throw new Error('no idle session');
      await this.run(this.claudePath(), ['respawn', idle.id], { timeoutMs: this.timeoutMs });
    } catch {
      this.offer(copy('login.refresh.open', { command: VIEW_COMMAND }), VIEW_COMMAND);
    }
  }

  async restart(removal) {
    try {
      await this.run(this.claudePath(), [...STOP_ARGS], { timeoutMs: this.timeoutMs });
    } catch (err) {
      this.offer(copy('login.refresh.failed', { reason: cliMessage(err), command: STOP_COMMAND }), STOP_COMMAND);
      throw new Error(copy('login.refresh.blocked'));
    }
    // Not waited for and never a reason to hold the start back: the sessions need it now.
    Promise.resolve(this.memento.update(STORE_KEY, removal)).catch(NOOP);
  }

  /** `message` with a button that copies `command`. */
  offer(message, command) {
    const button = copy('login.refresh.copy');
    Promise.resolve(notify.error(message, button))
      .then((choice) => (choice === button ? vscode.env.clipboard.writeText(command) : undefined))
      .catch(NOOP);
  }
}

module.exports = { ServiceRefresh, STORE_KEY, STOP_ARGS, STOP_COMMAND, VIEW_COMMAND, STOP_TIMEOUT_MS };
