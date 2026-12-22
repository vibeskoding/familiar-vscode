'use strict';
// The Bookmarks pane of the Familiar chat panel on the host side (epic E7): the rows of the pane, the text of the selected reply,
// removal with Undo for UNDO_MS, and "Show in session" (scroll to the reply and highlight it, in this panel or in the tab of the
// session the bookmark belongs to). The store (`src/core/bookmarks.js`) holds three fields per bookmark and no text; the text is read
// from the transcript when a list opens (`src/core/bookmark-reader.js`). The page never sends a session id or an entry id: it names a
// row by its `ref`, and a ref the host does not know is ignored. Nothing here calls the VS Code API directly (the container passes
// what it needs), so the module is tested without VS Code. Every message that goes to a page is built by `panelProtocol.message`.
// Complexity: a list is O(n) for n <= 500 bookmarks, its first lines O(bytes of the sessions read, once each).
const { Refs, buildRows, filled } = require('../core/bookmark-rows');
const panelProtocol = require('../core/panel-protocol');
const { MAX_TEXT_CHARS, UNDO_MS } = require('../core/panel-bookmarks-protocol');
const { NOOP } = require('./lifecycle');

/** Removals one panel can still undo. */
const MAX_REMOVED = 20;
const HIGH_SURROGATE_FIRST = 0xd800;
const HIGH_SURROGATE_LAST = 0xdbff;

/** `text` cut to at most `max` UTF-16 units without splitting a surrogate pair: `{ md, cut }`. O(max). */
function fit(text, max) {
  if (text.length <= max) return { md: text, cut: false };
  let end = max;
  const last = text.charCodeAt(end - 1);
  if (last >= HIGH_SURROGATE_FIRST && last <= HIGH_SURROGATE_LAST) end -= 1;
  return { md: text.slice(0, end), cut: true };
}

class BookmarkPanes {
  /**
   * `post(entry, message)`, `bookmarks` (the shared `Bookmarks` store), `reader` (a `BookmarkReader`), `titlesOf(Set of session ids)`
   * (a Map from id to label, one pass), `entries()` (every open panel), `openSession(sessionId)` (opens or reveals that session's
   * tab and resolves its entry), `now()` (the clock, ms), `undoMs`.
   */
  constructor({ post, bookmarks, reader, titlesOf, entries, openSession, now = () => Date.now(), undoMs = UNDO_MS }) {
    this.post = post;
    this.bookmarks = bookmarks;
    this.reader = reader;
    this.titlesOf = titlesOf;
    this.entries = entries;
    this.openSession = openSession;
    this.now = now;
    this.undoMs = undoMs;
    this.stopListening = bookmarks.onDidChange(() => this.changed());
  }

  /** Add the handlers of the page's `bookmarks.*` messages to `router`. */
  attach(router) {
    router
      .on('bookmarks.list', (entry, msg) => this.onList(entry, msg))
      .on('bookmarks.detail', (entry, msg) => this.onDetail(entry, msg))
      .on('bookmarks.remove', (entry, msg) => this.onRemove(entry, msg))
      .on('bookmarks.undo', (entry, msg) => this.onUndo(entry, msg))
      .on('bookmarks.show', (entry, msg) => this.onShow(entry, msg));
    return router;
  }

  /** What the host keeps for the pane of one panel (made on first use). */
  state(entry) {
    if (!entry.bm) entry.bm = { scope: 'this', rev: 0, refs: new Refs(), removed: new Map(), seq: 0 };
    return entry.bm;
  }

  /** The pane of `entry` was opened or closed (the header button, the close cross, Escape). A closed pane stops reading at once. */
  onPane(entry, open) {
    if (open) return;
    this.state(entry).rev += 1;
    if (![...this.entries()].some((e) => !e.disposed && e.state.bookmarksOpen)) this.reader.dispose();
  }

  async onList(entry, msg) {
    this.state(entry).scope = msg.scope;
    await this.publish(entry);
  }

