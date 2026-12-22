'use strict';
// The Bookmarks picker (FC-BMK-17, 18): a quick pick of every session's bookmarks, newest saved first, in the host's own list. Line one
// is the first line of the reply, line two "{session title} · {time}"; an end button removes the bookmark (with Undo for UNDO_MS), the
// filter matches both lines, and choosing a row opens or focuses the tab of that session and scrolls to the reply. Rows appear at once
// with the title and time; the first lines fill in as the transcripts are read, one session at a time. A reply that is gone opens the
// session without a jump; a session that is gone does nothing but show its row text (FC-BMK-15).
const vscode = require('vscode');
const { ELLIPSIS, clockTime, cut, filled, scoped } = require('../core/bookmark-rows');
const panelCopy = require('../core/panel-copy');
const { NOOP } = require('./lifecycle');
const notify = require('./notify');
const { UNDO_MS } = require('../core/panel-bookmarks-protocol');

/** Longest session title on the second line before it is cut (the title shortens first, FC-BMK-12). */
const TITLE_CHARS = 60;
const LABEL_ESCAPE = /\$\(/g;
const plain = (text) => text.replace(LABEL_ESCAPE, '\\$(');
const keyOf = (b) => `${b.session}\0${b.id}`;

class BookmarkPicker {
  /**
   * `bookmarks` (the store), `reader` (a BookmarkReader), `titlesOf(Set of ids)` (a Map from id to label), `open(bookmark)` (open or
   * reveal the session's tab and scroll to the reply), `afterChange(bookmark)` (called after a removal or an undo, so the reply's own
   * page follows), `now()`.
   */
  constructor({ bookmarks, reader, titlesOf, open, afterChange = NOOP, now = () => Date.now() }) {
    this.bookmarks = bookmarks;
    this.reader = reader;
    this.titlesOf = titlesOf;
    this.open = open;
    this.afterChange = afterChange;
    this.now = now;
    this.current = undefined;
  }

  /** The text of a row's first line for a read result: the reply's first line, or the reason it is gone. */
  static label(read) {
    if (!read) return ELLIPSIS;
    if (read.state === 'nosession') return panelCopy.copy('bm.gone.session');
    const first = filled('', read).first;
    return read.state === 'gone' ? panelCopy.copy('bm.gone.reply') : first || ELLIPSIS;
  }

  /** Show the picker (a call while one is open does nothing). Resolves when it is closed. */
  async show() {
    if (this.current) return;
    const pick = vscode.window.createQuickPick();
    pick.title = panelCopy.copy('bm.pick.title');
    pick.placeholder = panelCopy.copy('bm.pick.placeholder');
    pick.matchOnDetail = true;
    const reads = new Map();
    let closed = false;
    const render = () => {
      const list = scoped(this.bookmarks.all(), 'all');
      const titles = this.titlesOf(new Set(list.map((b) => b.session)));
      const now = this.now();
      pick.items = list.map((bookmark) => {
        const read = reads.get(keyOf(bookmark));
        const title = cut(titles.get(bookmark.session) || panelCopy.copy('bm.untitled'), TITLE_CHARS);
        return {
          label: plain(BookmarkPicker.label(read)),
          detail: plain(panelCopy.copy('bm.meta', { title, time: clockTime(bookmark.at, now) })),
          bookmark,
          gone: read && read.state === 'nosession',
          buttons: [{ iconPath: new vscode.ThemeIcon('trash'), tooltip: panelCopy.copy('bm.remove') }],
        };
      });
    };
    const finished = new Promise((resolve) => {
      const stop = this.bookmarks.onDidChange(render);
      pick.onDidAccept(async () => {
        const item = pick.selectedItems[0];
        if (!item || item.gone) return;
        pick.hide();
        await this.open(item.bookmark);
      });
      pick.onDidTriggerItemButton((event) => this.remove(event.item.bookmark).catch(NOOP));
      pick.onDidHide(() => {
        closed = true;
        stop();
        pick.dispose();
        this.current = undefined;
        resolve();
      });
    });
    this.current = pick;
    render();
    pick.show();
    this.reader.readAll(scoped(this.bookmarks.all(), 'all'), (results) => {
      for (const { bookmark, read } of results) reads.set(keyOf(bookmark), read);
      render();
    }, () => !closed).catch(NOOP);
    await finished;
  }

  /** Remove `bookmark` and offer Undo; the row goes (the store's change event redraws the list). */
  async remove(bookmark) {
    const removed = await this.bookmarks.remove(bookmark.session, bookmark.id);
    if (!removed) return;
    this.afterChange(removed);
    const at = this.now();
    const undo = panelCopy.copy('bm.undo');
    const choice = await notify.info(panelCopy.copy('bm.removed'), undo);
    if (choice === undo && this.now() - at <= UNDO_MS && await this.bookmarks.restore(removed)) this.afterChange(removed);
  }
}

module.exports = { BookmarkPicker, TITLE_CHARS };
