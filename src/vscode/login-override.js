'use strict';
// Keeps the settings files Familiar starts sessions with free of a removed login (core/login-override.js). A name is put into a file only where the
// session's folder is known, because settings of that folder may hold it: at a background start, and before a `respawn` or an `attach` wakes a job.
// Without a folder a name is only taken out. Nothing of a running session is stopped or restarted. A file that cannot be written stops no start; the
// user is told that the session may use the old login.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { emptyableNames, emptyEnv, folderNames, settingsFlag, writeEnv } = require('../core/login-override');
const loginEnv = require('../core/login-env');
const { WINDOW_UNTRUSTED } = require('../core/panel-trust');

/** The CLI verbs that can start the process of a job again, each followed by the job id. */
const WAKING_VERBS = Object.freeze(['respawn', 'attach']);

class LoginOverride {
  /**
   * `login` (a LoginState); `own` (the folder of the files Familiar writes for a start that has none, one per session folder); `cards()` (the folder
   * of the approval hook's settings files, or undefined); `jobs`: `of(sessionId)` (the id of its recorded job, or undefined) and `record(jobId)`
   * (`{ cwd, respawnFlags }`, or undefined); `trust(cwd)` (the verdict of panel-trust.js on that folder); `env()` (what Familiar passes on);
   * `log(line)`; `warn()` tells the user that a session may use the old login; `places` for `folderNames` (a test seam).
   */
  constructor({ login, own, cards = () => undefined, jobs, trust = () => WINDOW_UNTRUSTED, env = () => loginEnv.current(), log = () => undefined, warn = () => undefined, places }) {
    Object.assign(this, { login, own, cards, jobs, trust, env, log, warn, places });
    this.queue = Promise.resolve();
    /** The jobs the user was told about: an attach comes with every message, and is told once. */
    this.told = new Set();
    /** The names that may stand empty in a file of Familiar; undefined until `apply` went through every file once. */
    this.standing = undefined;
    /** The names put into a file since the last `apply` began. */
    this.added = new Set();
    this.applied = 0;
  }

  /** The `removed` names no session is to get from the CLI's background service. */
  names(removed = this.login.removedSince(0)) {
    return emptyableNames(removed, this.env());
  }

  /** True when a file may still empty a name that is not among `names` any more: it is back. O(names). */
  behind(names) {
    return !this.standing || [...this.standing].some((name) => !names.includes(name));
  }

  /** The block that empties `names` for a session in `cwd`: without those its folder's own settings hold. */
  async envFor(cwd, names) {
    if (!names.length) return undefined;
    const held = await folderNames(cwd, { ...this.places, trust: this.trust(cwd) });
    return emptyEnv(names.filter((name) => !held.includes(name)));
  }

  /** Write after the writes before it: two starts may write the same file. A failure is one line, and resolves undefined. */
  write(file, envFor, options) {
    const done = this.queue.then(() => writeEnv(file, envFor, options)).catch((err) => this.failed(err));
    this.queue = done;
    return done;
  }

  failed(err) {
    this.log(`the sign-in settings of a session could not be written (${(err && (err.code || err.name)) || 'error'})`);
  }

  /** `write` for the start or wake of a session: a file that could not be brought up to date is told to the user, once for `job`. True when it holds `env`. */
  async put(file, env, { job, ...options } = {}) {
    for (const name of Object.keys(env || {})) {
      this.added.add(name);
      if (this.standing) this.standing.add(name);
    }
    const done = await this.write(file, () => env, options);
    if (done === undefined) this.tell(job);
    return done === true;
  }

  tell(job) {
    if (job && this.told.has(job)) return;
    if (job) this.told.add(job);
    this.warn();
  }

  /** Take out of every file the names that are no longer to be emptied. Never rejects. O(files). */
  async apply() {
    this.applied += 1;
    const turn = this.applied;
    this.added = new Set();
    const keep = this.names(await this.login.removedNow());
    let whole = true;
    const takeOut = (held) => emptyEnv(Object.keys(held || {}).filter((name) => keep.includes(name)));
    for (const folder of [this.own, this.cards()]) {
      const names = folder ? await fs.promises.readdir(folder).catch(() => []) : [];
      for (const name of names.filter((each) => each.endsWith('.json'))) whole = await this.write(path.join(folder, name), takeOut) !== undefined && whole;
    }
    if (whole && turn === this.applied) this.standing = new Set([...keep, ...this.added]);
  }

  /** Bring the file a recorded job starts with, when it is Familiar's, up to `names` in its folder (`cwd` when the record names none). */
  async ready(jobId, cwd, names) {
    const job = await this.jobs.record(jobId);
    const file = job && settingsFlag(job.respawnFlags);
    if (!file || ![this.own, this.cards()].includes(path.dirname(file))) return;
    await this.put(file, await this.envFor(job.cwd || cwd, names), { job: jobId });
  }

  /**
   * The arguments a CLI call in `cwd` is to be run with. A background start carries the empty names, in the settings file it already names or in
   * Familiar's own, put before the prompt. Every other call keeps its arguments: a `respawn` or `attach` and a `--resume` of a recorded job, where a
   * new argument would start a copy, get the job's own file brought up to date instead. Never rejects.
   */
  async prepare(args, cwd) {
    try {
      return await this.prepared(args, cwd);
    } catch (err) {
      this.failed(err);
      this.tell();
      return args;
    }
  }

  async prepared(args, cwd) {
    const waking = WAKING_VERBS.includes(args[0]);
    if (!waking && !args.includes('--bg')) return args;
    // A start looks at the names in the settings as they are now. A wake takes what the watch on them noted: an attach does not wait for a look.
    const names = this.names(waking ? undefined : await this.login.removedNow());
    if (!names.length && !this.behind(names)) return args;
    if (waking) {
      await this.ready(args[1], cwd, names);
      return args;
    }
    const prompt = args.indexOf('--');
    const flags = prompt < 0 ? args : args.slice(0, prompt);
    const resumed = flags.indexOf('--resume');
    const job = resumed < 0 ? undefined : await this.jobs.of(flags[resumed + 1]);
    if (job) {
      await this.ready(job, cwd, names);
      return args;
    }
    const given = settingsFlag(flags);
    const env = await this.envFor(cwd, names);
    if (given) {
      await this.put(given, env);
      return args;
    }
    if (!env) return args;
    const file = path.join(this.own, `${crypto.createHash('sha256').update(cwd || '').digest('hex').slice(0, 16)}.json`);
    if (!await this.put(file, env, { create: true })) return args;
    return [...flags, '--settings', file, ...args.slice(flags.length)];
  }
}

module.exports = { LoginOverride };
