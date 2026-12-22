'use strict';
// The transcript of the Familiar chat panel on the host side (epic E3): for each open panel one TranscriptSession (the index of the
// session's jsonl) and one Tail (watcher, poll, lookup by id), and the handlers of the page's `transcript.*` messages. The page asks
// for windows of items by index; it never sends a path or a session id (the host owns both). Everything it shows comes from the file
// and is untrusted: links are checked here before they are opened, paths come from the transcript and open only on a click.
// Hidden panels read nothing (the tail is paused) and rebuild their list from the host's index when shown again (decision D-1).
const fs = require('fs');
const vscode = require('vscode');
const { ids } = require('../core');
const panelCopy = require('../core/panel-copy');
const panelProtocol = require('../core/panel-protocol');
const { safeUrl } = require('../core/panel-links');
const { TranscriptSession, resolveTranscript } = require('../core/transcript-session');
const { Tail } = require('../core/transcript-tail');
const { Bookmarks } = require('../core/bookmarks');
const { UNDO_MS } = require('../core/panel-bookmarks-protocol');
const { NOOP } = require('./lifecycle');
const notify = require('./notify');
const { openPlanDocument } = require('./panel-cards');

const SAVED_MS = 3000;
const ITEM_SCHEME = 'familiar-item';
/** Large items kept for the read-only editor tab (each can be many MiB). */
const KEEP_ITEMS = 3;
/** A path that names a network share or a device (`\\\\host\\share`, `\\\\.\\pipe`): never opened, whatever the transcript says. */
const NETWORK_PATH = /^[\\/]{2}/;

/** A read-only document provider for large items (FC-TRN-24: Open shows the record's text in a read-only editor tab). */
class ItemContent {
  constructor() {
    this.items = new Map();
    this.counter = 0;
  }

  /** The URI under which `text` can be shown; only the newest KEEP_ITEMS stay in memory. */
  add(text) {
    this.counter += 1;
    const key = `item-${this.counter}.json`;
    this.items.set(key, text);
    while (this.items.size > KEEP_ITEMS) this.items.delete(this.items.keys().next().value);
    return vscode.Uri.from({ scheme: ITEM_SCHEME, path: `/${key}` });
  }

  provideTextDocumentContent(uri) {
    return this.items.get(uri.path.slice(1)) || '';
  }

  dispose() {
    this.items.clear();
  }
}

class Transcripts {
  /**
   * `post(entry, message)` and `update(entry, patch)` of the container, `rowsOf(entry)` (rows of the entry's session), `configDir`, `store`
   * (a Memento for the bookmarks), `onInit(entry)` (called each time a page has been given its list), `onGrow(entry)` (called after new records were sent). Test seams: `bookmarks`,
   * `open` (`{ file, text, link, copy, status }` replacing the editor calls).
   */
  constructor({ post, update, rowsOf, configDir, store, bookmarks = new Bookmarks(store), onInit = NOOP, onGrow = NOOP, open = {}, undoMs = UNDO_MS, images }) {
    this.images = images;
    this.undoMs = undoMs;
    this.post = post;
    this.update = update;
    this.rowsOf = rowsOf;
    this.configDir = configDir;
    this.bookmarks = bookmarks;
    this.onInit = onInit;
    this.onGrow = onGrow;
    this.content = new ItemContent();
    this.open = {
      file: openFile, plan: openPlanDocument, text: (text) => openText(this.content, text), link: (url) => vscode.env.openExternal(vscode.Uri.parse(url)),
      copy: (text) => vscode.env.clipboard.writeText(text), status: (text) => vscode.window.setStatusBarMessage(text, SAVED_MS), ...open,
    };
  }

  /** Register what the container disposes: the read-only provider of large items. */
  register() {
    return [vscode.workspace.registerTextDocumentContentProvider(ITEM_SCHEME, this.content), this.content];
  }

  /** Add the handlers of the page's `transcript.*` messages to `router`. */
  attach(router) {
    const guarded = (fn) => async (entry, msg) => {
      try {
        await fn(entry, msg);
      } catch {
        this.fail(entry);
      }
    };
    router
      .on('transcript.want', guarded((entry, msg) => this.onWant(entry, msg)))
      .on('transcript.full', guarded((entry, msg) => this.onFull(entry, msg)))
      .on('transcript.rows', guarded((entry, msg) => this.onRows(entry, msg)))
      .on('transcript.file', guarded((entry, msg) => this.onFile(entry, msg)))
      .on('transcript.view', guarded((entry, msg) => this.onView(entry, msg)))
      .on('transcript.image', (entry, msg) => this.onImage(entry, msg))
      .on('transcript.plan', guarded((entry, msg) => this.onPlan(entry, msg)))
      .on('transcript.copy', guarded((entry, msg) => this.onCopy(entry, msg)))
      .on('transcript.open', guarded((entry, msg) => this.onOpen(entry, msg)))
      .on('transcript.bookmark', guarded((entry, msg) => this.onBookmark(entry, msg)))
      .on('transcript.scroll', (entry, msg) => this.update(entry, { scroll: msg.scroll }))
      .on('transcript.link', guarded((_entry, msg) => this.onLink(msg)))
      .on('transcript.clip', guarded((_entry, msg) => this.open.copy(msg.text)));
  }

