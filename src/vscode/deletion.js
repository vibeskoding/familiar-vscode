'use strict';
// Delete (move to Familiar's trash, restorable) and Restore Deleted Session.
const path = require('path');
const vscode = require('vscode');
const notify = require('./notify');
const { host, ids, model, sources, tasks, text, trash, util } = require('../core');
const { cliMessage, jobCwd } = require('./cli');
const { queuedLine } = require('../core/session-events');

const RESTORE = 'Restore';
const DELETE = 'Delete';
const RESTORE_COMMAND_TITLE = 'Restore Deleted Session…';
const MAX_PLAN_LINES = 12;
const MAX_CONFLICTS = 3;

const STOP_AND_DELETE = 'Stop and Delete';
const CONCURRENCY = 4;
const MAX_TITLES_SHOWN = 8;
const RECENT_LIST_MS = 1000;

/** The detail line of every delete question: the files are moved, not erased, and where to get them back. */
const trashLine = (files, root) => `${files} file(s) move to Familiar's trash (${root}); ${RESTORE_COMMAND_TITLE} brings them back:`;

/** True while the row's process runs anywhere: a background pid, a terminal, or a chat panel here or in another window. */
const isRunningRow = (r) => Boolean(r.inPanel || r.inOtherWindow || model.hasPid(r) || model.isLiveJob(r));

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

/** True while a row listed after a stop still has a live process: a chat panel, or a pid that still answers (a listing may be a moment old). */
const stillRuns = (r) => Boolean(r.inPanel || r.inOtherWindow || (model.hasPid(r) && host.alive(r.pid)));

/** Identity of a plan item: what is moved to the trash. */
const itemKey = (item) => `${item.kind}:${item.rel}`;

/**
 * Why Delete must not go on after it stopped the background jobs of "title", or undefined when it may. `before` is what the
 * user said yes to (`rows`, `plan`), `after` what a fresh listing and plan show now. Deleting less than confirmed is fine;
 * a process that runs again, a job that was not there, or a file or folder the user was not shown ends it. O(rows + items).
 */
function driftReason(title, before, after) {
  const hit = after.rows.find(stillRuns);
  if (hit) return `"${title}" still runs in ${whereRuns(hit)}`;
  const known = new Set(before.rows.map((r) => r.id));
  if (after.rows.some((r) => r.kind === 'background' && ids.isJobId(r.id) && !known.has(r.id))) return `a new background job of "${title}" started while it was stopping`;
  const shown = new Set(before.plan.items.map(itemKey));
  const added = after.plan.items.filter((i) => !shown.has(itemKey(i)));
  return added.length ? `its files changed while it was stopping (new: ${added.map((i) => i.rel).join(', ')})` : undefined;
}

/** The rows of a listing grouped by session id (a map to arrays). O(rows). */
function bySession(rows) {
  const out = new Map();
  for (const r of rows) {
    if (out.has(r.sessionId)) out.get(r.sessionId).push(r);
    else out.set(r.sessionId, [r]);
  }
  return out;
}

/** Why planning a delete failed, in a sentence. */
const planFailure = (e) => (e.code === 'EOUTSIDE' ? 'the projects folder is a link that leads outside the Claude config folder.' : cliMessage(e));

/** Why a restore failed; a conflict lists what already exists (nothing was moved). */
function restoreFailure(e) {
  if (e.code !== 'ECONFLICT') return cliMessage(e);
  const shown = (e.conflicts || []).slice(0, MAX_CONFLICTS).map((c) => path.basename(c)).join(', ');
  return `it would overwrite ${shown}. Nothing was moved; delete or rename those first.`;
}

/**
 * The deletion flow. `deps`: agents (AgentsSource), handing (Set of the sessions this window is opening or moving: `Handoff.handing`),
 * acquireLock(sessionId) (the cross-window session lock: a release function, or undefined when another window holds it), cwdFor(s), runClaude(args, cwd), confirm(message, detail, button) (one question, true
 * only when the button was chosen), stopJob(row) (stops a job and waits for it to end), forget(s) (drop groups and archive marks),
 * refresh(), and optionally claim(s) (cancels a waiting Dismiss) and queuedOf(sessionId) (the messages held for its chat tab).
 */
class Deletion {
  constructor(deps) {
    this.deps = deps;
  }

