'use strict';
// The transcript of the Familiar chat panel on the host side (epic E3): for each open panel one TranscriptSession (the index of the
// session's jsonl) and one Tail (watcher, poll, lookup by id), and the handlers of the page's `transcript.*` messages. The page asks
// for windows of items by index; it never sends a path or a session id (the host owns both). Everything it shows comes from the file
// and is untrusted: links are checked here before they are opened, paths come from the transcript and open only on a click.
// Hidden panels read nothing (the tail is paused) and rebuild their list from the host's index when shown again (decision D-1).
const { folderOf } = require('../core/current-folder');
const os = require('os');
const vscode = require('vscode');
const { ids } = require('../core');
const panelCopy = require('../core/panel-copy');
const reuse = require('../core/reuse-message');
const messageCopy = require('../core/message-copy');
const { splitImageMentions, viewText } = require('../core/message-images');
const panelProtocol = require('../core/panel-protocol');
const { answerInOrder } = require('../core/clip-answer');
const sentImage = require('../core/sent-image');
const { isPosition } = require('../core/image-viewer');
const { safeUrl } = require('../core/panel-links');
const { editorLanguage } = require('../core/code-language');
const { TranscriptSession, resolveTranscript } = require('../core/transcript-session');
const { Tail } = require('../core/transcript-tail');
const { KEPT } = require('../core/reply-match');
const { tokenCount } = require('../core/screen-reply');
const { resolveWritten, inspect, StatCache, samePath } = require('../core/file-target');
const { Bookmarks } = require('../core/bookmarks');
const { UNDO_MS } = require('../core/panel-bookmarks-protocol');
const { NOOP } = require('./lifecycle');
const notify = require('./notify');
const { PanelMedia } = require('./panel-media');
const { SessionWalk } = require('./preview-walk');
const { sentPlace } = require('../core/preview-entries');
const { formatFor } = require('../webview/renderers/registry');
const { revealFolder } = require('./reveal-folder');

const SAVED_MS = 3000;
/** A first read that takes longer than this is shown as an error with Retry (it goes on, and replaces the error if it ends). */
const LOAD_TIMEOUT_MS = 30000;

/**
 * The output tokens of the turn begun at `since`, the freshest the CLI tells: the counter on its screen while it is ahead (rounded as it writes
 * it, hence `shown`), else the exact sum of the reply blocks written to the transcript (`recorded`). A count read in an earlier turn goes. O(1).
 */
function countOf(entry, since, recorded) {
  const screen = entry.screenCount;
  if (screen && screen.since !== undefined && screen.since !== since) entry.screenCount = undefined;
  else if (screen) screen.since = since;
  const live = entry.screenCount ? tokenCount(entry.screenCount.text) : 0;
  if (live > recorded) return { tokens: Math.min(live, 1e9), shown: entry.screenCount.text };
  return recorded > 0 ? { tokens: Math.min(recorded, 1e9) } : {};
}

/** A container without a reader of the reply being written (tests). */
const NO_STREAM = Object.freeze({ sync() {}, drop() {}, record: () => '', current: () => '' });

