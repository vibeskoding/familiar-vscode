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

const STOP_AND_DELETE = 'Stop and Delete';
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

/** True while a row listed after a stop still has a live process: a chat panel, or a pid that still answers (a listing may be a moment old). */
const stillRuns = (r) => Boolean(r.inPanel || r.inOtherWindow || (r.pid && host.alive(r.pid)));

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
 * The deletion flow. `deps`: agents (AgentsSource), cwdFor(s), runClaude(args, cwd), confirm(message, detail, button) (one question, true
 * only when the button was chosen), stopJob(row) (stops a job and waits for it to end), forget(s) (drop groups and archive marks),
 * refresh(), and optionally claim(s) (cancels a waiting Remove from Background).
 */
class Deletion {
  constructor(deps) {
    this.deps = deps;
  }

  /** Live rows of one session from an agents listing (a fresh one unless `maxAgeMs` allows a recent one). */
  async liveRows(sessionId, maxAgeMs = 0) {
    return (await this.deps.agents.list({ maxAgeMs })).filter((r) => r.sessionId === sessionId);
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
      await this.deps.runClaude(['rm', r.id], jobCwd(this.deps.cwdFor(r))).catch(() => undefined);
    }
  }

  /** True while any process of the session is alive; asked by `executeDelete` right before it moves files. */
  async isRunning(sessionId, maxAgeMs = 0) {
    return (await this.liveRows(sessionId, maxAgeMs)).some((r) => r.pid && host.alive(r.pid));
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
    const details = [this.summaryOf(plan), ...trash.formatPlan(plan, { maxLines: MAX_PLAN_LINES }), trash.HISTORY_NOTE];
    if (!await this.deps.confirm(`Delete "${title}" permanently?`, details.join('\n'), DELETE)) return;
    if (this.deps.claim) await this.deps.claim(s);
    await this.execute(s, rows, plan, title);
  }

  /** The first guard that says stopping `running` would end work in flight, or undefined. One transcript read per row (a session has one or two). */
  async busyGuard(running) {
    for (const r of running) {
      const guard = await tasks.checkStop(r);
      if (!guard.ok) return guard;
    }
    return undefined;
  }

  /**
   * Delete a session whose every running process is a background job Familiar can stop. Nothing is stopped before the user
   * answers the one question; on yes: cancel a waiting Remove, stop the jobs and wait for them to end, list again and plan
   * again, and go on only when nothing runs and the plan holds nothing the user was not shown (`driftReason`).
   */
  async stopAndDelete(s, rows, running, title) {
    const plan = await this.plan(s, rows, title);
    if (!plan) return;
    const guard = await this.busyGuard(running);
    const details = [guard && tasks.lossNote(guard), this.summaryOf(plan), ...trash.formatPlan(plan, { maxLines: MAX_PLAN_LINES }), trash.HISTORY_NOTE].filter(Boolean);
    if (!await this.deps.confirm(`Stop and delete "${title}" permanently?`, details.join('\n'), STOP_AND_DELETE)) return;
    if (this.deps.claim) await this.deps.claim(s);
    try {
      await this.stopRunning(running);
    } catch (e) {
      notify.error(`Could not stop "${title}", so nothing was deleted: ${cliMessage(e)}`);
      this.deps.refresh();
      return;
    }
    const after = await this.afterStop(s, title, { rows, plan });
    if (after) await this.execute(s, after.rows, after.plan, title);
    else this.deps.refresh();
  }

  /**
   * After the stop: a fresh listing and plan, compared with what the user confirmed. Returns `{ rows, plan }` to go on with, or
   * undefined after telling the user why nothing was deleted (the jobs stay stopped).
   */
  async afterStop(s, title, before) {
    let rows;
    try {
      rows = await this.liveRows(s.sessionId);
    } catch (e) {
      notify.error(`"${title}" is stopped, but Delete cannot check that nothing else runs, so nothing was deleted: ${cliMessage(e)}`);
      return undefined;
    }
    const checked = await this.replan(s, title, before, rows);
    if (checked.problem) {
      notify.warn(`"${title}" is stopped but was not deleted: ${checked.problem}. Run Delete Permanently again to see what it holds now.`);
      return undefined;
    }
    return checked;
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
    const skippedText = `skipped ${skipped.running + skipped.invalid}${skipped.running ? ` (${skipped.running} running in a chat panel, a terminal or another window)` : ''}`;
    if (!planned.length) {
      notify.info(`Nothing to delete in "${name}": ${skippedText}.`);
      return;
    }
    const busy = await this.busyOf(planned);
    const stops = planned.filter((i) => i.running.length).length;
    const question = `Delete ${planned.length} session(s) of "${name}" permanently?`;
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
   * when nothing runs) and the counts of the skipped (invalid, or running where Familiar cannot stop them). O(sessions + live) with a map by session id.
   */
  sortOut(sessions, live) {
    const grouped = bySession(live);
    const items = [];
    const skipped = { running: 0, invalid: 0 };
    for (const s of sessions) {
      const rows = grouped.get(s.sessionId) || [];
      const running = rows.filter(isRunningRow);
      if (!ids.isSessionId(s.sessionId) || !ids.isAbsolutePath(s.cwd)) skipped.invalid += 1;
      else if (running.length && !onlyStoppable(running)) skipped.running += 1;
      else items.push({ s, rows, title: model.labelOf(s), running });
    }
    return { items, skipped };
  }

  /** Map of the items to stop that are busy (working, or with background tasks) to their reason; one transcript read per running session, four at a time. */
  async busyOf(planned) {
    const running = planned.filter((i) => i.running.length);
    const guards = await util.mapLimit(running, CONCURRENCY, (i) => this.busyGuard(i.running));
    return new Map(running.flatMap((i, k) => (guards[k] ? [[i, guards[k].reason]] : [])));
  }

  /** The detail of the one question of Delete All: what is stopped first, who is busy, the files, the first titles (busy ones first), what stays. */
  manyDetail(planned, busy, stops, folder) {
    const files = planned.reduce((sum, i) => sum + i.plan.items.reduce((n, it) => n + it.files, 0), 0);
    const mark = (i) => (i.running.length ? ` (stopped first${busy.has(i) ? `; still busy: ${busy.get(i)}` : ''})` : '');
    const shown = [...planned.filter((i) => busy.has(i)), ...planned.filter((i) => !busy.has(i))];
    const titles = shown.slice(0, MAX_TITLES_SHOWN).map((i) => `· ${text.forNotice(i.title)}${mark(i)}`);
    const more = planned.length > MAX_TITLES_SHOWN ? [`and ${planned.length - MAX_TITLES_SHOWN} more`] : [];
    const stopLine = stops ? [`${stops} of them run in Background and are stopped first: each process ends after its current step is interrupted.`] : [];
    const busyLine = busy.size ? [`${busy.size} of them ${busy.size === 1 ? 'is' : 'are'} still busy: stopping ends that work and it is not restored.`] : [];
    const kept = folder ? `Only the conversations are deleted: the folder ${folder} and its files stay.` : 'Only the conversations are deleted: no folder or project file is touched.';
    return [...stopLine, ...busyLine, `${files} file(s) move to ${planned[0].plan.trashRoot}, where Restore Deleted Session finds them:`, ...titles, ...more, '', kept, trash.HISTORY_NOTE].join('\n');
  }

  /**
   * The failure text (or undefined) of each of `planned`, in order. The running ones are stopped first (a failed stop ends only that
   * session), then one fresh listing serves all of them: each is planned again and must pass `driftReason` before its files move.
   * O(n + rows) time and space for n sessions and `rows` listed rows; one listing, never one per session.
   */
  async deleteAll(planned) {
    const failures = new Map();
    const toStop = planned.filter((i) => i.running.length);
    await util.mapLimit(toStop, CONCURRENCY, (i) => this.stopRunning(i.running).catch((e) => failures.set(i, `could not stop "${i.title}": ${cliMessage(e)}`)));
    let fresh;
    if (toStop.length) {
      try {
        fresh = bySession(await this.deps.agents.list());
      } catch (e) {
        for (const i of toStop) if (!failures.has(i)) failures.set(i, `"${i.title}" is stopped but cannot be checked: ${cliMessage(e)}`);
      }
    }
    return util.mapLimit(planned, CONCURRENCY, async (i) => {
      if (failures.has(i)) return failures.get(i);
      let { rows, plan } = i;
      if (i.running.length) {
        const checked = await this.replan(i.s, i.title, i, fresh.get(i.s.sessionId) || []);
        if (checked.problem) return `"${i.title}" is stopped but was not deleted: ${checked.problem}`;
        ({ rows, plan } = checked);
      }
      return this.deleteOne(i.s, rows, plan, i.title, RECENT_LIST_MS).then(() => undefined, (e) => cliMessage(e));
    });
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
