'use strict';
// Delete Permanently (move to Familiar's trash, restorable) and Restore Deleted Session.
const path = require('path');
const vscode = require('vscode');
const notify = require('./notify');
const { host, ids, model, sources, tasks, text, trash, util } = require('../core');
const { cliMessage, jobCwd } = require('./cli');

const RESTORE = 'Restore';
const DELETE = 'Delete Permanently';
const MAX_PLAN_LINES = 12;
const MAX_CONFLICTS = 3;

const STOP = 'Stop';
const CONCURRENCY = 4;
const MAX_TITLES_SHOWN = 8;
const RECENT_LIST_MS = 1000;

/** True while the row's process runs anywhere: a background pid, a terminal, or a chat panel here or in another window. */
const isRunningRow = (r) => Boolean(r.inPanel || r.inOtherWindow || r.pid);

/** Where a running row lives, for the refusal message. */
function whereRuns(r) {
  if (r.inPanel) return 'a chat panel of this window';
  if (r.inOtherWindow) return 'a chat panel of another window';
  return r.kind === 'background' ? `the background (pid ${r.pid})` : `a terminal (pid ${r.pid})`;
}

/** Why `rows` (the live rows of one session) forbid deleting it, or undefined when nothing runs. */
function blockReason(rows, title) {
  const hit = rows.find(isRunningRow);
  return hit ? `"${title}" is running in ${whereRuns(hit)}. Stop it first, then delete it.` : undefined;
}

