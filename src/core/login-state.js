'use strict';
// Notices that the login changed (no `vscode` import), without reading a secret: the times of `.credentials.json` and `settings.json` and the NAMES of the
// credential variables in the settings `env` block (login-source.js), then the CLI's own account (account-status.js), compared by a hash kept in memory.
const fs = require('fs');
const path = require('path');
const { settingsCredentialNames, credentialsTime } = require('./login-source');
const loginEnv = require('./login-env');
const { loginKey } = require('./account-status');

/** Where the names the settings held, and when one was removed, are kept between windows and restarts. Names and times only. */
const STORE_KEY = 'familiar.loginNames';

const strings = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []);

async function writtenAt(file) {
  try {
    return Math.round((await fs.promises.stat(file)).mtimeMs);
  } catch {
    return 0;
  }
}

class LoginState {
  /**
   * `configDir`, `memento` (`get`, `update`), `account()` (who the CLI is signed in as now; rejects when it gives none), `env()` (the extension host's
   * environment), `clock()`. `names` and `times` are test seams.
   */
  constructor({ configDir, memento, account, env = () => process.env, clock = Date.now, names = settingsCredentialNames, times }) {
    Object.assign(this, { configDir, memento, account, env, clock, names });
    const settings = path.join(configDir, 'settings.json');
    this.times = times || (() => Promise.all([credentialsTime(configDir), writtenAt(settings)]));
    this.settings = settings;
    this.listeners = new Set();
    /** When the login on disk was last written, as seen here: 0 until a change was seen. */
    this.changedAt = 0;
    this.queue = Promise.resolve();
  }

  /** `listener({ account, names })` after a change: `account` when who is signed in (or how) changed, `names` when the settings' variables did. */
  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  stored() {
    const saved = this.memento.get(STORE_KEY);
    const removed = saved && typeof saved.removed === 'object' && saved.removed !== null ? saved.removed : {};
    return { names: strings(saved && saved.names), removed: { ...removed } };
  }

  /** The credential variables the settings held and removed after `since` (all of them without it). O(names). */
  removedSince(since = 0) {
    const { removed } = this.stored();
    return Object.keys(removed).filter((name) => removed[name] > since);
  }

  /** Read the disk again; one look at a time, so a burst of writes is read in order. Never rejects. */
  check() {
    this.queue = this.queue.then(() => this.look()).catch(() => undefined);
    return this.queue;
  }

  async look() {
    const [times, configured] = await Promise.all([this.times(), this.names([this.settings])]);
    const stamp = `${times.join('|')}|${configured.join(',')}`;
    if (stamp === this.stamp) return;
    const first = this.stamp === undefined;
    const before = this.configured;
    this.stamp = stamp;
    this.configured = configured;
    if (!first) this.changedAt = this.clock();
    await this.remember(configured);
    loginEnv.setStale(loginEnv.staleNames({ env: this.env(), configured, removed: this.removedSince() }));
    // The first look only takes note: the CLI is asked when something changes, and what it says then is compared with the time before.
    if (first) return;
    const key = await this.accountKey();
    // An account that cannot be asked counts as another one: reading too much again costs less than showing the one before.
    const changed = { account: key === undefined || key !== this.key, names: before.join() !== configured.join() };
    if (key !== undefined) this.key = key;
    for (const listener of this.listeners) listener(changed);
  }

  /** Keep which names the settings hold, and when one went: a session started before that still has it. */
  async remember(configured) {
    const before = this.stored();
    const removed = { ...before.removed };
    for (const name of before.names) if (!configured.includes(name)) removed[name] = this.clock();
    for (const name of configured) delete removed[name];
    if (before.names.join() === configured.join() && Object.keys(removed).join() === Object.keys(before.removed).join()) return;
    await this.memento.update(STORE_KEY, { names: configured, removed });
  }

  async accountKey() {
    try {
      return loginKey(await this.account());
    } catch {
      return undefined;
    }
  }
}

module.exports = { STORE_KEY, LoginState };
