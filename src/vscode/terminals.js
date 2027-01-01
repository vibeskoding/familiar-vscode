'use strict';
// One reusable terminal per key, started only where the CLI may run and never through cmd.exe.
const fs = require('fs');
const vscode = require('vscode');
const { host, ids, text } = require('../core');
const { requireTrust } = require('./cli');
const loginEnv = require('../core/login-env');
const panelCopy = require('../core/panel-copy');
const notify = require('./notify');

/** A shell that took longer than this to start does not take the keyboard back: the user may be typing elsewhere by then. */
const SHOW_AGAIN_MS = 1000;

/** Show a terminal just created and give it the keyboard. */
function showWithKeyboard(terminal) {
  terminal.show();
  // The first terminal of a window is shown before VS Code can give it the keyboard: shown again once it runs, unless the user moved on or had the time to.
  const shownAt = Date.now();
  terminal.processId.then(() => { if (vscode.window.activeTerminal === terminal && Date.now() - shownAt < SHOW_AGAIN_MS) terminal.show(); }, () => undefined);
}

/** True, after one notice that says why, when `folder` cannot be given to a terminal (`ids.holdsVariable`). */
function refuseVariableFolder(folder) {
  if (!ids.holdsVariable(folder)) return false;
  notify.info(panelCopy.copy('smn.shell.variable', { folder: text.forNotice(folder) }));
  return true;
}

/** Opens and reuses one terminal per key; the map is bounded by the terminals the user has open. */
class Terminals {
  /**
   * `program()` returns the claude path (it may throw); `onError(err)` reports a launch that cannot happen; `plan` turns
   * a program and arguments into what the terminal runs (default: core's spawn plan, which resolves a bare name on the
   * absolute PATH and turns a Windows `.cmd` shim into `node <entry.js>`, or refuses it); `before(args, cwd)` runs before the terminal starts.
   */
  constructor({ program, onError, plan = (file, args) => host.spawnPlan(file, args), before = async () => undefined }) {
    this.program = program;
    this.before = before;
    this.onError = onError;
    this.plan = plan;
    this.byKey = new Map();
    this.starting = new Set();
  }

  /** Show the terminal of `key`, starting it first when needed; resolves it, or undefined when none opened. `options.panel` puts it in the panel instead of an editor tab. */
  async open(key, title, args, cwd, { panel = false } = {}) {
    const existing = this.byKey.get(key);
    if (existing) {
      existing.show();
      return existing;
    }
    if (this.starting.has(key) || !requireTrust('Opening a terminal') || refuseVariableFolder(cwd)) return undefined;
    this.starting.add(key);
    try {
      await this.before(args, cwd);
      const launch = await this.plan(this.program(), args);
      const terminal = vscode.window.createTerminal({
        name: title, shellPath: launch.file, shellArgs: launch.args, cwd: cwd && fs.existsSync(cwd) ? cwd : undefined, env: loginEnv.terminalEnv(undefined),
        iconPath: new vscode.ThemeIcon('terminal'),
        location: panel ? vscode.TerminalLocation.Panel : vscode.TerminalLocation.Editor,
      });
      this.byKey.set(key, terminal);
      showWithKeyboard(terminal);
      return terminal;
    } catch (e) {
      this.onError(e);
      return undefined;
    } finally {
      this.starting.delete(key);
    }
  }

  /** True while the terminal of `key` is open. O(1). */
  has(key) {
    return this.byKey.has(key);
  }

  /** What Familiar started in `terminal`: `{ jobId }` for an attach, `{ sessionId }` for a resumed conversation, else `{}`. O(open terminals). */
  targetOf(terminal) {
    const [key = ''] = [...this.byKey].find(([, t]) => t === terminal) || [];
    const [kind, id] = key.split(':');
    if (kind === 'attach') return { jobId: id };
    return kind === 'resume' ? { sessionId: id } : {};
  }

  closed(terminal) {
    for (const [key, t] of this.byKey) if (t === terminal) this.byKey.delete(key);
  }

  /** Forget every terminal (they stay open for the user; Familiar no longer tracks them). */
  dispose() {
    this.byKey.clear();
  }
}

module.exports = { Terminals, showWithKeyboard, refuseVariableFolder };
