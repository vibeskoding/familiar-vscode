'use strict';
// The client's copy of the open chat (docs/chat-panel/local-first.md): what the page draws before the host has said anything, and what it keeps of
// what the host said. A copy is only ever a start: it never says that a session works or waits, and nothing is written from it, only from what
// the host has sent to this page. One write at most each SAVE_MS, everything of a chat in one transaction, so a page that is closed in between leaves an older, true copy.
// Complexity: a save is O(COPY_ITEMS), the budget O(copies) once per page.
const { HeldItems } = require('../core/item-patch');

/** The newest items a copy holds: some screens above the end. What the reader is looking at is kept as well. */
const COPY_ITEMS = 200;
/** Characters of one copy at most, so a chat of huge replies does not make each save slow; the newest items win. */
const COPY_CHARS = 4 * 1024 * 1024;
const SAVE_MS = 1000;
/** All copies together (the mobile app's rule, DEC-286). The one opened longest ago goes first. */
const BUDGET_BYTES = 500 * 1024 * 1024;
/** After its start the page waits this long before it tidies, and asks the host at most once in CHECK_EVERY_MS which chats are gone. */
const TIDY_MS = 5000;
const CHECK_EVERY_MS = 60 * 60 * 1000;
const CHECKED_KEY = 'familiar.copies.checked';
/** The first characters of a copy's name say which machine and account it is from (chat-wire.js `chatKey`): only that host can say whether its session is gone. */
const ORIGIN_CHARS = 8;

const settled = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const finished = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error);
});

/** What is true of a session only while someone looks: a kept footer says none of it. */
function restingSession(msg) {
  return {
    ...msg, working: false, waiting: false, compacting: false, compactQueued: false, effortAsk: null, modePending: false, agents: 0, tasks: 0,
    clock: { visible: false, state: 'hidden', minutes: null },
  };
}

/** The keys of the copies that go so that the rest fits `budget`: opened longest ago first, never `open`. O(n log n). */
function overBudget(sizes, open, budget = BUDGET_BYTES) {
  let total = sizes.reduce((sum, each) => sum + each.bytes, 0);
  const gone = [];
  for (const each of [...sizes].sort((a, b) => a.used - b.used)) {
    if (total <= budget) break;
    if (each.key === open) continue;
    gone.push(each.key);
    total -= each.bytes;
  }
  return gone;
}

class ChatCopy {
  /** `store`: `window.familiarStore` (client-store.js), undefined in a page without one; `source()` gives `{ n, at(i), drawn }` of the list; `post` talks to the host. */
  constructor({ store, source, post, now = Date.now }) {
    this.store = store;
    this.source = source;
    this.post = post;
    this.now = now;
    this.held = new HeldItems();
    this.lost = false;
    this.key = store && store.chat;
    this.est = [];
    this.estMark = undefined;
    this.facts = new Map();
    this.session = undefined;
    /** The host has given this page the chat: from then on what the page holds is worth keeping. */
    this.confirmed = false;
    this.opened = now();
    this.sizes = new WeakMap();
    /** How often Clear was pressed: a save begun before the last one writes nothing. */
    this.cleared = 0;
  }

  /** The copy of this chat, or undefined; `begin(copy)` runs in the same task, before the page says `ready`. */
  start(begin) {
    if (!this.store) return;
    this.store.start.then(({ copy }) => {
      if (!copy || this.confirmed) return;
      this.held = new HeldItems(copy.items);
      this.est = copy.est;
      for (const fact of copy.facts) this.facts.set(fact.type, fact);
      this.session = copy.session;
      begin(copy);
    }).catch(() => undefined);
    setTimeout(() => this.tidy().catch(() => undefined), TIDY_MS);
  }

  // ---------- what the host says ----------

  /** A fact or the footer state of the host: kept as it came. Facts carry their hash; one without must not be kept. */
  onMessage(msg) {
    if (msg.type === 'composer.session') this.session = msg;
    else if (typeof msg.h === 'string' && msg.same !== true) this.facts.set(msg.type, msg);
    else return;
    this.saveSoon();
  }

  /** `transcript.init` with its items and estimates whole again. An item the page cannot put together is null. */
  readInit(msg) {
    const est = Number.isInteger(msg.estFrom) ? [...this.est.slice(0, msg.estFrom), ...msg.est] : msg.est;
    // The tab went on with another session (`/clear`, a new session that got its id): the copy under the old name stays as it was.
    if (typeof msg.chat === 'string') this.key = msg.chat;
    this.est = est;
    this.estMark = msg.estMark;
    this.confirmed = true;
    if (msg.n === 0) this.drop([this.key]).catch(() => undefined);
    else this.saveSoon();
    return { ...msg, est, items: this.read(msg.items) };
  }