class Transcripts {
  /**
   * `post(entry, message)` and `update(entry, patch)` of the container, `rowsOf(entry)` (rows of the entry's session), `configDir`, `store`
   * (a Memento for the bookmarks), `beforeInit(entry, tx)` (awaited before a list is read for the page), `onInit(entry)` (called each time a page has been given its list), `chatKey(entry)` (the name of the chat's copy on the client), `onGrow(entry)` (called after new records were sent), `settle(entry, inputs, options)` (gives the waiting messages those inputs hold: panel-composer.js), `onText(entry, result)` (called with the change before `onGrow`, for the text index). Test seams: `bookmarks`,
   * `open` (`{ file, record, link, copy, status }` replacing the editor calls).
   */
  constructor({ stream = NO_STREAM, post, update, rowsOf, configDir, store, bookmarks = new Bookmarks(store), beforeInit = NOOP, onInit = NOOP, chatKey = () => undefined, onGrow = NOOP, onText = NOOP, settle = () => ({ ids: [], done: NOOP }), open = {}, undoMs = UNDO_MS, viewer, home = os.homedir, stats = new StatCache(), loadTimeoutMs = LOAD_TIMEOUT_MS, attachmentsDir }) {
    this.loadTimeoutMs = loadTimeoutMs;
    this.home = home;
    this.stats = stats;
    this.viewer = viewer;
    this.attachmentsDir = attachmentsDir;
    this.undoMs = undoMs;
    this.post = post;
    this.stream = stream;
    this.update = update;
    this.rowsOf = rowsOf;
    this.configDir = configDir;
    this.bookmarks = bookmarks;
    this.beforeInit = beforeInit;
    this.onInit = onInit;
    this.chatKey = chatKey;
    this.onGrow = onGrow;
    this.onText = onText;
    this.settle = settle;
    this.open = {
      file: openFile, dir: revealFolder, plan: () => undefined, record: openRecord, code: openCodeDocument, link: (url) => vscode.env.openExternal(vscode.Uri.parse(url)),
      copy: (text) => vscode.env.clipboard.writeText(text), status: (text) => vscode.window.setStatusBarMessage(text, SAVED_MS), ...open,
    };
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
      .on('file.open', (entry, msg) => this.onPathOpen(entry, msg).catch(() => this.notice(entry, 'refused', msg.path)))
      .on('file.stat', (entry, msg) => this.onPathStat(entry, msg).catch(NOOP))
      .on('transcript.view', guarded((entry, msg) => this.onView(entry, msg)))
      .on('transcript.image', (entry, msg) => this.onImage(entry, msg))
      .on('transcript.plan', guarded((entry, msg) => this.onPlan(entry, msg)))
      .on('transcript.copy', guarded((entry, msg) => this.onCopy(entry, msg)))
      .on('transcript.open', guarded((entry, msg) => this.onOpen(entry, msg)))
      .on('transcript.large', guarded((entry, msg) => this.onLarge(entry, msg)))
      .on('transcript.bookmark', guarded((entry, msg) => this.onBookmark(entry, msg)))
      .on('transcript.scroll', (entry, msg) => this.update(entry, { scroll: msg.scroll }))
      .on('transcript.link', guarded((_entry, msg) => this.onLink(msg)))
      .on('transcript.clip', (entry, msg) => this.onClip(entry, msg.text))
      .on('code.open', (_entry, msg) => this.open.code(msg.text, editorLanguage(msg.language || '')).catch(() => notify.warn(panelCopy.copy('code.openFailed'))));
    new PanelMedia(this).register(router);
  }

  /** A handler failed (a file read, the editor): the page is told once that the transcript has a problem; nothing else changes. */
  fail(entry) {
    const tx = entry.tx;
    if (!tx || !tx.inited || tx.errored || entry.disposed) return;
    tx.errored = true;
    notify.record('transcript.failed');
    this.post(entry, panelProtocol.message('transcript.status', { epoch: tx.session.epoch, status: 'error' }));
  }

  /** The runtime of one panel (created on first use). */
  runtime(entry) {
    if (entry.tx) return entry.tx;
    const { cwd } = entry.state;
    const hint = (this.rowsOf(entry).find((r) => r.file) || {}).file;
    const session = new TranscriptSession({ file: hint, cwd });
    // `partial`: the index holds only the end of the file. `owes`: the page has that end and waits for the older entries.
    const tx = { session, tail: undefined, seq: 0, epoch: 0, inited: false, working: null, missing: false, todos: [], partial: false, owes: false, backfilling: undefined };
    tx.tail = new Tail({
      session,
      resolve: () => resolveTranscript(entry.state.sessionId, { configDir: this.configDir, hint: session.file }),
      onUpdate: (result) => {
        tx.errored = false;
        this.pushUpdate(entry, tx, result).catch(() => this.fail(entry));
      },
      onMissing: () => {
        tx.missing = true;
        if (tx.inited && !entry.live && !entry.unnamed) this.post(entry, panelProtocol.message('transcript.status', { epoch: session.epoch, status: 'missing' }));
      },
      onError: () => this.fail(entry),
    });
    entry.tx = tx;
    return tx;
  }

