'use strict';
// The client's own storage of the chat page (no `vscode` import; docs/chat-panel/local-first.md): one IndexedDB database of the webview's origin,
// which Visual Studio Code keeps in the profile of the machine the window is drawn on, for every window and workspace. It holds the copies of
// chats and the messages that were sent and have not reached a session yet. It is opened by the first script of the page, before the stylesheets
// are asked for, so the chat is read while they are on their way. Measured (VS Code 1.151.1): opened and read in 3 ms, a strict write 0.8 ms;
// it outlives Reload Window, quitting and a killed editor, which `localStorage` does not (lost when killed 300 ms after the write).

const DATABASE = 'familiar';
const VERSION = 1;
/** `chats` are the copies; `sizes` holds the bytes and the last use of each, so the budget is worked out without reading one; `sent` is the outbox. */
const STORES = Object.freeze({ chats: 'key', sizes: 'key', sent: 'id' });
/** The page never waits longer than this for its own storage: it then starts as a page without a copy. */
const READ_MS = 300;
/** A message nobody opened the chat of for this long goes: the host keeps the claims that say whether one was typed no longer (panel-queue.js CLAIM_KEEP_MS). */
const SENT_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Runs in the page (its source is put into the head, so it may use nothing outside itself). `chat` names the chat's copy (none for a new
 * session, whose messages are filed under `draft`; a tab that was one has both), `form` the version that wrote it, `since` the time of the last Clear: another form or an older copy counts as none. Returns
 * `{ chat, draft, form, since, db, start, ready }`: `db` resolves the database or null, `start` `{ copy, sent }`, `ready` the payload of the page's `ready`.
 */
function openStore(win, { chat, draft, form, since, name, version, stores, readMs, sentKeepMs }) {
  const settled = (request) => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const db = new Promise((resolve) => {
    try {
      const request = win.indexedDB.open(name, version);
      request.onupgradeneeded = () => {
        for (const store of Object.keys(stores)) if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store, { keyPath: stores[store] });
      };
      request.onsuccess = () => {
        // A later version of the page may change the stores: this one lets go.
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  const nothing = { copy: null, sent: [] };
  const read = db.then(async (open) => {
    if (!open) return nothing;
    const tx = open.transaction(['chats', 'sent']);
    const [copy, sent] = await Promise.all([chat ? settled(tx.objectStore('chats').get(chat)) : null, settled(tx.objectStore('sent').getAll())]);
    const fresh = (entry) => win.Date.now() - entry.at <= sentKeepMs;
    const old = sent.filter((entry) => !fresh(entry));
    if (old.length) {
      const outbox = open.transaction('sent', 'readwrite').objectStore('sent');
      for (const entry of old) outbox.delete(entry.id);
    }
    return { copy: copy && copy.form === form && copy.at >= since ? copy : null, sent: sent.filter((entry) => fresh(entry) && [chat, draft].includes(entry.chat)) };
  }).catch(() => nothing);
  const start = Promise.race([read, new Promise((resolve) => { win.setTimeout(() => resolve(nothing), readMs); })]);
  const ready = start.then(({ copy, sent }) => ({
    ...(copy ? { have: [...copy.items, ...copy.facts].map((held) => held.h), ...(copy.estMark ? { est: copy.estMark } : {}) } : {}),
    ...(sent.length ? { sent: sent.map((entry) => ({ clientId: entry.id, text: entry.text })) } : {}),
  }));
  return { chat, draft, form, since, db, start, ready };
}

/** The script of the head that opens the store as `window.familiarStore`. `facts`: `{ chat?, draft?, form, since }`, plain words and numbers. */
const storeScript = ({ chat, draft, form, since }) => `window.familiarStore = (${openStore.toString()})(window, ${JSON.stringify({ chat, draft, form, since, name: DATABASE, version: VERSION, stores: STORES, readMs: READ_MS, sentKeepMs: SENT_KEEP_MS }).replace(/</g, '\\u003c')});`;

module.exports = { storeScript, openStore, DATABASE, VERSION, STORES, SENT_KEEP_MS };
