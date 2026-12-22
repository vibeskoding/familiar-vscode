'use strict';
// Where a path the transcript wrote points on this machine (docs/chat-panel/design/file-links.md). The page sends a path exactly as written;
// this module resolves it: `~` against the user's home, a relative path against the session's working folder (not the workspace root: the
// session may run in a nested folder or outside every workspace), an absolute one as it is; then follows symlinks and says what is there.
// It reads metadata only (`realpath`, `stat`), never file contents, and never runs anything. Network shares and device paths are refused:
// opening one would touch the network or a device. Async fs only; the stat cache is bounded in time, size and concurrency.
const fs = require('fs');
const path = require('path');
const { hasUnsafe, isNetworkPath, MAX_WORD } = require('./path-scan');
const ids = require('./ids');

/** How long a stat answer is reused: long enough for a hover and a click, short enough that a file just created shows up. */
const STAT_TTL_MS = 4000;
/** Entries the stat cache keeps (oldest dropped): a transcript of thousands of paths cannot grow it without bound. */
const STAT_ENTRIES = 2000;
/** Stat calls in flight at once: hovering across a table of paths never floods the disk. */
const STAT_PARALLEL = 4;

/**
 * True when the file system may be asked about `abs`: it is not on the network, or it lies inside one of the `trusted` folders (the user's
 * own: the job's folder, the home, the workspace) that is itself on the network. On Windows the mere question `stat \\\\host\\share` sends
 * the user's credentials to `host`, so this is asked of every resolved path before any file system call. Pure; O(folders x length).
 */
function mayReach(abs, trusted, p = path) {
  if (!isNetworkPath(abs)) return true;
  return trusted.some((root) => typeof root === 'string' && isNetworkPath(root) && ids.isInside(abs, root, p));
}

/** `written` as an absolute path of `p`, or undefined when there is no folder to read it against. */
function absoluteFor(written, { cwd, home, fallback }, p) {
  if (written === '~' || written.startsWith('~/') || written.startsWith('~\\')) {
    // A second separator after `~/` leaves a rooted rest, which replaces the home: `~///host/share` would resolve to a network share.
    if (/^[\\/]/.test(written.slice(2))) return undefined;
    return home ? p.resolve(home, written.slice(2)) : undefined;
  }
  if (p.isAbsolute(written)) return p.resolve(written);
  const base = cwd && p.isAbsolute(cwd) ? cwd : fallback;
  return base && p.isAbsolute(base) ? p.resolve(base, written) : undefined;
}

/**
 * The absolute path `written` names, or `{ refused: true }`. `cwd` is the session folder, `home` the user's home, `fallback` a folder to use when the
 * session has none; all three are trusted folders. A path with a control, bidirectional or NUL character, or a network or device form, is
 * refused, as written and again once resolved (see `mayReach`). Pure; O(length). `p` is a test seam.
 */
function resolveWritten(written, { cwd, home, fallback } = {}, p = path) {
  if (typeof written !== 'string' || !written || written.length > MAX_WORD || hasUnsafe(written) || isNetworkPath(written)) return { refused: true };
  const abs = absoluteFor(written, { cwd, home, fallback }, p);
  return abs && mayReach(abs, [cwd, home, fallback], p) ? { abs } : { refused: true };
}

/** `{ state: 'exists' | 'dir' | 'missing', real? }` of `abs`: symlinks followed (`real` is the target when it differs), any error is `missing`. */
async function inspect(abs) {
  try {
    const real = await fs.promises.realpath(abs);
    const stat = await fs.promises.stat(real);
    const state = stat.isDirectory() ? 'dir' : stat.isFile() ? 'exists' : 'missing';
    return state === 'missing' ? { state } : { state, ...(real !== abs ? { real } : {}) };
  } catch {
    return { state: 'missing' };
  }
}

/** Stat answers by key for a few seconds, one in-flight lookup per key, at most STAT_PARALLEL at a time. `clock` and `look` are test seams. */
class StatCache {
  constructor({ clock = Date.now, look = inspect, ttl = STAT_TTL_MS } = {}) {
    this.clock = clock;
    this.look = look;
    this.ttl = ttl;
    this.entries = new Map();
    this.waiting = [];
    this.running = 0;
  }

  /** The answer for `abs` under `key` (a cached one when fresh). Never rejects. */
  get(key, abs) {
    const hit = this.entries.get(key);
    if (hit && (hit.pending || this.clock() - hit.at < this.ttl)) return hit.pending || Promise.resolve(hit.value);
    const pending = new Promise((resolve) => {
      this.waiting.push(() => this.look(abs).catch(() => ({ state: 'missing' })).then((value) => {
        this.entries.set(key, { value, at: this.clock() });
        resolve(value);
      }).finally(() => {
        this.running -= 1;
        this.pump();
      }));
    });
    this.entries.delete(key);
    this.entries.set(key, { pending, at: this.clock() });
    while (this.entries.size > STAT_ENTRIES) this.entries.delete(this.entries.keys().next().value);
    this.pump();
    return pending;
  }

  pump() {
    while (this.running < STAT_PARALLEL && this.waiting.length) {
      this.running += 1;
      this.waiting.shift()();
    }
  }
}

/** True when `a` and `b` name the same path (case-insensitive on Windows and macOS-style volumes is not assumed: only Windows folds case). */
const samePath = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

module.exports = { mayReach, resolveWritten, inspect, StatCache, samePath, STAT_TTL_MS, STAT_ENTRIES, STAT_PARALLEL };
