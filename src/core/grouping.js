'use strict';
// Where a session lives (no `vscode` import): its project root, and the folder groups that Background and Archived show.
// The root of a session is (1) the deepest folder of this window that contains its working directory, else (2) the
// nearest ancestor that holds a `.git` entry, else (3) the working directory itself. A session without a usable working
// directory belongs to the group "Unknown folder". Path functions take a path module `p` (`path.posix` or `path.win32`).
const fs = require('fs');
const path = require('path');
const ids = require('./ids');
const model = require('./model');
const text = require('./text');

// Ancestors looked at for one directory; a path deeper than this is treated as having no repository above it.
const MAX_DEPTH = 64;
// A repository can appear or vanish while the extension runs, so a looked-up directory is checked again after this long.
const CACHE_TTL_MS = 60000;
const UNKNOWN_LABEL = 'Unknown folder';
const HOME = '~';
const ELLIPSIS = '…';
const MAX_PARENT_CHARS = 40;
const KEPT_TAIL_SEGMENTS = 2;
const MAX_ALIAS_CHARS = 60;
// A shortened path needs a first segment, the ellipsis stands for at least one segment, and the tail keeps two.
const MIN_SEGMENTS_TO_SHORTEN = KEPT_TAIL_SEGMENTS + 2;
// Where a group sits: this window's folders first, every other folder next, the group without a folder last.
const RANK = { workspace: 0, other: 1, unknown: 2 };

/** The key of a folder in the alias store and among the groups: absolute, without a trailing separator, lower case for Windows paths. */
function rootKey(root, p = path) {
  const resolved = p.resolve(root);
  return p === path.win32 ? resolved.toLowerCase() : resolved;
}

/** `{ value }` for an alias the user typed (trimmed; '' means reset), or `{ error }` when it is not one line of at most 60 characters. */
function cleanAlias(input) {
  const raw = String(input === undefined || input === null ? '' : input).trim();
  if (/[\r\n]/.test(raw)) return { error: 'An alias is one line.' };
  if ([...raw].length > MAX_ALIAS_CHARS) return { error: `An alias has at most ${MAX_ALIAS_CHARS} characters.` };
  return { value: text.cleanDisplay(raw) };
}

/** `dir` of the deepest folder in `folders` that contains `cwd` (both absolute), or undefined. O(folders). */
function deepestFolder(cwd, folders, p) {
  let best;
  for (const f of folders) {
    if (!ids.isInside(cwd, f, p)) continue;
    const resolved = p.resolve(f);
    if (best === undefined || resolved.length > best.length) best = resolved;
  }
  return best;
}

/**
 * Finds the project root of a working directory. The `.git` look-ups are remembered per directory (for CACHE_TTL_MS), so
 * each distinct directory costs one file-system check however many sessions share it. `fsImpl` needs `existsSync` (tests
 * pass a fake); `clock` returns epoch ms.
 */
class RootFinder {
  constructor({ fsImpl = fs, p = path, clock = Date.now, ttlMs = CACHE_TTL_MS } = {}) {
    this.fsImpl = fsImpl;
    this.p = p;
    this.clock = clock;
    this.ttlMs = ttlMs;
    this.known = new Map();
  }

  /**
   * `{ root, workspace }` of the session folder `cwd`: `workspace` is true when the root is a folder of this window.
   * Undefined when `cwd` is missing or not an absolute path. No file-system access when a folder of this window contains
   * `cwd`; otherwise O(depth of cwd) checks for a directory not seen before, O(1) for one that was.
   */
  find(cwd, folders) {
    const { p } = this;
    if (!ids.isAbsolutePath(cwd, p)) return undefined;
    const dir = p.resolve(cwd);
    const open = deepestFolder(dir, folders, p);
    if (open !== undefined) return { root: open, workspace: true };
    return { root: this.repositoryOf(dir) || dir, workspace: false };
  }

  /** The nearest ancestor-or-self of `start` with a `.git` entry (file or folder), or null; at most MAX_DEPTH levels. */
  repositoryOf(start) {
    const { p } = this;
    const now = this.clock();
    const walked = [];
    let found = null;
    let dir = start;
    for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
      const hit = this.known.get(dir);
      if (hit && now - hit.at <= this.ttlMs) {
        found = hit.root;
        break;
      }
      walked.push(dir);
      if (this.fsImpl.existsSync(p.join(dir, '.git'))) {
        found = dir;
        break;
      }
      const up = p.dirname(dir);
      if (up === dir) break;
      dir = up;
    }
    for (const d of walked) this.known.set(d, { root: found, at: now });
    return found;
  }
}

/** The path of `cwd` below `root` (`.cache/research`), or '' when `cwd` is the root, outside it, or not absolute. */
function subpathOf(cwd, root, p = path) {
  if (!ids.isAbsolutePath(cwd, p) || !ids.isAbsolutePath(root, p)) return '';
  const rel = p.relative(root, p.resolve(cwd));
  return rel === '' || rel === '..' || rel.startsWith(`..${p.sep}`) || p.isAbsolute(rel) ? '' : rel;
}

/**
 * The folder that holds `root`, for the dim description of a group: the home folder shown as `~`; a path longer than
 * `maxChars` keeps its first segment and its last two around an ellipsis (`~/Developer/…/edot/prompting`). '' for a root
 * that has no parent (a drive or `/`). O(length).
 */