/** True when every running row is a background process Familiar can stop with a valid job id (no panel, no terminal). */
const onlyStoppable = (running) => running.every((r) => r.kind === 'background' && !r.inPanel && !r.inOtherWindow && ids.isJobId(r.id));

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

  /** Live rows of one session from an agents listing (a fresh one unless `maxAgeMs` allows a recent one). */
  async liveRows(sessionId, maxAgeMs = 0) {
    return (await this.deps.agents.list({ maxAgeMs })).filter((r) => r.sessionId === sessionId);
  }

  /** Stop the background processes of `running` and wait for them to end; the rows stay (only the user's Stop button calls this). */
  async stopRunning(running) {
    for (const r of running) {
      if (!await this.deps.stopJob(r)) throw new Error('the process did not stop');
    }
  }

  /**
   * Remove the (already stopped) background rows of one session from the agent view. `claude rm` also deletes a job's own
   * worktree, a folder, so it runs only for a job whose state.json was read and runs without isolation (`bgIsolation` absent
   * or `none`); any other job, or one whose state cannot be read, is left to the trash move, which takes its job folder.
   * Delete never deletes a folder. A job runs from the home folder when its folder is gone.
   */
  async removeRows(rows) {
    for (const r of rows.filter((x) => x.kind === 'background' && ids.isJobId(x.id))) {
      if (!await this.sharesFolder(r.id)) continue;
      await this.deps.runClaude(['rm', r.id], jobCwd(this.deps.cwdFor(r))).catch(() => undefined);
    }
  }

  /** True only when job `id`'s state.json was read and it runs in the session's folder, not in a worktree of its own. */
  async sharesFolder(id) {
    const read = await sources.readJobState(host.configDir(), id);
    if (!read || !read.job) return false;
    const isolation = read.job.bgIsolation;
    return isolation === undefined || isolation === null || isolation === '' || isolation === 'none';
  }

  /** True while any process of the session is alive; asked by `executeDelete` right before it moves files. */
  async isRunning(sessionId, maxAgeMs = 0) {
    return (await this.liveRows(sessionId, maxAgeMs)).some((r) => r.pid && host.alive(r.pid));
  }

  /** Delete `s`: refuse while it runs anywhere, show the dry run, confirm, remove its stopped row, move the files, offer Restore. */
  async run(s) {
    const title = model.labelOf(s);
    if (!ids.isSessionId(s.sessionId) || !ids.isAbsolutePath(s.cwd)) {
      notify.error(`"${title}" has no valid session id or folder, so it cannot be deleted.`);
      return;
    }
    let rows;
    try {
      rows = await this.liveRows(s.sessionId);
    } catch (e) {
      notify.error(`Cannot check whether "${title}" is running: ${cliMessage(e)}`);
      return;
    }
    const running = rows.filter(isRunningRow);
    if (running.length) {
      await this.refuse(title, rows, running);
      return;
    }
    const plan = await this.plan(s, rows, title);
    if (!plan) return;
    const details = [this.summaryOf(plan), ...trash.formatPlan(plan, { maxLines: MAX_PLAN_LINES }), trash.HISTORY_NOTE];
    if (!await this.deps.confirm(`Delete "${title}" permanently?`, details.join('\n'), DELETE)) return;
    await this.execute(s, rows, plan, title);
  }

  /**
   * Delete never stops anything by itself. For background processes the warning offers a Stop button that only stops;
   * the user then runs Delete again.
   */
  async refuse(title, rows, running) {
    const message = blockReason(rows, title);
    if (!onlyStoppable(running)) {
      notify.warn(message);
      return;
    }
    const note = tasks.lossNote(await tasks.checkStop(running[0]));
    const detail = ['Stop ends its process after the current step is interrupted. Nothing is deleted; run Delete Permanently again afterwards.', note].filter(Boolean).join('\n\n');
    if (!await notify.confirm(message, detail, STOP)) return;
    try {
      await this.stopRunning(running);
      notify.info(`"${title}" is stopped. Run Delete Permanently again to delete it.`);
    } catch (e) {
      notify.error(`Could not stop "${title}": ${cliMessage(e)}`);
    } finally {
      this.deps.refresh();
    }
  }

  /** The dry run of deleting `s` (throws when it cannot be planned). */
  planFor(s, rows) {
    return trash.planDelete({
      configDir: host.configDir(), sessionId: s.sessionId, cwd: s.cwd, jobIds: rows.map((r) => r.id).filter((id) => ids.isJobId(id)), file: s.file,
    });
  }

  /** The dry run, or undefined after telling the user why the session cannot be deleted. */
  async plan(s, rows, title) {
    try {
      return await this.planFor(s, rows);
    } catch (e) {
      const why = e.code === 'EOUTSIDE' ? 'the projects folder is a link that leads outside the Claude config folder.' : cliMessage(e);
      notify.error(`Cannot delete "${title}": ${why}`);
      return undefined;
    }
  }

  /** The count of files and where they go: the first line of the plan in the confirm dialog. */
  summaryOf(plan) {
    const files = plan.items.reduce((sum, i) => sum + i.files, 0);
    return `${files} file(s) move to ${plan.trashRoot}, where Restore Deleted Session finds them:`;
  }

  /** Remove the stopped rows, move the files, forget the groups and marks of `s`; throws when it cannot (the caller reports it). */
  async deleteOne(s, rows, plan, title, maxAgeMs = 0) {
    await this.removeRows(rows);
    const done = await trash.executeDelete(plan, { isRunning: () => this.isRunning(s.sessionId, maxAgeMs), title });
    this.deps.forget(s);
    return done;
  }

  async execute(s, rows, plan, title) {
    try {
      const done = await this.deleteOne(s, rows, plan, title);
      this.offerRestore(s, title, done);
    } catch (e) {
      notify.error(`Delete failed: ${cliMessage(e)}`);
    } finally {
      this.deps.refresh();
    }
  }

  /**
   * Delete the sessions of a folder group: those whose process runs anywhere, or that cannot be planned, are skipped and
   * counted; one question names the folder and the count; at most four are moved at a time; one refresh and one message at the
   * end. The per-session flow (`plan`, `deleteOne`, the trash) is the one `run` uses.
   */
  async runMany(sessions, label, { folder } = {}) {
    let live;
    try {
      live = await this.deps.agents.list({ maxAgeMs: RECENT_LIST_MS });
    } catch (e) {
      notify.error(`Cannot check whether the sessions are running: ${cliMessage(e)}`);
      return;
    }
    const items = [];
    const skipped = { running: 0, invalid: 0 };
    for (const s of sessions) {
      const rows = live.filter((r) => r.sessionId === s.sessionId);
      if (!ids.isSessionId(s.sessionId) || !ids.isAbsolutePath(s.cwd)) skipped.invalid += 1;
      else if (rows.some(isRunningRow)) skipped.running += 1;
      else items.push({ s, rows, title: model.labelOf(s) });
    }
    const planned = (await util.mapLimit(items, CONCURRENCY, async (item) => ({ ...item, plan: await this.planQuietly(item) }))).filter((i) => i.plan);
    skipped.invalid += items.length - planned.length;
    const skippedText = `skipped ${skipped.running + skipped.invalid}${skipped.running ? ` (${skipped.running} running)` : ''}`;
    if (!planned.length) {
      notify.info(`Nothing to delete in "${text.forNotice(label)}": ${skippedText}.`);
      return;
    }
    const files = planned.reduce((sum, i) => sum + i.plan.items.reduce((n, it) => n + it.files, 0), 0);
    const titles = planned.slice(0, MAX_TITLES_SHOWN).map((i) => `· ${text.forNotice(i.title)}`);
    const more = planned.length > MAX_TITLES_SHOWN ? [`and ${planned.length - MAX_TITLES_SHOWN} more`] : [];
    const kept = folder ? `Only the conversations are deleted: the folder ${folder} and its files stay.` : 'Only the conversations are deleted: no folder or project file is touched.';
    const detail = [`${files} file(s) move to ${planned[0].plan.trashRoot}, where Restore Deleted Session finds them:`, ...titles, ...more, '', kept, trash.HISTORY_NOTE].join('\n');
    if (!await this.deps.confirm(`Delete ${planned.length} session(s) of "${text.forNotice(label)}" permanently?`, detail, DELETE)) return;
    let results;
    try {
      results = await util.mapLimit(planned, CONCURRENCY, (i) => this.deleteOne(i.s, i.rows, i.plan, i.title, RECENT_LIST_MS).then(() => undefined, (e) => cliMessage(e)));
    } finally {
      this.deps.refresh();
    }
    const failed = results.filter(Boolean);
    const done = results.length - failed.length;
    const message = `Deleted ${done} of ${sessions.length} sessions of "${text.forNotice(label)}"; ${skippedText}${failed.length ? `; ${failed.length} failed: ${failed[0]}` : ''}. Restore Deleted Session brings them back.`;
    if (failed.length) notify.warn(message);
    else notify.info(message);
  }

  /** The dry run without any message; undefined when the session cannot be planned. */
  planQuietly({ s, rows }) {
    return this.planFor(s, rows).catch(() => undefined);
  }

  /** Notify with a Restore button; the entry is the newest trash entry of this session. */
  offerRestore(s, title, done) {
    notify.info(`Deleted "${title}". Restore it from Familiar: Restore Deleted Session.`, RESTORE)
      .then(async (choice) => {
        if (choice !== RESTORE) return;
        const entry = (await trash.listTrash({ configDir: host.configDir() })).find((e) => e.sessionId === s.sessionId);
        if (entry) await this.restore(entry);
        else notify.error(`Could not find "${title}" in the trash (${done && done.trashDir}).`);
      });
  }

  /** Restore one trash entry; a conflict (the session id exists again) is explained, not hidden. */
  async restore(entry) {
    const title = entry.title || entry.sessionId;
    try {
      await trash.restore(entry, { configDir: host.configDir() });
      notify.info(`Restored "${title}".`);
    } catch (e) {
      notify.error(`Could not restore "${title}": ${restoreFailure(e)}`);
    } finally {
      this.deps.refresh();
    }
  }

  /** Quick pick of the trash, newest first: title, age and folder per entry. O(n) for n entries. */
  async pickAndRestore() {
    const entries = await trash.listTrash({ configDir: host.configDir() });
    if (!entries.length) {
      notify.info('No deleted session to restore.');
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