  /**
   * The page is ready: give it the latest page of the transcript first, then the rest. A file of a few megabytes and more is read from
   * its end (`openTail`), so the first screen costs the size of the last turns and not of the file; the whole index follows in the
   * background and the page keeps its place. A read that fails or takes too long shows one error with Retry.
   */
  async onReady(entry) {
    this.sendPaths(entry);
    if (!entry.state.sessionId) {
      // A draft (a New session tab) waits for its job to be listed: it says so until the session attaches (FC-HDR-11, st.loading.starting).
      this.post(entry, panelProtocol.message('transcript.init', this.emptyInit(entry, entry.state.draftId ? 'starting' : 'empty')));
      if (entry.startError) this.post(entry, panelProtocol.message('transcript.status', { epoch: 0, status: 'startFailed', note: entry.startError }));
      return;
    }
    const tx = this.runtime(entry);
    tx.inited = false;
    tx.errored = false;
    tx.loadFailed = false;
    // The first read of a long file takes a moment: the page says so meanwhile instead of staying blank.
    // A session that was just started keeps saying "starting": its start and its first read are one wait.
    if (tx.session.size === 0 && !entry.unnamed) this.post(entry, panelProtocol.message('transcript.init', this.emptyInit(entry, 'loading')));
    const late = setTimeout(() => this.failLoad(entry, tx), this.loadTimeoutMs);
    try {
      await this.load(entry, tx);
    } catch {
      this.failLoad(entry, tx);
    } finally {
      clearTimeout(late);
    }
  }

  /** The error that takes the bar's place while nothing is shown yet; later problems keep the list and use `fail`. */
  failLoad(entry, tx) {
    if (entry.tx !== tx || entry.disposed || tx.inited) return;
    tx.loadFailed = true;
    notify.record('transcript.failed');
    this.post(entry, panelProtocol.message('transcript.status', { epoch: tx.session.epoch, status: 'error' }));
  }

  /** Retry: forget what was read and read again. */
  async retry(entry) {
    this.drop(entry);
    await this.onReady(entry);
  }

  async load(entry, tx) {
    const preview = await this.showLatest(entry, tx);
    await tx.tail.start();
    if (entry.disposed || entry.tx !== tx) return;
    // The older entries are read also for a page that went away meanwhile: the index must not stay at the end of the file.
    if (tx.partial && await this.backfill(tx) === undefined) return;
    if (entry.disposed || !entry.ready || entry.tx !== tx) return;
    if (!preview) await this.sendInit(entry, tx);
    else if (tx.owes) {
      tx.owes = false;
      await this.sendInit(entry, tx, { history: tx.shift });
    }
  }

  /** Index the whole file, one read for all who ask; undefined when the session moved to another file meanwhile. */
  backfill(tx) {
    tx.backfilling = tx.backfilling || tx.session.backfill().then((shift) => {
      if (shift !== undefined) {
        tx.partial = false;
        tx.shift = shift;
      }
      return shift;
    }).finally(() => { tx.backfilling = undefined; });
    return tx.backfilling;
  }

  /**
   * Send the latest page of a large transcript before the rest is indexed. False when there is nothing to gain (a small file, one already
   * indexed, a saved position that is not the end) or no file yet.
   */
  async showLatest(entry, tx) {
    if (!tx.partial) {
      const scroll = entry.state.scroll;
      // A page that shows the chat from its own copy needs no preview: it gets the whole list at once, and only what is new of it.
      if (tx.session.size > 0 || (scroll && !scroll.stick) || (entry.wire && entry.wire.hasCopy)) return false;
      const file = await resolveTranscript(entry.state.sessionId, { configDir: this.configDir, hint: tx.session.file });
      if (!file || entry.tx !== tx) return false;
      await tx.session.setFile(file);
      if (!await tx.session.openTail()) return false;
      tx.partial = true;
    }
    if (entry.disposed || !entry.ready || entry.tx !== tx) return false;
    tx.owes = true;
    await this.sendInit(entry, tx, { partial: true });
    return true;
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
    // The viewer's list names the session it was made for.
    tx.walk = undefined;
    tx.partial = false;
    tx.owes = false;
    await tx.tail.retarget();
    if (entry.disposed || !entry.ready) return;
    await this.sendInit(entry, tx);
  }

  emptyInit(entry, status) {
    return { epoch: 0, status, n: 0, est: [], from: 0, items: [], bookmarks: [], scroll: null, working: null };
  }

