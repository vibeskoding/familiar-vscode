'use strict';
// What the chat panel does with sessions (epic E7): the list the Switch Session quick pick shows, New session, and keeping a tab on its session when the job gets
// a new session id (`/clear`) or a new working folder (`/cd`). `ChatPanels` owns the tabs and delegates here; this module never opens a
// tab itself except through `panels.open` and `panels.openDraft`, and it never starts a session except through `starter`.
const { folderOf } = require('../core/current-folder');
const path = require('path');
const vscode = require('vscode');
const { ids } = require('../core');
const panelCopy = require('../core/panel-copy');
const panelFollow = require('../core/panel-follow');
const panelHistory = require('../core/panel-history');
const panelNewchat = require('../core/panel-newchat');
const panelProtocol = require('../core/panel-protocol');
const { cliMessage, requireTrust } = require('./cli');
const { NOOP } = require('./lifecycle');

const LABEL_ESCAPE = /\$\(/g;
/** The quick pick item that opens the folder picker. */
const BROWSE = Symbol('browse');

/** `label` for a quick pick item: `$(name)` would draw an icon, so a title cannot ask for one. */
const plainLabel = (label) => label.replace(LABEL_ESCAPE, '\\$(');

class PanelSessions {
  /**
   * `panels` (the ChatPanels this belongs to), `life`, `data` (the views' data), `folders()` (open workspace folders), `starter`
   * (`{ available, start(cwd, isCancelled) }`, see `panel-newchat.startSession`), `allSessions` (`{ listAll() }`, the saved
   * conversations of every folder, or undefined), `index` (the transcript search index, or undefined), `configDir` and `cardSettings(key)`
   * (the approval hook's settings for one session, `{ args }`; throws when cards are off).
   */
  constructor({ panels, life, data, folders, starter, allSessions, index, configDir, cardSettings }) {
    this.panels = panels;
    this.life = life;
    this.data = data;
    this.folders = folders;
    this.starter = starter;
    this.allSessions = allSessions;
    this.index = index;
    this.configDir = configDir;
    this.cardSettings = cardSettings;
    this.choosing = false;
  }

  // ---------- Sessions (the Switch Session quick pick) ----------

  /** Every session the host knows, one entry each: the saved conversations of all folders plus the agent view's rows. O(n log n). */
  async historyList() {
    let saved = [];
    if (this.allSessions) saved = await this.allSessions.listAll().catch(() => []);
    return panelHistory.historyEntries([...saved, ...this.data.projects, ...this.data.visible()]);
  }

  // ---------- New session ----------

  /**
   * New session from the page: pick the folder (this tab's folder first), open a draft tab, start the background session there and
   * attach the tab to it once the agent view lists it. One picker at a time; a failure closes the draft tab and says why once.
   * A given absolute `given` folder (from `ChatPanels.openNew`) skips the pick; `entry` may then be undefined.
   */
  async newSession(entry, given) {
    if (!this.starter.available || this.choosing || !requireTrust(panelCopy.copy('hdr.new'))) return;
    let folder = ids.isAbsolutePath(given) ? given : undefined;
    if (!folder) {
      this.choosing = true;
      try {
        folder = await this.chooseFolder(entry || { state: {} });
      } finally {
        this.choosing = false;
      }
    }
    if (!folder || this.life.disposed) return;
    // Agent view off in that folder: no background session can start, so the session starts in a terminal there (extension.js `starter`).
    if (await this.agentViewOff(folder)) {
      await this.starter.fallback(folder);
      return;
    }
    const draft = this.panels.openDraft(folder);
    if (draft) await this.startDraft(draft);
  }

  /** Start the background session of `draft` and attach the tab to it; a failure stays in the tab, with Retry. */
  async startDraft(draft) {
    const result = await this.starter.start(draft.state.cwd, () => draft.disposed || this.life.disposed, await this.hookArgs(draft.state.draftId));
    if (draft.disposed || this.life.disposed) return;
    if (!result.ok) {
      this.fail(draft, result);
      return;
    }
    this.panels.attachDraft(draft, result);
  }

  /** True when agent view is off in `folder` (the starter says; a test starter without the check says no). */
  async agentViewOff(folder) {
    return typeof this.starter.off === 'function' && await this.starter.off(folder);
  }

  /** Retry of a failed start; while agent view is off there, the terminal again, never another `--bg` that is refused the same way. */
  async retryStart(draft) {
    if (!draft.startError || !draft.state.draftId || !this.starter.available) return;
    if (await this.agentViewOff(draft.state.cwd)) {
      await this.starter.fallback(draft.state.cwd);
      return;
    }
    this.panels.restartDraft(draft);
    await this.startDraft(draft);
  }

  /**
   * The CLI arguments that start the draft `draftId`'s session with the approval hook: its own settings file, made for that draft. (`--bg`
   * ignores `--session-id`, checked 2026-12-22, so the session id is linked to the draft's folder when the session is listed: `cards.adopt`.)
   * No arguments when cards are off (the terminal keeps its dialogs).
   */
  async hookArgs(draftId) {
    try {
      return (await this.cardSettings(draftId)).args;
    } catch {
      return [];
    }
  }

  /** The folder for the new session: this tab's folder and the open workspace folders in a quick pick (the first is the default), or the folder picker. */
  async chooseFolder(entry) {
    const current = folderOf(entry);
    const known = [...new Set([current, ...this.folders()].filter((f) => ids.isAbsolutePath(f)))];
    const items = known.map((folder) => ({
      label: plainLabel(path.basename(folder) || folder),
      description: folder === current ? panelCopy.copy('new.pick.current') : panelCopy.copy('new.pick.open'),
      detail: folder,
      folder,
    }));
    items.push({ label: panelCopy.copy('new.pick.browse'), folder: BROWSE });
    const chosen = items.length === 1 ? items[0] : await vscode.window.showQuickPick(items, { placeHolder: panelCopy.copy('new.pick.title') });
    if (!chosen) return undefined;
    if (chosen.folder !== BROWSE) return chosen.folder;
    const picked = await vscode.window.showOpenDialog({
      canSelectFolders: true, canSelectFiles: false, canSelectMany: false, title: panelCopy.copy('new.pick.title'), openLabel: panelCopy.copy('new.browse.button'),
      defaultUri: ids.isAbsolutePath(current) ? vscode.Uri.file(current) : undefined,
    });
    const folder = picked && picked[0] && picked[0].fsPath;
    return ids.isAbsolutePath(folder) ? folder : undefined;
  }

  /** The draft could not become a session: the tab says why, in one sentence, with Retry. */
  fail(draft, result) {
    const { FAILURES } = panelNewchat;
    if (result.reason === FAILURES.folder) this.panels.failDraft(draft, panelCopy.copy('new.err.folder'));
    else if (result.reason === FAILURES.unlisted) this.panels.failDraft(draft, panelCopy.copy('new.err.unlisted'));
    else if (result.reason === FAILURES.cli && typeof this.starter.refused === 'function' && this.starter.refused(draft.state.cwd, result.error)) {
      // Agent view refused it in this folder: say so, and open the session in a terminal there instead of a Retry that would be refused again.
      this.panels.failDraft(draft, panelCopy.copy('new.err.agentView'));
      this.starter.fallback(draft.state.cwd);
    } else if (result.reason === FAILURES.cli) this.panels.failDraft(draft, panelCopy.copy('new.err.cli', { reason: cliMessage(result.error) }));
  }

  // ---------- following a session ----------

  /**
   * Called when the views redraw: every tab that knows its job follows it. A new session id (after `/clear`) moves the tab to that session;
   * a new working folder (after `/cd`) updates the tab's folder. Either one raises a typed event for the transcript to act on.
   * O(tabs x rows).
   */
  followAll() {
    const rows = this.data.sessions;
    for (const entry of [...this.panels.entries.values()]) {
      const { jobId, sessionId } = entry.state;
      if (!jobId || !sessionId) continue;
      const change = panelFollow.changeOf(entry.state, rows);
      if (change && change.sessionId) this.moveTo(entry, change);
      else if (change) this.adopt(entry, change);
    }
  }

  /**
   * The tab follows its job to `change.sessionId`. Where that session already has a tab of its own, this one is a second view of the same job and
   * closes (what it held stays saved under its old id); the user who was looking at it is shown the other one.
   */
  moveTo(entry, change) {
    const from = entry.state.sessionId;
    if (!this.panels.rekey(entry, change.sessionId)) {
      const holder = this.panels.entries.get(change.sessionId);
      const looking = entry.panel.active;
      entry.panel.dispose();
      if (looking && holder && !holder.disposed) holder.panel.reveal(undefined, false);
      return;
    }
    const rows = this.panels.sessionRows(change.sessionId);
    this.panels.update(entry, { sessionId: change.sessionId, jobId: change.jobId, ...(change.cwd ? { cwd: change.cwd } : {}) });
    this.panels.cards.follow(entry, from).catch(NOOP);
    // The new session shows the name the job carries; without one the tab keeps the title it had.
    if (panelHistory.isNamed(rows)) this.panels.update(entry, { title: panelProtocol.cleanTitle(panelHistory.labelOf(rows), entry.state.title) });
    this.panels.badge.apply(entry);
    this.panels.updateLive(entry, rows);
    this.panels.composer.queue.moved(entry, from);
    this.panels.renewPage(entry);
    this.panels.sendInit(entry);
    this.panels.transcripts.follow(entry).catch(() => this.panels.transcripts.fail(entry));
    entry.poller.trigger().catch(NOOP);
    this.panels.events.fire(panelProtocol.event(panelProtocol.EVENTS.sessionFollowed, { from, to: change.sessionId, jobId: change.jobId }));
  }

  /**
   * The session stays and its job or working folder changed (a `/cd`): the tab keeps the new ones, the changes count reads the new folder, and the
   * transcript is told to find its file again by session id (`transcriptOf`).
   */
  adopt(entry, { jobId, cwd }) {
    this.panels.update(entry, { ...(jobId ? { jobId } : {}), ...(cwd ? { cwd } : {}) });
    this.panels.post(entry, panelProtocol.message('state', { state: entry.state }));
    if (!cwd) return;
    entry.poller.invalidate();
    entry.poller.trigger({ force: true }).catch(NOOP);
    this.panels.events.fire(panelProtocol.event(panelProtocol.EVENTS.sessionMoved, { sessionId: entry.state.sessionId, cwd }));
  }

  /** The transcript file of the tab's session, found by session id (a `/cd` moves it to the folder of the new working directory); undefined when there is none. */
  transcriptOf(entry) {
    return panelFollow.locateTranscript(entry.state.sessionId, { configDir: this.configDir, hint: entry.state.cwd });
  }
}

module.exports = { PanelSessions, plainLabel };
