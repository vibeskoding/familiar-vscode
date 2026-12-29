'use strict';
// A short fingerprint of what a tree view shows (the part VS Code has asked for) and of what its commands read from a row. A view fires `onDidChangeTreeData` only when
// the fingerprint changed: VS Code rebuilds every row on a fire, and a click that lands during the rebuild loses the row it was
// aimed at (the command then runs without its argument: an inline Delete opens the "Session" picker).
const crypto = require('crypto');
const { STALE, drain, drainAsync, sliceUsed } = require('./slices');

/** The fields of a session row that a command reads from the row it was given: its identity, process and state. */
const SESSION_FIELDS = ['kind', 'id', 'sessionId', 'pid', 'startKey', 'startedAt', 'cwd', 'name', 'state', 'status', 'waitingFor', 'inPanel', 'inOtherWindow', 'endState', 'rewoundTo', 'continued', 'forkedFrom', 'copiedFrom', 'hiddenJobs'];
const SEPARATOR = '\u0000';

/** The text of a label, description or tooltip, whether a string, a `{ label }` or a MarkdownString (`value`). */
function textOf(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  return String(value.label !== undefined ? value.label : (value.value !== undefined ? value.value : ''));
}

/** A theme icon as `id/colour id`, any other icon (a light and dark pair of files) by its JSON. */
function iconOf(icon) {
  if (!icon) return '';
  if (typeof icon.id === 'string') return `${icon.id}/${icon.color ? icon.color.id : ''}`;
  try {
    return JSON.stringify(icon);
  } catch {
    return '?';
  }
}

const sessionOf = (s) => SESSION_FIELDS.map((k) => String(s[k])).join(',');

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** 32-bit FNV-1a of `text`. O(length). */
function fnv1a(text) {
  let h = FNV_OFFSET;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), FNV_PRIME) >>> 0;
  return h;
}

/**
 * The sessions of a folder as `count:sum`: the sum of the 32-bit hashes of each session's command fields, so the order of the sessions
 * (a re-sort) does not change it but a changed field of any session does. O(sessions).
 */
function sessionsData(sessions) {
  let sum = 0;
  for (const s of sessions) sum = (sum + fnv1a(sessionOf(s))) >>> 0;
  return `${sessions.length}:${sum}`;
}

/** The ids of the sessions below a folder as `count:sum`, in any order: which of them it holds decides where the active one is marked. O(ids). */
function idsData(ids) {
  let sum = 0;
  for (const id of ids) sum = (sum + fnv1a(id)) >>> 0;
  return `${ids.length}:${sum}`;
}

/** What a row's command reads besides what it shows: its session, or the folder and the sessions a batch action applies to; and the sessions below it. */
function dataOf(item) {
  const parts = [];
  if (item.session) parts.push(sessionOf(item.session));
  if (item.folder) {
    const { section, path, key, label, unknown, sessions = [] } = item.folder;
    parts.push([section, path, key, label, unknown].map(String).join(','), sessionsData(sessions));
  }
  if (item.sessionIds) parts.push(idsData(item.sessionIds));
  return parts.join(';');
}

/**
 * The fingerprint (SHA-1 hex) of one list of rows, without the rows below them: id, label, description (it holds the relative
 * age), collapsible state, icon and colour, context value, tooltip, accessible name, and the command data of each row, in order. A
 * row whose display did not change keeps the fingerprint; an age that moves to the next minute, a state change, a new or moved row
 * changes it. A generator that yields when the time slice is used up (see slices.js). O(total text of the list) time, O(1) space.
 */
function* listSignatureGen(items) {
  const hash = crypto.createHash('sha1');
  for (const item of items) {
    const a11y = item.accessibilityInformation;
    hash.update([item.id, textOf(item.label), textOf(item.description), item.collapsibleState, iconOf(item.iconPath), item.contextValue,
      textOf(item.tooltip), a11y ? a11y.label : '', dataOf(item)].map(String).join(SEPARATOR));
    hash.update('\u0001');
    if (sliceUsed()) yield;
  }
  return hash.digest('hex');
}

/** `listSignatureGen` run to the end at once. */
const listSignature = (items) => drain(listSignatureGen(items));

/** The key of the root list in the result of `unitSignatures`; no row has an empty id. */
const ROOTS = '';

/**
 * The fingerprints of what VS Code has materialised: the root list (key `ROOTS`) and, for every row whose id is in `fetched` (VS Code asked
 * for its children), the list of its children, found by descending only through fetched rows. A row VS Code never expanded is not
 * built or hashed below its own line: when the user expands it, the provider builds its children from the latest build of that node
 * (`BaseProvider.childrenOf`), not from the node object VS Code holds. A row that was expanded and collapsed again
 * stays in `fetched`, so a change below it is still seen and VS Code cannot show a stale cached child.
 * Returns a Map from id to fingerprint. O(roots + rows under fetched rows) time and space, never the whole tree.
 */
function unitSignatures(roots, fetched) {
  const units = new Map([[ROOTS, listSignature(roots)]]);
  const walk = (list) => {
    for (const item of list) {
      if (typeof item.children !== 'function' || item.id === undefined || !fetched.has(item.id)) continue;
      const below = item.children();
      if (!Array.isArray(below)) continue;
      units.set(item.id, listSignature(below));
      walk(below);
    }
  };
  walk(roots);
  return units;
}

/**
 * `unitSignatures` for a provider: rows are built by `childrenAsync` (memoised per row, in time slices) and hashed in time slices, so no
 * block exceeds about one slice. `stale()` true after a pause drops the walk (`STALE`); `onRows(rows)` sees every list of rows it built below a
 * fetched row. Same result as `unitSignatures`.
 */
async function unitSignaturesAsync(roots, fetched, { stale, onRows } = {}) {
  const rootSignature = await drainAsync(listSignatureGen(roots), { stale });
  if (rootSignature === STALE) return STALE;
  const units = new Map([[ROOTS, rootSignature]]);
  const walk = async (list) => {
    for (const item of list) {
      if (typeof item.children !== 'function' || item.id === undefined || !fetched.has(item.id)) continue;
      const below = await (typeof item.childrenAsync === 'function' ? item.childrenAsync() : item.children());
      if (stale && stale()) return false;
      if (!Array.isArray(below)) continue;
      if (onRows) onRows(below);
      const signature = await drainAsync(listSignatureGen(below), { stale });
      if (signature === STALE) return false;
      units.set(item.id, signature);
      if (!await walk(below)) return false;
    }
    return true;
  };
  return await walk(roots) ? units : STALE;
}

/** True when two results of `unitSignatures` hold the same ids with the same fingerprints. O(units). */
function sameUnits(a, b) {
  if (!a || !b || a.size !== b.size) return false;
  for (const [id, signature] of a) if (b.get(id) !== signature) return false;
  return true;
}

module.exports = { listSignature, listSignatureGen, unitSignatures, unitSignaturesAsync, sameUnits, ROOTS };
