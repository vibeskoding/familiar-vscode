'use strict';
// Remove from Background as a true undo. The row leaves Background at once, but `claude rm` runs only when the restore
// window ends without a Restore: `rm` kills running work and deletes a job's own worktree, and a job created afterwards
// could bring neither back. Pending removals are kept in global state (one key each, with their deadline), so a reload of
// the window inside the window loses none of them and a removal never waits longer than it was promised.
const notify = require('./notify');
const { ids, model } = require('../core');

const KEY_PREFIX = 'familiar.removal.';
const RESTORE = 'Restore';
const MAX_JOBS = 64;
/** An environment variable may only shorten the restore window (the end-to-end tests use it); it can never extend it. */
const WINDOW_ENV = 'FAMILIAR_RESTORE_WINDOW_MS';

/** The restore window in ms: 60 s, or the positive integer of FAMILIAR_RESTORE_WINDOW_MS when that is shorter. */
function restoreWindowMs(env = process.env) {
  const n = Number(env[WINDOW_ENV]);
  return Number.isSafeInteger(n) && n > 0 && n < notify.CONFIRM_TIMEOUT_MS ? n : notify.CONFIRM_TIMEOUT_MS;
}

/**
 * True for a persisted removal that is safe to act on: its ids go straight into argv, so every job id is checked again, and
 * a deadline further away than the window (a clock set back) is not trusted: such an entry is dropped, which restores the row.
 */
function validEntry(e, now) {
  return Boolean(e) && typeof e === 'object' && typeof e.key === 'string' && e.key !== '' && typeof e.title === 'string'
    && Number.isFinite(e.dueAt) && e.dueAt - now <= notify.CONFIRM_TIMEOUT_MS
    && Array.isArray(e.jobs) && e.jobs.length > 0 && e.jobs.length <= MAX_JOBS && e.jobs.every((id) => ids.isJobId(id))
    && (e.cwd === undefined || typeof e.cwd === 'string');
}

/**
 * The pending removals of this window. `deps`: life (Lifecycle: every timer goes through it), memento (global state),
 * runJob(verb, id, cwd), refresh() (asks for a fresh agents listing), redraw(), describe(error), status(text), and optionally
 * windowMs and now(). Time and space of `load` are O(K) for K keys of the extension; everything else is O(jobs of one session).
 *
 * A removal is in one of three places: `entries` (waiting for its deadline; Restore possible), `settling` (its `claude rm` ran
 * or is running; the row stays hidden until a listing taken after that no longer needs hiding), or gone.
 */
class Removals {
  constructor(deps) {
    this.deps = deps;
    this.windowMs = deps.windowMs || restoreWindowMs();
    this.now = deps.now || Date.now;
    this.entries = new Map();
    this.timers = new Map();
    this.settling = new Map();
  }

  /** True for a background row that is waiting to be removed or is being removed: Background must not show it. O(1). */
  hides(s) {
    if (!s || s.kind !== 'background') return false;
    const key = model.keyOf(s);
    return this.entries.has(key) || this.settling.has(key);
  }

  /** Write (or, with undefined, delete) the persisted removal of `key`; a failed write is not fatal. */
  write(key, entry) {
    return Promise.resolve(this.deps.memento.update(KEY_PREFIX + key, entry)).then(() => undefined, () => undefined);
  }

  read(key) {
    const entry = this.deps.memento.get(KEY_PREFIX + key);
    return validEntry(entry, this.now()) && entry.key === key ? entry : undefined;
  }

  /**
   * Read the persisted removals again (another window may have restored or run one) and give each a timer: one that is due
   * runs at once, one that is not keeps its remaining time. Entries that are not valid are deleted.
   */
  load() {
    const { memento, life } = this.deps;
    const now = this.now();
    const found = new Map();
    for (const memoKey of memento.keys()) {
      if (!memoKey.startsWith(KEY_PREFIX)) continue;
      const entry = memento.get(memoKey);
      if (validEntry(entry, now) && memoKey === KEY_PREFIX + entry.key) found.set(entry.key, entry);
      else this.write(memoKey.slice(KEY_PREFIX.length), undefined);
    }
    this.entries = found;
    for (const [key, timer] of this.timers) {
      if (found.has(key) && found.get(key).dueAt === timer.dueAt) continue;
      life.clearTimeout(timer.handle);
      this.timers.delete(key);
    }
    for (const entry of found.values()) if (!this.timers.has(entry.key)) this.arm(entry, now);
  }

