'use strict';
// Dismiss as a true undo. The row leaves Background at once, but `claude rm` runs only when the restore
// window ends without a Restore: `rm` kills running work and deletes a job's own worktree when Claude Code finds that safe,
// and a job created afterwards could bring neither back. Pending removals are kept in global state (one key each, with their
// deadline), so a reload of the window inside the window loses none of them and a removal never waits longer than promised.
// Before it runs, a removal is checked against a fresh listing: if the session is in use again, nothing is removed.
const notify = require('./notify');
const { ids, model } = require('../core');
const { REASONS, queuedLine } = require('../core/session-events');

const KEY_PREFIX = 'familiar.removal.';
/** Workspace state: the removals this window wrote (key -> deadline), so only that window offers Restore again after a reload. */
const LOCAL_KEY = 'familiar.removedHere';
const RESTORE = 'Restore';
const MAX_JOBS = 64;
const MIN_WINDOW_MS = 500;
const LOCK_RETRY_MS = 1000;
/** A test hook: honoured outside production only, as a plain decimal integer, never above the real window and never below MIN_WINDOW_MS. */
const WINDOW_ENV = 'FAMILIAR_RESTORE_WINDOW_MS';

/**
 * The restore window in ms: 60 s (notify.CONFIRM_TIMEOUT_MS). With `allowEnv` (the extension is not running as a production
 * install) FAMILIAR_RESTORE_WINDOW_MS may shorten it: a plain decimal integer, at least MIN_WINDOW_MS, below the real window.
 */
function restoreWindowMs(env = process.env, { allowEnv = false } = {}) {
  const raw = env[WINDOW_ENV];
  if (!allowEnv || typeof raw !== 'string' || !/^[1-9]\d{0,9}$/.test(raw)) return notify.CONFIRM_TIMEOUT_MS;
  const n = Number(raw);
  return n >= notify.CONFIRM_TIMEOUT_MS ? notify.CONFIRM_TIMEOUT_MS : Math.max(n, MIN_WINDOW_MS);
}

/**
 * True for a persisted removal that is safe to act on: its ids go straight into argv, so every job id is checked again, and
 * a deadline further away than the window (a clock set back) is not trusted: such an entry is dropped, which restores the row.
 */
function validEntry(e, now) {
  return Boolean(e) && typeof e === 'object' && typeof e.key === 'string' && e.key !== '' && typeof e.title === 'string'
    && Number.isFinite(e.dueAt) && e.dueAt - now <= notify.CONFIRM_TIMEOUT_MS
    && Array.isArray(e.jobs) && e.jobs.length > 0 && e.jobs.length <= MAX_JOBS && e.jobs.every((id) => ids.isJobId(id))
    && (e.sessionId === undefined || typeof e.sessionId === 'string')
    && (e.pid === undefined || Number.isSafeInteger(e.pid)) && (e.startKey === undefined || typeof e.startKey === 'string');
}

/**
 * The pending removals of this window. `deps`: life (Lifecycle: every timer goes through it), memento (global state), local
 * (workspace state), runJob(verb, id, cwd), list() (a fresh agents listing), lock(sessionId) (the cross-process session lock:
 * a release function, or undefined when another process holds it), refresh() (asks for a fresh listing), redraw(),
 * describe(error), status(text), and optionally events (SessionEvents), queuedOf(sessionId), windowMs and now(). `claude rm` runs from the home folder (it names its job by
 * id), never from the session's folder, whatever the workspace trust. Time and space of `load` are O(K) for K keys of the
 * extension; everything else is O(jobs of one session).
 *
 * A removal is in one of three places: `entries` (waiting for its deadline; Restore possible), `settling` (its `claude rm` ran
 * or is running; the row stays hidden until a listing taken after that no longer needs hiding), or gone.
 */
