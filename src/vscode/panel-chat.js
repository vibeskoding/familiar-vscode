'use strict';
// What the chat panel does with the words of its own chat (the History popover and the Up-arrow recall) on the host side. For each open
// panel one ChatIndex (src/core/chat-index.js) is built lazily from the session's transcript index, from its tail backwards, and kept up to date
// from the transcript's own updates. The page sends words and gets rows, it never sends a path; a row is chosen by the entry index it was shown
// under, which the host checks against its own index. Hidden panels read nothing; a closed popover keeps no list.
const panelProtocol = require('../core/panel-protocol');
const { ChatIndex } = require('../core/chat-index');
const { HistoryView } = require('../core/chat-history');
const reuse = require('../core/reuse-message');
const os = require('os');
const { NOOP } = require('./lifecycle');

/** The least time between two live refreshes of an open popover and of the recall tail, in milliseconds. */
const LIVE_MS = 100;

class PanelChat {
  /** `post(entry, message)` of the container. `delay(fn, ms)` and `clear(id)` are test seams for the timers. */
  constructor({ post, delay = (fn, ms) => setTimeout(fn, ms), clear = (id) => clearTimeout(id) }) {
    this.post = post;
    this.delay = delay;
    this.clear = clear;
  }

  /** Add the handlers of the page's `history.*` and `recall.*` messages to `router`. */
  register(router) {
    router
      .on('history.open', (entry) => this.openHistory(entry))
      .on('history.query', (entry, msg) => this.query(entry, msg.query, msg.rows))
      .on('history.choose', (entry, msg) => this.choose(entry, msg.i))
      .on('history.close', (entry) => this.closeHistory(entry))
      .on('recall.want', (entry, msg) => this.recallPage(entry, msg.below, msg.count).catch(NOOP));
    return this;
  }

  /** The chat of `entry` (created on first use), or undefined when its panel has no transcript yet (a draft). */
  chatOf(entry) {
    const tx = entry.tx;
    if (!tx || entry.disposed) return undefined;
    if (entry.chat && entry.chat.index.source === tx.session) return entry.chat;
    this.drop(entry);
    const chat = { index: new ChatIndex(tx.session), view: undefined, rows: panelProtocol.HISTORY_PAGE_ROWS, timer: undefined, recall: false, recallFrom: Infinity, high: -1 };
    chat.off = chat.index.subscribe((event) => this.changed(entry, chat, event));
    entry.chat = chat;
    return chat;
  }

  /** The index changed: the popover and the recall tail follow, a moment later, so a burst of batches is one refresh. */
  changed(entry, chat, event) {
    if (event.kind === 'cut') {
      if (chat.view) chat.view.cut(event.from);
      chat.recallFrom = Math.min(chat.recallFrom, event.from);
    }
    if (event.kind === 'idle' || (!chat.view && !chat.recall) || chat.timer !== undefined) return;
    chat.timer = this.delay(() => {
      chat.timer = undefined;
      if (entry.disposed || entry.chat !== chat) return;
      if (chat.view) chat.view.answer(chat.view.query, chat.rows).catch(NOOP);
      // One after the other: reading the files of a message must not let an older tail land after a newer one.
      if (chat.recall) chat.tail = Promise.resolve(chat.tail).then(() => this.sendTail(entry, chat)).catch(NOOP);
    }, LIVE_MS);
  }

  async openHistory(entry) {
    const chat = this.chatOf(entry);
    this.send(entry, { query: '', state: chat ? 'loading' : 'ready', mode: 'recent', more: false, rows: [] });
    if (!chat) return;
    chat.rows = panelProtocol.HISTORY_PAGE_ROWS;
    chat.view = new HistoryView(chat.index, { send: (payload) => this.send(entry, payload) });
    chat.index.update({}).catch(NOOP);
    await chat.view.answer('', chat.rows);
  }

  async query(entry, query, rows) {
    const chat = entry.chat;
    if (!chat || !chat.view) return;
    chat.rows = rows || panelProtocol.HISTORY_PAGE_ROWS;
    await chat.view.answer(query, chat.rows);
  }

  closeHistory(entry) {
    if (entry.chat) entry.chat.view = undefined;
  }

