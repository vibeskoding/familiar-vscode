'use strict';
// A poll returns new row objects every time, even when nothing changed. The views key their row build on the identity of the lists, so the
// extension keeps the previous array when the new one holds equal rows: an idle poll then builds nothing (views.js `inputKey`).

/** True when two rows have the same keys and equal values (objects and arrays by their JSON). */
function sameRow(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    const x = a[key];
    const y = b[key];
    if (x === y) continue;
    if (x && y && typeof x === 'object' && typeof y === 'object' && JSON.stringify(x) === JSON.stringify(y)) continue;
    return false;
  }
  return true;
}

/**
 * `previous` when `next` holds the same rows in the same order, else `next`. Rows are compared field by field (JSON for nested values),
 * with no allocation for equal fields. O(rows * fields) time, O(1) space.
 */
function stableRows(previous, next) {
  if (!Array.isArray(previous) || !Array.isArray(next) || previous.length !== next.length) return next;
  for (let i = 0; i < next.length; i += 1) if (!sameRow(previous[i], next[i])) return next;
  return previous;
}

module.exports = { stableRows, sameRow };
