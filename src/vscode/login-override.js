'use strict';
// Keeps the settings files Familiar starts sessions with free of a removed login (core/login-override.js): the approval hook's files, one per session,
// and one file of its own for a start that has none. Nothing of a running session is stopped or restarted.
// A `--resume` of a session the CLI keeps a job record of gets no new argument: with one the CLI starts a copy under another id instead of waking the job.
const fs = require('fs');
const path = require('path');
const { emptyEnv, writeEnv } = require('../core/login-override');

/** The names the files hold empty now: they are all read again only when the removed names are others. */
const STORE_KEY = 'familiar.loginEmptied';

class LoginOverride {
  /**
   * `login` (a LoginState), `memento`, `file` (Familiar's own settings file), `folder()` (where the session settings files lie, or undefined),
   * `recorded(sessionId)` (true when the CLI keeps a job record of it).
   */
  constructor({ login, memento, file, folder = () => undefined, recorded = async () => false }) {
    Object.assign(this, { login, memento, file, folder, recorded });
    this.queue = Promise.resolve();
  }

  /** Run `task` after the writes before it: a change of the login and a start may write the same file. */
  queued(task) {
    const done = this.queue.then(task);
    this.queue = done.catch(() => undefined);
    return done;
  }

  env() {
    return emptyEnv(this.login.removedSince(0));
  }

  /** Bring every settings file up to the names removed now: a respawn or a continued session reads its file again. O(files). */
  apply() {
    return this.queued(() => this.update());
  }

  async update() {
    await this.login.check();
    const env = this.env();
    const mark = Object.keys(env || {}).join();
    if (mark === (this.memento.get(STORE_KEY) || '')) return;
    const folder = this.folder();
    const names = folder ? await fs.promises.readdir(folder).catch(() => []) : [];
    for (const file of [this.file, ...names.filter((name) => name.endsWith('.json')).map((name) => path.join(folder, name))]) await writeEnv(file, env);
    await this.memento.update(STORE_KEY, mark);
  }

  /**
   * The arguments a CLI call is to be run with: a background start carries the empty names, in the settings file it already names or in Familiar's
   * own, put before the prompt. Any other call, a wake of a recorded job, and every call while nothing is removed keep their arguments.
   */
  async prepare(args) {
    const starts = args.includes('--bg');
    if (!starts && args[0] !== 'respawn') return args;
    await this.apply();
    const env = this.env();
    if (!starts || !env) return args;
    const prompt = args.indexOf('--');
    const flags = prompt < 0 ? args : args.slice(0, prompt);
    const given = flags.indexOf('--settings');
    if (given >= 0) {
      await this.queued(() => writeEnv(flags[given + 1], env));
      return args;
    }
    const resumed = flags.indexOf('--resume');
    if (resumed >= 0 && await this.recorded(flags[resumed + 1])) return args;
    await this.queued(async () => {
      await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
      await writeEnv(this.file, env, { create: true });
    });
    return [...flags, '--settings', this.file, ...args.slice(flags.length)];
  }
}

module.exports = { LoginOverride, STORE_KEY };
