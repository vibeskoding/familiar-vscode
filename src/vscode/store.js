'use strict';
// Groups, assignments and archive marks, kept in global state so every window shares them.
const STORE_KEY = 'familiar.store';

class Store {
  constructor(memento) {
    this.memento = memento;
  }

  get() {
    const s = this.memento.get(STORE_KEY) || {};
    return { groups: s.groups || [], assign: s.assign || {}, archived: s.archived || {}, unarchivedAt: s.unarchivedAt || {} };
  }

  async update(change) {
    const s = this.get();
    change(s);
    await this.memento.update(STORE_KEY, s);
  }
}

module.exports = { Store };
