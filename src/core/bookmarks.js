'use strict';
// Bookmarks of replies (FC-BMK-13, no `vscode` import). A bookmark is three fields: the session id, the entry id (the uuid of the
// reply's last record) and the time it was saved; no message text is stored. They are kept per machine in Familiar's user-level
// storage (`store.get(key)` / `store.update(key, value)`, a `vscode.Memento`), at most MAX_BOOKMARKS: saving one more drops the
// one with the oldest saved time. The stored value is untrusted (an older version, a hand edit): it is validated on every load.
// Complexity: n <= 500 bookmarks, O(n) per operation.
const ids = require('./ids');

const STORE_KEY = 'familiar.bookmarks';
const MAX_BOOKMARKS = 500;
const ENTRY_ID = /^[0-9A-Za-z-]{1,64}$/;

/** True for an entry id a bookmark may name. */
const isEntryId = (value) => typeof value === 'string' && ENTRY_ID.test(value);

/** The valid bookmarks of a stored value: unique by session and entry, newest wins on a duplicate, at most MAX_BOOKMARKS. */
function cleanList(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Map();
  for (const b of raw) {
    if (!b || typeof b !== 'object' || !ids.isSessionId(b.session) || !isEntryId(b.id) || !Number.isFinite(b.at) || b.at < 0) continue;
    const key = `${b.session}\0${b.id}`;
    if (!seen.has(key) || seen.get(key).at < b.at) seen.set(key, { session: b.session, id: b.id, at: Math.floor(b.at) });
  }
  return [...seen.values()].sort((a, b) => a.at - b.at).slice(-MAX_BOOKMARKS);
}

class Bookmarks {
  /** `store` is `{ get(key), update(key, value) }`; `now()` the clock in ms. */
  constructor(store, { now = Date.now } = {}) {
    this.store = store;
    this.now = now;
    this.list = cleanList(store.get(STORE_KEY));
  }

  /** The entry ids bookmarked in `sessionId`, oldest saved first. */
  idsOf(sessionId) {
    return this.list.filter((b) => b.session === sessionId).map((b) => b.id);
  }

  has(sessionId, id) {
    return this.list.some((b) => b.session === sessionId && b.id === id);
  }

  /**
   * Toggle the bookmark of reply `id` of `sessionId`. Resolves `{ on: true }` after saving, `{ on: false, removed }` after removing
   * (`removed` is what Undo restores), or `{ on: false, refused: true }` for a bad session or entry id.
   */
  async toggle(sessionId, id) {
    if (!ids.isSessionId(sessionId) || !isEntryId(id)) return { on: false, refused: true };
    const at = this.list.findIndex((b) => b.session === sessionId && b.id === id);
    if (at >= 0) {
      const [removed] = this.list.splice(at, 1);
      await this.save();
      return { on: false, removed };
    }
    this.list.push({ session: sessionId, id, at: this.now() });
    this.list.sort((a, b) => a.at - b.at);
    if (this.list.length > MAX_BOOKMARKS) this.list.splice(0, this.list.length - MAX_BOOKMARKS);
    await this.save();
    return { on: true };
  }

  /** Put a removed bookmark back with its original saved time (Undo). */
  async restore(bookmark) {
    const [clean] = cleanList([bookmark]);
    if (!clean || this.has(clean.session, clean.id)) return false;
    this.list.push(clean);
    this.list.sort((a, b) => a.at - b.at);
    if (this.list.length > MAX_BOOKMARKS) this.list.splice(0, this.list.length - MAX_BOOKMARKS);
    await this.save();
    return true;
  }

  save() {
    return Promise.resolve(this.store.update(STORE_KEY, this.list));
  }
}

module.exports = { Bookmarks, cleanList, isEntryId, STORE_KEY, MAX_BOOKMARKS };
