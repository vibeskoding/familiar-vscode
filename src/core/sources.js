'use strict';
// Agent view sessions of Familiar (no `vscode` import): what `claude agents` lists, enriched from Claude Code's files.
const fs = require('fs');
const os = require('os');
const path = require('path');
const host = require('./host');
const ids = require('./ids');
const model = require('./model');
const { CopyFinder, firstMessageOf, forkParentsIn, isSavedFork } = require('./forks');
const { SingleFlight } = require('./util');
const { countPending } = require('./work-scan');
const { SessionFiles } = require('./terminal-waiting');
const { transcriptOf, findTranscript, isMissing } = require('./transcript-file');

/** How long a session without a transcript is taken for empty while its row does not change, before every project folder is looked in again. */
const MISS_MAX_AGE_MS = 60000;
/** While nothing works and nothing was written, a timer lists again only this often: the safety net for a change that no file told of. */
const REST_MS = 60000;

/** `rows` itself when `out` holds the same rows: a reused listing stays the same array. */
const unlessSame = (rows, out) => (out.some((s, i) => s !== rows[i]) ? out : rows);
const MAX_STATE_BYTES = 1024 * 1024;

/** The only fields of a job's state file Familiar keeps (the file may also hold credentials, which are never read on). */
function pickJob(job) {
  const result = job.output && typeof job.output === 'object' ? job.output.result : undefined;
  return { state: job.state, detail: job.detail, needs: job.needs, output: { result }, lastTerminalAt: job.lastTerminalAt, updatedAt: job.updatedAt };
}

/**
 * The parsed state.json of background job `id` as `{ mtimeMs, job }`; undefined when the job folder is not a real
 * folder, the file is not a plain file, is over 1 MiB, cannot be read or parsed. When `cachedMtimeMs` equals the file's
 * mtime the file is not read and `job` is undefined. The object may hold credentials (`providerEnv`): callers keep only
 * the fields they need and never log it. Errors never carry the file's text.
 */
async function readJobState(configDir, id, { cachedMtimeMs } = {}) {
  if (!ids.isJobId(id)) return undefined;
  try {
    const dir = path.join(configDir, 'jobs', id);
    const file = path.join(dir, 'state.json');
    const [dst, st] = await Promise.all([fs.promises.lstat(dir), fs.promises.lstat(file)]);
    if (!dst.isDirectory() || !st.isFile() || st.size > MAX_STATE_BYTES) return undefined;
    if (cachedMtimeMs === st.mtimeMs) return { mtimeMs: st.mtimeMs, job: undefined };
    const job = JSON.parse(await fs.promises.readFile(file, 'utf8'));
    return job && typeof job === 'object' && !Array.isArray(job) ? { mtimeMs: st.mtimeMs, job } : undefined;
  } catch {
    return undefined;
  }
}

/** Every agent-view session (`claude agents --json --all`) with its summary and where its process lives. */
class AgentsSource {
  /**
   * `claudePath` is a function returning the program; `table` a host.ProcessTable (one per extension); `windows` a
   * function (sync or async) returning the other windows' `{ pid, startKey }` heartbeats (windows.WindowRegistry.others); `sleep(ms)` is `life.sleep`.
   * `watched()` says whether the CLI's files are watched now, with `changed()` called for each write (session-watch.js); without it no listing rests.
   */
  constructor(claudePath, { table = new host.ProcessTable(), configDir = host.configDir(), runner = host.run, windows, clock = Date.now, sleep, watched = () => false, isAlive = host.alive } = {}) {
    this.claudePath = claudePath;
    this.table = table;
    this.configDir = configDir;
    this.runner = runner;
    this.windows = windows;
    this.clock = clock;
    this.watched = watched;
    this.isAlive = isAlive;
    this.changedAt = -Infinity;
    this.last = undefined;
    this.lastLight = undefined;
    this.jobs = new Map();
    /** Job id -> the running background tasks last counted for an idle job (`withPendingTasks`). */
    this.pending = new Map();
    this.forks = new Map();
    this.copies = new CopyFinder();
    /** Session id -> the row (what of it changes with a first message) and the time at which no project folder held its transcript. */
    this.misses = new Map();
    this.flight = new SingleFlight();
    this.sessionFiles = new SessionFiles(configDir, { sleep });
  }

