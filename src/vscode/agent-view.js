'use strict';
// Claude Code's agent view (background sessions and their supervisor) off: the state the sidebar card, the chat tab and the commands follow. It is
// read from every agents poll (no extra CLI call) for the home folder the listing runs in, and from the settings files of each open workspace folder,
// because the CLI reads a folder's own `.claude/settings*.json` only when it runs there. The card's choices: Turn On (only when the switch is in a user
// settings file Familiar can write safely, and only on a click), Keep It Off (remembered for every window; the card shrinks to one line; Set Up undoes
// it), Open That File, Refresh. The rules live in src/core/agent-view.js.
const os = require('os');
const path = require('path');
const vscode = require('vscode');
const notify = require('./notify');
const { status } = require('./editor');
const core = require('../core/agent-view');
const claudeSettings = require('../core/claude-settings');
const compactWindow = require('../core/compact-window');
const panelTrust = require('../core/panel-trust');
const ids = require('../core/ids');
const safePath = require('../core/safe-path');

const KEPT_OFF_KEY = 'familiar.agentView.keptOff';
const CONTEXT = Object.freeze({ state: 'familiar.agentView', off: 'familiar.agentViewOff', keptOff: 'familiar.agentViewKeptOff' });
const SET_UP = 'Set Up';
const OPEN_FILE = 'Open Settings File';
/** A turn-on that no listing started after the write confirms within this long is reported as still off. */
const CONFIRM_MS = 15000;
/** How long a refusal of `--bg` in a folder whose files say nothing keeps that folder off (then its files decide again). */
const NOTE_MS = 60000;
const WRITE_FAILED = Object.freeze({
  parse: 'Familiar did not change your Claude Code settings: it cannot edit that file safely. Remove disableAgentView there by hand.',
  link: 'Familiar did not change your Claude Code settings: the file is a link out of the Claude Code folder, which it does not write through. Remove disableAgentView there by hand.',
  changed: 'Familiar did not change your Claude Code settings: another program kept changing the file. Try again.',
  write: 'Familiar could not write your Claude Code settings. Remove disableAgentView there by hand.',
});
const ON = Object.freeze({ state: core.STATES.on });

/** The one AgentView of this window, so the chat tab's resume check and the hand-off can ask without a constructor argument (as switches.js does for settings). */
let active;
/** True while agent view is known to be off for the home folder listing; unknown (no listing yet, another failure) counts as on. O(1). */
const isOff = () => Boolean(active) && core.isOff(active.global.state);
const isKeptOff = () => Boolean(active) && active.keptOff();
/** `{ state, file }` in working folder `cwd` (undefined: the home folder listing's state). Reads that folder's two settings files. */
const offAt = (cwd) => (active ? active.at(cwd) : Promise.resolve(ON));
const isOffAt = async (cwd) => core.isOff((await offAt(cwd)).state);
const key = (folder) => path.resolve(folder);
/** When `failure` (of a CLI call in `cwd` for `what`) is agent view's refusal: note the folder, say why in one line, and return true. */
const refusedBy = (cwd, failure, what) => {
  if (!active || !active.noteRefusal(cwd, failure)) return false;
  active.refuse(what, active.notes.get(key(cwd)).state);
  return true;
};

/**
 * `deps`: `context` (globalState), `configDir`, `refresh()` (an agents poll that reads fresh), `setContext(key, value)`, `life`, `folders()` (the
 * workspace folders), `trusted()` (the window's trust: a folder's own files are read only in a trusted window), and as test seams `managedDir`,
 * `home`, `write(options)` and `clock()`. One per window.
 */
class AgentView {
  constructor({ context, configDir, refresh, setContext, life, folders = () => [], trusted = () => true, managedDir = compactWindow.MANAGED_DIRS[process.platform],
    home = os.homedir(), write = claudeSettings.write, clock = Date.now }) {
    Object.assign(this, { context, configDir, refresh, setContext, life, folders, trusted, managedDir, home, write, clock });
    this.global = { state: undefined };
    this.byFolder = new Map();
    this.notes = new Map();
    this.shown = { state: undefined };
    this.published = undefined;
    this.wroteAt = 0;
    this.waiters = [];
    active = this;
    // The keys exist from activation (`unknown` until the first listing), so a `when` clause never reads an unset key.
    this.publish();
  }

  get state() {
    return this.shown.state;
  }

