'use strict';
// Changes made outside this window (a terminal, another window, `claude` itself), read from the Claude config folder with the editor's file
// watchers and published on the session-change event, so they show within a second instead of at the next poll:
//   projects/<folder>/<session id>.jsonl   created: a new or forked session; deleted: the session was deleted (unless a `/cd` only moved it)
//   jobs/<job id>                          created or removed; a removed job that Familiar did not remove is an outside `claude rm` (dismiss)
//   jobs/<job id>/state.json               its name, state, session or folder changed (other writes of the file are only noted)
//   sessions/<pid>.json                    a session started, ended, or changed what it does (busy, idle, waiting)
// Every write, also a transcript's, is noted (`noted()`): the poll lists again only after one, or while a session works (sources.js `isSettled`).
// A process that ends without writing anything (SIGKILL from outside) is only seen by the poll. Events in a burst are folded into one.
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { ids, model, sources } = require('../core');
const { REASONS, TYPES } = require('../core/session-events');
const { isJobRow } = require('../core/panel-newchat');
const { SessionFiles } = require('../core/terminal-waiting');
const { findTranscript } = require('../core/transcript-file');
const { NOOP } = require('./lifecycle');

/** At most one `changed` per this long (the first of a burst goes out at once). */
const COALESCE_MS = 500;
/** How long a vanished file or job may take to show up elsewhere (a `/cd` moves the transcript and lists a new job). */
const SETTLE_MS = 400;
/** A burst of writes to the sessions folder is one look. */
const LOOK_MS = 100;

const signatureOf = (job) => JSON.stringify([job.name, job.state, job.sessionId, job.cwd]);
/** True when a listed row of the session still has it: another job, or a process (a hand-off removed the job because a chat panel or a terminal runs it now). */
const isHeld = (row) => isJobRow(row) || model.hasPid(row);
const doingOf = (file) => JSON.stringify([file.sessionId, file.status, file.waitingFor]);
const exists = (file) => fs.promises.lstat(file).then(() => true, () => false);

class SessionWatch {
  /**
   * `events` (SessionEvents), `life` (Lifecycle), `configDir`, `list()` (a listing that begins now), `sessionOfJob(jobId)` (the session the job
   * was last listed with, or undefined), `noted()` (a file was written). `settleMs`, `coalesceMs` and `watch` are test seams.
   */
  constructor({ events, life, configDir, list, sessionOfJob, noted = NOOP, settleMs = SETTLE_MS, coalesceMs = COALESCE_MS, watch = fs.watch }) {
    Object.assign(this, { events, life, configDir, list, sessionOfJob, noted, settleMs, coalesceMs, watch });
    this.sessionsDir = path.join(configDir, 'sessions');
    this.files = new SessionFiles(configDir, { scanMs: 0, sleep: (ms) => life.sleep(ms) });
    /** File name -> what its session did when it was last looked at. */
    this.doing = new Map();
    this.following = new Set();
    this.looking = Promise.resolve();
    this.signatures = new Map();
    this.ownRemovals = new Set();
    this.quiet = false;
    this.pending = false;
  }