  /**
   * Sessions, one row per conversation; `inPanel` = this window's chat panel, `inOtherWindow` = another's;
   * `startKey` identifies the process for a safe kill. One process-table snapshot per call.
   * Concurrent calls share one run; with `maxAgeMs` a result younger than that is returned as it is (the same array:
   * read-only). With `startedAfter` (a clock time, ms) the listing is guaranteed to have begun at or after it: a result or a
   * run in flight that began earlier cannot show what happened since (a stop that just ended, a chat panel that just opened),
   * so it is waited out and a new run is made. O(sessions) time and memory plus one external command and one snapshot.
   */
  list({ maxAgeMs = 0, startedAfter } = {}) {
    const fresh = (at) => startedAfter === undefined || at >= startedAfter;
    if (maxAgeMs > 0 && this.last && this.clock() - this.last.at < maxAgeMs && fresh(this.last.startedAt)) return Promise.resolve(this.last.rows);
    return startedAfter === undefined ? this.run() : this.runStartedAfter(startedAfter);
  }

  /**
   * The sessions as the CLI lists them, with no process snapshot, no other-window read and no state-file or transcript reads (audit B6): what the
   * input channel needs to type into a session (`id`, `sessionId`, `kind`, `pid`, `cwd`, `state`, `status`, `waitingFor`). The newer of the
   * full and the light listing is used while it is younger than `maxAgeMs`: a full one answers before its later reads, so a light one can overtake it. Concurrent calls share one run. `fresh` is the read before a write: a run already in flight began before this
   * call and cannot show a prompt that opened since, so it is waited out. O(sessions) and one external command; on Windows it avoids a PowerShell query.
   * A `fresh` read waits for no transcript (it would open a gap between the listing and the keystroke, in which a prompt can appear):
   * it reuses the last count of running background tasks. Every other read counts again (`withPendingTasks`, the rare row that needs it).
   */
  listLight({ maxAgeMs = 0, fresh = false } = {}) {
    const young = (at) => maxAgeMs > 0 && this.clock() - at < maxAgeMs;
    const lightIsNewer = Boolean(this.lastLight && this.last && this.lastLight.at > this.last.at);
    if (this.last && !lightIsNewer && young(this.last.at)) return Promise.resolve(this.last.rows);
    const counted = async (rows) => unlessSame(rows, fresh ? rows.map((s) => this.withKnownPending(s)) : await Promise.all(rows.map((s) => this.withPendingTasks(s))));
    if (this.lastLight && young(this.lastLight.at)) return counted(this.lastLight.rows);
    const earlier = fresh ? this.flight.running.get('light') : undefined;
    return (earlier ? earlier.catch(() => undefined).then(() => this.runLight()) : this.runLight()).then(counted);
  }

  /** The light listing in flight, or a new one. */
  runLight() {
    return this.flight.run('light', async () => {
      const raw = model.parseAgents(await this.runner(this.claudePath(), ['agents', '--json', '--all'], { cwd: os.homedir() }));
      const rows = model.withHiddenJobs(raw, model.dedupeBySession(raw));
      this.lastLight = { at: this.clock(), rows };
      return rows;
    });
  }

  /** One of the CLI's files was written: the next listing may differ from the last one. O(1). */
  changed() {
    this.changedAt = this.clock();
  }

  /**
   * True while a new full listing would say what the last one said: nothing works in it, every process it named still runs (a killed one writes
   * nothing), and no file was written and no light listing made since it began. False while the files are not watched. One signal 0 per process, no file is read.
   */
  isSettled() {
    const { last, lastLight } = this;
    if (!last || last.works || !this.watched() || this.changedAt >= last.startedAt || (lastLight && lastLight.at > last.at)) return false;
    return last.pids.every((pid) => this.isAlive(pid));
  }

  /** True while a timer that shows `rows` needs no new listing: they are the settled one, younger than REST_MS. */
  atRest(rows) {
    if (!this.last || this.last.rows !== rows) return false;
    const age = this.clock() - this.last.at;
    return age >= 0 && age < REST_MS && this.isSettled();
  }