  /**
   * `transcript.init`: the whole height table and the first window. O(n) for the table, O(window) for the items. `partial` is the latest
   * page only (no tasks, nothing that needs the whole list); `history` is how many older entries the whole list put before that page.
   */
  async sendInit(entry, tx, { partial = false, history } = {}) {
    const { session } = tx;
    await this.beforeInit(entry, tx);
    tx.missing = tx.missing && session.size === 0;
    // The page keeps its own place when the older history arrives.
    const scroll = history === undefined ? entry.state.scroll || null : null;
    const body = await session.initPayload(scroll);
    await this.loadPlans(entry);
    if (entry.disposed || !entry.ready) return;
    tx.inited = true;
    tx.seq = 0;
    tx.epoch = body.epoch;
    tx.working = this.workingOf(entry, tx);
    tx.live = Boolean(entry.live);
    tx.todos = partial ? [] : await session.todoList();
    if (entry.stream) this.stream.record(entry, await session.replyTexts(session.size - KEPT));
    // A session that is running has no file for a moment after it starts: that is empty, not gone (FC-SES-08 is for a session that is neither).
    const status = body.n > 0 ? 'ready' : tx.missing && !entry.live && !entry.unnamed ? 'missing' : 'empty';
    this.give(entry, tx, 'transcript.init', {
      ...body, status, chat: this.chatKey(entry), bookmarks: this.bookmarks.idsOf(entry.state.sessionId), scroll, working: tx.working, live: tx.live, todos: tx.todos,
      ...(history === undefined ? {} : { history }), preview: this.stream.current(entry),
      ...(this.stream.held(entry) ? { previewHeld: true } : {}),
    }, { fresh: true });
    this.stream.sync(entry);
    // A page that was loaded again holds no plugin panel; a tab opened on a session at rest reads it once.
    if (entry.pluginPanel) this.stream.sendPanel(entry);
    if (history === undefined) this.stream.lookOnce(entry, { opened: true });
    if (!partial) this.onInit(entry);
  }

  /**
   * Post a message that carries items of the list, with the waiting messages those items hold (`settled`): the ONE way an item reaches the page, so that none
   * is ever drawn beside its bubble. An update names only the items it carries (60 at most); the rest follow when the page asks, and name theirs then.
   */
  give(entry, tx, type, body, options) {
    for (const item of body.items) if (item && item.rows) this.tellPlans(entry, item.rows);
    const { ids, done } = this.settle(entry, tx.session.inputsOf(body.items), options);
    this.post(entry, panelProtocol.message(type, { ...body, settled: ids }));
    done();
  }

  /**
   * The tail saw new records (or a rewrite): send the changed tail of the list, or the whole init again after a reset. After a first load that failed, for
   * example because a `/cd` moved the file while it was read, the tail's next news is that load: the page gets the list without a Retry.
   */
  async pushUpdate(entry, tx, result) {
    if (entry.disposed || !entry.ready) return;
    if (!tx.inited && tx.loadFailed) {
      tx.loadFailed = false;
      await this.sendInit(entry, tx).catch(() => this.failLoad(entry, tx));
    } else if (tx.inited) await this.pushNews(entry, tx, result);
  }

  async pushNews(entry, tx, result) {
    const { session } = tx;
    if (result.reset || session.epoch !== tx.epoch) {
      await this.sendInit(entry, tx);
      return;
    }
    const texts = entry.stream ? await session.replyTexts(result.from) : [];
    const body = await session.appendPayload(result.from, tx.seq + 1);
    await this.loadPlans(entry);
    if (entry.disposed || !entry.ready) return;
    tx.seq = body.seq;
    // In one message: the record is drawn and the preview it replaces is removed in the same step, never both and never neither.
    const preview = this.stream.record(entry, texts);
    this.give(entry, tx, 'transcript.append', { ...body, preview, ...(this.stream.held(entry) ? { previewHeld: true } : {}) });
    this.syncWorking(entry);
    this.onText(entry, result);
    // Before the task list is read: what waits on the growth (a send's confirmation, the live state) must not wait for it.
    this.onGrow(entry);
    await this.syncTodos(entry, tx);
  }

