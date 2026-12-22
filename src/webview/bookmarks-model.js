'use strict';
// The pure part of the Bookmarks pane page (no DOM, so it is tested in Node): which row is selected after the list changes, keyboard
// movement, merging the first lines that arrive after the rows, and which empty state to show. The pane never holds a session id:
// a row is `{ ref, first, state, title, time }` and `ref` is the only name the page may send back.

/**
 * The ref to select once `rows` replaced the list: the previous selection when its row is still there, else the row that took its
 * place (the same position, or the last row when the removed one was last), else null (FC-BMK-04, FC-BMK-07). The first row is selected
 * when nothing was. O(n).
 */
function selectAfter(rows, previousRef, previousIndex) {
  if (!rows.length) return null;
  if (previousRef && rows.some((r) => r.ref === previousRef)) return previousRef;
  const at = Number.isInteger(previousIndex) ? Math.min(Math.max(previousIndex, 0), rows.length - 1) : 0;
  return rows[at].ref;
}

/** The ref reached from `ref` by `key` (ArrowDown, ArrowUp, Home, End), staying inside the list; `ref` itself for any other key. O(n). */
function moveSelection(rows, ref, key) {
  if (!rows.length) return null;
  const at = Math.max(0, rows.findIndex((r) => r.ref === ref));
  const target = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[key];
  if (target === undefined) return rows[at].ref;
  return rows[Math.min(Math.max(target, 0), rows.length - 1)].ref;
}

/** `rows` with the first lines and states of `items` (`{ ref, first, state }`) applied; rows an item does not name are kept as they are. O(n + items). */
function mergeFirst(rows, items) {
  const byRef = new Map(items.map((i) => [i.ref, i]));
  return rows.map((row) => (byRef.has(row.ref) ? { ...row, first: byRef.get(row.ref).first, state: byRef.get(row.ref).state } : row));
}

/**
 * `rows` (a fresh list, its first lines still pending) with what `previous` already knows: a row whose ref was there keeps its first
 * line and state, so a list that is rebuilt after a removal or an Undo does not blink back to "loading". O(n).
 */
function carryOver(previous, rows) {
  const known = new Map(previous.filter((r) => r.state !== 'pending').map((r) => [r.ref, r]));
  return rows.map((row) => (row.state === 'pending' && known.has(row.ref) ? { ...row, first: known.get(row.ref).first, state: known.get(row.ref).state } : row));
}

/**
 * The empty state to show: `none` when there are rows, `scope` (nothing in this session while others exist; offers Show all sessions) or
 * `all` (nothing saved anywhere) when there are not (FC-BMK-16). `total` is the number of bookmarks in every session.
 */
function emptyKind(scope, rowCount, total) {
  if (rowCount > 0) return 'none';
  return scope === 'this' && total > 0 ? 'scope' : 'all';
}

/** The text of a row's first line: the reply's first line, nothing while it is still being read, or the reason the reply is gone (`t` is the copy lookup). */
function rowText(row, t) {
  if (row.state === 'nosession') return t('bm.gone.session');
  if (row.state === 'gone') return t('bm.gone.reply');
  return row.first || '';
}

/** True when the row can open its session (a session that is gone cannot). */
const canShow = (row) => Boolean(row) && row.state !== 'nosession';

module.exports = { selectAfter, moveSelection, mergeFirst, carryOver, emptyKind, rowText, canShow };
