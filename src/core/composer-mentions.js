'use strict';
// `@` file mentions of the composer (no `vscode` import; FC-CMP-02, P2-099): ranking the workspace's files and folders against what was
// typed, and the text a chosen entry puts into the message. The files come from the host's workspace index (`findFiles`); this module
// only orders and names them.
const path = require('path');
const ids = require('./ids');
const logic = require('./composer-logic');

const MAX_RESULTS = 50;
const MAX_INDEXED = 20000;

/** `file` as a mention: relative to the session's folder with `/` separators when it lies inside it, else its absolute path. */
function mentionPath(cwd, file) {
  if (ids.isAbsolutePath(cwd) && ids.isInside(file, cwd)) {
    const rel = path.relative(cwd, file);
    return (rel || '.').split(path.sep).join('/');
  }
  return file;
}

/** True for a path that can be named in a message: no space and no @, which would start another mention (the CLI's quoting for mentions is not documented). */
const isMentionable = (p) => !/[@\s]/.test(p);

/** Every folder above each file of `files` (mention paths with `/`), once each, up to MAX_INDEXED. O(files * depth). */
function foldersOf(files) {
  const found = new Set();
  for (const file of files) {
    const parts = file.split('/');
    for (let i = 1; i < parts.length; i += 1) found.add(parts.slice(0, i).join('/'));
    if (found.size >= MAX_INDEXED) break;
  }
  return [...found];
}

/** Rank of `entry` for `query` (lower is better): a name that starts with it, then a name that contains it, then a path that does; undefined when it does not match. */
function rankOf(entry, query) {
  const lower = entry.toLowerCase();
  const name = lower.slice(lower.lastIndexOf('/') + 1);
  const q = query.toLowerCase();
  if (!q) return 3;
  if (name.startsWith(q)) return 0;
  if (name.includes(q)) return 1;
  if (lower.includes(q)) return 2;
  return logic.matches(query, entry) ? 3 : undefined;
}

/**
 * The best `limit` entries for `query` from `files` (mention paths of files) and `dirs` (of folders): files and folders mixed, folders
 * marked `dir`. Order: rank, then shorter path, then alphabetical. An empty query gives the shortest paths. O(n log n) in the entries that match.
 */
function search(files, dirs, query, limit = MAX_RESULTS) {
  const out = [];
  const push = (list, dir) => {
    for (const entry of list) {
      const rank = rankOf(entry, query);
      if (rank !== undefined) out.push({ path: entry, dir, rank });
    }
  };
  push(files, false);
  push(dirs, true);
  out.sort((a, b) => a.rank - b.rank || a.path.length - b.path.length || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return out.slice(0, limit).map(({ path: p, dir }) => ({ path: p, dir }));
}

module.exports = { MAX_RESULTS, MAX_INDEXED, isMentionable, mentionPath, foldersOf, search };
