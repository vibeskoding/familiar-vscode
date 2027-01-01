'use strict';
// Before a message goes to a background session that still signs in with a login taken out of the settings (core/login-restart.js): it is started again
// when that loses nothing, else a line says why not and the message goes to it as it is. One look per session at a time: messages sent at once wait for
// the same one and then go in their order, once each. A look at the session waits for a restart under way, so it is never seen half-way.
const { host, ids, sources } = require('../core');
const { holdsOldLogin, restartPlan, restartArgs, readFlags, flagsNow, lastMode, lastModel } = require('../core/login-restart');
const { pendingFor } = require('../core/tasks');
const { hasAttach } = require('../core/attach-scan');
const { acquire } = require('../core/lock');

const STOP_WAIT_MS = 10000;
/** The longest the screen is waited for; a mode not read by then is not known. */
const SCREEN_WAIT_MS = 15000;
const START_WAIT_MS = 20000;
/** Time the terminal Familiar typed through takes to end after it was closed. */
const DETACH_WAIT_MS = 3000;
const POLL_MS = 250;
/** The modes that let nothing run unasked beyond the user's own rules: the only ones a job without a process is started again in, from its records. */
const LOOSENS_NOTHING = Object.freeze(['default', 'plan']);
const RESUME_TIMEOUT_MS = 60000;

class LoginGate {
  /**
   * `deps`: `configDir`, `removedSince(time)` (login-state.js), `agents` (a listing: `listLight({ fresh })`), `claudePath()`, `jobs()` (`{ run(verb, jobId, cwd) }`,
   * with `rm` keeping the job's scratch files), `holder(sessionId)`, `release(sessionId)` (close the hidden terminal), `shown(jobId)` (this window shows
   * the job in a terminal), `records(sessionId)`, `say(sessionId, key, tone, action)`, `sleep(ms)`, `trusted()` (the workspace: without it nothing is
   * looked at or run), `screenMode(sessionId)` (the mode on the session's screen, else undefined), `presses(sessionId)` (how often Familiar pressed its
   * mode key), `ownSettings(value)` (the key of a settings file Familiar wrote), `settingsArgs(key)` (writes it anew), `keepName(sessionId, name, live)`
   * (puts the name into the transcript, false when it cannot). `run`, `attached`, `pending`, `lock`, `clock`, `isFolder` and `screenWaitMs` are test seams.
   */
  constructor({ run = host.run, attached = hasAttach, pending = pendingFor, lock = acquire, clock = Date.now, shown = () => false, trusted = () => false,
    screenMode = async () => undefined, presses = () => 0, ownSettings = () => undefined, isFolder = host.isDirectoryWithin, screenWaitMs = SCREEN_WAIT_MS, ...deps }) {
    Object.assign(this, deps, { run, attached, pending, lock, clock, shown, trusted, screenMode, presses, ownSettings, isFolder, screenWaitMs });
    this.looks = new Map();
    this.restarts = new Map();
  }

  /** The restart of the session under way, else undefined. */
  restarting(sessionId) {
    return this.restarts.get(sessionId);
  }

  /** Resolves true when a message may go now; false when the session was to be started again and could not be. Never rejects. */
  before(sessionId) {
    // Restricted Mode: nothing of the session is looked at or started; the message meets the refusal it meets without this.
    if (!this.trusted() || !this.removedSince(0).length) return Promise.resolve(true);
    let look = this.looks.get(sessionId);
    if (!look) {
      look = this.pass(sessionId).catch(() => true).finally(() => this.looks.delete(sessionId));
      this.looks.set(sessionId, look);
    }
    return look;
  }

  async rowOf(sessionId) {
    const rows = await this.agents.listLight({ maxAgeMs: 0, fresh: true });
    const mine = rows.filter((r) => r.sessionId === sessionId && r.kind === 'background' && ids.isJobId(r.id));
    return mine.find((r) => r.pid) || mine[0];
  }

  /** `{ row, job, plan }` of a session that holds the old login, else undefined. */
  async look(sessionId) {
    const row = await this.rowOf(sessionId);
    const read = row && await sources.readJobState(this.configDir, row.id);
    if (!read || !read.job || !holdsOldLogin(read.job, this.removedSince)) return undefined;
    const [holder, pending, sharesFolder] = await Promise.all([
      // A listing that fails does not say that nobody has it.
      this.holder(sessionId).catch(() => 'unknown'),
      this.pending(row, { configDir: this.configDir }).catch(() => undefined),
      sources.jobSharesFolder(this.configDir, row.id),
    ]);
    const flags = readFlags(read.job.respawnFlags, this.ownSettings);
    const plan = restartPlan({ row, held: Boolean(holder) || this.shown(row.id), pending, sharesFolder });
    return { row, job: read.job, flags, plan: plan === 'restart' && !flags ? 'flags' : plan };
  }

  /** Say that the session keeps the old login, when it does and will not be started again by itself; starts nothing. Never rejects. */
  async peek(sessionId) {
    if (!this.trusted() || !this.removedSince(0).length) return;
    const found = await this.look(sessionId).catch(() => undefined);
    if (found && !['later', 'restart'].includes(found.plan)) this.leftAlone(sessionId, found.plan);
  }

