'use strict';
// One reusable terminal per key, started only where the CLI may run.
const fs = require('fs');
const vscode = require('vscode');
const { cliMessage, requireTrust } = require('./cli');

/** Opens and reuses one terminal per key; the map is bounded by the terminals the user has open. */
class Terminals {
  /** `program()` returns the claude path; a terminal opens only in a trusted workspace. */
  constructor(program) {
    this.program = program;
    this.byKey = new Map();
  }

  open(key, title, args, cwd, panel = false) {
    const existing = this.byKey.get(key);
    if (existing) {
      existing.show();
      return;
    }
    if (!requireTrust('Opening a terminal')) return;
    let shellPath;
    try {
      shellPath = this.program();
    } catch (e) {
      vscode.window.showErrorMessage(cliMessage(e));
      return;
    }
    const terminal = vscode.window.createTerminal({
      name: title, shellPath, shellArgs: args, cwd: cwd && fs.existsSync(cwd) ? cwd : undefined,
      iconPath: new vscode.ThemeIcon('terminal'),
      location: panel ? vscode.TerminalLocation.Panel : vscode.TerminalLocation.Editor,
    });
    this.byKey.set(key, terminal);
    terminal.show();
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
