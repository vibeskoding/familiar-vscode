'use strict';
// One reusable terminal per key, started only where the CLI may run and never through cmd.exe.
const fs = require('fs');
const vscode = require('vscode');
const { host } = require('../core');
const { requireTrust } = require('./cli');

/** Opens and reuses one terminal per key; the map is bounded by the terminals the user has open. */
class Terminals {
  /**
   * `program()` returns the claude path (it may throw); `onError(err)` reports a launch that cannot happen; `plan` turns
   * a program and arguments into what the terminal runs (default: core's spawn plan, which resolves a bare name on the
   * absolute PATH and turns a Windows `.cmd` shim into `node <entry.js>`, or refuses it).
   */
  constructor({ program, onError, plan = (file, args) => host.spawnPlan(file, args) }) {
    this.program = program;
    this.onError = onError;
    this.plan = plan;
    this.byKey = new Map();
    this.starting = new Set();
  }

  /** Show the terminal of `key`, starting it first when needed. `options.panel` puts it in the panel instead of an editor tab. */
  async open(key, title, args, cwd, { panel = false } = {}) {
    const existing = this.byKey.get(key);
    if (existing) {
      existing.show();
      return;
    }
    if (this.starting.has(key) || !requireTrust('Opening a terminal')) return;
    this.starting.add(key);
    try {
      const launch = await this.plan(this.program(), args);
      const terminal = vscode.window.createTerminal({
        name: title, shellPath: launch.file, shellArgs: launch.args, cwd: cwd && fs.existsSync(cwd) ? cwd : undefined,
        iconPath: new vscode.ThemeIcon('terminal'),
        location: panel ? vscode.TerminalLocation.Panel : vscode.TerminalLocation.Editor,
      });
      this.byKey.set(key, terminal);
      terminal.show();
    } catch (e) {
      this.onError(e);
    } finally {
      this.starting.delete(key);
    }
  }

  closed(terminal) {
    for (const [key, t] of this.byKey) if (t === terminal) this.byKey.delete(key);
  }

  /** Forget every terminal (they stay open for the user; Familiar no longer tracks them). */
  dispose() {
    this.byKey.clear();
  }
}

module.exports = { Terminals };