  read(items) {
    const whole = this.held.readAll(items);
    if (whole.includes(null)) this.lost = true;
    return whole;
  }

  /** True once after an item could not be put together: the next request asks for whole ones. */
  lostAny() {
    const { lost } = this;
    this.lost = false;
    return lost;
  }

  readItems(msg) {
    this.saveSoon();
    return { ...msg, items: this.read(msg.items) };
  }

  readAppend(msg) {
    this.est = [...this.est.slice(0, msg.from), ...msg.est];
    if (this.estMark && msg.from < this.estMark.n) this.estMark = undefined;
    return this.readItems(msg);
  }

  // ---------- keeping it ----------

  saveSoon() {
    if (!this.store || !this.confirmed || !this.key || this.timer !== undefined) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.save().catch(() => undefined);
    }, SAVE_MS);
  }

  /** The page is going: what is still to be written is written now, as far as the browser lets it. */
  flush() {
    if (this.timer === undefined) return;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.save().catch(() => undefined);
  }

  sizeOf(item) {
    if (!this.sizes.has(item)) this.sizes.set(item, JSON.stringify(item).length);
    return this.sizes.get(item);
  }

  /** The newest items and the drawn ones, as far as they may lie here (they carry a hash) and fit. O(COPY_ITEMS). */
  itemsToKeep() {
    const { n, at, drawn } = this.source();
    const wanted = new Set(drawn);
    for (let i = n - 1; i >= Math.max(0, n - COPY_ITEMS); i -= 1) wanted.add(i);
    const items = [];
    let chars = 0;
    for (const i of [...wanted].sort((a, b) => b - a)) {
      const item = at(i);
      if (!item || typeof item.h !== 'string') continue;
      const size = this.sizeOf(item);
      if (size > COPY_CHARS) continue;
      if (chars + size > COPY_CHARS) break;
      chars += size;
      items.push(item);
    }
    return { items: items.reverse(), chars };
  }

  async save() {
    const { cleared } = this;
    const db = await this.store.db;
    if (!db || !this.key || !this.est.length || cleared !== this.cleared) return;
    const { items, chars } = this.itemsToKeep();
    const { key } = this;
    const facts = [...this.facts.values()];
    const bytes = chars + facts.reduce((sum, fact) => sum + this.sizeOf(fact), 0) + this.est.length * 4;
    const tx = db.transaction(['chats', 'sizes'], 'readwrite', { durability: 'relaxed' });
    tx.objectStore('chats').put({
      key, form: this.store.form, at: this.now(), est: this.est, estMark: this.estMark, items, facts, ...(this.session ? { session: restingSession(this.session) } : {}),
    });
    tx.objectStore('sizes').put({ key, bytes, used: this.opened });
    await finished(tx);
  }

  /** Forget these copies; `all` of them when Clear was pressed. */
  async drop(keys, all = false) {
    if (all) {
      this.cleared += 1;
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    const db = this.store && await this.store.db;
    if (!db) return;
    const tx = db.transaction(['chats', 'sizes'], 'readwrite');
    for (const name of ['chats', 'sizes']) {
      const store = tx.objectStore(name);
      if (all) store.clear();
      else for (const key of keys) store.delete(key);
    }
    await finished(tx);
  }

  /** Once per page: copies older than the last Clear go, then the ones over the budget; now and then the host is asked which chats are gone. */
  async tidy() {
    const db = await this.store.db;
    if (!db) return;
    const sizes = await settled(db.transaction('sizes').objectStore('sizes').getAll());
    const cleared = sizes.filter((each) => each.used < this.store.since && each.key !== this.key).map((each) => each.key);
    const kept = sizes.filter((each) => !cleared.includes(each.key));
    const gone = [...cleared, ...overBudget(kept, this.key)];
    if (gone.length) await this.drop(gone);
    const checked = Number(window.localStorage.getItem(CHECKED_KEY)) || 0;
    const mine = kept.map((each) => each.key).filter((key) => this.key && key !== this.key && key.slice(0, ORIGIN_CHARS) === this.key.slice(0, ORIGIN_CHARS));
    if (!mine.length || this.now() - checked < CHECK_EVERY_MS) return;
    window.localStorage.setItem(CHECKED_KEY, String(this.now()));
    this.post('copies.check', { keys: mine });
  }
}

module.exports = { ChatCopy, restingSession, overBudget, COPY_ITEMS, COPY_CHARS, SAVE_MS, BUDGET_BYTES };
