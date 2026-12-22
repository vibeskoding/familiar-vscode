'use strict';
// The cards of the Familiar chat panel (epic E5): approval, question and plan cards for the sessions the panel starts. A session started
// with the settings file of `sessionSettings` runs the approval hook (media/hook); the hook waits for the answer this class writes into
// the session's spool folder. The panel owns no decision: it builds each one from the request the hook stored, and the page only sends
// a choice. Two rules keep the terminal usable: a request nobody here can answer is cancelled at once (the CLI's own dialog stays), and a
// folder with no fresh lease is never waited on (the hook is fail-open). Cards of a session that was not started through the panel do not
// exist; the page says "approvals appear in the terminal" for those, and "no approvals needed" in bypassPermissions.
// Complexity: O(cards of one session) per event; memory is the pending cards plus at most MAX_HISTORY resolved ones per open tab.
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const card = require('../core/card-model');
const cardProtocol = require('../core/card-protocol');
const hook = require('../core/hook-protocol');
const { HookSpool, ensureFolder } = require('../core/hook-spool');
const hookSettings = require('../core/hook-settings');
const spoolAuth = require('../core/spool-auth');
const panelProtocol = require('../core/panel-protocol');
const copyTable = require('../core/card-copy');
const { WaitingCards } = require('./panel-waiting');

/** A decision that is not consumed by the hook within this time leaves the card "Not sent" with Retry (FC-CRD-09). */
const SEND_TIMEOUT_MS = 10000;
/** After a request file disappears, the hook's own end event is awaited this long before the card reads "Expired". */
const GONE_GRACE_MS = 1000;
/** Spool folders and settings files untouched for this long belong to sessions that are gone. */
const STALE_FOLDER_MS = 14 * 24 * 60 * 60 * 1000;
const KEY = /^[A-Za-z0-9_-]{1,64}$/;
const BYPASS = 'bypassPermissions';
const PERMISSION_CHOICES = Object.freeze(['once', 'session', 'no', 'tell']);
const PLAN_CHOICES = Object.freeze(['approve', 'revise']);
const CLIENT = Object.freeze({ terminal: 'card.client.terminal', window: 'card.client.window' });

/** One open tab's cards: its spool (when the session was started with the hook), its store and its timers. */
class Rec {
  constructor(entry, now) {
    this.entry = entry;
    this.spool = undefined;
    this.store = new card.CardStore({ now });
    this.sessionId = entry.state.sessionId;
    this.mode = undefined;
    this.added = new Set();
    this.timers = new Map();
    this.cancelled = new Set();
    this.notice = 'hookoff';
  }
}

class PanelCards {
  /**
   * `panels` is `{ post(entry, message), entries (Map), fire(event), onEmit(listener) }` of the container. `storageDir` is where the spool
   * folders and settings files live (undefined: cards are off and `sessionSettings` throws). `hookDir` holds media/hook; its two programs are
   * copied into `<storage>/hook/bin` and run from there, so a running session keeps its hook when the extension updates. `keys` is the key
   * pair that signs decisions (`{ publicKey, privateKey }`, from the host's secret storage; `setKeys` supplies it later): without it the
   * cards are off, because no hook would print an unsigned decision. Seams: `openTerminal(sessionId)`, `openPlan(markdown)`,
   * `openText(text)`, `now`, `life` (timers), `spoolOptions` (scan and lease timing for tests). `answers` is `{ gateway, records(sessionId), enabled() }`
   * of the key route (panel-waiting.js); without it only hook cards exist.
   */
  constructor({ panels, storageDir, hookDir, keys, life, openTerminal, openPlan = openPlanDocument, openText = openTextDocument, now = Date.now, spoolOptions = {}, answers }) {
    this.panels = panels;
    this.storageDir = storageDir;
    this.hookDir = hookDir;
    this.signer = keys ? spoolAuth.signerOf(keys) : undefined;
    this.windowId = `w${process.pid}`;
    this.life = life;
    this.openTerminal = openTerminal || (() => undefined);
    this.openPlan = openPlan;
    this.openText = openText;
    this.now = now;
    this.spoolOptions = spoolOptions;
    this.recs = new Map();
    this.subscription = undefined;
    this.waiting = answers ? new WaitingCards({ ...answers, life, now, push: (rec, item) => this.push(rec, item), foldersOf: (rec, request) => this.foldersOf(rec, request) }) : undefined;
  }

  /** Everything of the cards lives under one folder of the extension's own storage. */
  get root() {
    return path.join(this.storageDir, 'hook');
  }

