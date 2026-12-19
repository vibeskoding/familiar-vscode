'use strict';
// Groups, assignments, archive marks and folder aliases, kept in global state so every window shares them. Each assignment and mark is
// its own key, so two windows changing different sessions never overwrite each other (a single blob would: last writer wins).
const GROUPS_KEY = 'familiar.groups';
const MAPS = { assign: 'familiar.assign.', archived: 'familiar.archived.', unarchivedAt: 'familiar.unarchivedAt.', alias: 'familiar.alias.' };

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

class Store {
  constructor(memento) {
    this.memento = memento;
  }

  /** `{ groups, assign, archived, unarchivedAt, alias }` assembled from the keys. O(K) time and space; K = keys of the extension. */
  get() {
    const state = { groups: this.memento.get(GROUPS_KEY) || [], assign: {}, archived: {}, unarchivedAt: {}, alias: {} };
    for (const key of this.memento.keys()) {
      for (const [name, prefix] of Object.entries(MAPS)) {
        if (key.startsWith(prefix)) state[name][key.slice(prefix.length)] = this.memento.get(key);
      }
    }
    return state;
  }

  /** Apply `change(state)` and write only the keys it altered. */
  async update(change) {
    const before = this.get();
    const after = JSON.parse(JSON.stringify(before));
    change(after);
    const writes = [];
    if (!sameJson(before.groups, after.groups)) writes.push(this.memento.update(GROUPS_KEY, after.groups));
    for (const [name, prefix] of Object.entries(MAPS)) {
      const keys = new Set([...Object.keys(before[name]), ...Object.keys(after[name])]);
      for (const key of keys) {
        if (!sameJson(before[name][key], after[name][key])) writes.push(this.memento.update(prefix + key, after[name][key]));
      }
    }
    await Promise.all(writes);
  }
}

module.exports = { Store };
