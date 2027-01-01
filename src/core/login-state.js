'use strict';
// Notices that the login changed (no `vscode` import), without reading a secret: the times of `.credentials.json` and `settings.json` and the NAMES of the
// credential variables in the settings `env` block (login-source.js), then the CLI's own account (account-status.js), compared by a hash kept in memory.
const fs = require('fs');
const path = require('path');
const { settingsCredentialNames, credentialsTime } = require('./login-source');
const loginEnv = require('./login-env');
const { loginKey } = require('./account-status');

/** Where the names the settings held, when one was removed, and a keyed hash of the login last seen are kept between windows and restarts. */
const STORE_KEY = 'familiar.loginNames';

/** The least time between two questions a focus of the window asks. */
const FOCUS_INTERVAL_MS = 60000;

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
   * `configDir`, `memento` (`get`, `update`), `account()` (who the CLI is signed in as, asked from now; rejects when it gives none), `mark(account)` (a
   * hash of that login that may be kept on disk: keyed, so that it cannot be matched against names), `env()` (the extension host's environment),
   * `clock()`. `names` and `times` are test seams.
   */
  constructor({ configDir, memento, account, mark = loginKey, env = () => process.env, clock = Date.now, names = settingsCredentialNames, times }) {
    Object.assign(this, { configDir, memento, account, mark, env, clock, names });
    this.askedAt = -Infinity;
    /** A look or a question of this class is under way: it compares the answer itself. */
    this.busy = false;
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
    return { names: strings(saved && saved.names), removed: { ...removed }, mark: saved && typeof saved.mark === 'string' ? saved.mark : undefined };
  }

  /** The credential variables the settings held and removed after `since` (all of them without it). O(names). */
  removedSince(since = 0) {
    const { removed } = this.stored();
    return Object.keys(removed).filter((name) => removed[name] > since);
  }

  /** Read the disk again; one look at a time, so a burst of writes is read in order. Never rejects. */
  check() {
    return this.queued(() => this.look());
  }

  /**
   * macOS keeps the stored login in the Keychain, where no file time changes at a `/login`: who is signed in is asked again when the window gets the
   * focus, at most once in FOCUS_INTERVAL_MS. Never rejects.
   */
  focused() {
    if (this.clock() - this.askedAt < FOCUS_INTERVAL_MS) return this.queue;
    this.askedAt = this.clock();
    return this.queued(async () => this.tell(await this.compare(await this.account())));
  }

  /** An answer somebody else got (a view that was opened): another login than the one known is a change. Never rejects. */
  answered(account) {
    // A question of this class is compared by itself, and one that began before a change must not set the login back.
    if (this.busy) return this.queue;
    return this.queued(async () => this.tell(await this.compare(account)));
  }

  queued(task) {
    this.queue = this.queue.then(async () => {
      this.busy = true;
      try {
        await task();
      } finally {
        this.busy = false;
      }
    }).catch(() => undefined);
    return this.queue;
  }

  /** Take `account` as the login known now: `{ known, same }`, `known` when there was one to compare with. */
  async compare(account) {
    const mark = await this.mark(account);
    const saved = this.stored();
    const before = this.known === undefined ? saved.mark : this.known;
    this.known = mark;
    if (saved.mark !== mark) await this.memento.update(STORE_KEY, { ...saved, mark });
    return { known: before !== undefined, same: before === mark };
  }

  tell({ known, same }) {
    if (!known || same) return;
    this.changedAt = this.clock();
    this.emit({ account: true, names: false });
  }

  emit(change) {
    for (const listener of this.listeners) listener(change);
  }

  async look() {
    // A file that cannot be read says nothing about its names: they and what is left out stay as they were, and its time is still compared.
    const [times, configured] = await Promise.all([this.times(), this.names([this.settings], { strict: true }).catch(() => undefined)]);
    const stamp = `${times.join('|')}|${configured ? configured.join(',') : '?'}`;
    if (stamp === this.stamp) return;
    const first = this.stamp === undefined;
    const renamed = configured ? await this.note(configured) : false;
    this.stamp = stamp;
    if (!first) this.changedAt = this.clock();
    // The first look only takes note. The CLI is asked then only when no login was ever noted, so that the first change has one to be compared with.
    if (first) {
      if (this.stored().mark === undefined) await this.compare(await this.account());
      return;
    }
    const seen = await this.account().then((account) => this.compare(account)).catch(() => undefined);
    // An account that cannot be asked counts as another one: reading too much again costs less than showing the one before.
    this.emit({ account: !seen || !seen.same, names: renamed });
  }

  /** Keep what the environment still carries of the `removed` names out of what Familiar starts. */
  leaveOut(configured, removed) {
    loginEnv.setStale(loginEnv.staleNames({ env: this.env(), configured, removed: Object.keys(removed) }));
  }

  /**
   * The names removed from the settings as they are on disk now, for a start: `check()` also asks the CLI who is signed in, which can take seconds.
   * Nothing is noted here; the look under way or the next one does that, and tells the listeners. Never rejects. O(names).
   */
  async removedNow() {
    const configured = await this.names([this.settings], { strict: true }).catch(() => undefined);
    const saved = this.stored();
    if (!configured) return Object.keys(saved.removed);
    const { removed } = this.noted(saved, configured);
    this.leaveOut(configured, removed);
    return Object.keys(removed);
  }

  /** Take `configured` as the names the settings hold now; true when they are other ones than before. */
  async note(configured) {
    const saved = this.stored();
    const next = this.noted(saved, configured);
    const renamed = (this.configured || saved.names).join() !== configured.join();
    // The filter first: a storage write that takes long or fails must not leave a left-over login in what is started meanwhile.
    this.leaveOut(configured, next.removed);
    // A write that fails leaves the look undone: the next one notes it again.
    if (next !== saved) await this.memento.update(STORE_KEY, next);
    this.configured = configured;
    return renamed;
  }

  /** What is to be kept once the settings hold `configured`, `saved` itself when that says it already. A session started before a removal still has it. */
  noted(saved, configured) {
    const removed = { ...saved.removed };
    for (const name of saved.names) if (!configured.includes(name)) removed[name] = this.clock();
    for (const name of configured) delete removed[name];
    if (saved.names.join() === configured.join() && Object.keys(removed).join() === Object.keys(saved.removed).join()) return saved;
    return { ...saved, names: configured, removed };
  }
}

module.exports = { STORE_KEY, FOCUS_INTERVAL_MS, LoginState };
