'use strict';
// The messages this device has sent and no session has taken yet (docs/chat-panel/local-first.md; loaded as a plain script before composer.js, it sets
// `window.familiarComposerOutbox`; it also loads through `require` for the tests). A message is stored here before it goes to the host, in the
// client's own storage, and leaves it when the host says what became of it. So a page that is closed, a reload or a lost connection
// in between loses no word. The next page of the chat hands over what an earlier one left; the host alone decides whether a message was ever
// typed, and never types one twice. A page holds a lock while it lives, so a message another open window is still sending is not handed over.
(function define(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.familiarComposerOutbox = api;
}(typeof globalThis === 'object' ? globalThis : this, function factory() {
  const STORE = 'sent';
  const LOCK = 'familiar.page.';
  /** How the name of a chat begins that has no session yet (client-copies.js). */
  const DRAFT = 'draft:';
  /** A store that does not answer never holds a message back for longer. */
  const STORE_MS = 500;

  /**
   * `store`: `window.familiarStore` (undefined in a page without one: messages then go out unstored, as before). `locks`: the browser's
   * LockManager. Returns `{ active, keep, follow, settle, adopt, moveTo }`.
   */
  function create({ store, locks, owner, chat, delay = setTimeout }) {
    const active = Boolean(store);
    let chain = Promise.resolve();
    let chatName = chat;
    // Held for as long as this page lives; the browser lets go of it however the page ends.
    if (active && locks) locks.request(`${LOCK}${owner}`, () => new Promise(() => {})).catch(() => {});

    /** One change of the store; resolves when it is on the disk or when it failed. Never rejects. */
    const commit = (act) => store.db.then((db) => db && new Promise((resolve) => {
      const tx = db.transaction(STORE, 'readwrite', { durability: 'strict' });
      for (const end of ['oncomplete', 'onerror', 'onabort']) tx[end] = resolve;
      act(tx.objectStore(STORE));
    })).catch(() => undefined);
    /** The same, waited for no longer than STORE_MS. */
    const change = (act) => Promise.race([commit(act), new Promise((resolve) => { delay(resolve, STORE_MS); })]);

    /** Store `entry` (`{ id, text, at, files }`), then run `go`: at once without a store, else in the order of the calls. */
    function keep(entry, go) {
      if (!active) {
        go();
        return;
      }
      const kept = { ...entry, owner, chat: chatName };
      chain = chain.then(() => change((sent) => sent.put(kept))).then(go);
    }

    /** Run `go` for a message that must not be stored: after the ones on their way to the store, so the order stays. */
    function follow(go) {
      if (active) chain = chain.then(go);
      else go();
    }

    /** What became of `id` is known: it goes, after it was stored. */
    function settle(id) {
      if (active) chain = chain.then(() => change((sent) => sent.delete(id)));
    }

    /**
     * Hand over what earlier pages of this chat left: `take(entries)`, the oldest first, for each page that is gone. Those of a page that still lives in
     * another window follow when it ends.
     */
    function adopt(take) {
      if (!active) return;
      store.start.then(({ sent }) => {
        const byOwner = new Map();
        for (const entry of sent.sort((a, b) => a.at - b.at)) byOwner.set(entry.owner, [...(byOwner.get(entry.owner) || []), entry]);
        for (const [from, entries] of byOwner) {
          if (!locks) take(entries);
          else locks.request(`${LOCK}${from}`, () => left(entries)).then((still) => still.length && take(still)).catch(() => {});
        }
      }).catch(() => {});
    }

    /** Those of `entries` that are still there now that their page is gone; from now on they are this page's. */
    async function left(entries) {
      const found = [];
      // Waited for to the end: a row that is this page's now is handed over by no other.
      await commit((sent) => {
        for (const entry of entries) {
          const request = sent.get(entry.id);
          request.onsuccess = () => {
            if (!request.result || request.result.owner !== entry.owner) return;
            found.push(entry);
            sent.put({ ...entry, owner });
          };
        }
      });
      return found;
    }

    /** The tab's chat is called `name` from now on. What it sent as a new session without an id goes along; what it sent in another session stays with that one. */
    function moveTo(name) {
      const from = chatName;
      chatName = name;
      if (!active || from === name || !String(from).startsWith(DRAFT)) return;
      chain = chain.then(() => change((sent) => {
        const request = sent.getAll();
        request.onsuccess = () => {
          for (const entry of request.result) if (entry.owner === owner && entry.chat === from) sent.put({ ...entry, chat: name });
        };
      }));
    }

    return { active, keep, follow, settle, adopt, moveTo };
  }

  return Object.freeze({ create, STORE_MS });
}));
