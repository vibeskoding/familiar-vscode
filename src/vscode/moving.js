'use strict';
// Move to This Folder: bring a session of another folder into this window's folder, so the chat panel can resume it.
const path = require('path');
const vscode = require('vscode');
const { host, ids, model, move } = require('../core');
const { cwdFor, folders, hasClaudeExtension, status } = require('./editor');
const { cliMessage } = require('./cli');

const CONFIRMED_KEY = 'familiar.moveConfirmed';
const MOVE_HERE = 'Move Here';
const STOP_AND_MOVE = 'Stop and Move';

/** Why `rows` (the live rows of one session) forbid a move, or undefined: it is open in a chat panel or runs in a terminal. */
function blockReason(rows, title) {
  if (rows.some((r) => r.inPanel)) return `"${title}" is open in a chat panel of this window. Close it there first, then move it.`;
  if (rows.some((r) => r.inOtherWindow)) return `"${title}" is open in a chat panel of another window. Close it there first, then move it.`;
  const terminal = rows.find((r) => r.pid && r.kind !== 'background');
  return terminal ? `"${title}" is running in a terminal (pid ${terminal.pid}). Close it first, then move it.` : undefined;
}

/** Why a move failed, in words of the user; a clash and a restart of the session explain that nothing changed. */
function failureText(e) {
  if (e.code === 'EEXIST') return 'the target folder already has this session. Nothing was changed.';
  if (e.code === 'ERUNNING') return 'the session started running again. Nothing was changed.';
  if (e.code === 'ESAME') return 'both folders share one project folder in Claude Code.';
  return cliMessage(e);
}

/**
 * The move flow. `deps`: agents (AgentsSource), runJob(verb, id, cwd), handoff (Handoff), globalState, exitTimeoutMs,
 * refresh().
 */
class Moving {
  constructor(deps) {
    this.deps = deps;
  }

  /** The folder to move into: the only open folder, else the one picked; undefined when none is open or the pick is cancelled. */
  async targetFolder() {
    const open = folders();
    if (!open.length) {
      vscode.window.showInformationMessage('Open a folder first: a session moves into the folder of this window.');
      return undefined;
    }
    if (open.length === 1) return open[0];
    const items = open.map((folder) => ({ label: path.basename(folder), description: folder, folder }));
    const chosen = await vscode.window.showQuickPick(items, { placeHolder: 'Move the session into which folder?' });
    return chosen && chosen.folder;
  }

  /**
   * The one modal before a move, or true at once when nothing needs asking: a running background session always asks
   * (its process is stopped); a click asks the first time only, and the answer is remembered once given.
   */
  async confirm(s, target, { running, click }) {
    const { globalState } = this.deps;
    const first = click && !globalState.get(CONFIRMED_KEY);
    if (!running && !first) return true;
    const title = model.labelOf(s);
    const lines = [`From: ${s.cwd}`, `To: ${target}`];
    if (running) lines.push('', 'Its process is stopped first (a step in progress is interrupted).');
    lines.push('', 'The conversation is copied into this folder with its folder reference updated, then the original goes to Familiar\'s trash, where Restore Deleted Session finds it.');
    if (first) lines.push('This is asked once.');
    const button = running ? STOP_AND_MOVE : MOVE_HERE;
    const message = running ? `"${title}" is running in the background. Move it to this folder?` : `Move "${title}" to this folder?`;
    if ((await vscode.window.showWarningMessage(message, { modal: true, detail: lines.join('\n') }, button)) !== button) return false;
    if (first) await globalState.update(CONFIRMED_KEY, true);
    return true;
  }

  /** Live rows of one session from a fresh agents listing, or undefined after telling the user it could not be read. */
  async liveRows(sessionId, title) {
    try {
      return (await this.deps.agents.list()).filter((r) => r.sessionId === sessionId);
    } catch (e) {
      vscode.window.showErrorMessage(`Cannot check whether "${title}" is running: ${cliMessage(e)}`);
      return undefined;
    }
  }