  /** A handler failed (a file read, the editor): the page is told once that the transcript has a problem; nothing else changes. */
  fail(entry) {
    const tx = entry.tx;
    if (!tx || !tx.inited || tx.errored || entry.disposed) return;
    tx.errored = true;
    this.post(entry, panelProtocol.message('transcript.status', { epoch: tx.session.epoch, status: 'error' }));
  }

  /** The runtime of one panel (created on first use). */
  runtime(entry) {
    if (entry.tx) return entry.tx;
    const { cwd } = entry.state;
    const hint = (this.rowsOf(entry).find((r) => r.file) || {}).file;
    const session = new TranscriptSession({ file: hint, cwd });
    const tx = { session, tail: undefined, seq: 0, epoch: 0, inited: false, working: null, missing: false, todos: [] };
    tx.tail = new Tail({
      session,
      resolve: () => resolveTranscript(entry.state.sessionId, { configDir: this.configDir, hint: session.file }),
      onUpdate: (result) => {
        tx.errored = false;
        this.pushUpdate(entry, tx, result).catch(() => this.fail(entry));
      },
      onMissing: () => {
        tx.missing = true;
        if (tx.inited && !entry.live) this.post(entry, panelProtocol.message('transcript.status', { epoch: session.epoch, status: 'missing' }));
      },
      onError: () => this.fail(entry),
    });
    entry.tx = tx;
    return tx;
  }

  /** The page is ready: read the file, then give it the transcript (a window around its saved position, or the last screen). */
  async onReady(entry) {
    if (!entry.state.sessionId) {
      // A draft (a New session tab) waits for its job to be listed: it says so until the session attaches (FC-HDR-11, st.loading.starting).
      this.post(entry, panelProtocol.message('transcript.init', this.emptyInit(entry, entry.state.draftId ? 'starting' : 'empty')));
      return;
    }
    const tx = this.runtime(entry);
    tx.inited = false;
    tx.errored = false;
    // The first read of a long file takes a moment: the page says so meanwhile instead of staying blank.
    if (tx.session.size === 0) this.post(entry, panelProtocol.message('transcript.init', this.emptyInit(entry, 'loading')));
    await tx.tail.start();
    if (entry.disposed || !entry.ready) return;
    await this.sendInit(entry, tx);
  }

  /**
   * The tab's session changed under it (`/clear`: a new session id, a new transcript file, or the same file rewritten): read the new
   * conversation, never the old one. The old position means nothing there, so the page starts at the end. Time: one lookup and one read.
   */
  async follow(entry) {
    const tx = entry.tx;
    if (!tx) return;
    const { scroll, ...state } = entry.state;
    entry.state = state;
    tx.inited = false;
    await tx.tail.retarget();
    if (entry.disposed || !entry.ready) return;
    await this.sendInit(entry, tx);
  }

  emptyInit(entry, status) {
    return { epoch: 0, status, n: 0, est: [], from: 0, items: [], copy: panelCopy.transcriptCopy(), bookmarks: [], scroll: null, working: null };
  }

  /** `transcript.init`: the whole height table and the first window. O(n) for the table, O(window) for the items. */
  async sendInit(entry, tx) {
    const { session } = tx;
    tx.missing = tx.missing && session.size === 0;
    const scroll = entry.state.scroll || null;
    const body = await session.initPayload(scroll);
    if (entry.disposed || !entry.ready) return;
    tx.inited = true;
    tx.seq = 0;
    tx.epoch = body.epoch;
    tx.working = this.workingOf(entry, tx);
    tx.live = Boolean(entry.live);
    tx.todos = await session.todoList();
    // A session that is running has no file for a moment after it starts: that is empty, not gone (FC-SES-08 is for a session that is neither).
    const status = body.n > 0 ? 'ready' : tx.missing && !entry.live ? 'missing' : 'empty';
    this.post(entry, panelProtocol.message('transcript.init', {
      ...body, status, copy: panelCopy.transcriptCopy(), bookmarks: this.bookmarks.idsOf(entry.state.sessionId), scroll, working: tx.working, live: tx.live, todos: tx.todos,
    }));
    this.onInit(entry);
  }