  /** Start watching; returns the disposables. */
  start() {
    const watch = (name, pattern, handlers) => {
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(path.join(this.configDir, name)), pattern));
      const subscriptions = [watcher.onDidCreate(handlers.created), watcher.onDidDelete(handlers.deleted), ...(handlers.changed ? [watcher.onDidChange(handlers.changed)] : [])];
      return [watcher, ...subscriptions];
    };
    this.isWatching();
    const written = (uri) => this.jobWritten(uri.fsPath).catch(NOOP);
    return [
      this.events.subscribe((e) => { if (e.type === TYPES.jobRemoved) this.ownRemovals.add(e.jobId); }),
      { dispose: () => this.closeSessions() },
      ...watch('projects', '*/*.jsonl', { created: () => this.poke(), changed: () => this.noted(), deleted: (uri) => this.transcriptGone(uri.fsPath).catch(NOOP) }),
      ...watch('jobs', '**', { created: written, changed: written, deleted: (uri) => this.jobGone(uri.fsPath).catch(NOOP) }),
    ];
  }

  /**
   * Publish `changed`, folding a burst: at once, then at most once more when the quiet time ends. It is noted too: the listing asked for now may
   * join one that began before the change, and then the poll must list again.
   */
  poke() {
    this.noted();
    if (this.quiet) {
      this.pending = true;
      return;
    }
    this.quiet = true;
    this.events.changed();
    this.life.setTimeout(() => {
      this.quiet = false;
      if (!this.pending) return;
      this.pending = false;
      this.poke();
    }, this.coalesceMs);
  }

  /**
   * True while the sessions folder is watched; tries to watch it when it is not (the CLI makes the folder with its first session). What changed
   * before that is unknown, so it counts as a write.
   */
  isWatching() {
    if (this.sessions || this.life.disposed) return Boolean(this.sessions);
    try {
      this.sessions = this.watch(this.sessionsDir, { persistent: false }, () => this.lookSoon());
      this.sessions.on('error', () => this.closeSessions());
    } catch {
      return false;
    }
    this.noted();
    this.lookSoon();
    return true;
  }

  closeSessions() {
    if (this.sessions) this.sessions.close();
    this.sessions = undefined;
    this.life.clearTimeout(this.lookTimer);
    this.lookTimer = undefined;
  }

  lookSoon() {
    if (this.lookTimer) return;
    this.lookTimer = this.life.setTimeout(() => {
      this.lookTimer = undefined;
      // One after the other: a look that joined an earlier scan would miss what was written after it.
      this.looking = this.looking.then(() => this.look()).catch(NOOP);
    }, LOOK_MS);
  }

  /** Read the session files that changed; a file that is gone is a session that ended. O(files) stats. */
  async look() {
    await this.files.scan();
    const names = new Set(this.files.names());
    // A folder that was deleted is watched no more, without a word.
    if (!names.size && !(await exists(this.sessionsDir))) this.closeSessions();
    for (const name of names) this.follow(name).catch(NOOP);
    for (const name of [...this.doing.keys()]) {
      if (names.has(name)) continue;
      this.doing.delete(name);
      this.poke();
    }
  }

  /** Publish when the session of file `name` does something else. A wait counts once it is steady: a hook of Familiar answers most of them at once. */
  async follow(name) {
    if (this.following.has(name)) return;
    this.following.add(name);
    const file = await this.files.steady(name).finally(() => this.following.delete(name));
    if (!file || this.doing.get(name) === doingOf(file)) return;
    this.doing.set(name, doingOf(file));
    this.poke();
  }

  /** `{ id, stateFile }` of a path inside the jobs folder that is a job folder or its state file, else undefined. */
  jobPath(file) {
    const [id, name, ...deeper] = path.relative(path.join(this.configDir, 'jobs'), file).split(path.sep);
    if (!ids.isJobId(id) || deeper.length || (name !== undefined && name !== 'state.json')) return undefined;
    return { id, stateFile: name !== undefined };
  }

  async jobWritten(file) {
    const at = this.jobPath(file);
    if (!at) return;
    this.noted();
    if (at.stateFile) {
      const read = await sources.readJobState(this.configDir, at.id);
      if (!read || !read.job) return;
      const signature = signatureOf(read.job);
      if (this.signatures.get(at.id) === signature) return;
      this.signatures.set(at.id, signature);
    }
    this.poke();
  }

  /** Whether no project folder holds the conversation; false too when that cannot be told, so nothing is discarded over a read error. */
  isDeleted(sessionId) {
    return findTranscript(sessionId, { configDir: this.configDir }).then((file) => !file, () => false);
  }

  /** A job folder went away. Familiar's own removals and a session that something else runs now are no dismiss; what was held for a conversation that is still on disk is kept. */
  async jobGone(file) {
    const at = this.jobPath(file);
    if (!at || at.stateFile) return;
    this.signatures.delete(at.id);
    const sessionId = this.sessionOfJob(at.id);
    this.poke();
    if (this.ownRemovals.delete(at.id) || !sessionId) return;
    await this.life.sleep(this.settleMs);
    if (this.life.disposed || this.ownRemovals.delete(at.id) || await exists(path.join(this.configDir, 'jobs', at.id))) return;
    const rows = await this.list();
    if (rows.some((r) => r.sessionId === sessionId && r.id !== at.id && isHeld(r))) return;
    // Another window may have tidied the job up after a move: only a conversation known to be gone loses its unsent messages.
    this.events.gone(sessionId, REASONS.dismissed, { purge: await this.isDeleted(sessionId) });
  }

  async transcriptGone(file) {
    const sessionId = path.basename(file, '.jsonl');
    if (!ids.isSessionId(sessionId)) return;
    await this.life.sleep(this.settleMs);
    if (this.life.disposed) return;
    if (await this.isDeleted(sessionId)) this.events.gone(sessionId, REASONS.deleted, { purge: true });
    this.poke();
  }

  /**
   * Why the session a restored tab shows is no longer there, or undefined when it is (or cannot be told: a listing that fails keeps the tab).
   * Deleted: no transcript and no listing row. Dismissed: its job is gone and nothing listed has the session (`isHeld`).
   */
  async goneReason({ sessionId, jobId }) {
    const rows = await this.list().catch(() => undefined);
    if (!rows) return undefined;
    const mine = rows.filter((r) => r.sessionId === sessionId);
    if (!mine.length && await this.isDeleted(sessionId)) return REASONS.deleted;
    if (!ids.isJobId(jobId) || mine.some(isHeld) || await exists(path.join(this.configDir, 'jobs', jobId))) return undefined;
    return REASONS.dismissed;
  }
}

module.exports = { SessionWatch, COALESCE_MS, SETTLE_MS };