  /** `{ since, phase }` only while the live state (`claude agents --json`) says the session is working; the transcript gives the start and phase, never the decision. */
  workingOf(entry, tx) {
    if (!entry.working) {
      entry.screenCount = undefined;
      return null;
    }
    const turn = tx.session.turnState();
    // A tail that already shows the answer keeps the start the page has, so the elapsed time does not restart.
    const since = turn.open ? turn.since || 0 : tx.working ? tx.working.since : 0;
    const at = Math.max(0, Math.floor(since));
    return { since: at, phase: turn.open ? turn.phase : 'think', ...countOf(entry, at, turn.tokens) };
  }

  /** Tell the page when the working line should show or hide, and whether the session has a live process (its background tasks then still run). */
  syncWorking(entry) {
    const tx = entry.tx;
    if (!tx || !tx.inited || !entry.ready) return;
    const working = this.workingOf(entry, tx);
    const live = Boolean(entry.live);
    this.stream.sync(entry);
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
    this.stream.sync(entry);
    if (!entry.tx) return;
    if (visible) return;
    entry.tx.inited = false;
    entry.tx.tail.pause();
  }

  /** The panel is gone: close the watcher and every timer. */
  drop(entry) {
    this.stream.drop(entry);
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
    if (msg.whole && entry.wire) entry.wire.forget();
    const { from, items } = await tx.session.window(msg.from, msg.to);
    await this.loadPlans(entry);
    if (entry.disposed || !items.length || msg.epoch !== tx.session.epoch) return;
    this.give(entry, tx, 'transcript.items', { epoch: msg.epoch, from, items });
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
    await this.loadPlans(entry);
    if (entry.disposed || msg.epoch !== tx.session.epoch) return;
    this.tellPlans(entry, rows);
    this.post(entry, panelProtocol.message('transcript.rowsPage', { epoch: msg.epoch, item: msg.item, from: msg.from, rows, ...(next === undefined ? {} : { next }) }));
  }

  async onFile(entry, msg) {
    const tx = this.current(entry, msg);
    if (!tx) return;
    const file = await tx.session.fileOf(msg.item, msg.row);
    if (file && ids.isAbsolutePath(file.path)) await this.openWritten(entry, file.path, file.line);
  }

  // ---------- paths written in the text (docs/chat-panel/design/file-links.md) ----------

  /** The session folder and the user's home, as the page needs them to show a path relative to the project. */
  placeOf(entry) {
    const folders = vscode.workspace.workspaceFolders || [];
    return { cwd: folderOf(entry), home: this.home(), fallback: folders[0] && folders[0].uri.fsPath };
  }

  /** Where a path written in the text may point: against the folder the session works in now, and, for text from before a `cd`, against the job's folder. */
  targetsOf(written, place, entry) {
    const now = resolveWritten(written, place);
    const earlier = place.cwd === entry.state.cwd ? undefined : resolveWritten(written, { ...place, cwd: entry.state.cwd });
    return earlier && earlier.abs && earlier.abs !== now.abs ? [now, earlier] : [now];
  }

  /** The user's own folders for this panel: a link or a path on a network share is followed only inside one of them. */
  trustedOf(entry, { cwd, home, fallback }) {
    return [entry.state.cwd, cwd, home, fallback];
  }

  /** Tell the page the folder its paths are shown against: when the page is ready and again when the folder changes. */
  sendPaths(entry) {
    if (entry.disposed || !entry.ready) return;
    const { cwd, home } = this.placeOf(entry);
    const multiCursor = vscode.workspace.getConfiguration('editor').get('multiCursorModifier') === 'ctrlCmd' ? 'ctrlCmd' : 'alt';
    this.post(entry, panelProtocol.message('file.paths', { ...(cwd ? { cwd } : {}), ...(home ? { home } : {}), multiCursor }));
  }

  notice(entry, kind, written) {
    if (!entry.disposed) this.post(entry, panelProtocol.message('file.notice', { kind, path: written }));
  }

  /** The page asks which of its paths exist: cached metadata lookups (a few at a time), never a file's content, answered in one message. */
  async onPathStat(entry, msg) {
    const place = this.placeOf(entry);
    const results = await Promise.all(msg.paths.map((written) => this.statOf(entry, place, written)));
    if (entry.disposed) return;
    this.post(entry, panelProtocol.message('file.stat', { results }));
  }

