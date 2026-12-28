'use strict';
// Actions on a whole group: a folder group (Background or Archived grouped by folder), a folder of Projects with the folders below it,
// or a custom group of Background (it has no folder, so no `path`): each applies to the sessions it is meaningful for, never to the folder on disk; skips the rest with a count, asks once when it is destructive, runs at most four calls at a time and refreshes once.
// The per-session work is the extension's own: `runJob` (claude stop / rm), `host.killProcess`, the Deletion flow and Moving.
const notify = require('./notify');
const { host, ids, model, tasks, text, util } = require('../core');
const { cwdFor } = require('./editor');
const { cliMessage } = require('./cli');
const { REASONS, queuedLine } = require('../core/session-events');

const CONCURRENCY = 4;
const MAX_TITLES_SHOWN = 8;
const { BUSY_WHY, UNREADABLE_WHY } = tasks;

const isBackground = (s) => s.kind === 'background';
const hasProcess = (s) => model.isRunningJob(s) && ids.isJobId(s.id);

/**
 * `deps`: confirm(message, detail, button), runJob(verb, id, cwd), stopJob(row), store (Store), isArchived(session, snapshot),
 * deletion (Deletion), moving (Moving), refresh(), and optionally events (SessionEvents) and queuedOf(sessionId).
 */
class GroupActions {
  constructor(deps) {
    this.deps = deps;
  }

  /**
   * Run one action over `folder.sessions` (`{ label, sessions }` of a group node; `path` only for a folder). `spec`: `verb`/`past` (words), `eligible`
   * (session -> bool), `why` (the reason the others are skipped, e.g. `not running`), `detail` (what a confirmation adds; none = no confirmation),
   * `each` (one session) or `bulk` (all at once), and `guard` for actions that end a process: `skip` leaves out the sessions
   * that are working or have background tasks (counted as skipped), `confirm` keeps them and names their work in the one question.
   * One transcript read per running session, at most four at a time. Resolves nothing; the user is told the outcome in one message.
   */
  async apply(folder, spec) {
    const label = text.forNotice(folder.label);
    const total = folder.sessions.length;
    let list = folder.sessions.filter(spec.eligible);
    const notes = new Map();
    let held = 0;
    let unreadable = 0;
    if (spec.guard && list.length) {
      const checks = await util.mapLimit(list, CONCURRENCY, (s) => tasks.checkStop(s));
      if (spec.guard === 'skip') {
        const free = list.filter((_, i) => checks[i].ok);
        unreadable = checks.filter((c) => !c.ok && c.unknown).length;
        held = list.length - free.length - unreadable;
        list = free;
      } else {
        list.forEach((s, i) => { if (!checks[i].ok) notes.set(s, checks[i]); });
      }
    }
    const skipped = total - list.length - held - unreadable;
    if (!list.length) {
      const why = [skipped && spec.why, held && BUSY_WHY, unreadable && UNREADABLE_WHY].filter(Boolean).join(', ');
      notify.info(`Nothing to ${spec.verb.toLowerCase()} in "${label}": ${text.plural(total, 'session')} skipped (${why}).`);
      return;
    }
    if (spec.detail && !await this.askOnce(spec, label, list, notes)) return;
    let failures = [];
    try {
      if (spec.bulk) await spec.bulk(list);
      else failures = (await util.mapLimit(list, CONCURRENCY, (s) => spec.each(s).then(() => undefined, (e) => cliMessage(e)))).filter(Boolean);
    } finally {
      this.deps.refresh();
    }
    const parts = [`${spec.past} ${list.length - failures.length} of ${total} sessions of "${label}"`];
    if (skipped) parts.push(`skipped ${skipped} (${spec.why})`);
    if (held) parts.push(`skipped ${held} (${BUSY_WHY})`);
    if (unreadable) parts.push(`skipped ${unreadable} (${UNREADABLE_WHY})`);
    if (failures.length) parts.push(`${failures.length} failed: ${failures[0]}`);
    const message = `${parts.join('; ')}.`;
    if (failures.length) notify.warn(message);
    else notify.info(message);
  }

