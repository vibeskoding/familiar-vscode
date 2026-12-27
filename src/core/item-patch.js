'use strict';
// The page's half of chat-wire.js (no Node module, no `vscode`): the items of a message put together again from what the page holds. An item that
// cannot be (the page let go of what the host thinks it has) is null: the list then asks for it whole. Nothing is ever drawn from a guess.

/** Items remembered by hash. The list keeps 800 itself; the rest is what a copy brought and the list has not asked for yet. */
const HELD_MAX = 1200;

/** `base` with the changes of `patch`: fields set and gone, and the rows after the first `keep`. O(fields + rows). */
function applyPatch(base, patch) {
  const item = { ...base, ...patch.set, i: patch.i, h: patch.h, rows: [...base.rows.slice(0, patch.keep), ...patch.rows] };
  for (const key of patch.gone || []) delete item[key];
  return item;
}

class HeldItems {
  constructor(items = []) {
    this.byHash = new Map();
    for (const item of items) this.keep(item);
  }

  keep(item) {
    if (typeof item.h !== 'string') return item;
    this.byHash.delete(item.h);
    this.byHash.set(item.h, item);
    if (this.byHash.size > HELD_MAX) this.byHash.delete(this.byHash.keys().next().value);
    return item;
  }

  /** The item one entry of a message stands for, or null when the page no longer has what it builds on. */
  read(entry) {
    if (entry.same === true) {
      const held = this.byHash.get(entry.h);
      return held ? this.keep(held.i === entry.i ? held : { ...held, i: entry.i }) : null;
    }
    if (typeof entry.base === 'string') {
      const base = this.byHash.get(entry.base);
      return base && Array.isArray(base.rows) ? this.keep(applyPatch(base, entry)) : null;
    }
    return this.keep(entry);
  }

  readAll(entries) {
    return entries.map((entry) => this.read(entry));
  }
}

module.exports = { HeldItems, applyPatch, HELD_MAX };