  /** The tail saw new records (or a rewrite): send the changed tail of the list, or the whole init again after a reset. */
  async pushUpdate(entry, tx, result) {
    if (entry.disposed || !entry.ready || !tx.inited) return;
    const { session } = tx;
    if (result.reset || session.epoch !== tx.epoch) {
      await this.sendInit(entry, tx);
      return;
    }
    const body = await session.appendPayload(result.from, tx.seq + 1);
    if (entry.disposed || !entry.ready) return;
    tx.seq = body.seq;
    this.post(entry, panelProtocol.message('transcript.append', body));
    this.syncWorking(entry);
    await this.syncTodos(entry, tx);
    this.onGrow(entry);
  }

  /** `{ since, phase }` only while the live state (`claude agents --json`) says the session is working; the transcript gives the start and phase, never the decision. */
  workingOf(entry, tx) {
    if (!entry.working) return null;
    const turn = tx.session.turnState();
    // A tail that already shows the answer keeps the start the page has, so the elapsed time does not restart.
    const since = turn.open ? turn.since || 0 : tx.working ? tx.working.since : 0;
    return { since: Math.max(0, Math.floor(since)), phase: turn.open ? turn.phase : 'think' };
  }

  /** Tell the page when the working line should show or hide, and whether the session has a live process (its background tasks then still run). */
  syncWorking(entry) {
    const tx = entry.tx;
    if (!tx || !tx.inited || !entry.ready) return;
    const working = this.workingOf(entry, tx);
    const live = Boolean(entry.live);
    if (JSON.stringify(working) === JSON.stringify(tx.working) && live === tx.live) return;
    tx.working = working;
    tx.live = live;
    this.post(entry, panelProtocol.message('transcript.working', { working, live }));
  }

  /** Send the pinned task list when it changed (the whole list each time: an update replaces the older one). */
  async syncTodos(entry, tx) {
    const todos = await tx.session.todoList();
    if (entry.disposed || !tx.inited || JSON.stringify(todos) === JSON.stringify(tx.todos)) return;
    tx.todos = todos;
    this.post(entry, panelProtocol.message('transcript.todos', { todos }));
  }

  /** A hidden panel stops reading at once; it reads again when its page says `ready`. */
  onVisible(entry, visible) {
    if (!entry.tx) return;
    if (visible) return;
    entry.tx.inited = false;
    entry.tx.tail.pause();
  }

  /** The panel is gone: close the watcher and every timer. */
  drop(entry) {
    if (!entry.tx) return;
    entry.tx.tail.dispose();
    entry.tx = undefined;
  }

  /** `tx` of `entry` when the message belongs to the list the page holds (same epoch), else undefined. */
  current(entry, msg) {
    const tx = entry.tx;
    return tx && tx.inited && msg.epoch === tx.session.epoch ? tx : undefined;
  }

  async onWant(entry, msg) {
    const tx = this.current(entry, msg);
    if (!tx || msg.to <= msg.from) return;
    const { from, items } = await tx.session.window(msg.from, msg.to);
    if (entry.disposed || !items.length || msg.epoch !== tx.session.epoch) return;
    this.post(entry, panelProtocol.message('transcript.items', { epoch: msg.epoch, from, items }));
  }

  async onFull(entry, msg) {
    const tx = this.current(entry, msg);
    if (!tx) return;
    const text = await tx.session.resultOf(msg.item, msg.row, msg.part);
    if (text !== undefined && !entry.disposed) this.post(entry, panelProtocol.message('transcript.full', { epoch: msg.epoch, item: msg.item, row: msg.row, ...(msg.part ? { part: msg.part } : {}), text }));
  }

  /** The next page of rows of a long tool group: every call of a group stays reachable, a page at a time. */
  async onRows(entry, msg) {
    const tx = this.current(entry, msg);
    if (!tx || msg.to <= msg.from) return;
    const { rows, next } = await tx.session.rowsPage(msg.item, msg.from, msg.to);
    if (entry.disposed || msg.epoch !== tx.session.epoch) return;
    this.post(entry, panelProtocol.message('transcript.rowsPage', { epoch: msg.epoch, item: msg.item, from: msg.from, rows, ...(next === undefined ? {} : { next }) }));
  }