  /** The one question (a notification) of a destructive action: the folder, the count, the first titles (with the work in flight, if any), and what the action does. */
  askOnce(spec, label, list, notes = new Map()) {
    const titles = list.slice(0, MAX_TITLES_SHOWN).map((s) => `· ${text.forNotice(model.labelOf(s))}${notes.has(s) ? ` (${notes.get(s).reason})` : ''}`);
    const more = list.length > MAX_TITLES_SHOWN ? [`and ${list.length - MAX_TITLES_SHOWN} more`] : [];
    const busy = notes.size ? [...tasks.batchLossLines([...notes.values()]), ''] : [];
    const queued = spec.discards && this.deps.queuedOf ? queuedLine(list.reduce((n, s) => n + this.deps.queuedOf(s.sessionId), 0)) : undefined;
    return this.deps.confirm(`${spec.verb} ${text.plural(list.length, 'session')} of "${label}"?`, [spec.detail, ...(queued ? [queued] : []), '', ...busy, ...titles, ...more].join('\n'), spec.verb);
  }

  stop(folder) {
    return this.apply(folder, {
      verb: 'Stop', past: 'Stopped', eligible: hasProcess, why: 'not running', guard: 'skip',
      detail: 'Each process ends after its current step is interrupted. The conversations saved so far are kept.',
      each: async (s) => {
        if (!await this.deps.stopJob(s)) throw new Error('the process did not stop');
      },
    });
  }

  kill(folder) {
    return this.apply(folder, {
      // Kill needs a process id: a job listed as working without one cannot be killed here, and is counted as skipped.
      verb: 'Kill', past: 'Killed', eligible: (s) => hasProcess(s) && model.hasPid(s), why: 'not running', guard: 'confirm',
      detail: 'SIGKILL: each process ends at once, mid-step. The conversations saved so far are kept.',
      each: (s) => host.killProcess(s.pid, s.startKey),
    });
  }

  remove(folder) {
    return this.apply(folder, {
      verb: 'Remove', past: 'Removed', eligible: (s) => isBackground(s) && ids.isJobId(s.id), why: 'not in the agent view',
      detail: 'The conversations stay in Projects and claude --resume. A worktree is deleted only when that is safe.',
      discards: true,
      each: async (s) => {
        await this.deps.runJob('rm', s.id, cwdFor(s));
        if (this.deps.events) this.deps.events.gone(s.sessionId, REASONS.dismissed, { purge: true });
      },
    });
  }

  archive(folder) {
    const snapshot = this.deps.store.get();
    return this.apply(folder, {
      verb: 'Archive', past: 'Archived', eligible: (s) => isBackground(s) && !this.deps.isArchived(s, snapshot), why: 'not in Background, or already archived',
      bulk: (list) => this.deps.store.update((st) => { for (const s of list) st.archived[model.keyOf(s)] = Date.now(); }),
    });
  }

  unarchive(folder) {
    const snapshot = this.deps.store.get();
    return this.apply(folder, {
      verb: 'Unarchive', past: 'Unarchived', eligible: (s) => isBackground(s) && this.deps.isArchived(s, snapshot), why: 'not archived',
      bulk: (list) => this.deps.store.update((st) => {
        for (const s of list) {
          const k = model.keyOf(s);
          delete st.archived[k];
          delete st.assign[k];
          st.unarchivedAt[k] = Date.now();
        }
      }),
    });
  }

  /** Delete for every session of the folder: the Deletion flow skips the running ones and asks once; the folder stays. */
  deletePermanently(folder) {
    return this.deps.deletion.runMany(folder.sessions, folder.label, { folder: folder.path });
  }

  /** Move All to This Project for the sessions of another folder: pick the folder (if several), ask once, move. */
  async moveHere(folder) {
    const target = await this.deps.moving.targetFolder();
    if (target) await this.deps.moving.moveMany(folder.sessions, target, { ask: 'always', here: true });
  }

  /** Move All to Folder…: pick any folder (this window's, another session's, or Browse…), ask once, move every session there. */
  async moveToFolder(folder) {
    const target = await this.deps.moving.pickFolder(folder.path);
    if (target) await this.deps.moving.moveMany(folder.sessions, target, { ask: 'always' });
  }
}

module.exports = { GroupActions };
