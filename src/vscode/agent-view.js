'use strict';
// Agent view off (background sessions unavailable or turned off): the state the sidebar card, the chat tab and the commands follow, read from every
// agents poll (no extra CLI call), and the three choices of the card: Turn On (only when the switch is in the user settings file, and only on a click),
// Keep Them Off (remembered, so the card shrinks to one quiet line; Set Up undoes it), and Set Up. The rules live in src/core/agent-view.js.
const os = require('os');
const vscode = require('vscode');
const notify = require('./notify');
const { status } = require('./editor');
const core = require('../core/agent-view');
const claudeSettings = require('../core/claude-settings');
const commandData = require('../core/command-data');
const compactWindow = require('../core/compact-window');

const KEPT_OFF_KEY = 'familiar.agentView.keptOff';
const CONTEXT = Object.freeze({ state: 'familiar.agentView', off: 'familiar.agentViewOff', keptOff: 'familiar.agentViewKeptOff' });
const SET_UP = 'Set Up';
const OPEN_FILE = 'Open Settings File';
/** A turn-on that the next listing does not confirm within this long is reported as still off. */
const CONFIRM_MS = 15000;
const WRITE_FAILED = Object.freeze({
  parse: 'Familiar did not change your Claude Code settings: it cannot edit that file safely. Remove disableAgentView there by hand.',
  link: 'Familiar did not change your Claude Code settings: the file is a link outside the Claude Code folder. Remove disableAgentView there by hand.',
  changed: 'Familiar did not change your Claude Code settings: another program kept changing the file. Try again.',
  write: 'Familiar could not write your Claude Code settings. Remove disableAgentView there by hand.',
});

/** The one AgentView of this window, so the chat tab's resume check and the hand-off can ask without a constructor argument (as switches.js does for settings). */
let active;
/** True while agent view is known to be off; unknown (no listing yet, or another failure) counts as on, so nothing is hidden by a guess. O(1). */
const isOff = () => Boolean(active) && core.isOff(active.state);
const isKeptOff = () => Boolean(active) && active.keptOff();

/**
 * `deps`: `context` (globalState), `configDir`, `refresh()` (an agents poll that reads fresh), `setContext(key, value)`, `life`, and as test seams
 * `layers(home)` and `write(options)`. One per window.
 */
class AgentView {
  constructor({ context, configDir, refresh, setContext, life, managedDir = compactWindow.MANAGED_DIRS[process.platform], home = os.homedir(), layers, write = claudeSettings.write }) {
    Object.assign(this, { context, configDir, refresh, setContext, life, managedDir, home, write });
    this.readLayers = layers || (() => this.settingsLayers());
    this.state = undefined;
    this.file = undefined;
    this.waiters = [];
    active = this;
    // The keys exist from activation (`unknown` until the first listing), so a `when` clause never reads an unset key.
    this.publish();
  }

  /** The settings files the listing (run in the home folder) reads, highest first: managed documents, then local, project and user. Reads only. */
  async settingsLayers() {
    const [files, managed] = await Promise.all([
      commandData.settingsFiles({ configDir: this.configDir, cwd: this.home, trusted: true }).catch(() => []),
      compactWindow.managedDocs(this.managedDir).catch(() => []),
    ]);
    const layers = managed.slice().reverse().map((json) => ({ scope: 'managed', json }));
    for (const scope of ['local', 'project', 'user']) {
      const found = files.find((f) => f.scope === scope);
      if (found) layers.push({ scope, file: found.file, json: found.json });
    }
    return layers;
  }

  keptOff() {
    return this.context.globalState.get(KEPT_OFF_KEY) === true;
  }