  /** The age a timer may accept: `ms`, or while the listing is settled long enough to leave the safety listing to the views' poll. Never for a user's action. */
  timedAge(ms) {
    return this.isSettled() ? Math.max(ms, 2 * REST_MS) : ms;
  }

  /** The run in flight, or a new one (`runStartedAt` is its start time while it runs). */
  run() {
    return this.flight.run('list', () => {
      this.runStartedAt = this.clock();
      return this.listNow(this.runStartedAt).catch((e) => {
        this.changed();
        throw e;
      }).finally(() => { this.runStartedAt = undefined; });
    });
  }

  /** A run that began at or after `startedAfter`: a run in flight that began before it is waited for (its result is not used), then one is started. */
  async runStartedAfter(startedAfter) {
    while (this.runStartedAt !== undefined && this.runStartedAt < startedAfter) await this.flight.run('list', () => Promise.resolve()).catch(() => undefined);
    return this.run();
  }

  async listNow(startedAt = this.clock()) {
    const listed = model.parseAgents(await this.runner(this.claudePath(), ['agents', '--json', '--all'], { cwd: os.homedir() }));
    // The listing is as old as the CLI's answer: the process snapshot and the reads after it (seconds on Windows) must not make it look younger.
    const answeredAt = this.clock();
    const raw = await Promise.all(listed.map((s) => this.withSteadyWait(s)));
    const [{ table, failed }, others] = await Promise.all([this.snapshotOf(raw), this.otherWindows()]);
    // A process query that failed leaves every row without its panel marks, which reads as "open in no panel": say that it is unknown.
    const marked = raw.map((s) => (failed ? { ...this.mark(s, table, others), panelUnknown: true } : this.mark(s, table, others)));
    const rows = model.withHiddenJobs(marked, model.dedupeBySession(marked));
    this.forgetJobsNotIn(rows);
    const result = await Promise.all(rows.map(async (s) => this.withForks(await this.withLastActivity(await this.enrich(await this.withPendingTasks(s))))));
    this.forgetForksNotIn(result);
    const pids = result.map((s) => s.pid).filter(this.isAlive);
    this.last = { at: answeredAt, startedAt, rows: result, pids, works: result.some((s) => s.status === 'busy' || model.statusOf(s) === 'running') };
    return result;
  }

  /**
   * `s` without a wait that is over: the listing says `waiting` also for the moment in which another hook answers a request, and nobody needs to
   * look at that. Only the CLI's own file of the same session and process takes a wait away (terminal-waiting.js). One small read per waiting row, and one pause
   * of at most STEADY_MS for all of them together when a wait is that new.
   */
  async withSteadyWait(s) {
    if (s.status !== 'waiting' || !model.hasPid(s) || typeof s.sessionId !== 'string') return s;
    const file = await this.sessionFiles.steady(`${s.pid}.json`, 1);
    if (!file || file.sessionId !== s.sessionId.toLowerCase() || !file.status || file.status === 'waiting') return s;
    const { waitingFor, ...row } = s;
    return { ...row, status: file.status, ...(s.state === 'blocked' ? { state: 'working' } : {}) };
  }

  /** Map pid -> startKey of the other windows' extension hosts; empty when none are given or they cannot be read. */
  async otherWindows() {
    try {
      const list = typeof this.windows === 'function' ? await this.windows() : [];
      return new Map((Array.isArray(list) ? list : []).filter((w) => w && Number.isSafeInteger(w.pid) && typeof w.startKey === 'string').map((w) => [w.pid, w.startKey]));
    } catch {
      return new Map();
    }
  }

  /**
   * `{ table, failed }`: the process table rows of the listed pids and their parents. When it cannot be read (a timeout of the
   * Windows query) `table` is empty, so nothing is marked, and `failed` is true: the listing then carries `panelUnknown` on every row.
   */
  async snapshotOf(sessions) {
    try {
      return { table: await this.table.snapshot(sessions.map((s) => s.pid).filter(Number.isSafeInteger)), failed: false };
    } catch {
      return { table: new Map(), failed: true };
    }
  }