  /** A row was chosen: close the popover and tell the page to scroll to its message (it must still be one the index holds). */
  choose(entry, i) {
    const chat = entry.chat;
    const view = chat && chat.view;
    const tx = entry.tx;
    if (!view || !tx || !tx.inited) return;
    const item = chat.index.itemAt(chat.index.below(i + 1));
    chat.view = undefined;
    if (!item || item.i !== i) return;
    this.post(entry, panelProtocol.message('transcript.reveal', { epoch: tx.session.epoch, item: i, terms: view.tokens }));
  }

  send(entry, payload) {
    if (!entry.disposed) this.post(entry, panelProtocol.message('history', payload));
  }

  /** The transcript list grew or was rewritten from `result.from` on. */
  onText(entry, result) {
    if (entry.chat) entry.chat.index.update({ from: result.textFrom === undefined ? result.from : result.textFrom, reset: result.reset }).catch(NOOP);
  }

  /** A list was (re)built: an open index follows (a new epoch starts it over). */
  onInit(entry) {
    if (entry.chat) entry.chat.index.update({}).catch(NOOP);
  }

  /** The prompts of `count` messages below entry `below` (null: the newest), for the Up key; waits for the index to hold that many or finish. */
  async recallPage(entry, below, count) {
    const chat = this.chatOf(entry);
    if (!chat) {
      this.post(entry, panelProtocol.message('recall.page', { below, items: [], end: true }));
      return;
    }
    if (below === null) {
      chat.recall = true;
      chat.recallFrom = Infinity;
    }
    chat.index.update({}).catch(NOOP);
    for (;;) {
      const from = below === null ? 0 : chat.index.below(below);
      const found = chat.index.newest(count, { role: 'you', from, text: true });
      const done = chat.index.complete && !chat.index.dirty;
      if (found.length >= count || done) {
        if (entry.disposed || entry.chat !== chat) return;
        if (below === null) chat.high = chat.index.count ? chat.index.itemAt(0).i : -1;
        const items = await this.recallItems(entry, chat, found);
        if (entry.disposed || entry.chat !== chat) return;
        this.post(entry, panelProtocol.message('recall.page', { below, items, end: found.length < count }));
        return;
      }
      await new Promise((resolve) => {
        const off = chat.index.subscribe(() => {
          off();
          resolve();
        });
      });
      if (entry.disposed || entry.chat !== chat) return;
    }
  }

  /** The page's view of `found`: a message that carried files gets its words with the picture tokens, without the `@path` lines, and its chips. O(items). */
  async recallItems(entry, chat, found) {
    const items = [];
    for (const { i, text, pics } of found) {
      const parsed = pics || text.includes('@') ? await reuse.ofEntry(chat.index.source, i).catch(() => undefined) : undefined;
      if (!parsed) {
        items.push({ i, text });
        continue;
      }
      const place = { cwd: entry.state.cwd, home: os.homedir() };
      const files = await reuse.locateAll(parsed.files, { place, trusted: [place.cwd, place.home] });
      items.push({ i, text: parsed.text, files: files.map(reuse.chipOf) });
    }
    return items;
  }

  /** What changed in the user's messages from the lowest changed entry on, for a page that already holds the newest ones. */
  async sendTail(entry, chat) {
    const from = Math.min(chat.recallFrom, chat.high + 1);
    const items = chat.index.after(from - 1).filter((item) => item.role === 'you' && item.text);
    const cut = chat.recallFrom !== Infinity;
    chat.recallFrom = Infinity;
    chat.high = chat.index.count ? chat.index.itemAt(0).i : -1;
    if (!items.length && !cut) return;
    const list = await this.recallItems(entry, chat, items);
    if (!entry.disposed && entry.chat === chat) this.post(entry, panelProtocol.message('recall.tail', { from: Math.max(0, from), items: list }));
  }

  /** The panel is gone, or its session changed under it. */
  drop(entry) {
    const chat = entry.chat;
    if (!chat) return;
    if (chat.timer !== undefined) this.clear(chat.timer);
    chat.off();
    chat.index.dispose();
    entry.chat = undefined;
  }
}

module.exports = { PanelChat, LIVE_MS };