  /**
   * The outcome of one agents listing: `failure` undefined when it worked. Returns true when the failure means agent view is off (the caller then
   * shows no error row: the card explains it). Reads the settings files only when the CLI names a setting or the variable. Never throws.
   */
  async observe(failure) {
    const reason = failure ? core.reasonOf(failure) : undefined;
    if (failure && !reason) return false;
    const needsFiles = reason === core.REASONS.setting || reason === core.REASONS.env;
    const layers = needsFiles ? await this.readLayers().catch(() => []) : [];
    const { state, file } = core.decide({ reason, layers });
    this.file = file;
    if (state !== this.state) {
      this.state = state;
      this.publish();
    }
    this.settle();
    return core.isOff(state);
  }

  /** The context keys of the view welcome cards, the walkthrough step and the menus. */
  publish() {
    if (!this.setContext) return;
    this.setContext(CONTEXT.state, this.state || 'unknown');
    this.setContext(CONTEXT.off, core.isOff(this.state));
    this.setContext(CONTEXT.keptOff, this.keptOff());
  }

  /** Resolve the waiters of `confirmed` once a listing has been observed. */
  settle() {
    const waiting = this.waiters;
    this.waiters = [];
    for (const resolve of waiting) resolve(this.state);
  }

  /** The state after the next observed listing, or the current one after CONFIRM_MS. */
  confirmed() {
    return new Promise((resolve) => {
      this.waiters.push(resolve);
      // `sleep` resolves at once when the window closes, so no caller waits forever; a second resolve is a no-op.
      this.life.sleep(CONFIRM_MS).then(() => resolve(this.state));
    });
  }

  /**
   * The card's Turn On: only for `offUser`, and only here, on the user's click. Writes `disableAgentView: false` into the user settings file with the
   * safe writer (backup once, atomic, every other key kept, a file that is not plain JSON refused), then reads the state again. Resolves the state.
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
    await this.context.globalState.update(KEPT_OFF_KEY, undefined);
    const after = this.confirmed();
    this.refresh();
    const state = await after;
    if (core.isOff(state)) this.explain();
    else status('Background sessions are on.');
    this.publish();
    return state;
  }

  /** The card's Keep Them Off: remembered across windows and restarts; the card shrinks to one line. Writes no Claude Code file. */
  async keepOff() {
    await this.context.globalState.update(KEPT_OFF_KEY, true);
    this.publish();
    status('Background sessions stay off. Run "Familiar: Set Up Background Sessions" to change that.');
  }

  /** Set Up: undoes Keep Them Off and shows the card again in the Background section. */
  async setup() {
    await this.context.globalState.update(KEPT_OFF_KEY, undefined);
    this.publish();
    this.refresh();
    await vscode.commands.executeCommand('familiar.background.focus');
  }

  /** Open the settings file that turns it off (`offFile`, `offUser`): the user reads and edits it; Familiar does not. */
  async openFile() {
    if (!this.file) {
      this.explain();
      return;
    }
    await vscode.window.showTextDocument(vscode.Uri.file(this.file));
  }

  /** Why it is still off, in one line, with the action that fits. */
  explain() {
    this.offerFile(core.WHY[this.state] || core.WHY[core.STATES.offManaged]);
  }

  offerFile(line) {
    const items = this.file ? [OPEN_FILE] : [];
    notify.info(line, ...items).then((choice) => {
      if (choice === OPEN_FILE && !(this.life && this.life.disposed)) this.openFile();
    });
  }

  /** True (after one line that says why, with Set Up unless the user chose to keep it off) when agent view is off: the caller does nothing more. */
  refuseIfOff(what) {
    if (!core.isOff(this.state)) return false;
    const line = core.refusal(what, this.state);
    if (this.keptOff()) {
      status(line);
      return true;
    }
    notify.info(line, SET_UP).then((choice) => {
      if (choice === SET_UP && !(this.life && this.life.disposed)) this.setup();
    });
    return true;
  }

  dispose() {
    this.settle();
    if (active === this) active = undefined;
  }
}

module.exports = { AgentView, isOff, isKeptOff, KEPT_OFF_KEY, CONTEXT, CONFIRM_MS };