  async pass(sessionId) {
    const found = await this.look(sessionId);
    if (!found || found.plan === 'later') return true;
    if (found.plan !== 'restart') return this.leftAlone(sessionId, found.plan);
    // Read before the restart is registered: the reader asks for the session's row, and that waits for a restart under way. The mark is taken first, so
    // that what happens from here on is seen before anything is stopped.
    const mark = await this.markOf(sessionId);
    const live = Boolean(found.row.pid);
    const onScreen = live ? await this.onScreen(sessionId) : undefined;
    const restart = this.restart(sessionId, { mark, live, onScreen });
    this.restarts.set(sessionId, restart.then(() => undefined));
    try {
      return await restart;
    } finally {
      this.restarts.delete(sessionId);
    }
  }

  /** The mode on the screen of the session, or undefined: also when it is not read in time. */
  async onScreen(sessionId) {
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, this.screenWaitMs); });
    try {
      return await Promise.race([this.screenMode(sessionId).catch(() => undefined), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** What differs once a turn or a switch of the mode came: the presses of the mode key and the last record. */
  async markOf(sessionId) {
    const records = await this.records(sessionId);
    return JSON.stringify([this.presses(sessionId), records[records.length - 1]]);
  }

  /** True when `done()` became true within `ms`. */
  async until(done, ms) {
    const end = this.clock() + ms;
    while (!await done()) {
      if (this.clock() >= end) return false;
      await this.sleep(POLL_MS);
    }
    return true;
  }

  /**
   * Stop the job, remove its record (the CLI keeps the gateway it was started with in it, and `respawn` uses it again), start the conversation anew under
   * its id, name and flags. The transcript stays throughout, and the name is put into it before the job is stopped, so that a start that fails leaves a
   * saved conversation under its name. Done under the session's start lock, after looking once more; `seen` is `{ mark, live, onScreen }` of pass(). Every
   * answer that is missing or changed leaves the session as it is (docs/chat-panel/spikes/login-change.md).
   */
  async restart(sessionId, seen) {
    const release = await this.lock(sessionId).catch(() => undefined);
    if (!release) return this.failed(sessionId);
    try {
      this.release(sessionId);
      const first = await this.rowOf(sessionId);
      // Our own hidden terminal is closed; whatever still attaches is somebody else's. Where that cannot be seen (Windows), the session is left running.
      let attach = true;
      if (first) await this.until(async () => (attach = await this.attached(first.id)) !== true, DETACH_WAIT_MS);
      if (attach !== false) return this.leftAlone(sessionId, attach === undefined ? 'unseen' : 'elsewhere');
      const found = await this.look(sessionId);
      if (!found || found.plan === 'later') return true;
      if (found.plan !== 'restart') return this.leftAlone(sessionId, found.plan);
      const { row, job, flags } = found;
      // A process that ended or started since: what was read of it no longer holds.
      if (Boolean(row.pid) !== seen.live) return this.leftAlone(sessionId, 'changed');
      const records = await this.records(sessionId);
      if (!records.length) return this.leftAlone(sessionId, 'transcript');
      // A running session is taken at its screen only: a switch with Shift+Tab is in no record until the next prompt. Without a process the records are
      // all there is, and they may name a looser mode than the session was left in, so only a mode that loosens nothing is taken from them.
      const recorded = lastMode(records, sessionId);
      const mode = seen.live ? seen.onScreen : LOOSENS_NOTHING.includes(recorded) ? recorded : undefined;
      const now = flagsNow(flags, { model: lastModel(records, sessionId), permissionMode: mode });
      if (!now) return this.leftAlone(sessionId, 'mode');
      if (!row.cwd || !await this.isFolder(row.cwd)) return this.leftAlone(sessionId, 'folder');
      const name = job.name || row.name;
      // Familiar's own settings file is written before anything is stopped: without it the session stays as it is.
      const own = flags.settings ? await this.settingsArgs(flags.settings).catch(() => undefined) : [];
      if (!own) return this.leftAlone(sessionId, 'flags');
      const args = restartArgs({ sessionId, name, flags: [...now, ...own] });
      if (await this.markOf(sessionId) !== seen.mark) return this.leftAlone(sessionId, 'changed');
      // The name goes into the conversation while the job still stands: when it cannot, nothing is stopped.
      if (!await this.keepName(sessionId, name, Boolean(row.pid)).catch(() => false)) return this.leftAlone(sessionId, 'transcript');
      const jobs = this.jobs();
      if (row.pid) await jobs.run('stop', row.id, row.cwd);
      if (!await this.until(async () => !(await this.rowOf(sessionId) || {}).pid, STOP_WAIT_MS)) return this.failed(sessionId);
      await jobs.run('rm', row.id, row.cwd);
      await this.run(this.claudePath(), args, { cwd: row.cwd, timeoutMs: RESUME_TIMEOUT_MS });
      return await this.until(async () => Boolean((await this.rowOf(sessionId) || {}).pid), START_WAIT_MS) || this.failed(sessionId);
    } catch {
      return this.failed(sessionId);
    } finally {
      await release();
    }
  }

  leftAlone(sessionId, plan = 'elsewhere') {
    this.say(sessionId, `login.old.${plan}`, 'info', 'fork');
    return true;
  }

  failed(sessionId) {
    this.say(sessionId, 'login.restart.failed', 'error', 'fork');
    return false;
  }
}

module.exports = { LoginGate, STOP_WAIT_MS, START_WAIT_MS, SCREEN_WAIT_MS };
