'use strict';
// `@` file mentions of the composer (no `vscode` import; FC-CMP-02, P2-099): reading the files and folders of the session's folder and of the
// folders added to it, ranking them against what was typed, and the text a chosen entry puts into the message.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { realpathNoShare } = require('./safe-path');
const ids = require('./ids');
const logic = require('./composer-logic');

const MAX_RESULTS = 50;
/** The most entries one folder's reading holds: an added folder may be of any size, and its name can come from a repository. */
const MAX_ENTRIES = 100000;
/** Folders whose content is never offered: dependencies, version control, build output and caches. */
const SKIPPED = new Set(['node_modules', '.git', 'dist', 'out', 'build', '.cache', '.venv', '__pycache__']);
const HIDDEN = /(^|\/)\./;
const UNUSED = Number.MAX_SAFE_INTEGER;

/** `file` as a mention: relative to the session's folder with `/` separators when it lies inside it, else its absolute path. */
function mentionPath(cwd, file) {
  if (ids.isAbsolutePath(cwd) && ids.isInside(file, cwd)) {
    const rel = path.relative(cwd, file);
    return (rel || '.').split(path.sep).join('/');
  }
  return file;
}

/**
 * The files and folders below `root` as `{ rel, dir }` (`/` separators), read breadth first so that what is near is known first. Returns at once:
 * `entries` fills until `done` settles and `finished` is true; `stopped = true` ends the reading, and so does the `limit` of entries. A linked folder
 * is listed and not entered, so no link leads in a circle or out of the folder; one that cannot be read gives nothing. `root` and every link are
 * followed only by `realpathNoShare` (safe-path.js), which goes to a network share only inside the `trusted` folders (the session's own and the
 * home): a `root` that leads elsewhere gives nothing, a link that does is listed as a file and never looked at. O(entries + path components of
 * the links) time, O(entries) space.
 */
function readFolder(root, { readdir = fs.promises.readdir, stat = fs.promises.stat, trusted = [os.homedir()], fsApi = fs, p = path, limit = MAX_ENTRIES } = {}) {
  const read = { entries: [], finished: false, stopped: false, done: undefined };
  const resolve = (file) => realpathNoShare(file, trusted, { fsApi, p }).catch(() => undefined);
  const list = async (dir) => {
    try {
      return await readdir(dir, { withFileTypes: true });
    } catch {
      return [];
    }
  };
  const isLinkedFolder = async (link) => {
    const real = await resolve(link);
    return real ? stat(real).then((s) => s.isDirectory(), () => false) : false;
  };
  const full = () => read.stopped || read.entries.length >= limit;
  read.done = (async () => {
    const base = await resolve(root);
    const queue = base ? [''] : [];
    for (let at = 0; at < queue.length && !full(); at += 1) {
      for (const item of await list(p.join(base, queue[at]))) {
        if (full()) break;
        let dir = item.isDirectory();
        if (dir && SKIPPED.has(item.name)) continue;
        const rel = queue[at] ? `${queue[at]}/${item.name}` : item.name;
        if (dir) queue.push(rel);
        else if (item.isSymbolicLink()) dir = await isLinkedFolder(p.join(base, rel));
        read.entries.push({ rel, dir });
      }
    }
    read.finished = true;
  })();
  return read;
}

/** True when the characters of `needle` (spaces aside) appear in `hay` in this order. O(hay). */
function inOrder(hay, needle) {
  let at = 0;
  for (const c of needle) {
    if (c === ' ') continue;
    at = hay.indexOf(c, at) + 1;
    if (!at) return false;
  }
  return true;
}

/**
 * Rank of the shown path for the lower-case `query` (lower is better): a name that starts with it, a name that holds it, a path that holds it,
 * a name that has its letters in order, then a path that has its words or letters; undefined when it does not match.
 */
function rankOf(shown, query) {
  if (!query) return 0;
  const lower = shown.toLowerCase();
  const name = lower.slice(lower.lastIndexOf('/') + 1);
  if (name.startsWith(query)) return 0;
  if (name.includes(query)) return 1;
  if (lower.includes(query)) return 2;
  if (inOrder(name, query)) return 3;
  return logic.matches(query, shown) || inOrder(lower, query) ? 4 : undefined;
}

/** `b` after `a`: better match, used more recently, not hidden, nearer, folders before files, then by name. */
const byUse = (a, b) => a.rank - b.rank || a.used - b.used || a.hidden - b.hidden || a.depth - b.depth || b.dir - a.dir || (a.shown < b.shown ? -1 : a.shown > b.shown ? 1 : 0);

/**
 * The best `limit` of `entries` (`{ path, shown, dir }`: the path a mention writes, the path the user reads) for `query`, as `{ path, dir, name,
 * hint }` with `name` and `hint` (its folder) taken from `shown`. `recent` are mention paths, the last used first. A path that would read as a
 * second mention is not offered. O(n log n) in the entries that match.
 */
function search(entries, query, { recent = [], limit = MAX_RESULTS } = {}) {
  const used = new Map(recent.map((p, i) => [p, i]));
  const wanted = query.toLowerCase();
  const out = [];
  for (const entry of entries) {
    const rank = !entry.shown || logic.carriesMention(entry.path) ? undefined : rankOf(entry.shown, wanted);
    if (rank === undefined) continue;
    out.push({ ...entry, rank, used: used.has(entry.path) ? used.get(entry.path) : UNUSED, hidden: HIDDEN.test(entry.shown) ? 1 : 0, depth: entry.shown.split('/').length });
  }
  out.sort(byUse);
  return out.slice(0, limit).map(({ path: written, shown, dir }) => {
    const at = shown.lastIndexOf('/');
    return { path: written, dir, name: shown.slice(at + 1), hint: at < 0 ? '' : shown.slice(0, at) };
  });
}

module.exports = { MAX_RESULTS, MAX_ENTRIES, SKIPPED, mentionPath, readFolder, search };