class Removals {
  constructor(deps) {
    this.deps = deps;
    this.windowMs = deps.windowMs || notify.CONFIRM_TIMEOUT_MS;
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

  /** The keys of the sessions whose row is hidden now (waiting to be removed or being removed): part of what the views are built from. O(entries). */
  hiddenKeys() {
    return [...this.entries.keys(), ...this.settling.keys()];
  }

  /** Write (or, with undefined, delete) the persisted removal of `key`; resolves whether it was saved. */
  write(key, entry) {
    return Promise.resolve(this.deps.memento.update(KEY_PREFIX + key, entry)).then(() => true, () => false);
  }

  read(key) {
    const entry = this.deps.memento.get(KEY_PREFIX + key);
    return validEntry(entry, this.now()) && entry.key === key ? entry : undefined;
  }

  /** The removals this window wrote, `{ key: deadline }`. */
  written() {
    return this.deps.local.get(LOCAL_KEY) || {};
  }

  /** True when the removal is overdue by more than the restore window (VS Code was closed, or the machine slept): it is not run any more. */
  lapsed(entry) {
    return this.now() - entry.dueAt > this.windowMs;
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
    for (const entry of found.values()) if (!this.timers.has(entry.key)) this.schedule(entry, Math.max(entry.dueAt - now, 0));
  }

  schedule(entry, delayMs) {
    const old = this.timers.get(entry.key);
    if (old) this.deps.life.clearTimeout(old.handle);
    const handle = this.deps.life.setTimeout(() => this.fire(entry.key, entry.dueAt), delayMs);
    if (handle) this.timers.set(entry.key, { dueAt: entry.dueAt, handle });
  }

  /**
   * Activation: pick up the removals a reload interrupted. One still inside its window offers Restore again, but only in the
   * window that wrote it (another window that activates meanwhile stays quiet). One overdue by more than the window (VS Code
   * was closed meanwhile) is NOT run: the session may have been used since, so the row is shown again and the user is told once
   * and can remove it again. One overdue by less runs at once after the same fresh check as any other.
   */
  async start() {
    this.load();
    const now = this.now();
    const mine = this.written();
    const lapsed = [...this.entries.values()].filter((e) => this.lapsed(e));
    for (const entry of this.entries.values()) {
      if (entry.dueAt > now && mine[entry.key] === entry.dueAt) this.offer(entry);
      else if (entry.dueAt <= now && !this.lapsed(entry)) this.deps.status(`dismissing "${entry.title}" from Background, as you asked just before this window closed`);
    }
    const keep = Object.fromEntries(Object.entries(mine).filter(([key, dueAt]) => this.entries.has(key) && this.entries.get(key).dueAt === dueAt));
    if (Object.keys(keep).length !== Object.keys(mine).length) this.deps.local.update(LOCAL_KEY, keep);
    if (!lapsed.length) return;
    await Promise.all(lapsed.map((e) => this.drop(e)));
    const what = lapsed.length === 1 ? `"${lapsed[0].title}"` : `${lapsed.length} sessions`;
    notify.info(`Dismissing ${what} did not finish before the last session ended, so ${lapsed.length === 1 ? 'it stays' : 'they stay'} in Background. Dismiss ${lapsed.length === 1 ? 'it' : 'them'} again if you still want that.`);
  }

  /**
   * Dismiss: hide the row at once, persist the removal and tell the user, with a Restore button. Refuses a row
   * without a valid job id (the id goes into argv), and one whose removal could not be saved (nothing is hidden then).
   */
  async remove(s) {
    if (!ids.isJobId(s.id)) {
      notify.error(`"${model.labelOf(s)}" has no valid background id.`);
      return;
    }
    const jobs = [...new Set([s.id, ...(s.hiddenJobs || [])].filter((id) => ids.isJobId(id)))].slice(0, MAX_JOBS);
    // The process the user saw is recorded: a different one at the deadline means the job was used again.
    const entry = {
      key: model.keyOf(s), title: model.labelOf(s), jobs, sessionId: s.sessionId, pid: s.pid, startKey: s.startKey, dueAt: this.now() + this.windowMs,
    };
    if (!await this.write(entry.key, entry)) {
      notify.error(`Could not dismiss "${entry.title}": Familiar could not save the removal, so nothing was changed.`);
      return;
    }
    // Only the offer after a reload depends on this record: a failed write must not undo a removal that is saved.
    await Promise.resolve(this.deps.local.update(LOCAL_KEY, { ...this.written(), [entry.key]: entry.dueAt })).catch(() => undefined);
    this.load();
    this.deps.redraw();
    this.publishGone(entry, { purge: false });
    this.offer(entry);
  }

  publishGone(entry, options) {
    if (this.deps.events) this.deps.events.gone(entry.sessionId, REASONS.dismissed, options);
  }

  publishBack(entry) {
    if (this.deps.events) this.deps.events.back(entry.sessionId);
  }

  /** The notification with the Restore button. Its click is checked against the stored deadline, never trusted on its own. */
  offer(entry) {
    const { life } = this.deps;
    const queued = queuedLine(this.deps.queuedOf ? this.deps.queuedOf(entry.sessionId) : 0);
    Promise.resolve(notify.info([`Dismissed "${entry.title}" from Background.`, queued].filter(Boolean).join(' '), RESTORE))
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
    this.publishBack(current);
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
   * The one hook every use of a session goes through, at the place where the work happens (an open, an attach, a hand-off, a
   * move whoever asks for it, a delete): it cancels the session's waiting removal, whether this window or another wrote it,
   * since a `claude rm` later would end what the user just started. True when one was cancelled; a no-op when nothing waits.
   * What escapes it (use outside Familiar) is caught by the fresh check in `fire`. O(1).
   */
  async cancel(s) {
    if (!s) return false;
    const key = model.keyOf(s);
    const entry = this.entries.get(key) || this.read(key);
    if (!entry) return false;
    await this.drop(entry);
    this.deps.status(`"${entry.title}" stays in Background`);
    return true;
  }

  /**
   * The deadline passed. One window runs it: the session's cross-process lock is taken first (a window that does not get it
   * tries again shortly, and finds the entry gone once the other has run it) and the entry is read again under it.
   */
  async fire(key, dueAt) {
    this.timers.delete(key);
    const entry = this.read(key);
    if (!entry || entry.dueAt !== dueAt) {
      this.load();
      this.deps.redraw();
      return;
    }
    const release = entry.sessionId && ids.isSessionId(entry.sessionId) ? await this.deps.lock(entry.sessionId).catch(() => undefined) : () => undefined;
    if (!release) {
      this.schedule(entry, LOCK_RETRY_MS);
      return;
    }
    try {
      await this.run(key, dueAt, release);
    } finally {
      await release();
    }
  }

  /**
   * Under the lock: claim the entry and check the session against a fresh listing, then release the lock (the entry is gone, so
   * another window finds nothing to run, and a hand-off or attach of the session is not held up by the rm calls) and run
   * `claude rm` for the jobs that pass.
   */
  async run(key, dueAt, release) {
    const entry = this.read(key);
    if (!entry || entry.dueAt !== dueAt) {
      this.load();
      this.deps.redraw();
      return;
    }
    // Hidden before the entry is deleted, so the row never shows in between.
    const task = { title: entry.title, jobs: entry.jobs, doneAt: undefined, failure: undefined };
    this.settling.set(key, task);
    this.entries.delete(key);
    await this.write(key, undefined);
    const verdict = this.lapsed(entry)
      ? { skip: `the removal of "${entry.title}" came too late to be safe, so it stays in Background` }
      : await this.check(entry);
    await release();
    if (verdict.skip) {
      this.settling.delete(key);
      this.deps.status(verdict.skip);
      this.publishBack(entry);
      this.deps.redraw();
      this.deps.refresh();
      return;
    }
    const failures = [];
    for (const id of verdict.jobs) {
      try {
        await this.deps.runJob('rm', id, undefined);
      } catch (e) {
        failures.push(this.deps.describe(e));
      }
    }
    task.failure = failures[0];
    task.doneAt = this.now();
    if (task.failure) this.publishBack(entry);
    else this.publishGone(entry, { purge: true });
    this.deps.refresh();
  }

  /** `{ jobs }` to remove, or `{ skip }` (a status text) when the session is in use again or cannot be checked. O(listed + jobs). */
  async check(entry) {
    let listing;
    try {
      listing = await this.deps.list();
    } catch {
      return { skip: `could not check "${entry.title}" before removing it, so it stays in Background` };
    }
    // No panel row proves nothing when the process query failed: the session may be open in a panel, so nothing is removed.
    if (model.panelStateUnknown(listing)) return { skip: `could not check "${entry.title}" before removing it (the process list could not be read), so it stays in Background` };
    const rows = listing.filter((r) => (entry.sessionId ? r.sessionId === entry.sessionId : r.id === entry.jobs[0]));
    if (rows.some((r) => r.inPanel || r.inOtherWindow)) return { skip: `"${entry.title}" is open in a chat panel again, so it stays in Background` };
    const row = rows.find((r) => r.kind === 'background');
    if (!row) return { jobs: [] };
    // A process that simply ended since (no pid now) is safe to remove; only another live process or job means "in use again".
    // Fails closed: a pid that is present but unreadable (not a positive integer) is not "ended", so the row stays.
    if (row.id !== entry.jobs[0] || (row.pid && (!model.hasPid(row) || row.pid !== entry.pid || row.startKey !== entry.startKey))) {
      return { skip: `"${entry.title}" is in use again, so it stays in Background` };
    }
    const present = new Set([row.id, ...(row.hiddenJobs || [])]);
    return { jobs: entry.jobs.filter((id) => present.has(id)) };
  }

  /**
   * A listing that began at `freshSince` (ms) or later and returned `listed`: every removal that finished by then is settled and
   * its row hidden no more. A removal whose `claude rm` failed and whose job (or one of its hidden jobs) is still listed is
   * reported (the row is back). O(listed + hidden jobs).
   */
  settle(freshSince, listed) {
    const present = new Set(listed.filter((s) => s.kind === 'background').flatMap((s) => [s.id, ...(s.hiddenJobs || [])]));
    for (const [key, task] of this.settling) {
      if (task.doneAt === undefined || task.doneAt > freshSince) continue;
      this.settling.delete(key);
      if (task.failure && task.jobs.some((id) => present.has(id))) notify.warn(`Could not dismiss "${task.title}": ${task.failure}`);
    }
  }
}

module.exports = { Removals, restoreWindowMs, validEntry, KEY_PREFIX, LOCAL_KEY, WINDOW_ENV, MIN_WINDOW_MS };