  async statOf(entry, place, written) {
    let found = { state: 'missing' };
    for (const target of this.targetsOf(written, place, entry)) {
      if (!target.abs) continue;
      found = await this.stats.get(target.abs, target.abs, this.trustedOf(entry, place));
      if (found.state !== 'missing') break;
    }
    return { path: written, state: found.state, ...(found.real ? { real: found.real } : {}) };
  }

  /** A click on a path: `file.open` carries the path as written. A file of every type opens in the editor beside the chat (the preview tab opens only from a drawn block or the editor's title), a folder is revealed, a path that is not there says so. */
  async onPathOpen(entry, msg) {
    await this.openWritten(entry, msg.path, msg.line, msg.col);
  }

  async openWritten(entry, written, line, col) {
    const place = this.placeOf(entry);
    const targets = this.targetsOf(written, place, entry);
    let target = targets[0];
    if (!target.abs) {
      this.notice(entry, 'refused', written);
      return;
    }
    // Looked up afresh (not from the cache): the answer decides what opens.
    const trusted = this.trustedOf(entry, place);
    let found = await inspect(target.abs, trusted);
    if (found.state === 'missing' && targets[1]) {
      const earlier = await inspect(targets[1].abs, trusted);
      if (earlier.state !== 'missing') [target, found] = [targets[1], earlier];
    }
    if (entry.disposed) return;
    if (found.state === 'exists') await this.open.file(found.real || target.abs, line, col);
    else if (found.state === 'dir') await this.open.dir(found.real || target.abs);
    else this.notice(entry, this.willBeWritten(entry, target.abs, place) ? 'pending' : 'missing', written);
  }

  /** True when the session's transcript holds a Write or Edit call for `abs`, so the file may be about to exist. */
  willBeWritten(entry, abs, place) {
    const tx = entry.tx;
    if (!tx) return false;
    return tx.session.writtenPaths().some((p) => {
      const there = resolveWritten(p, place);
      return Boolean(there.abs) && samePath(there.abs, abs);
    });
  }

  /**
   * The file behind an `@path` line of a prompt, for a picture the transcript does not hold: Familiar's own attachment folder and the session's
   * folders are read for a thumbnail, any other local file only on a click (`asked`), as a clicked path link is. Never a network share.
   */
  sentPicture(entry, asked) {
    return async (written) => {
      const place = this.placeOf(entry);
      return sentImage.read(this.targetsOf(written, place, entry), {
        asked, own: this.attachmentsDir, current: place.cwd, job: entry.state.cwd, home: place.home, trusted: this.trustedOf(entry, place),
      });
    };
  }

  /**
   * A picture of a prompt for the page's thumbnail: read from the session file now, sent as base64 with its type, or `{ n }` alone when the
   * picture is nowhere (the page keeps a placeholder). Never throws: a read that fails is the same answer. The page's id is a plain
   * number; no path or file name comes from the page.
   */
  async onImage(entry, msg) {
    const tx = this.current(entry, msg);
    if (!tx) return;
    const found = await tx.session.imageOf(msg.item, msg.n, this.sentPicture(entry, false)).catch(() => undefined);
    if (entry.disposed || msg.epoch !== tx.session.epoch) return;
    this.post(entry, panelProtocol.message('transcript.imageData', { epoch: msg.epoch, item: msg.item, n: msg.n, ...(found ? { mime: found.mime, data: found.data } : {}) }));
  }

  /** "Review plan" on a plan block: the whole plan text of the row in the review tab (FC-CRD-04). */
  async onPlan(entry, msg) {
    const tx = this.current(entry, msg);
    const text = tx ? await tx.session.resultOf(msg.item, msg.row, 'plan') : undefined;
    if (text) await this.open.plan(text, entry);
  }

  /** The newest plan of the session with how its review ended, or undefined (the review tab and `/plan`). */
  async latestPlan(entry) {
    const found = entry.tx && await entry.tx.session.latestPlan();
    if (!found || !this.plans) return found || undefined;
    await this.loadPlans(entry);
    return { ...found, story: this.plans.find(entry.state.sessionId, found.use) };
  }

  /** Read how the session's plans were answered, before rows of it are drawn. */
  loadPlans(entry) {
    return this.plans && entry.state.sessionId ? this.plans.load(entry.state.sessionId) : undefined;
  }