  arm(entry, now) {
    const handle = this.deps.life.setTimeout(() => this.fire(entry.key, entry.dueAt), Math.max(entry.dueAt - now, 0));
    if (handle) this.timers.set(entry.key, { dueAt: entry.dueAt, handle });
  }

  /** Activation: pick up the removals a reload interrupted and offer Restore again for those still inside their window. */
  start() {
    this.load();
    const now = this.now();
    for (const entry of this.entries.values()) if (entry.dueAt > now) this.offer(entry);
  }

  /**
   * Remove from Background: hide the row at once, persist the removal and tell the user, with a Restore button. Refuses a row
   * without a valid job id (the id goes into argv). `cwd`: where the `claude rm` of its jobs runs.
   */
  async remove(s, cwd) {
    if (!ids.isJobId(s.id)) {
      notify.error(`"${model.labelOf(s)}" has no valid background id.`);
      return;
    }
    const jobs = [...new Set([s.id, ...(s.hiddenJobs || [])].filter((id) => ids.isJobId(id)))].slice(0, MAX_JOBS);
    const entry = { key: model.keyOf(s), title: model.labelOf(s), jobs, cwd, dueAt: this.now() + this.windowMs };
    await this.write(entry.key, entry);
    this.load();
    this.deps.redraw();
    this.offer(entry);
  }

  /** The notification with the Restore button. Its click is checked against the stored deadline, never trusted on its own. */
  offer(entry) {
    const { life } = this.deps;
    Promise.resolve(notify.info(`Removed "${entry.title}" from Background.`, RESTORE))
      .then((choice) => (choice === RESTORE && !life.disposed ? this.restore(entry) : undefined))
      .catch(() => undefined);
  }

  /** Show the row again: nothing was stopped or deleted. After the deadline (or once run, restored or replaced) it only says so. */
  async restore(entry) {
    const current = this.read(entry.key);
    if (!current || current.dueAt !== entry.dueAt || this.now() >= current.dueAt) {
      notify.info(`The time to restore "${entry.title}" has passed, so nothing was done.`);
      return;
    }
    await this.drop(current);
    this.deps.status(`restored "${current.title}" in Background`);
  }

  /** Forget a waiting removal: its timer, its persisted entry and its hiding. */
  async drop(entry) {
    const timer = this.timers.get(entry.key);
    if (timer) this.deps.life.clearTimeout(timer.handle);
    this.timers.delete(entry.key);
    this.entries.delete(entry.key);
    await this.write(entry.key, undefined);
    this.deps.redraw();
  }

  /**
   * Another action on the session (Open, Attach, Move, Rename, Restart, Delete) cancels its waiting removal: the user is
   * working with it again, and a `claude rm` later would kill what they just started. No-op when nothing waits. O(1).
   */
  async cancel(s) {
    const entry = s && this.entries.get(model.keyOf(s));
    if (!entry) return;
    await this.drop(entry);
    this.deps.status(`"${entry.title}" stays in Background`);
  }

  /** The deadline passed: run `claude rm` for each job, unless another window restored or ran this removal meanwhile. */
  async fire(key, dueAt) {
    this.timers.delete(key);
    const entry = this.read(key);
    if (!entry || entry.dueAt !== dueAt) {
      this.load();
      this.deps.redraw();
      return;
    }
    const task = { title: entry.title, jobs: entry.jobs, doneAt: undefined, failure: undefined };
    // Hidden before the entry is deleted, so the row never shows in between.
    this.settling.set(key, task);
    this.entries.delete(key);
    await this.write(key, undefined);
    const failures = [];
    for (const id of entry.jobs) {
      try {
        await this.deps.runJob('rm', id, entry.cwd);
      } catch (e) {
        failures.push(this.deps.describe(e));
      }
    }
    task.failure = failures[0];
    task.doneAt = this.now();
    this.deps.refresh();
  }

  /**
   * A listing that began at `freshSince` (ms) or later and returned `listed`: every removal that finished by then is settled and
   * its row hidden no more. A removal whose `claude rm` failed and whose job is still listed is reported (the row is back). O(listed).
   */
  settle(freshSince, listed) {
    const present = new Set(listed.filter((s) => s.kind === 'background').map((s) => s.id));
    for (const [key, task] of this.settling) {
      if (task.doneAt === undefined || task.doneAt > freshSince) continue;
      this.settling.delete(key);
      if (task.failure && task.jobs.some((id) => present.has(id))) notify.warn(`Could not remove "${task.title}" from Background: ${task.failure}`);
    }
  }
}

module.exports = { Removals, restoreWindowMs, validEntry, KEY_PREFIX, WINDOW_ENV };