  /**
   * Add `startKey`, and mark an interactive session whose process is a child of this window's extension host
   * (`inPanel`) or of another window's: a registered host with the same start key, else a process whose command line
   * says `--type=extensionHost` (`inOtherWindow`). Only the direct parent is known; its pid and start key stay on the row as `ppid` and `pstartKey`.
   */
  mark(s, table, others = new Map()) {
    const row = Number.isSafeInteger(s.pid) ? table.get(s.pid) : undefined;
    if (!row) return s;
    const parent = table.get(row.ppid);
    // The parent's pid and start key stay on the row (`ppid`, `pstartKey`): a terminal whose shell runs the chat can then be proven to be that shell.
    const marked = { ...s, startKey: row.startKey, ppid: row.ppid, pstartKey: parent && parent.startKey };
    if (s.kind === 'background' || !s.sessionId) return marked;
    if (row.ppid === process.pid) return { ...marked, inPanel: true };
    const registered = parent && others.get(row.ppid) === parent.startKey;
    return parent && (registered || model.isExtensionHost(parent.command)) ? { ...marked, inOtherWindow: true } : marked;
  }

  /**
   * Add `pendingTasks` to a job listed `working` with an idle process when its transcript shows background tasks still running,
   * so it keeps reading as working (`model.stateOf`). Only such rows are read: the transcript once, then only what was added.
   * A count that cannot be read adds nothing (the CLI says idle; the stop guard reads it again and fails closed).
   */
  async withPendingTasks(s) {
    if (!model.isIdleWorking(s)) return s;
    const at = await this.transcriptAt(s).catch(() => undefined);
    const count = at ? await countPending(at.file, s.startedAt).catch(() => undefined) : undefined;
    if (count > 0) this.pending.set(s.id, count);
    else this.pending.delete(s.id);
    return this.withKnownPending(s);
  }

  /** `withPendingTasks` with the count last read, reading nothing. */
  withKnownPending(s) {
    const count = this.pending.get(s.id);
    return count && model.isIdleWorking(s) ? { ...s, pendingTasks: count } : s;
  }

  /**
   * Add `lastActivity` (the transcript's last write), and `file` when the transcript is not under the row's own folder; `empty` only when no project
   * folder holds one (no message sent). Any other failure (no permission, a busy file) leaves the row as it is: an open chat must not vanish over a read error.
   */
  async withLastActivity(s) {
    const own = transcriptOf(s.sessionId, s.cwd, this.configDir);
    if (!own) return s;
    try {
      const at = await this.transcriptAt(s);
      return at ? { ...s, ...(at.file === own ? {} : { file: at.file }), lastActivity: at.mtimeMs } : { ...s, empty: true };
    } catch {
      return s;
    }
  }

  /**
   * `{ file, mtimeMs }` of the transcript of row `s`, undefined when no project folder holds one; rejects when that cannot be told. One stat where the
   * listing says, else `findTranscript`. A miss is kept while the row stays the same (a first message changes its status), for at most MISS_MAX_AGE_MS:
   * the poll does not look in every project folder each time for a chat without a message.
   */
  async transcriptAt(s) {
    const own = transcriptOf(s.sessionId, s.cwd, this.configDir);
    if (!own) return undefined;
    const at = async (file) => ({ file, mtimeMs: (await fs.promises.stat(file)).mtimeMs });
    try {
      return await at(own);
    } catch (e) {
      if (!isMissing(e)) throw e;
    }
    const key = JSON.stringify([s.cwd, s.pid, s.state, s.status]);
    const miss = this.misses.get(s.sessionId);
    const now = this.clock();
    if (miss && miss.key === key && now >= miss.at && now - miss.at < MISS_MAX_AGE_MS) return undefined;
    const file = await findTranscript(s.sessionId, { configDir: this.configDir });
    if (file) this.misses.delete(s.sessionId);
    else this.misses.set(s.sessionId, { key, at: now });
    return file && at(file);
  }