  /** True while any process of the session is alive; asked by `moveSession` right before it moves the original. */
  async isRunning(sessionId) {
    return (await this.deps.agents.list()).some((r) => r.sessionId === sessionId && r.pid && host.alive(r.pid));
  }

  /** Stop the running background rows and wait for their processes to end; false (after saying so) when one does not. */
  async stopRunning(running, title) {
    for (const r of running) {
      await this.deps.runJob('stop', r.id, cwdFor(r));
      if (!await host.waitForExit(r.pid, this.deps.exitTimeoutMs)) {
        vscode.window.showWarningMessage(`"${title}" did not stop, so it was not moved.`);
        return false;
      }
    }
    return true;
  }

  /**
   * Move `s` into an open folder of this window and open it in the chat panel. Refuses while the session is open in a chat
   * panel (here or in another window) or runs in a terminal; asks before it stops a running background session.
   * `options.click`: the trigger was a click on a row (setting otherFolderOpen = move), so the first time asks to confirm.
   */
  async run(s, { click = false } = {}) {
    const { handoff } = this.deps;
    const title = model.labelOf(s);
    if (!ids.isSessionId(s.sessionId) || !ids.isAbsolutePath(s.cwd)) {
      vscode.window.showErrorMessage(`"${title}" has no valid session id or folder, so it cannot be moved.`);
      return;
    }
    if (model.canOpenInPanel(s, folders())) {
      vscode.window.showInformationMessage(`"${title}" already belongs to a folder of this window; open it from the list.`);
      return;
    }
    if (handoff.handing.has(s.sessionId)) {
      vscode.window.showInformationMessage(`"${title}" is being opened or moved already.`);
      return;
    }
    const target = await this.targetFolder();
    const rows = target && await this.liveRows(s.sessionId, title);
    if (!rows) return;
    const blocked = blockReason(rows, title);
    if (blocked) {
      vscode.window.showWarningMessage(blocked);
      return;
    }
    const running = rows.filter((r) => r.pid && r.kind === 'background' && ids.isJobId(r.id));
    if (!await this.confirm(s, target, { running: running.length > 0, click })) return;
    if (handoff.handing.has(s.sessionId)) return;
    handoff.handing.add(s.sessionId);
    try {
      if (await this.stopRunning(running, title)) await this.execute(s, rows, target, title);
    } finally {
      handoff.finish(s.sessionId);
      this.deps.refresh();
    }
  }

  /** The move itself, the removal of the old agent-view row, and the opening in the chat panel. */
  async execute(s, rows, target, title) {
    try {
      const done = await move.moveSession({
        configDir: host.configDir(), sessionId: s.sessionId, from: s.cwd, to: target, title, isRunning: () => this.isRunning(s.sessionId),
      });
      for (const r of rows.filter((x) => x.kind === 'background' && ids.isJobId(x.id))) {
        await this.deps.runJob('rm', r.id, cwdFor(r)).catch(() => undefined);
      }
      status(`moved "${title}" to ${path.basename(target)} (${done.rewritten} of ${done.lines} records updated)`);
    } catch (e) {
      vscode.window.showErrorMessage(`Could not move "${title}": ${failureText(e)}`);
      return;
    }
    await this.openHere({ sessionId: s.sessionId, name: s.name, title: s.title, cwd: target });
  }

  /** Open the moved session in the chat panel, in a terminal when the panel refuses it or the Claude Code extension is missing. */
  async openHere(moved) {
    const { handoff } = this.deps;
    if (hasClaudeExtension()) {
      if (await handoff.panelOpen(moved)) return;
      status(`the chat panel could not open "${model.labelOf(moved)}"; opened in a terminal instead`);
    }
    await handoff.openInTerminal(moved);
  }
}

module.exports = { Moving, blockReason, failureText, CONFIRMED_KEY };
