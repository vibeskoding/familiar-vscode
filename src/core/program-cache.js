'use strict';
// The program Familiar runs (the `claude` CLI), found once and remembered (no `vscode` import; audit B3, 2026-12-22). Looking a program up
// scans PATH, and on Windows or a network home one dead entry (an unreachable share, a mapped drive) can stall a synchronous check for
// seconds on the extension host that every extension shares. `get()` therefore never touches the disk: it answers from memory, and a
// stale or missing answer is refreshed in the background with an asynchronous, time-limited lookup (host.resolveProgramAsync). The
// answer changes only when PATH or the setting does, so it is kept for `ttlMs` and renewed after that in the background. O(1) per call.
const os = require('os');
const host = require('./host');

const TTL_MS = 5 * 60 * 1000;

class ProgramCache {
  /** `name` is the bare program name. Seams: `resolve(configured, name)`, `exists(file)` (both async), `env()`, `now()`, `home()`. */
  constructor(name, { resolve = host.resolveProgramAsync, exists = host.existsWithin, env = () => process.env, now = Date.now, home = os.homedir, ttlMs = TTL_MS } = {}) {
    this.name = name;
    this.resolve = resolve;
    this.checkFile = exists;
    this.env = env;
    this.now = now;
    this.home = home;
    this.ttlMs = ttlMs;
    this.entry = undefined;
    this.flight = undefined;
    this.files = new Map();
  }

  /** The key a lookup depends on: PATH. */
  key() {
    const env = this.env();
    return String(env.PATH || env.Path || '');
  }

  /** The program now, without waiting: the remembered answer, else the bare name until the first lookup ends. A renewal starts when needed. */
  get() {
    const entry = this.entry;
    const fresh = entry && entry.key === this.key() && this.now() - entry.at < this.ttlMs;
    if (!fresh) this.warm().catch(() => undefined);
    return entry ? entry.value : this.name;
  }

  /** Look the program up now (single flight); resolves it. A lookup that fails keeps the old answer. */
  warm() {
    if (!this.flight) {
      const key = this.key();
      this.flight = Promise.resolve(this.resolve(undefined, this.name, { env: this.env(), home: this.home() })).then((value) => {
        this.entry = { key, value, at: this.now() };
        return value;
      }).finally(() => { this.flight = undefined; });
    }
    return this.flight;
  }

  /** Forget the answer (the setting changed): the next `get()` renews it in the background and meanwhile answers with the old one. */
  invalidate() {
    if (this.entry) this.entry.at = Number.NEGATIVE_INFINITY;
    this.files.clear();
  }

  /**
   * Whether the configured file exists, from memory: true until a background check says otherwise (the program then fails with ENOENT when
   * run, like a file that disappears later). A check is repeated after `ttlMs`. O(1).
   */
  exists(file) {
    const known = this.files.get(file);
    if (!known || this.now() - known.at >= this.ttlMs) {
      const result = known || { ok: true, at: this.now() };
      this.files.set(file, { ok: result.ok, at: this.now() });
      this.checkFile(file).then((ok) => this.files.set(file, { ok, at: this.now() }), () => undefined);
      return result.ok;
    }
    return known.ok;
  }
}

module.exports = { ProgramCache, TTL_MS };