  /**
   * Add `forkedFrom` or `copiedFrom` to a row whose conversation was forked from another one (the rows of `claude agents` do
   * not say so). Both are settled by the start of the file: once it holds a mark or a first message it is never read again,
   * before that only after the transcript changed. O(sessions) map lookups; a session looked at costs one head read, and
   * `CopyFinder.sourceOf` once.
   */
  async withForks(s) {
    if (s.empty) return s;
    let hit = this.forks.get(s.sessionId);
    if (!hit || (!hit.settled && hit.at !== s.lastActivity)) {
      hit = await this.forkMarksOf(s);
      if (!hit) return s;
      this.forks.set(s.sessionId, hit);
    }
    return { ...s, ...hit.marks };
  }

  /** `{ marks, settled, at }` of a row's transcript, or undefined when it cannot be read. */
  async forkMarksOf(s) {
    const file = s.file || transcriptOf(s.sessionId, s.cwd, this.configDir);
    const head = file && await host.readHead(file, host.HEAD_BYTES).catch(() => '');
    if (!head) return undefined;
    const parents = forkParentsIn(head, s.sessionId);
    if (parents.length && !isSavedFork(head)) return { marks: { forkedFrom: parents }, settled: true };
    if (!firstMessageOf(head)) return { marks: {}, settled: false, at: s.lastActivity };
    const copiedFrom = await this.copies.sourceOf(file);
    return { marks: copiedFrom ? { copiedFrom } : {}, settled: true };
  }

  /** Drop the fork marks and misses of sessions that are no longer listed. */
  forgetForksNotIn(rows) {
    const listed = new Set(rows.map((r) => r.sessionId));
    for (const known of [this.forks, this.misses]) for (const id of known.keys()) if (!listed.has(id)) known.delete(id);
  }

  /** Add `summary` and `updatedAt` from the job's state file, re-parsed only when it changed. */
  async enrich(s) {
    if (s.kind !== 'background' || !ids.isJobId(s.id)) return s;
    let hit = this.jobs.get(s.id);
    const read = await readJobState(this.configDir, s.id, { cachedMtimeMs: hit && hit.mtimeMs });
    if (!read) return s;
    if (read.job) {
      const job = pickJob(read.job);
      // lastTerminalAt reproduces the terminal agent view's order (checked on 20 sessions, 2026-12-19).
      // Two summaries are cached, because the listing's state of the row changes without the file changing.
      hit = { mtimeMs: read.mtimeMs, summary: model.summaryOf(job), waitingSummary: model.summaryOf(job, { waiting: true }), updatedAt: Date.parse(job.lastTerminalAt || job.updatedAt) };
      this.jobs.set(s.id, hit);
    }
    const summary = model.stateOf(s) === 'waiting' ? hit.waitingSummary : hit.summary;
    return { ...s, summary, updatedAt: Number.isFinite(hit.updatedAt) ? hit.updatedAt : undefined };
  }

  /** Drop cached job summaries of jobs that are no longer listed. */
  forgetJobsNotIn(rows) {
    const listed = new Set(rows.map((s) => s.id));
    for (const id of this.jobs.keys()) if (!listed.has(id)) this.jobs.delete(id);
    for (const id of this.pending.keys()) if (!listed.has(id)) this.pending.delete(id);
  }
}

/**
 * True only when background job `id`'s state.json was read and says `bgIsolation: "none"`: the job runs in its session's folder.
 * Fail closed (G03): an absent, empty, null or any other value means the job may have a worktree of its own, and `claude rm`
 * deletes that worktree, so such a job (and one whose state cannot be read) must not be given to `claude rm`. The old file
 * format (no `cliVersion`, no `bgIsolation`; 2 of 16 files in the recorded sample) is kept too: the Claude Code docs make
 * worktree isolation the default of a background session and call the job files "not a stable interface"; what a job
 * without the key did is not documented (https://code.claude.com/docs/en/agent-view, read 2026-12-21). One bounded state read.
 */
async function jobSharesFolder(configDir, id) {
  const read = await readJobState(configDir, id);
  return Boolean(read && read.job) && read.job.bgIsolation === 'none';
}

module.exports = { AgentsSource, transcriptOf, readJobState, jobSharesFolder, MAX_STATE_BYTES, REST_MS };
