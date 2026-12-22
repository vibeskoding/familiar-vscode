'use strict';
// The History button's list (no `vscode` import): the sessions Familiar already knows, one entry each, most recent first, with a
// relative time (contract FC-HDR-10, copy keys hist.time.*). Rows come from the Projects scan and the agents listing.
const path = require('path');
const ids = require('./ids');
const model = require('./model');
const search = require('./search');
const text = require('./text');
const { copy } = require('./panel-copy');
const { HISTORY_MAX_ROWS, MAX_TITLE_CHARS } = require('./panel-protocol');

const MS_PER_MINUTE = 60000;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
/** The list shows at most this many sessions: a quick pick of tens of thousands of rows helps nobody. */
const MAX_ENTRIES = 2000;

/** `now`, `5m`, `13h` or `3d`: how long ago `ms` was; empty when unknown; a time in the future reads as now. O(1). */
function relativeTime(ms, now = Date.now()) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const minutes = Math.max(0, Math.floor((now - ms) / MS_PER_MINUTE));
  if (minutes < 1) return copy('hist.time.now');
  if (minutes < MINUTES_PER_HOUR) return copy('hist.time.min', { n: minutes });
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  if (hours < HOURS_PER_DAY) return copy('hist.time.hour', { n: hours });
  return copy('hist.time.day', { n: Math.floor(hours / HOURS_PER_DAY) });
}


/** `seen` with what `row` adds: the first name, the first title and the first folder found. */
function merge(seen, row) {
  seen.name = seen.name || text.cleanDisplay(row.name);
  seen.title = seen.title || text.cleanDisplay(row.title);
  seen.cwd = seen.cwd || (typeof row.cwd === 'string' ? row.cwd : undefined);
  return seen;
}

/** True when some row of the session has a name or a title of its own (not only a folder to be named after). O(rows). */
const isNamed = (rows) => rows.some((row) => Boolean(text.cleanDisplay(row.name) || text.cleanDisplay(row.title)));

const labelFrom = ({ name, title, cwd }) => name || title || model.labelOf({ cwd });

/**
 * The label of one session from every row that knows it (the History list, a tab title and a rename all use this one rule): the first
 * name, else the first title, else its folder's name, else `session`. O(rows).
 */
function labelOf(rows) {
  return labelFrom(rows.reduce((seen, row) => merge(seen, row), { name: '', title: '', cwd: undefined }));
}

const FOLDER_TAG_SEPARATOR = ' · ';

/**
 * The title of a session's panel tab: its label (`labelOf`), followed by its folder's name when that folder is not inside a folder open
 * in this window (a parent of one, or an unrelated one), so the user can tell which project the tab belongs to. A session of this
 * project, or of a folder below it, has no tag; neither has one without a known folder or when no folder is open. O(rows + folders).
 */
function tabTitle(rows, folders) {
  const label = labelOf(rows);
  const cwd = rows.map((r) => r.cwd).find((c) => ids.isAbsolutePath(c));
  if (!cwd || model.relationOf({ cwd }, folders) === 'inside') return label;
  const folder = model.labelOf({ cwd });
  return label === folder ? label : `${label}${FOLDER_TAG_SEPARATOR}${folder}`;
}

/**
 * `[{ sessionId, label, cwd, at, time }]` for the sessions in `rows` (listing rows and project rows, mixed), one per session id,
 * newest activity first (ties by label), at most `max`. A row of another shape, a session a newer one continued, and a chat with no
 * conversation yet are left out. The label is `labelOf` the rows of the session.
 * O(n log n) time, O(n) space.
 */
function historyEntries(rows, now = Date.now(), max = MAX_ENTRIES) {
  const bySession = new Map();
  for (const row of rows) {
    if (!row || !ids.isSessionId(row.sessionId) || row.continued || (row.empty && !row.pid)) continue;
    const at = model.lastActive(row, now);
    const seen = bySession.get(row.sessionId) || { sessionId: row.sessionId, name: '', title: '', cwd: undefined, at };
    bySession.set(row.sessionId, merge(seen, row));
    seen.at = Math.max(seen.at, at);
  }
  const entries = [...bySession.values()].map(({ name, title, ...e }) => ({ ...e, label: labelFrom({ name, title, cwd: e.cwd }), time: relativeTime(e.at, now) }));
  entries.sort((a, b) => b.at - a.at || a.label.localeCompare(b.label));
  return entries.slice(0, max);
}

/** The name of the folder `cwd` as one clean line; empty when `cwd` is not a string. O(length). */
const folderOf = (cwd) => (typeof cwd === 'string' ? text.cleanDisplay(path.basename(cwd)) : '');

/**
 * The entries of `entries` (the order is kept) whose title, folder name or indexed messages hold every word of `query`, the rule of the
 * Search view (`search.matchEntry`: a word may be in the title or in a message). A blank query keeps everything. `messagesOf(entry)`
 * resolves the messages the search index already holds for the session (`[]` for none: History never reads a transcript for a keystroke).
 * Resolves undefined when `isCancelled()` turned true (a newer keystroke made this answer stale).
 * O(E x (M x T x L)) like `searchEntries`, E = entries, in chunks of 250 with a turn of the event loop between them; O(E) space.
 */
async function filterEntries(entries, query, { messagesOf = async () => [], isCancelled } = {}) {
  if (!search.tokenize(query).length) return entries;
  const searchable = [];
  for (const e of entries) {
    if (isCancelled && isCancelled()) return undefined;
    searchable.push({ key: e.sessionId, title: `${e.label} ${folderOf(e.cwd)}`, messages: await messagesOf(e) });
  }
  const matched = await search.searchEntriesChunked(searchable, query, { isCancelled });
  if (!matched) return undefined;
  const keep = new Set(matched.map((m) => m.key));
  return entries.filter((e) => keep.has(e.sessionId));
}

/** `{ shown, rows }` for the popover: the first `max` entries and, for each, `{ n, label, time, folder }` (`n` is its place in `shown`). O(max). */
function pageOf(entries, max = HISTORY_MAX_ROWS) {
  const shown = entries.slice(0, max);
  return { shown, rows: shown.map((e, n) => ({ n, label: e.label.slice(0, MAX_TITLE_CHARS), time: e.time, folder: folderOf(e.cwd).slice(0, MAX_TITLE_CHARS) })) };
}

module.exports = { historyEntries, labelOf, tabTitle, isNamed, relativeTime, filterEntries, pageOf, folderOf, MAX_ENTRIES };