  /** Send the rows of the pane's scope at once, then the first lines as each session is read. */
  async publish(entry) {
    const bm = this.state(entry);
    bm.rev += 1;
    const { rev, scope } = bm;
    const all = this.bookmarks.all();
    const titles = this.titlesOf(new Set(all.map((b) => b.session)));
    const rows = buildRows({ bookmarks: all, scope, sessionId: entry.state.sessionId, titleOf: (id) => titles.get(id), refs: bm.refs, now: this.now() });
    this.post(entry, panelProtocol.message('bookmarks.rows', { scope, rev, total: all.length, rows }));
    const wanted = rows.map((r) => bm.refs.get(r.ref));
    await this.reader.readAll(wanted, (results) => {
      const items = results.map(({ bookmark, read }) => filled(bm.refs.refOf(bookmark), read));
      this.post(entry, panelProtocol.message('bookmarks.first', { scope, rev, items }));
    }, () => bm.rev === rev && !entry.disposed);
  }

  /** The store changed (a save from a reply, a removal, an undo, from any panel or the picker): each open pane shows the new list. */
  changed() {
    for (const entry of this.entries()) {
      if (!entry.disposed && entry.bm && entry.state.bookmarksOpen) this.publish(entry).catch(NOOP);
    }
  }

  /**
   * Tell the page of session `sessionId` which of its replies are bookmarked now (the glyph under a reply is solid while it is). A
   * panel's own toggle is answered by the transcript code; this is for a change made somewhere else: the pane, another panel's
   * All sessions list, the picker.
   */
  syncGlyphs(sessionId) {
    for (const entry of this.entries()) {
      if (entry.disposed || entry.state.sessionId !== sessionId) continue;
      this.post(entry, panelProtocol.message('transcript.bookmarks', { ids: this.bookmarks.idsOf(sessionId) }));
    }
  }

  async onDetail(entry, msg) {
    const target = this.state(entry).refs.get(msg.ref);
    if (!target) return;
    const read = await this.reader.read(target);
    if (entry.disposed) return;
    const { md, cut } = fit(read.state === 'ok' ? read.text : '', MAX_TEXT_CHARS);
    this.post(entry, panelProtocol.message('bookmarks.text', { ref: msg.ref, state: read.state, md, cut }));
  }

  async onRemove(entry, msg) {
    const bm = this.state(entry);
    const target = bm.refs.get(msg.ref);
    if (!target) return;
    const removed = await this.bookmarks.remove(target.session, target.id);
    if (!removed) return;
    this.syncGlyphs(removed.session);
    if (entry.disposed) return;
    bm.seq += 1;
    const token = `u${bm.seq}`;
    bm.removed.set(token, { bookmark: removed, at: this.now() });
    while (bm.removed.size > MAX_REMOVED) bm.removed.delete(bm.removed.keys().next().value);
    this.post(entry, panelProtocol.message('bookmarks.removed', { token }));
  }

  /** Put a removed bookmark back with its original time, only within the undo window. */
  async onUndo(entry, msg) {
    const removed = this.state(entry).removed;
    const record = removed.get(msg.token);
    if (!record) return;
    removed.delete(msg.token);
    if (this.now() - record.at > this.undoMs) return;
    if (await this.bookmarks.restore(record.bookmark)) this.syncGlyphs(record.bookmark.session);
  }

  /** "Show in session": scroll to the reply in this panel, or open or reveal the tab of its own session and scroll there. */
  async onShow(entry, msg) {
    const target = this.state(entry).refs.get(msg.ref);
    if (!target) return;
    if (target.session === entry.state.sessionId) {
      this.reveal(entry, target.id);
      return;
    }
    if (!(await this.reader.exists(target.session))) return;
    const other = await this.openSession(target.session);
    if (other && !other.disposed) this.reveal(other, target.id);
  }

  /** Ask `entry` to scroll to the reply `id`: now when its transcript is on screen, else when the page has its list (`flushReveal`). */
  reveal(entry, id) {
    entry.reveal = id;
    this.flushReveal(entry);
  }

  /** Called when a page has its list (and by `reveal`): send the waiting reveal when the reply is on the active chain, drop it when it is not. */
  flushReveal(entry) {
    const id = entry.reveal;
    const tx = entry.tx;
    if (!id || entry.disposed || !entry.ready || !tx || !tx.inited) return;
    entry.reveal = undefined;
    const item = tx.session.index.entryOfUuid(id);
    if (item >= 0) this.post(entry, panelProtocol.message('transcript.reveal', { epoch: tx.session.epoch, item }));
  }

  dispose() {
    this.stopListening();
    this.reader.dispose();
  }
}

module.exports = { BookmarkPanes, UNDO_MS, MAX_REMOVED, fit };