  /**
   * Live rows of one session from an agents listing: a fresh one unless `maxAgeMs` allows a recent one; with `startedAfter` (a clock
   * time) one that began at or after it, never one already in flight (`AgentsSource.list`).
   */
  async liveRows(sessionId, freshness = {}) {
    return (await this.deps.agents.list(freshness)).filter((r) => r.sessionId === sessionId);
  }

  /** Stop the background processes of `running` and wait for them to end; the rows stay (only a confirmed "Stop and Delete" calls this). */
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
      if (!await sources.jobSharesFolder(host.configDir(), r.id)) continue;
      await this.deps.runClaude(['rm', r.id], await jobCwd(this.deps.cwdFor(r))).catch(() => undefined);
    }
  }

  /** True while any process of the session is alive; asked by `executeDelete` right before it moves files. */
  /**
   * True when a process of `sessionId` runs now. With `freshness.startedAfter` (after a stop) the listing must begin at this
   * check, not merely after the stop: a listing taken between the stop and the move could miss a process started since.
   */
  async isRunning(sessionId, freshness = {}) {
    const asked = freshness.startedAfter === undefined ? freshness : { ...freshness, startedAfter: Date.now() };
    return (await this.liveRows(sessionId, asked)).some((r) => model.hasPid(r) && host.alive(r.pid));
  }

  /**
   * Delete `s`. While it runs in a chat panel, a terminal or another window it is refused. While it runs only as background
   * jobs Familiar can stop, one question ("Stop and Delete") covers the stop and the delete. Otherwise: show the dry run,
   * confirm, remove its stopped row, move the files, offer Restore.
   */
  async run(s) {
    const title = model.labelOf(s);
    if (!ids.isSessionId(s.sessionId) || !ids.isAbsolutePath(s.cwd)) {
      notify.error(`"${title}" has no valid session id or folder, so it cannot be deleted.`);
      return;
    }
    if (this.beingHanded(s.sessionId)) {
      notify.warn(`"${title}" is being opened or moved already. Delete it again in a moment.`);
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
    if (running.length && !onlyStoppable(running)) {
      notify.warn(blockReason(rows, title));
      return;
    }
    if (running.length) {
      await this.stopAndDelete(s, rows, running, title);
      return;
    }
    const plan = await this.plan(s, rows, title);
    if (!plan) return;
    const details = [this.queuedNote([s]), this.summaryOf(plan), ...trash.formatPlan(plan, { maxLines: MAX_PLAN_LINES }), trash.HISTORY_NOTE].filter(Boolean);
    if (!await this.deps.confirm(`Delete "${title}"?`, details.join('\n'), DELETE)) return;
    if (this.deps.claim) await this.deps.claim(s);
    await this.execute(s, rows, plan, title);
  }

  /** The line about the queued messages of the sessions to delete, or undefined. O(sessions). */
  queuedNote(sessions) {
    return queuedLine(sessions.reduce((n, s) => n + (this.deps.queuedOf ? this.deps.queuedOf(s.sessionId) : 0), 0));
  }

  /** True while this window is opening or moving `sessionId` (the hand-off flows of Open and Move; `deps.handing`). */
  beingHanded(sessionId) {
    return Boolean(this.deps.handing && this.deps.handing.has(sessionId));
  }

  /**
   * Take hold of `s` for a stop and a delete: refuse while this window is opening or moving it, take the cross-window session
   * lock (another window starting it holds it), and mark it as in hand-off so Open and Move here step aside. Returns
   * `{ release }` (idempotent, never throws) or `{ why }`, a sentence that says why nothing was stopped or deleted.
   */
  async holdSession(s, title) {
    if (this.beingHanded(s.sessionId)) return { why: `"${title}" is being opened or moved already` };
    const unlock = this.deps.acquireLock ? await this.deps.acquireLock(s.sessionId).catch(() => undefined) : () => undefined;
    if (!unlock) return { why: `another window is starting "${title}" right now` };
    if (this.deps.handing) this.deps.handing.add(s.sessionId);
    return { release: async () => { if (this.deps.handing) this.deps.handing.delete(s.sessionId); await unlock(); } };
  }

  /** Run `task(report)` under a non-modal progress notification titled `title`; `report(message)` changes its text. It closes when the task settles. */
  withProgress(title, task) {
    return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title, cancellable: false }, (progress) => task((message) => progress.report({ message })));
  }

  /**
   * Delete a session whose every running process is a background job Familiar can stop. Nothing is stopped before the user
   * answers the one question; on yes: cancel a waiting Remove, hold the session (see `holdSession`) until the files have moved,
   * stop the jobs and wait for them to end, list again (a listing that began after the stop) and plan again, and go on only
   * when nothing runs and the plan holds nothing the user was not shown (`driftReason`).
   */
  async stopAndDelete(s, rows, running, title) {
    const plan = await this.plan(s, rows, title);
    if (!plan) return;
    const guard = await tasks.checkStopAll(running);
    const details = [guard && tasks.lossNote(guard), this.queuedNote([s]), this.summaryOf(plan), ...trash.formatPlan(plan, { maxLines: MAX_PLAN_LINES }), trash.HISTORY_NOTE].filter(Boolean);
    if (!await this.deps.confirm(`Stop and delete "${title}"?`, details.join('\n'), STOP_AND_DELETE)) return;
    if (this.deps.claim) await this.deps.claim(s);
    const { release, why } = await this.holdSession(s, title);
    if (!release) {
      notify.warn(`${why}, so nothing was stopped or deleted. Delete it again in a moment.`);
      return;
    }
    try {
      await this.stopThenDelete(s, rows, plan, running, title);
    } finally {
      await release();
    }
  }

  /** The stop (under a progress notification: it can take up to the stop timeout), then `afterStop`, then the delete. */
  async stopThenDelete(s, rows, plan, running, title) {
    const stopped = await this.withProgress(`Stopping "${text.forNotice(title)}"…`, () => this.stopRunning(running).then(() => true, (e) => {
      notify.error(`Could not stop "${title}", so nothing was deleted: ${cliMessage(e)}`);
      return false;
    }));
    if (!stopped) {
      this.deps.refresh();
      return;
    }
    const after = await this.afterStop(s, title, { rows, plan }, Date.now());
    if (after) await this.execute(s, after.rows, after.plan, title, { startedAfter: after.stoppedAt });
    else this.deps.refresh();
  }

  /**
   * After the stop (it ended at `stoppedAt`, a clock time): a listing that began after it and a fresh plan, compared with what the
   * user confirmed. Returns `{ rows, plan, stoppedAt }` to go on with, or
   * undefined after telling the user why nothing was deleted (the jobs stay stopped).
   */
  async afterStop(s, title, before, stoppedAt) {
    let rows;
    try {
      rows = await this.liveRows(s.sessionId, { startedAfter: stoppedAt });
    } catch (e) {
      notify.error(`"${title}" is stopped, but Delete cannot check that nothing else runs, so nothing was deleted: ${cliMessage(e)}`);
      return undefined;
    }
    const checked = await this.replan(s, title, before, rows);
    if (checked.problem) {
      notify.warn(`"${title}" is stopped but was not deleted: ${checked.problem}. Run Delete Session… again to see what it holds now.`);
      return undefined;
    }
    return { ...checked, stoppedAt };
  }

  /** The plan from `rows` (a listing taken after a stop) when it still fits what was confirmed (`before`: rows and plan), else `{ problem }`. */
  async replan(s, title, before, rows) {
    let plan;
    try {
      plan = await this.planFor(s, rows);
    } catch (e) {
      return { problem: `it cannot be planned any more: ${planFailure(e)}` };
    }
    const problem = driftReason(title, before, { rows, plan });
    return problem ? { problem } : { rows, plan };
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
      notify.error(`Cannot delete "${title}": ${planFailure(e)}`);
      return undefined;
    }
  }

  /** The count of files and where they go: the first line of the plan in the confirm dialog. */
  summaryOf(plan) {
    const files = plan.items.reduce((sum, i) => sum + i.files, 0);
    return trashLine(files, plan.trashRoot);
  }

  /** Remove the stopped rows, move the files, forget the groups and marks of `s`; throws when it cannot (the caller reports it). */
  async deleteOne(s, rows, plan, title, freshness = {}) {
    await this.removeRows(rows);
    const done = await trash.executeDelete(plan, { isRunning: () => this.isRunning(s.sessionId, freshness), title });
    this.deps.forget(s);
    return done;
  }

  async execute(s, rows, plan, title, freshness = {}) {
    try {
      const done = await this.deleteOne(s, rows, plan, title, freshness);
      this.offerRestore(s, title, done);
    } catch (e) {
      notify.error(`Delete failed: ${cliMessage(e)}`);
    } finally {
      this.deps.refresh();
    }
  }

  /**
   * Delete the sessions of a folder group or a custom group. Sessions open in a chat panel, a terminal or another window, or
   * that cannot be planned, are skipped and counted. Sessions that run only as background jobs are stopped first: the one
   * question says how many and names the busy ones. On yes the stops run (at most four at a time), one fresh listing follows,
   * and each stopped session is planned again and checked (`driftReason`); the moves run at most four at a time; one refresh
   * and one message at the end. The per-session flow (`plan`, `deleteOne`, the trash) is the one `run` uses.
   * O(n) time and space for n sessions, plus one listing and at most n transcript reads (the busy check, running sessions only).
   */
  async runMany(sessions, label, { folder } = {}) {
    let live;
    try {
      live = await this.deps.agents.list({ maxAgeMs: RECENT_LIST_MS });
    } catch (e) {
      notify.error(`Cannot check whether the sessions are running: ${cliMessage(e)}`);
      return;
    }
    const { items, skipped } = this.sortOut(sessions, live);
    const planned = (await util.mapLimit(items, CONCURRENCY, async (item) => ({ ...item, plan: await this.planQuietly(item) }))).filter((i) => i.plan);
    skipped.invalid += items.length - planned.length;
    const name = text.forNotice(label);
    const why = [skipped.running && `${skipped.running} running in a chat panel, a terminal or another window`, skipped.busy && `${skipped.busy} being opened or moved`].filter(Boolean);
    const skippedText = `skipped ${skipped.running + skipped.busy + skipped.invalid}${why.length ? ` (${why.join(', ')})` : ''}`;
    if (!planned.length) {
      notify.info(`Nothing to delete in "${name}": ${skippedText}.`);
      return;
    }
    const busy = await this.busyOf(planned);
    const stops = planned.filter((i) => i.running.length).length;
    const question = `Delete ${planned.length} session(s) of "${name}"?`;
    if (!await this.deps.confirm(question, this.manyDetail(planned, busy, stops, folder), stops ? STOP_AND_DELETE : DELETE)) return;
    if (this.deps.claim) for (const i of planned) await this.deps.claim(i.s);
    let results;
    try {
      results = await this.deleteAll(planned);
    } finally {
      this.deps.refresh();
    }
    const failed = results.filter(Boolean);
    const done = results.length - failed.length;
    const stopped = planned.filter((i, k) => i.running.length && !results[k]).length;
    const message = `Deleted ${done} of ${sessions.length} sessions of "${name}"${stopped ? ` (${stopped} stopped first)` : ''}; ${skippedText}${failed.length ? `; ${failed.length} failed: ${failed[0]}` : ''}. Restore Deleted Session brings them back.`;
    if (failed.length) notify.warn(message);
    else notify.info(message);
  }

  /**
   * Split `sessions` by the listing `live`: `items` (`{ s, rows, title, running }`: `running` holds the background rows to stop first, none
   * when nothing runs) and the counts of the skipped (invalid, being opened or moved by this window, or running where Familiar cannot stop them). O(sessions + live) with a map by session id.
   */
  sortOut(sessions, live) {
    const grouped = bySession(live);
    const items = [];
    const skipped = { running: 0, invalid: 0, busy: 0 };
    for (const s of sessions) {
      const rows = grouped.get(s.sessionId) || [];
      const running = rows.filter(isRunningRow);
      if (!ids.isSessionId(s.sessionId) || !ids.isAbsolutePath(s.cwd)) skipped.invalid += 1;
      else if (this.beingHanded(s.sessionId)) skipped.busy += 1;
      else if (running.length && !onlyStoppable(running)) skipped.running += 1;
      else items.push({ s, rows, title: model.labelOf(s), running });
    }
    return { items, skipped };
  }

  /** Map of the items to stop that are busy (working, with background tasks, or tasks that cannot be read) to their guard; one transcript read per running row, four sessions at a time. */
  async busyOf(planned) {
    const running = planned.filter((i) => i.running.length);
    const guards = await util.mapLimit(running, CONCURRENCY, (i) => tasks.checkStopAll(i.running));
    return new Map(running.flatMap((i, k) => (guards[k] ? [[i, guards[k]]] : [])));
  }

  /** The detail of the one question of Delete All: what is stopped first, who is busy, the files, the first titles (busy ones first), what stays. */
  manyDetail(planned, busy, stops, folder) {
    const files = planned.reduce((sum, i) => sum + i.plan.items.reduce((n, it) => n + it.files, 0), 0);
    const mark = (i) => (i.running.length ? ` (stopped first${busy.has(i) ? `; ${busy.get(i).unknown ? '' : 'still busy: '}${busy.get(i).reason}` : ''})` : '');
    const shown = [...planned.filter((i) => busy.has(i)), ...planned.filter((i) => !busy.has(i))];
    const titles = shown.slice(0, MAX_TITLES_SHOWN).map((i) => `· ${text.forNotice(i.title)}${mark(i)}`);
    const more = planned.length > MAX_TITLES_SHOWN ? [`and ${planned.length - MAX_TITLES_SHOWN} more`] : [];
    const stopLine = stops ? [`${stops} of them run in Background and are stopped first: each process ends after its current step is interrupted.`] : [];
    const kept = folder ? `Only the conversations are deleted: the folder ${folder} and its files stay.` : 'Only the conversations are deleted: no folder or project file is touched.';
    return [...stopLine, ...tasks.batchLossLines([...busy.values()]), ...[this.queuedNote(planned.map((i) => i.s))].filter(Boolean), trashLine(files, planned[0].plan.trashRoot), ...titles, ...more, '', kept, trash.HISTORY_NOTE].join('\n');
  }

  /**
   * The failure text (or undefined) of each of `planned`, in order. The running ones are held (`holdSession`: not while this window
   * opens or moves them, nor while another window starts them) and stopped first, four at a time, under a progress notification
   * (a stop can take up to the stop timeout); a session that cannot be held or stopped fails alone. Then one listing that began
   * after the last stop serves all of them: each is planned again and must pass `driftReason` before its files move, and its hold
   * ends when its files have moved. O(n + rows) time and space for n sessions and `rows` listed rows; one listing, never one per session.
   */
  async deleteAll(planned) {
    const failures = new Map();
    const releases = new Map();
    const toStop = planned.filter((i) => i.running.length);
    try {
      const stoppedAt = await this.stopAll(toStop, failures, releases);
      let fresh;
      if (toStop.length) {
        try {
          fresh = bySession(await this.deps.agents.list({ startedAfter: stoppedAt }));
        } catch (e) {
          for (const i of toStop) if (!failures.has(i)) failures.set(i, `"${i.title}" is stopped but cannot be checked: ${cliMessage(e)}`);
        }
      }
      return await util.mapLimit(planned, CONCURRENCY, async (i) => {
        try {
          return await this.deleteStopped(i, failures, fresh, stoppedAt);
        } finally {
          const release = releases.get(i);
          releases.delete(i);
          if (release) await release();
        }
      });
    } finally {
      for (const release of releases.values()) await release();
    }
  }

  /** Hold and stop the sessions of `toStop` (at most four at a time, with progress); failures and holds go to the maps; resolves the time the last stop ended. */
  async stopAll(toStop, failures, releases) {
    if (!toStop.length) return undefined;
    let done = 0;
    await this.withProgress(`Stopping ${toStop.length} session(s)…`, (report) => util.mapLimit(toStop, CONCURRENCY, async (i) => {
      const { release, why } = await this.holdSession(i.s, i.title);
      if (release) releases.set(i, release);
      try {
        if (!release) failures.set(i, `${why}, so it was not stopped or deleted`);
        else await this.stopRunning(i.running);
      } catch (e) {
        failures.set(i, `could not stop "${i.title}": ${cliMessage(e)}`);
      }
      done += 1;
      report(`${done} of ${toStop.length} done`);
    }));
    return Date.now();
  }

  /** The failure text of one item of `deleteAll` (undefined when its files moved): a stopped one is planned again from `fresh` first. */
  async deleteStopped(i, failures, fresh, stoppedAt) {
    if (failures.has(i)) return failures.get(i);
    let { rows, plan } = i;
    if (i.running.length) {
      const checked = await this.replan(i.s, i.title, i, fresh.get(i.s.sessionId) || []);
      if (checked.problem) return `"${i.title}" is stopped but was not deleted: ${checked.problem}`;
      ({ rows, plan } = checked);
    }
    return this.deleteOne(i.s, rows, plan, i.title, { maxAgeMs: RECENT_LIST_MS, startedAfter: i.running.length ? stoppedAt : undefined }).then(() => undefined, (e) => cliMessage(e));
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