  get spoolRoot() {
    return path.join(this.root, 'spool');
  }

  /** One small file per session that was started from a draft: `<sessionId>` holds the key of the spool folder made for that draft. */
  get bindRoot() {
    return path.join(this.root, 'bind');
  }

  get settingsRoot() {
    return path.join(this.root, 'settings');
  }

  /** The copy of the hook programs that sessions run (see the constructor). */
  get binDir() {
    return path.join(this.root, 'bin');
  }

  /** The key pair that signs decisions arrived (after the host read its secret storage): the cards of the open tabs start. */
  setKeys(keys) {
    this.signer = spoolAuth.signerOf(keys);
    for (const entry of this.panels.entries.values()) this.refresh(entry);
  }

  /** Copy the two hook programs into `binDir` when they differ (one small read and write at activation, never on the request path). */
  syncHookFiles() {
    ensureFolder(this.root);
    ensureFolder(this.binDir);
    for (const name of [hookSettings.NODE_HOOK, hookSettings.SH_HOOK]) {
      const from = path.join(this.hookDir, name);
      const to = path.join(this.binDir, name);
      const body = fs.readFileSync(from);
      let same = false;
      try {
        same = body.equals(fs.readFileSync(to));
      } catch {
        // Not copied yet.
      }
      if (!same) fs.writeFileSync(to, body, { mode: 0o600 });
    }
  }

  /** Add the handlers of the `card.*` messages to the router, and follow the folders a session gets added. */
  register(router) {
    router
      .on('card.answer', (entry, msg) => this.answer(entry, msg))
      .on('card.retry', (entry, msg) => this.retry(entry, msg))
      .on('card.terminal', (entry, msg) => this.terminal(entry, msg))
      .on('card.open', (entry, msg) => this.open(entry, msg));
    if (this.panels.onEmit) {
      this.subscription = this.panels.onEmit((event) => {
        if (event && event.type === 'addDir.picked') this.noteFolder(event.sessionId, event.path);
      });
    }
    if (this.storageDir) {
      this.sweepOld();
      try {
        this.syncHookFiles();
      } catch {
        // The programs could not be copied: sessions started later get no hook, and the terminal dialogs stay.
      }
    }
    return this;
  }

  // ---------- starting a session with the hook ----------

  /**
   * The settings file that puts the approval hook into the one session `key` (its session id when known, else its draft id), and the CLI
   * arguments that apply it: `{ file, args, spoolDir }`. The file is Familiar's own; the owner's settings are never touched.
   */
  sessionSettings(key) {
    if (!this.storageDir || !this.signer) throw new Error('the approval cards are not available');
    if (typeof key !== 'string' || !KEY.test(key)) throw new Error('the session key must be letters, digits, underscore and dash');
    const spoolDir = path.join(this.spoolRoot, key);
    for (const dir of [this.root, this.spoolRoot, spoolDir]) ensureFolder(dir);
    const file = hookSettings.writeSettingsFile({ dir: this.settingsRoot, key, spoolDir, hookDir: this.binDir, publicKey: this.signer.publicKey });
    for (const entry of this.panels.entries.values()) if (entry.state.sessionId === key || entry.state.draftId === key) this.refresh(entry);
    return { file, args: hookSettings.settingsArgs(file), spoolDir };
  }

  sweepOld() {
    for (const root of [this.spoolRoot, this.settingsRoot, this.bindRoot]) {
      let names = [];
      try {
        names = fs.readdirSync(root);
      } catch {
        continue;
      }
      for (const name of names) {
        const target = path.join(root, name);
        try {
          if (!KEY.test(name.replace(/\.json$/, '')) || this.now() - fs.lstatSync(target).mtimeMs < STALE_FOLDER_MS) continue;
          fs.rmSync(target, { recursive: true, force: true });
        } catch {
          // Not removable now: the next start tries again.
        }
      }
    }
  }

  // ---------- tabs ----------

  /** The spool folder of `entry`'s session, when one was made for it (by `sessionSettings`); undefined otherwise. */
  spoolDirOf(entry) {
    if (!this.storageDir) return undefined;
    for (const key of [entry.state.sessionId, entry.state.draftId, this.boundKey(entry.state.sessionId)]) {
      if (typeof key !== 'string' || !KEY.test(key)) continue;
      const dir = path.join(this.spoolRoot, key);
      try {
        if (fs.lstatSync(dir).isDirectory()) return dir;
      } catch {
        // No folder for this key.
      }
    }
    return undefined;
  }