  /** Put on each plan row how it was answered, when Familiar knows (core/card-outcomes.js). O(rows). */
  tellPlans(entry, rows) {
    if (!this.plans) return;
    for (const row of rows) if (row.body && row.body.t === 'plan') row.body.story = this.plans.find(entry.state.sessionId, row.body.use);
  }

  /** How the newest plan was answered became known after its row was drawn (another hook): draw that item again. */
  async refreshPlan(entry) {
    const tx = entry.tx;
    if (!tx || !tx.inited || !entry.ready) return;
    const at = await tx.session.planEntry();
    if (at >= 0) await this.onWant(entry, { epoch: tx.session.epoch, from: at, to: at + 1 });
  }

  /**
   * The list the viewer steps through for the chat tab `entry` (preview-walk.js), one per list the page holds, or undefined before there is
   * one. It is read when the viewer first asks for it, never when the chat opens.
   */
  walkOf(entry) {
    const tx = entry.tx;
    if (!tx || !tx.inited) return undefined;
    tx.walk ||= new SessionWalk({
      session: tx.session,
      owner: entry.state.sessionId,
      own: this.attachmentsDir,
      place: () => {
        const place = this.placeOf(entry);
        return { cwd: place.cwd, job: entry.state.cwd, home: place.home, trusted: this.trustedOf(entry, place) };
      },
      targets: (written) => this.targetsOf(written, this.placeOf(entry), entry),
      sentPicture: (asked) => this.sentPicture(entry, asked),
      drawable: (input) => {
        const found = formatFor(input);
        return Boolean(found && found.format.preview && found.format.trust !== 'never');
      },
      read: (file, trusted) => this.viewer.read(file, trusted),
      message: (found) => {
        if (!entry.panel || entry.disposed) return;
        entry.panel.reveal(undefined, false);
        this.post(entry, panelProtocol.message('transcript.reveal', { epoch: tx.session.epoch, item: found.item }));
      },
      back: () => entry.panel && entry.panel.reveal(undefined, false),
      whole: () => (tx.partial ? this.backfill(tx) : undefined),
    });
    return tx.walk;
  }

  /**
   * Entry `item` of the list the page holds, as the whole chat numbers it: the viewer lists the whole chat, so the older entries are read
   * first when the page has only the end. Undefined when the session moved meanwhile.
   */
  async wholeItem(entry, tx, item) {
    if (!tx.partial) return item;
    const shift = await this.backfill(tx);
    return shift === undefined || entry.tx !== tx ? undefined : item + shift;
  }

  /**
   * A click on a picture of a sent message: show it in the viewer tab, which steps through the whole chat from there. The viewer reads the
   * bytes itself; the page sent two numbers only. Nothing opens for a position the message does not have.
   */
  async onView(entry, msg) {
    const tx = this.current(entry, msg);
    if (!tx || !this.viewer) return;
    const item = await this.wholeItem(entry, tx, msg.item);
    if (item === undefined || !isPosition(msg.n, await tx.session.imageCountOf(item))) return;
    await this.viewer.open(this.walkOf(entry), { kind: 'sent', item, n: msg.n, key: sentPlace(item, msg.n) });
  }

  async onCopy(entry, msg) {
    const tx = this.current(entry, msg);
    if (!tx) return;
    const found = tx.session.index.entries[msg.item];
    if (found && found.kind === 'user') await this.copyPrompt(entry, tx, msg);
    else await this.copyText(entry, tx, msg.item, await tx.session.textOf(msg.item));
  }

  /** Text the page asks to be copied (a code block, a source): the answer says whether the clipboard holds it. Never rejects. */
  onClip(entry, text) {
    return answerInOrder(entry, () => this.open.copy(text), (ok) => this.post(entry, panelProtocol.message('transcript.clipped', { ok })));
  }

  async copyText(entry, tx, item, text) {
    let ok = false;
    if (text) {
      try {
        await this.open.copy(text);
        ok = true;
      } catch {
        // The clipboard refused: the page is told, and shows it on the button.
      }
    }
    this.post(entry, panelProtocol.message('transcript.copied', { epoch: tx.session.epoch, item, ok }));
  }