function parentLabel(root, { home, p = path, maxChars = MAX_PARENT_CHARS } = {}) {
  const parent = p.dirname(root);
  if (parent === root) return '';
  const underHome = Boolean(home) && ids.isInside(parent, home, p);
  const head = underHome ? `${HOME}${p.sep}` : p.parse(parent).root;
  const rest = underHome ? p.relative(home, parent) : parent.slice(head.length);
  const full = underHome && !rest ? HOME : `${head}${rest}`;
  const segments = rest.split(p.sep).filter(Boolean);
  if (full.length <= maxChars || segments.length < MIN_SEGMENTS_TO_SHORTEN) return full;
  const short = `${head}${segments[0]}${p.sep}${ELLIPSIS}${p.sep}${segments.slice(-KEPT_TAIL_SEGMENTS).join(p.sep)}`;
  return short.length < full.length ? short : full;
}

/** The comparison of two group descriptors by `label`, then by full path, numbers in natural order. */
function byLabel(a, b) {
  const collate = (x, y) => x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' });
  return collate(a.label, b.label) || collate(a.key, b.key);
}

/** Group order per sort mode: by name; by the newest session in the group; by the most urgent state in the group. */
const GROUP_ORDER = {
  nameAsc: byLabel,
  nameDesc: (a, b) => byLabel(b, a),
  timeDesc: (a, b) => (b.newest - a.newest) || byLabel(a, b),
  timeAsc: (a, b) => (a.newest - b.newest) || byLabel(b, a),
  statusAsc: (a, b) => (a.urgency - b.urgency) || byLabel(a, b),
  statusDesc: (a, b) => (b.urgency - a.urgency) || byLabel(b, a),
};

/** The group a session falls in: key (folded to lower case for Windows paths), root, and whether a folder of this window. */
function placeOf(s, folders, finder) {
  const found = finder.find(s.cwd, folders);
  if (!found) return { key: '', root: '', workspace: false, unknown: true };
  return { key: rootKey(found.root, finder.p), root: found.root, workspace: found.workspace, unknown: false };
}

/** The descriptor of one group: what the tree shows, with the rows in `items` (`{ session, subpath }`) in the caller's order. */
function describeGroup(place, sessions, { compare, home, p, now, aliases }) {
  const sorted = [...sessions].sort(compare);
  const name = place.unknown ? UNKNOWN_LABEL : text.cleanDisplay(p.basename(place.root) || place.root);
  const alias = place.unknown ? '' : text.cleanDisplay(aliases[place.key]);
  const count = sorted.length;
  const counted = `${count} session${count === 1 ? '' : 's'}`;
  return {
    key: place.key,
    root: place.root,
    workspace: place.workspace,
    unknown: place.unknown,
    name,
    label: alias || name,
    aliased: Boolean(alias),
    description: place.unknown ? '' : text.cleanDisplay(parentLabel(place.root, { home, p })),
    tooltip: place.unknown ? `Sessions without a folder\n${counted}` : `${text.cleanDisplay(place.root)}\n${counted}`,
    count,
    // A folder name is untrusted text (control characters, bidi overrides): everything shown passes through cleanDisplay.
    items: sorted.map((session) => ({ session, subpath: place.unknown ? '' : text.cleanDisplay(subpathOf(session.cwd, place.root, p)) })),
    newest: Math.max(...sorted.map((s) => model.lastActive(s, now))),
    urgency: Math.min(...sorted.map((s) => model.STATUS_ORDER.indexOf(model.stateOf(s)))),
  };
}

/**
 * Groups `sessions` by the project root of each session's folder. Options: `folders` (this window's folders), `finder`
 * (a RootFinder), `sortBy` (the setting; also the order of the rows in a group via `compare`), `home` (the home folder,
 * shown as `~`), `aliases` (`rootKey` -> the label the user gave the folder), `now` (epoch ms, for "working now"). Group order: this window's folders first, then the others, then
 * "Unknown folder"; inside those, per sort mode: name = label then full path; time = the newest session; status = the most
 * urgent state (needs input, failed, working, in a panel, completed, saved). Two roots with the same folder name are two
 * groups, told apart by their description. O(n * depth) time for n sessions (one memoised root look-up each, no file
 * system access inside this window's folders) plus O(n log n) for the sorts; O(n) space.
 */
function folderGroups(sessions, { folders = [], finder, sortBy, compare = model.byName, home, aliases = {}, now = Date.now() } = {}) {
  const p = finder.p;
  const places = new Map();
  const members = new Map();
  for (const s of sessions) {
    const place = placeOf(s, folders, finder);
    const id = place.unknown ? '\0unknown' : place.key;
    if (!places.has(id)) {
      places.set(id, place);
      members.set(id, []);
    }
    members.get(id).push(s);
  }
  const order = GROUP_ORDER[model.sortKey(sortBy)];
  const rank = (g) => (g.unknown ? RANK.unknown : g.workspace ? RANK.workspace : RANK.other);
  return [...places].map(([id, place]) => describeGroup(place, members.get(id), { compare, home, p, now, aliases }))
    .sort((a, b) => (rank(a) - rank(b)) || order(a, b));
}

module.exports = { RootFinder, folderGroups, parentLabel, subpathOf, rootKey, cleanAlias, UNKNOWN_LABEL, MAX_DEPTH, CACHE_TTL_MS, MAX_ALIAS_CHARS };