  /** The spool folder key that `adopt` linked to `sessionId`, or undefined. O(1): one small read. */
  boundKey(sessionId) {
    if (typeof sessionId !== 'string' || !KEY.test(sessionId)) return undefined;
    try {
      const key = fs.readFileSync(path.join(this.bindRoot, sessionId), 'utf8').trim();
      return KEY.test(key) ? key : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * A draft tab became the tab of its session (the CLI picks the session id, so the folder made for the draft is linked to it, and the link
   * survives a window reload). The record and the spool of the draft stay; they move to the tab's new key.
   */
  adopt(entry, oldKey, launchKey) {
    const sessionId = entry.state.sessionId;
    if (this.storageDir && KEY.test(sessionId || '') && KEY.test(launchKey || '')) {
      try {
        ensureFolder(this.bindRoot);
        fs.writeFileSync(path.join(this.bindRoot, sessionId), launchKey, { mode: 0o600 });
      } catch {
        // No link: after a reload this tab shows "approvals appear in the terminal"; nothing else is lost.
      }
    }
    const rec = this.recs.get(oldKey);
    if (rec) {
      this.recs.delete(oldKey);
      this.recs.set(entry.key, rec);
    }
    this.refresh(entry);
  }

  /** The record of `entry`; its spool starts the first time a folder exists for its session. */
  attach(entry) {
    let rec = this.recs.get(entry.key);
    if (!rec) {
      rec = new Rec(entry, this.now);
      this.recs.set(entry.key, rec);
    }
    if (!rec.spool && this.signer) {
      const dir = this.spoolDirOf(entry);
      if (dir) this.startSpool(rec, dir);
    }
    return rec;
  }

  startSpool(rec, dir) {
    const spool = new HookSpool(dir, {
      onRequest: (found) => this.onRequest(rec, found),
      onResolved: (id) => this.onResolved(rec, id),
      onEvent: (event) => this.onEvent(rec, event),
      signer: this.signer,
      windowId: this.windowId,
      ...this.spoolOptions,
    });
    try {
      spool.start();
      rec.spool = spool;
    } catch {
      // An unsafe folder is not used: the session keeps its terminal dialogs.
      spool.stop();
    }
  }

  noticeOf(rec) {
    if (rec.mode === BYPASS) return 'bypass';
    return rec.spool ? 'none' : 'hookoff';
  }

  /** The page is ready (again): its list starts empty, so send the notice and every card. */
  onReady(entry) {
    const rec = this.attach(entry);
    rec.notice = this.noticeOf(rec);
    this.panels.post(entry, panelProtocol.message('card.init', { notice: rec.notice }));
    for (const item of rec.store.all()) this.push(rec, item);
  }

  /** The views redrew (a session id or a folder may be known now): start a spool that has a folder, refresh the notice, and give the key route the session's rows. */
  refresh(entry, rows) {
    const rec = this.attach(entry);
    if (!rec.sessionId && entry.state.sessionId) rec.sessionId = entry.state.sessionId;
    this.syncNotice(rec);
    if (this.waiting && rows) this.waiting.consider(rec, rows);
  }

  syncNotice(rec) {
    const notice = this.noticeOf(rec);
    if (notice === rec.notice) return;
    rec.notice = notice;
    this.panels.post(rec.entry, panelProtocol.message('card.notice', { notice }));
  }

  /** The tab closed: every pending request is cancelled (its terminal dialog stays), the lease is taken away, the timers stop. */
  drop(entry) {
    const rec = this.recs.get(entry.key);
    if (!rec) return;
    this.recs.delete(entry.key);
    rec.disposed = true;
    for (const item of rec.store.pending()) if (item.source !== 'waiting') this.cancel(rec, item.id);
    for (const timer of rec.timers.values()) this.life.clearTimeout(timer);
    rec.timers.clear();
    if (rec.spool) rec.spool.stop();
  }

  dispose() {
    if (this.subscription) this.subscription.dispose();
    this.subscription = undefined;
    for (const entry of [...this.panels.entries.values()]) this.drop(entry);
    this.recs.clear();
  }

  noteFolder(sessionId, folder) {
    for (const rec of this.recs.values()) if (rec.sessionId === sessionId && typeof folder === 'string') rec.added.add(folder);
  }

  foldersOf(rec, request) {
    return [rec.entry.state.cwd, request.cwd, ...rec.added].filter(Boolean);
  }

  // ---------- what the spool reports ----------

  push(rec, item) {
    this.panels.post(rec.entry, panelProtocol.message('card.upsert', { card: card.present(item) }));
  }

  cancel(rec, id) {
    try {
      rec.cancelled.add(id);
      rec.spool.cancel(id);
    } catch {
      // The hook has gone already; its timeout or lease ends the wait.
    }
  }

  onRequest(rec, found) {
    if (!found.request) {
      this.cancel(rec, found.id);
      return;
    }
    const { request } = found;
    if (rec.sessionId && rec.sessionId !== request.sessionId) {
      this.cancel(rec, found.id);
      return;
    }
    rec.sessionId = request.sessionId;
    if (request.mode) rec.mode = request.mode;
    const item = card.build({ id: found.id, request, folders: this.foldersOf(rec, request) });
    rec.store.add(item);
    this.push(rec, item);
    this.syncNotice(rec);
    this.panels.fire(panelProtocol.event(cardProtocol.EVENTS.cardPending, { sessionId: request.sessionId, id: found.id }));
  }

  /** A request file is gone: the card of a decision we wrote reads Answered when the hook took it, else the hook's own end event decides. */
  onResolved(rec, id) {
    const item = rec.store.get(id);
    if (!item) return;
    if (item.state === 'sending' && rec.spool.wrote(id)) {
      this.finish(rec, id, fs.existsSync(rec.spool.paths.dec(id)) ? () => rec.store.expired(id) : () => rec.store.answered(id, item.pendingOutcome));
      return;
    }
    const timer = this.life.setTimeout(() => {
      rec.timers.delete(`gone:${id}`);
      this.finish(rec, id, () => rec.store.expired(id));
    }, GONE_GRACE_MS);
    if (timer) rec.timers.set(`gone:${id}`, timer);
  }

  /** Apply `move()` to card `id`, stop its timers and show the result. */
  finish(rec, id, move) {
    for (const name of [id, `gone:${id}`]) {
      this.life.clearTimeout(rec.timers.get(name));
      rec.timers.delete(name);
    }
    const moved = move();
    if (moved) this.push(rec, moved);
  }

  onEvent(rec, event) {
    if (event.session && !rec.sessionId) rec.sessionId = event.session;
    if (event.session && rec.sessionId && event.session !== rec.sessionId) return;
    if (event.mode) rec.mode = event.mode;
    this.syncNotice(rec);
    if (event.what === 'end' && event.id !== '-') this.onEnd(rec, event);
    else if (event.what === 'state') this.onState(rec, event);
  }

  /** The hook ended: why decides the card's line. */
  onEnd(rec, event) {
    const item = rec.store.get(event.id);
    if (!item) return;
    const ours = item.state === 'sending' && rec.spool.wrote(item.id);
    if (event.reason === 'decided') this.finish(rec, item.id, () => (ours ? rec.store.answered(item.id, item.pendingOutcome) : rec.store.elsewhere(item.id, copyTable.copy(CLIENT.window))));
    else if (event.reason === 'cancelled' && rec.cancelled.has(item.id)) return;
    else this.finish(rec, item.id, () => rec.store.expired(item.id));
  }

  /** A state event of the session: a tool that ran means someone answered in the terminal; a stopped turn expires what is still open. */
  onState(rec, event) {
    if ((event.ev === 'PostToolUse' || event.ev === 'PostToolUseFailure') && event.tool) {
      const open = rec.store.oldestOpen(event.tool, event.t === undefined ? this.now() : Math.floor(event.t / 1e6));
      if (open) {
        this.cancel(rec, open.id);
        this.finish(rec, open.id, () => rec.store.elsewhere(open.id, copyTable.copy(CLIENT.terminal)));
      }
    } else if (event.ev === 'Stop' || event.ev === 'Interrupt' || event.ev === 'PermissionDenied') {
      for (const open of rec.store.pending()) {
        if (open.state !== 'pending') continue;
        this.cancel(rec, open.id);
        this.finish(rec, open.id, () => rec.store.expired(open.id));
      }
    }
  }

  // ---------- what the page sends ----------

  recOf(entry) {
    return entry.disposed ? undefined : this.recs.get(entry.key);
  }

  /** The answer object for `item` from the page's message, or undefined when it does not fit the card. */
  answerOf(item, msg) {
    if (item.kind === 'permission') {
      const offered = (item.view.options || []).map((o) => o.key);
      return PERMISSION_CHOICES.includes(msg.choice) && offered.includes(msg.choice) ? { choice: msg.choice, note: msg.note } : undefined;
    }
    if (item.kind === 'plan') return PLAN_CHOICES.includes(msg.choice) ? { choice: msg.choice, note: msg.note } : undefined;
    if (msg.choice === 'skip') return { skip: true };
    if (msg.choice !== 'answer') return undefined;
    const parsed = card.parsePicks(msg.picks, msg.others);
    const answers = parsed && card.questionAnswers(item, parsed.picks, parsed.others);
    return answers ? { answers } : undefined;
  }

  /** A choice from a card: build the decision from the stored request, write it once, and wait for the hook to take it. */
  answer(entry, msg) {
    const rec = this.recOf(entry);
    const waiting = rec && this.waiting && rec.store.get(msg.id);
    if (waiting && waiting.source === 'waiting') return this.waiting.answer(rec, waiting, msg);
    const item = rec && rec.spool && rec.store.get(msg.id);
    if (!item || item.state !== 'pending' || card.grantLocked(item, msg.choice)) return;
    const answer = this.answerOf(item, msg);
    const decision = answer && hook.buildDecision(item.kind, item.request, answer);
    if (!decision) return;
    item.pendingDecision = decision;
    item.pendingOutcome = card.outcomeOf(item.kind, answer);
    this.push(rec, rec.store.move(item.id, 'sending'));
    this.write(rec, item);
  }

  /** Write the decision. Of two writers only one wins; this one losing means another client answered. */
  write(rec, item) {
    let result;
    try {
      result = rec.spool.answer(item.id, item.pendingDecision);
    } catch {
      this.notSent(rec, item.id);
      return;
    }
    if (result === 'lost') {
      this.finish(rec, item.id, () => rec.store.elsewhere(item.id, copyTable.copy(CLIENT.window)));
      return;
    }
    this.armSend(rec, item.id);
  }

  armSend(rec, id) {
    const timer = this.life.setTimeout(() => {
      rec.timers.delete(id);
      this.notSent(rec, id);
    }, SEND_TIMEOUT_MS);
    if (timer) rec.timers.set(id, timer);
  }

  notSent(rec, id) {
    const moved = rec.store.move(id, 'notSent');
    if (moved) this.push(rec, moved);
  }

  /** Retry sends the same answer once more; if the request was answered elsewhere meanwhile, the card says so. */
  retry(entry, msg) {
    const rec = this.recOf(entry);
    const waiting = rec && this.waiting && rec.store.get(msg.id);
    if (waiting && waiting.source === 'waiting') return this.waiting.retry(rec, waiting);
    const item = rec && rec.spool && rec.store.get(msg.id);
    if (!item || item.state !== 'notSent' || !item.pendingDecision) return;
    this.push(rec, rec.store.move(item.id, 'sending'));
    if (rec.spool.wrote(item.id)) this.armSend(rec, item.id);
    else this.write(rec, item);
  }

  terminal(entry, msg) {
    const rec = this.recOf(entry);
    const item = rec && rec.store.get(msg.id);
    if (!item || !rec.sessionId) return;
    this.panels.fire(panelProtocol.event(cardProtocol.EVENTS.openTerminal, { sessionId: rec.sessionId }));
    return this.openTerminal(rec.sessionId);
  }

  /**
   * "Open plan", "Open in editor" and "Open full text": the whole text of a plan, of an edit request or of any request, in an editor tab. Built
   * from the stored request. Opening the text of a large card unlocks its grants (the user can now read all of it) and the card is redrawn.
   */
  open(entry, msg) {
    const rec = this.recOf(entry);
    const item = rec && rec.store.get(msg.id);
    if (!item) return undefined;
    const { toolName, toolInput } = item.request;
    let shown;
    if (item.kind === 'plan' && typeof toolInput.plan === 'string') shown = this.openPlan(toolInput.plan);
    else if (item.kind === 'permission' && hook.EDIT_TOOLS.includes(toolName)) shown = this.openText(card.editDocument(toolName, toolInput));
    else if (item.kind === 'permission' && item.view.canOpen) shown = this.openText(card.requestDocument(toolName, toolInput));
    else return undefined;
    if (item.large && !item.opened) {
      item.opened = true;
      if (item.state === 'pending') this.push(rec, item);
    }
    return shown;
  }
}

/** The plan as an untitled Markdown document in the editor (FC-CRD-04). The text is shown, never run; no path from the request is opened. */
async function openPlanDocument(markdown) {
  const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: markdown });
  await vscode.window.showTextDocument(doc, { preview: true });
}

/** The change of an edit request as an untitled plain text tab; its text is shown, never run. */
async function openTextDocument(content) {
  const doc = await vscode.workspace.openTextDocument({ language: 'plaintext', content });
  await vscode.window.showTextDocument(doc, { preview: true });
}

module.exports = { PanelCards, openPlanDocument, SEND_TIMEOUT_MS, GONE_GRACE_MS };