  /**
   * Copy of a sent message: its words as shown. With pictures or files, the page writes the clipboard (only it can hold a picture or HTML) and
   * the files are kept behind the words, so a paste in the composer makes the same message again (message-copy.js).
   */
  async copyPrompt(entry, tx, { item, epoch }) {
    const { session } = tx;
    const raw = await session.textOf(item);
    if (raw === undefined) return this.copyText(entry, tx, item, undefined);
    const blocks = Math.max(0, await session.imageCountOf(item) - splitImageMentions(raw).names.length);
    const parsed = reuse.parse(raw, { blocks });
    parsed.text = viewText(parsed.text);
    if (!parsed.files.length) return this.copyText(entry, tx, item, parsed.text);
    const place = this.placeOf(entry);
    const files = await reuse.locateAll(parsed.files, { place, trusted: [place.cwd, place.home] });
    for (const file of files) if (file.block) Object.assign(file, this.attachmentsDir ? await messageCopy.saveBlock(session, item, file.block, this.attachmentsDir, 0o600) : { gone: true });
    const pictures = [];
    for (const [k, file] of files.entries()) {
      if (file.kind !== 'image') continue;
      const picture = await session.imageOf(item, k + 1, this.sentPicture(entry, true)).catch(() => undefined);
      if (picture) pictures.push({ n: file.token || k + 1, mime: picture.mime, data: picture.data });
      else file.gone = true;
    }
    const message = { text: parsed.text, files };
    const alone = messageCopy.isOnePicture(message) && pictures.length === 1;
    const text = alone ? '' : messageCopy.plainOf(message);
    if (text) await messageCopy.remember(this.attachmentsDir, text, message);
    if (entry.disposed || epoch !== session.epoch) return undefined;
    this.post(entry, panelProtocol.message('transcript.clipboard', { epoch, item, text, pictures }));
    return undefined;
  }

  async onOpen(entry, msg) {
    const tx = this.current(entry, msg);
    if (!tx || !tx.session.isLarge(msg.item)) return;
    const where = await tx.session.locationOf(msg.item);
    if (where) await this.open.record(where.file, where.line);
  }

  /** The next page of a large record: every record of any size stays readable in the list, a page at a time (FC-CGP-06). */
  async onLarge(entry, msg) {
    const tx = this.current(entry, msg);
    const page = tx ? await tx.session.largePage(msg.item, msg.rec, msg.from) : undefined;
    if (!page || entry.disposed || msg.epoch !== tx.session.epoch) return;
    this.post(entry, panelProtocol.message('transcript.largePage', { epoch: msg.epoch, item: msg.item, rec: msg.rec, from: msg.from, text: page.text, total: page.total, ...(page.next === undefined ? {} : { next: page.next }) }));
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

/** The editor group a file opens in: one that already shows a text editor, else beside the chat, so the chat tab is never replaced. */
function editorColumn() {
  const shown = (vscode.window.visibleTextEditors || []).find((e) => e.viewColumn);
  return shown ? shown.viewColumn : vscode.ViewColumn.Beside;
}

/** The text of a code block as an untitled document in the given language: nothing is run or written. A language the editor does not know opens as plain text. */
async function openCodeDocument(content, language) {
  let document;
  try {
    document = await vscode.workspace.openTextDocument({ content, ...(language ? { language } : {}) });
  } catch {
    document = await vscode.workspace.openTextDocument({ content });
  }
  await vscode.window.showTextDocument(document, { preview: false, viewColumn: editorColumn() });
}

/** A file at `line` and `col` (counted from 1) through `vscode.open`, which streams a large file and asks the user about a binary one. */
async function openFile(file, line, col) {
  const at = Number.isInteger(line) && line > 0 ? line - 1 : 0;
  const from = Number.isInteger(col) && col > 0 ? col - 1 : 0;
  await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(file), { preview: true, viewColumn: editorColumn(), selection: new vscode.Range(at, from, at, from) });
}

/** The session file at `line`, in the editor itself (`vscode.open`, which streams a large file and is not held to the 50 MB of `openTextDocument`): the record is never copied into memory here. */
async function openRecord(file, line) {
  const at = Number.isInteger(line) && line > 0 ? line - 1 : 0;
  await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(file), { preview: true, selection: new vscode.Range(at, 0, at, 0) });
}

module.exports = { Transcripts, openFile, openCodeDocument };
