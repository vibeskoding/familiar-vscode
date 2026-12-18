'use strict';
// Delete Permanently (move to Familiar's trash, restorable) and Restore Deleted Session.
const path = require('path');
const vscode = require('vscode');
const { host, ids, model, trash } = require('../core');
const { cliMessage } = require('./cli');

const RESTORE = 'Restore';
const DELETE = 'Delete Permanently';
const MAX_PLAN_LINES = 12;
const MAX_CONFLICTS = 3;

/** Why `rows` (the live rows of one session) forbid deleting it, or undefined when nothing blocks. */
function blockReason(rows, title) {
  const hit = rows.find((r) => r.inPanel || r.inOtherWindow || (r.kind !== 'background' && r.pid));
  if (!hit) return undefined;
  const where = hit.inPanel ? 'a chat panel of this window' : hit.inOtherWindow ? 'a chat panel of another window' : `a terminal (pid ${hit.pid})`;
  return `"${title}" is running in ${where}. Close it first, then delete it.`;
}

/** Why a restore failed; a conflict lists what already exists (nothing was moved). */
function restoreFailure(e) {
  if (e.code !== 'ECONFLICT') return cliMessage(e);
  const shown = (e.conflicts || []).slice(0, MAX_CONFLICTS).map((c) => path.basename(c)).join(', ');
  return `it would overwrite ${shown}. Nothing was moved; delete or rename those first.`;
}

/**
 * The deletion flow. `deps`: agents (AgentsSource), configDir, cwdFor(s), runClaude(args, cwd), confirm(message, detail,
 * button), forget(s) (drop groups and archive marks), refresh().
 */
class Deletion {
  constructor(deps) {
    this.deps = deps;
  }

  /** Live rows of one session from a fresh agents listing. */
  async liveRows(sessionId) {
    return (await this.deps.agents.list()).filter((r) => r.sessionId === sessionId);
  }

  /** Stop and remove the background rows of one session, waiting for their processes to end. */
  async stopBackground(rows) {
    for (const r of rows.filter((x) => x.kind === 'background' && ids.isJobId(x.id))) {
      if (r.pid) {
        await this.deps.runClaude(['stop', r.id], this.deps.cwdFor(r));
        await host.waitForExit(r.pid, this.deps.exitTimeoutMs);
      }
      await this.deps.runClaude(['rm', r.id], this.deps.cwdFor(r)).catch(() => undefined);
    }
  }

  /** True while any process of the session is alive; asked by `executeDelete` right before it moves files. */
  async isRunning(sessionId) {
    return (await this.liveRows(sessionId)).some((r) => r.pid && host.alive(r.pid));
  }

  /** Delete `s`: refuse while it runs, show the dry run, confirm, stop its background row, move the files, offer Restore. */
  async run(s) {
    const title = model.labelOf(s);
    if (!ids.isSessionId(s.sessionId) || !ids.isAbsolutePath(s.cwd)) {
      vscode.window.showErrorMessage(`"${title}" has no valid session id or folder, so it cannot be deleted.`);
      return;
    }
    let rows;
    try {
      rows = await this.liveRows(s.sessionId);
    } catch (e) {
      vscode.window.showErrorMessage(`Cannot check whether "${title}" is running: ${cliMessage(e)}`);
      return;
    }
    const blocked = blockReason(rows, title);
    if (blocked) {
      vscode.window.showWarningMessage(blocked);
      return;
    }
    const plan = await trash.planDelete({
      configDir: host.configDir(), sessionId: s.sessionId, cwd: s.cwd, jobIds: rows.map((r) => r.id).filter((id) => ids.isJobId(id)),
    });
    const details = [...this.notesFor(rows), this.summaryOf(plan), ...trash.formatPlan(plan, { maxLines: MAX_PLAN_LINES })];
    if (!await this.deps.confirm(`Delete "${title}" permanently?`, details.join('\n'), DELETE)) return;
    await this.execute(s, rows, plan, title);
  }

  /** The count of files and where they go: the first line of the plan in the confirm dialog. */
  summaryOf(plan) {
    const files = plan.items.reduce((sum, i) => sum + i.files, 0);
    return `${files} file(s) move to ${plan.trashRoot}, where Restore Deleted Session finds them:`;
  }

  /** Warnings that precede the plan: a background process stops; a working one loses its current step. */
  notesFor(rows) {
    const running = rows.filter((r) => r.kind === 'background' && r.pid);
    if (!running.length) return [];
    const working = running.some((r) => model.stateOf(r) === 'working');
    return [working ? 'It is working in the background: deleting stops it mid-step.' : 'Its background process stops.'];
  }

  async execute(s, rows, plan, title) {
    try {
      await this.stopBackground(rows);
      const done = await trash.executeDelete(plan, { isRunning: () => this.isRunning(s.sessionId), title });
      this.deps.forget(s);
      this.offerRestore(s, title, done);
    } catch (e) {
      vscode.window.showErrorMessage(`Delete failed: ${cliMessage(e)}`);
    } finally {
      this.deps.refresh();
    }
  }

  /** Notify with a Restore button; the entry is the newest trash entry of this session. */
  offerRestore(s, title, done) {
    vscode.window.showInformationMessage(`Deleted "${title}". Restore it from Familiar: Restore Deleted Session.`, RESTORE)
      .then(async (choice) => {
        if (choice !== RESTORE) return;
        const entry = (await trash.listTrash({ configDir: host.configDir() })).find((e) => e.sessionId === s.sessionId);
        if (entry) await this.restore(entry);
        else vscode.window.showErrorMessage(`Could not find "${title}" in the trash (${done && done.trashDir}).`);
      });
  }

  /** Restore one trash entry; a conflict (the session id exists again) is explained, not hidden. */
  async restore(entry) {
    const title = entry.title || entry.sessionId;
    try {
      await trash.restore(entry, { configDir: host.configDir() });
      vscode.window.showInformationMessage(`Restored "${title}".`);
    } catch (e) {
      vscode.window.showErrorMessage(`Could not restore "${title}": ${restoreFailure(e)}`);
    } finally {
      this.deps.refresh();
    }
  }

  /** Quick pick of the trash, newest first: title, age and folder per entry. O(n) for n entries. */
  async pickAndRestore() {
    const entries = await trash.listTrash({ configDir: host.configDir() });
    if (!entries.length) {
      vscode.window.showInformationMessage('No deleted session to restore.');
      return;
    }
    const items = entries.map((entry) => ({
      label: entry.title || entry.sessionId,
      description: [model.age(entry.deletedAt), entry.cwd].filter(Boolean).join(' · '),
      entry,
    }));
    const chosen = await vscode.window.showQuickPick(items, { placeHolder: 'Restore a deleted session' });
    if (chosen) await this.restore(chosen.entry);
  }
}

module.exports = { Deletion, blockReason, restoreFailure };