  async onFile(entry, msg) {
    const tx = this.current(entry, msg);
    if (!tx) return;
    const file = await tx.session.fileOf(msg.item, msg.row);
    if (!file || !ids.isAbsolutePath(file.path) || NETWORK_PATH.test(file.path)) return;
    const st = await fs.promises.stat(file.path).catch(() => undefined);
    if (st && st.isFile()) await this.open.file(file.path, file.line);
  }

  /**
   * A picture of a prompt for the page's thumbnail: read from the session file now, sent as base64 with its type, or `{ n }` alone when the
   * transcript does not hold it (the page keeps a placeholder). Never throws: a read that fails is the same answer. The page's id is a plain
   * number; no path or file name comes from the page.
   */
  async onImage(entry, msg) {
    const tx = this.current(entry, msg);
    if (!tx) return;
    const found = await tx.session.imageOf(msg.item, msg.n).catch(() => undefined);
    if (entry.disposed || msg.epoch !== tx.session.epoch) return;
    this.post(entry, panelProtocol.message('transcript.imageData', { epoch: msg.epoch, item: msg.item, n: msg.n, ...(found ? { mime: found.mime, data: found.data } : {}) }));
  }

  /** "Open in editor" on a plan: the whole plan text of the row as an untitled Markdown document (FC-CRD-04). */
  async onPlan(entry, msg) {
    const tx = this.current(entry, msg);
    const text = tx ? await tx.session.resultOf(msg.item, msg.row, 'plan') : undefined;
    if (text) await this.open.plan(text);
  }

  /**
   * A click on a picture of a sent message: open it in the separate image viewer, with Previous and Next over the message's pictures. The viewer
   * asks this host for each picture (`imageOf`, any size); the page sent two numbers only. Nothing opens for a position the message does not have.
   */
  async onView(entry, msg) {
    const tx = this.current(entry, msg);
    if (!tx || !this.images) return;
    const count = await tx.session.imageCountOf(msg.item);
    this.images.open({ n: msg.n, count, load: (n) => tx.session.imageOf(msg.item, n), back: () => entry.panel && entry.panel.reveal(undefined, false) });
  }

  async onCopy(entry, msg) {
    const tx = this.current(entry, msg);
    const text = tx ? await tx.session.textOf(msg.item) : undefined;
    if (text) await this.open.copy(text);
  }

  async onOpen(entry, msg) {
    const tx = this.current(entry, msg);
    if (!tx || !tx.session.isLarge(msg.item)) return;
    const text = await tx.session.rawOf(msg.item);
    if (text) await this.open.text(text);
  }

  /** Toggle a bookmark on a reply of this session. The id must name a record on the active chain (the page cannot bookmark anything else). */
  async onBookmark(entry, msg) {
    const tx = this.current(entry, msg);
    const sessionId = entry.state.sessionId;
    if (!tx || !sessionId || tx.session.index.entryOfUuid(msg.id) < 0) return;
    const result = await this.bookmarks.toggle(sessionId, msg.id);
    if (result.refused) return;
    this.post(entry, panelProtocol.message('transcript.bookmarks', { ids: this.bookmarks.idsOf(sessionId) }));
    if (result.on) {
      this.open.status(panelCopy.copy('bm.saved'));
    } else if (result.removed) {
      const undo = panelCopy.copy('bm.undo');
      // Undo is possible for 8 seconds, not for as long as the notification sits in the notification centre (FC-BMK-14).
      let timer;
      const expired = new Promise((resolve) => {
        timer = setTimeout(() => resolve(undefined), this.undoMs);
        if (timer.unref) timer.unref();
      });
      Promise.race([Promise.resolve(notify.info(panelCopy.copy('bm.removed'), undo)), expired]).then(async (choice) => {
        clearTimeout(timer);
        if (choice === undo && await this.bookmarks.restore(result.removed) && !entry.disposed) {
          this.post(entry, panelProtocol.message('transcript.bookmarks', { ids: this.bookmarks.idsOf(sessionId) }));
        }
      }).catch(NOOP);
    }
  }

  /** A link the page asks to open: only after the same check the page makes, because the page is not trusted. */
  async onLink(msg) {
    const url = safeUrl(msg.url);
    if (!url) {
      notify.warn(panelCopy.copy('link.refused'));
      return;
    }
    await this.open.link(url);
  }
}

async function openFile(file, line) {
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
  const at = Number.isInteger(line) && line > 0 ? line - 1 : 0;
  await vscode.window.showTextDocument(doc, { preview: true, selection: new vscode.Range(at, 0, at, 0) });
}

async function openText(content, text) {
  const doc = await vscode.workspace.openTextDocument(content.add(text));
  await vscode.window.showTextDocument(doc, { preview: true });
}

module.exports = { Transcripts, ItemContent, ITEM_SCHEME };