  get file() {
    return this.shown.file;
  }

  keptOff() {
    return this.context.globalState.get(KEPT_OFF_KEY) === true;
  }

  /**
   * The layers in `cwd`. A folder's own files come with its repository, so they are read only when the window's trust covers that folder (panel-trust.js
   * `folderTrust`: a trusted window and a folder inside an open workspace folder); the home folder, where the listing runs, is the user's own. A folder
   * outside the workspace gets the home state, and a `--bg` the CLI refuses there still marks it off (`noteRefusal`).
   */
  layersAt(cwd) {
    return core.readLayers({ configDir: this.configDir, cwd, roots: this.rootsOf(cwd), managedDir: this.managedDir, home: this.home }).catch(() => []);
  }

  /**
   * The folders a folder's own files may be resolved within: the open workspace folders that hold `cwd` (when the window's trust covers it,
   * panel-trust.js `folderTrust`) and the home folder; only the home folder for the home folder itself; none for any other `cwd`, which then reads
   * no project file. `cwd` itself is never a root: a `cwd` that is a link to a share would make the share trusted. Pure, no file system call. O(folders).
   */
  rootsOf(cwd) {
    if (!cwd) return [];
    if (key(cwd) === key(this.home)) return [this.home];
    const folders = this.folders().filter((f) => typeof f === 'string' && f);
    if (panelTrust.folderTrust(cwd, { workspaceTrusted: this.trusted() === true, folders }) !== panelTrust.TRUSTED) return [];
    return [...folders.filter((f) => ids.isInside(cwd, f)), this.home];
  }

  /** `{ state, file }` in `cwd`: a recent refusal there, else its own files over the home folder state. One read of up to four small files. */
  async at(cwd) {
    if (!cwd) return this.global.state ? this.global : ON;
    const note = this.notes.get(key(cwd));
    if (note && note.until > this.clock()) return note;
    return core.decideFolder({ layers: await this.layersAt(cwd), global: this.global.state ? this.global : ON });
  }

  /**
   * The outcome of one agents listing, which began at `startedAt`: `failure` undefined when it worked. Returns true when the failure means agent view
   * is off (the caller then shows no error row: the card explains it). A refusal from a listing that began before Turn On's write is not news: it
   * read the old file. Then the open workspace folders are read, and the keys are published when anything changed (also Keep It Off of another
   * window, which shares the memento). Never throws. O(folders).
   */
  async observe(failure, { startedAt } = {}) {
    const reason = failure ? core.reasonOf(failure) : undefined;
    if (failure && !reason) return false;
    const stale = reason && startedAt !== undefined && startedAt < this.wroteAt;
    if (!stale) {
      const needsFiles = reason === core.REASONS.setting || reason === core.REASONS.env;
      this.global = core.decide({ reason, layers: needsFiles ? await this.layersAt(this.home) : [] });
    }
    await this.readFolders();
    this.publish();
    if (!stale) this.settle(startedAt);
    return Boolean(reason);
  }

  /** The state of every open workspace folder; the card shows the home folder's, or else the first folder that is off. O(folders). */
  async readFolders() {
    const folders = this.folders().filter((f) => typeof f === 'string' && f);
    const states = await Promise.all(folders.map((f) => this.at(f)));
    this.byFolder = new Map(folders.map((f, i) => [key(f), states[i]]));
    const off = states.find((s) => core.isOff(s.state));
    this.shown = core.isOff(this.global.state) || !off ? this.global : off;
  }

  /** A `--bg` in `cwd` was refused by agent view although its files said nothing: that folder is off for NOTE_MS, and the card says so. */
  noteRefusal(cwd, failure) {
    const reason = core.reasonOf(failure);
    if (!cwd || !reason) return false;
    const state = reason === core.REASONS.env ? core.STATES.offEnv : reason === core.REASONS.setting ? core.STATES.offUnknown : core.STATES[reason];
    this.notes.set(key(cwd), { state, until: this.clock() + NOTE_MS });
    this.readFolders().then(() => this.publish(), () => undefined);
    return true;
  }

  /** The context keys of the view welcome cards, the walkthrough step and the menus; set again only when one of them changed. */
  publish() {
    if (!this.setContext) return;
    const next = [this.state || 'unknown', core.isOff(this.state), this.keptOff()];
    if (this.published && next.every((v, i) => v === this.published[i])) return;
    this.published = next;
    this.setContext(CONTEXT.state, next[0]);
    this.setContext(CONTEXT.off, next[1]);
    this.setContext(CONTEXT.keptOff, next[2]);
  }

