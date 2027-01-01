'use strict';
// The host as the page sees it, for the browser tests: the real TranscriptSession and the real protocol messages, answering `ready`,
// `transcript.want`, `transcript.scroll`, `transcript.bookmark` and the rest the way panel-transcript.js does, with the VS Code calls
// (editor, clipboard, browser) recorded instead of made. Not a mock of the page: the page is the real built script.
const panelCopy = require('../../src/core/panel-copy');
const protocol = require('../../src/core/panel-protocol');
const { TranscriptSession } = require('../../src/core/transcript-session');
const { PanelChat } = require('../../src/vscode/panel-chat');
const { PanelMedia } = require('../../src/vscode/panel-media');

class StandIn {
  constructor({ file, cwd = '/w/repo', home = '/home/u', states = {}, scroll = null, working = null, live = working !== null, bookmarks = [], settle }) {
    this.settle = settle;
    this.session = new TranscriptSession({ file, cwd });
    this.cwd = cwd;
    this.home = home;
    /** The answer of `file.stat` by path as written (default: the file exists). */
    this.states = states;
    this.scroll = scroll;
    this.working = working;
    this.live = live;
    this.bookmarks = new Set(bookmarks);
    this.seq = 0;
    this.received = [];
    this.calls = { links: [], clips: [], copies: [], files: [], opens: [] };
    this.page = undefined;
    this.queue = Promise.resolve();
    // The History popover and the Up-arrow recall are answered by the real host class over the same session.
    this.chatEntry = { tx: { session: this.session, inited: false }, disposed: false, state: { cwd } };
    this.chatHandlers = {};
    this.chat = new PanelChat({ post: (entry, message) => this.page.post(message).catch(() => undefined) });
    const router = { on: (type, fn) => { this.chatHandlers[type] = fn; return router; } };
    this.chat.register(router);
    this.viewed = [];
    new PanelMedia({
      current: (_entry, msg) => (msg.epoch === this.session.epoch ? { session: this.session } : undefined),
      post: (_entry, message) => this.page.post(message).catch(() => undefined),
      placeOf: () => ({ cwd: this.cwd, home: this.home }),
      viewer: { open: (walk, target) => this.viewed.push(target) },
      wholeItem: (_entry, _tx, item) => item,
      walkOf: () => undefined,
    }).register(router);
  }

  /** Attach to `page` and answer what it posts. */
  attach(page) {
    this.page = page;
    return (message) => {
      this.received.push(message);
      this.queue = this.queue.then(() => this.handle(message)).catch((err) => { this.failure = err; });
    };
  }

  async handle(msg) {
    const { session } = this;
    if (msg.type === 'ready') {
      const started = Date.now();
      await this.page.post(protocol.message('file.paths', { cwd: this.cwd, home: this.home }));
      await session.refresh();
      this.indexMs = Date.now() - started;
      await this.sendInit();
    } else if (msg.type === 'transcript.want') {
      if (msg.epoch !== session.epoch) return;
      const { from, items } = await session.window(msg.from, msg.to);
      await this.give('transcript.items', { epoch: msg.epoch, from, items });
    } else if (msg.type === 'transcript.scroll') {
      this.scroll = msg.scroll;
    } else if (msg.type === 'transcript.link') {
      this.calls.links.push(msg.url);
    } else if (msg.type === 'transcript.clip') {
      this.calls.clips.push(msg.text);
      // `clipFails` is a test seam: the editor's clipboard refuses.
      await this.page.post(protocol.message('transcript.clipped', { ok: !this.clipFails }));
    } else if (msg.type === 'transcript.image') {
      const found = await this.session.imageOf(msg.item, msg.n);
      await this.page.post(protocol.message('transcript.imageData', { epoch: msg.epoch, item: msg.item, n: msg.n, ...(found ? { mime: found.mime, data: found.data } : {}) }));
    } else if (msg.type === 'transcript.copy') {
      const copied = await session.textOf(msg.item);
      this.calls.copies.push(copied);
      await this.page.post(protocol.message('transcript.copied', { epoch: msg.epoch, item: msg.item, ok: Boolean(copied) }));
    } else if (msg.type === 'transcript.full') {
      const text = await session.resultOf(msg.item, msg.row, msg.part);
      if (text !== undefined) await this.page.post(protocol.message('transcript.full', { epoch: msg.epoch, item: msg.item, row: msg.row, ...(msg.part ? { part: msg.part } : {}), text }));
    } else if (msg.type === 'transcript.rows') {
      const { rows, next } = await session.rowsPage(msg.item, msg.from, msg.to);
      await this.page.post(protocol.message('transcript.rowsPage', { epoch: msg.epoch, item: msg.item, from: msg.from, rows, ...(next === undefined ? {} : { next }) }));
    } else if (msg.type === 'transcript.large') {
      const page = await session.largePage(msg.item, msg.rec, msg.from);
      if (page) await this.page.post(protocol.message('transcript.largePage', { epoch: msg.epoch, item: msg.item, rec: msg.rec, from: msg.from, text: page.text, total: page.total, ...(page.next === undefined ? {} : { next: page.next }) }));
    } else if (msg.type === 'transcript.file') {
      this.calls.files.push(await session.fileOf(msg.item, msg.row));
    } else if (msg.type === 'file.stat') {
      await this.page.post(protocol.message('file.stat', { results: msg.paths.map((path) => ({ path, state: this.states[path] || 'exists' })) }));
    } else if (msg.type === 'transcript.open') {
      this.calls.opens.push(msg.item);
    } else if (this.chatHandlers[msg.type]) {
      this.chatEntry.tx.inited = true;
      await this.chatHandlers[msg.type](this.chatEntry, msg);
    } else if (msg.type === 'transcript.bookmark') {
      if (session.index.entryOfUuid(msg.id) < 0) return;
      if (this.bookmarks.has(msg.id)) this.bookmarks.delete(msg.id);
      else this.bookmarks.add(msg.id);
      await this.page.post(protocol.message('transcript.bookmarks', { ids: [...this.bookmarks] }));
    }
  }

  async sendInit() {
    const { session } = this;
    const body = await session.initPayload(this.scroll);
    this.seq = 0;
    await this.give('transcript.init', {
      ...body, status: body.n > 0 ? 'ready' : 'empty', copy: panelCopy.transcriptCopy(), bookmarks: [...this.bookmarks], scroll: this.scroll, working: this.working, live: this.live, todos: await session.todoList(),
    }, { fresh: true });
  }

  /** The file grew: read it and send the changed tail as the host does. Resolves the update result. */
  async grew() {
    const result = await this.session.refresh();
    if (result.reset) {
      await this.sendInit();
      this.chat.onInit(this.chatEntry);
      return result;
    }
    this.seq += 1;
    const body = await this.session.appendPayload(result.from, this.seq);
    await this.give('transcript.append', body);
    this.chat.onText(this.chatEntry, result);
    return result;
  }

  /** Post a message that carries items with the messages they hold (`settled`), when the test gives the host's matcher (panel-transcript.js `give`). */
  async give(type, body, options) {
    const { ids, done } = this.settle ? this.settle(this.session.inputsOf(body.items), options) : {};
    await this.page.post(protocol.message(type, { ...body, ...(ids ? { settled: ids } : {}) }));
    if (done) done();
  }

  async idle() {
    await this.queue;
    if (this.failure) throw this.failure;
  }
}

module.exports = { StandIn };