  /** Resolve the waiters of `confirmed` that a listing begun at `startedAt` answers: it must have begun after they started waiting. */
  settle(startedAt) {
    const answered = this.waiters.filter((w) => startedAt === undefined || startedAt >= w.since);
    this.waiters = this.waiters.filter((w) => !answered.includes(w));
    for (const w of answered) w.resolve(this.state);
  }

  /** The state after the next listing that began after now, or the current one after CONFIRM_MS. */
  confirmed() {
    return new Promise((resolve) => {
      this.waiters.push({ since: this.clock(), resolve });
      // `sleep` resolves at once when the window closes, so no caller waits forever; a second resolve is a no-op.
      this.life.sleep(CONFIRM_MS).then(() => resolve(this.state));
    });
  }

  /**
   * The card's Turn On: only for `offUser`, and only here, on the user's click. Writes `disableAgentView: false` into the user settings file with the
   * safe writer (backup once, atomic, every other key kept, a file that is not plain JSON or a link out of the Claude Code folder refused), then waits
   * for a listing that began after the write. Resolves the state.
   */
  async turnOn() {
    if (!core.canTurnOn(this.state)) {
      this.explain();
      return this.state;
    }
    const result = await this.write({ configDir: this.configDir, key: core.SETTING, value: false });
    if (!result.ok) {
      this.offerFile(WRITE_FAILED[result.reason] || WRITE_FAILED.write);
      return this.state;
    }
    this.wroteAt = this.clock();
    await this.context.globalState.update(KEPT_OFF_KEY, undefined);
    const after = this.confirmed();
    this.refresh();
    const state = await after;
    if (core.isOff(state)) this.explain();
    else status('Agent view is on.');
    this.publish();
    return state;
  }

  /** The card's Keep It Off: remembered in the memento every window shares (each picks it up on its next poll); writes no Claude Code file. */
  async keepOff() {
    await this.context.globalState.update(KEPT_OFF_KEY, true);
    this.publish();
    status('Agent view stays off. Run "Familiar: Set Up Agent View" to change that.');
  }

  /** Set Up: undoes Keep It Off and shows the card again in the Background section. */
  async setup() {
    await this.context.globalState.update(KEPT_OFF_KEY, undefined);
    this.notes.clear();
    this.publish();
    this.refresh();
    await vscode.commands.executeCommand('familiar.background.focus');
  }

  /** Open the settings file that turns it off; for an unknown source, the user settings file to check. The user edits it; Familiar does not. */
  async openFile() {
    const user = path.join(this.configDir, 'settings.json');
    // The user file is looked at only as the readers do (realpathNoShare): it can be a link, and a link can lead to a share.
    const reached = this.state === core.STATES.offUnknown ? await safePath.realpathNoShare(user, [this.configDir, this.home]).catch(() => undefined) : undefined;
    const file = this.file || (reached ? user : undefined);
    if (!file) {
      this.explain();
      return;
    }
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(file));
  }

  /** Why it is still off, in one line, with the action that fits. */
  explain(state = this.state) {
    this.offerFile(core.WHY[state] || core.WHY[core.STATES.offUnknown]);
  }

  offerFile(line) {
    const items = this.file ? [OPEN_FILE] : [];
    notify.info(line, ...items).then((choice) => {
      if (choice === OPEN_FILE && !(this.life && this.life.disposed)) this.openFile();
    });
  }

  /** One line that says why `what` cannot run while agent view is off in `state` (Set Up offered unless the user chose to keep it off). */
  refuse(what, state = this.state) {
    const line = core.refusal(what, state);
    if (this.keptOff()) {
      status(line);
      return;
    }
    notify.info(line, SET_UP).then((choice) => {
      if (choice === SET_UP && !(this.life && this.life.disposed)) this.setup();
    });
  }

  dispose() {
    this.settle();
    if (active === this) active = undefined;
  }
}

module.exports = { AgentView, isOff, isKeptOff, offAt, isOffAt, refusedBy, isOffState: (s) => Boolean(s) && core.isOff(s.state), KEPT_OFF_KEY, CONTEXT, CONFIRM_MS, NOTE_MS };
