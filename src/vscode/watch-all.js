'use strict';
// The editor side of "Watch all sessions" (owner decision D1): the click, the question, the global setting `familiar.cards.watchAll`, the two commands and the
// live state. The file work is src/core/watch-all.js. Nothing is written to the CLI's settings without the user's click: on "Watch all sessions" (the
// popover button, whose own text is the consent), or, when the change comes from the command (any extension or task can run it), the setting or an
// earlier choice, in the question of this file.
// The setting mirrors that choice, so the button, the command and the Settings page stay one switch.
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const watch = require('../core/watch-all');
const programSafety = require('../core/program-safety');
const hookSettings = require('../core/hook-settings');
const hookProgram = require('../core/hook-program');
const notify = require('./notify');

const SETTING = 'cards.watchAll';
const WATCH = 'Watch All Sessions';
const REVIEW = 'Review';
const UNDO = 'Undo';
const SHOW_FILE = 'Show file';
/** The user is reading the change in an editor tab: the question waits this long. */
const READING_MS = 10 * 60 * 1000;
/** Writes of the settings file arrive in bursts: one look after they settle. */
const SETTLE_MS = 200;
const QUESTION = 'Watch all Claude Code sessions on this computer? What would be added to your user settings, and where, is open in the editor. Nothing is written until you choose Watch All Sessions.';
const WINDOWS_NOTE = 'Watching all sessions is not available on Windows yet.';
const NOT_READY = 'Familiar has no signing key yet, so nothing was changed. Try again in a moment.';
const REFUSAL = Object.freeze({
  parse: 'Your Claude Code user settings are not plain JSON (or their hooks have another shape), so nothing was changed.',
  link: 'Your Claude Code settings file is a link to a place outside its folder, so Familiar does not write it.',
  changed: 'Your Claude Code settings kept changing while Familiar was editing them, so nothing was written. Try again.',
  write: 'Familiar could not write your Claude Code settings, so nothing was changed.',
  link_program: 'Familiar could not link to the editor\'s program in its storage folder, so nothing was changed.',
});
/** Why the editor's own program may not be run for every session (program-safety.js). */
const UNSAFE = Object.freeze({
  appimage: 'This editor runs from an AppImage mount, whose path anyone could create later',
  temp: 'This editor runs from a temporary folder, where anyone could put another program',
  owner: 'The editor\'s program or a hook script of Familiar, or a folder above it, belongs to another user',
  writable: 'The editor\'s program or a hook script of Familiar, or a folder above it, can be changed by other users',
});
const REMOVE = 'Remove the Hook';
/** States in which the settings hold a Familiar hook. */
const INSTALLED = Object.freeze(['on', 'stale', 'disabled', 'unsafe']);

/** The text opened before the question: the explanation as comments, then what is added. */
const preview = ({ file, backupDir, hooks }) => `${explanation({ file, backupDir }).split('\n').map((line) => `// ${line}`).join('\n')}\n${JSON.stringify({ hooks }, null, 2)}\n`;

/** What the user reads before the change: what, where, and how it behaves. */
function explanation({ file, backupDir }) {
  return [
    'Familiar adds a hook to your user-level Claude Code settings. Permission requests of any session on this computer, in every project, can then be answered in the Familiar chat panel while the session is open there. With Remote-SSH, "this computer" is the remote one.',
    `File: ${file}`,
    'Added: one hook for PermissionRequest (it passes the request to Familiar and waits for your answer) and one each for SessionStart, PostToolUse, PostToolUseFailure, Stop, Interrupt and PermissionDenied (they only note that something happened). Your own settings and hooks stay. Project settings are not touched.',
    `A copy of the file is saved first, in ${backupDir}.`,
    'If no Familiar window shows a request within 2 seconds, the hook does nothing and the session asks as usual. It also does nothing after Familiar is uninstalled.',
    'Running sessions normally pick this up at once. If one still asks only in its terminal, restart it.',
    'Undo at any time with "Stop watching all sessions".',
  ].join('\n');
}

/** The real windows of the editor, behind a small interface so tests can answer without them. */
function editorUi(life) {
  return {
    focused: () => vscode.window.state.focused,
    show: async (content) => {
      const doc = await vscode.workspace.openTextDocument({ language: 'jsonc', content });
      await vscode.window.showTextDocument(doc, { preview: true });
    },
    ask: (question, buttons) => notify.choose(question, buttons, { severity: 'info', timeoutMs: READING_MS, life }),
    open: (file) => vscode.window.showTextDocument(vscode.Uri.file(file)),
    info: (text, ...buttons) => notify.info(text, ...buttons),
    error: (text) => notify.error(text),
  };
}

class WatchAll {
  /**
   * `cards` is the PanelCards (`ready`, `signer`, `sharedDir`, `binDir`, `setWatchAll`). `configDir` the CLI's config folder, `storageDir` Familiar's
   * own storage. `setting` is `{ get(), set(on) }` of the global setting. `ui`, `platform`, `execPath` and `risk` (program-safety.js) are seams for tests.
   */
  constructor({ cards, configDir, storageDir, setting, ui, platform = process.platform, execPath = process.execPath, risk = programSafety.programRisk }) {
    this.risk = risk;
    this.cards = cards;
    this.configDir = configDir;
    this.storageDir = storageDir;
    this.setting = setting;
    this.ui = ui;
    this.platform = platform;
    this.execPath = execPath;
    this.state = 'off';
    this.busy = false;
    this.asking = false;
  }

  get file() {
    return watch.settingsFile(this.configDir);
  }

  /** The hooks this editor would install now, or undefined (Windows, or no signing key yet). */
  async hooks() {
    await this.cards.ready;
    if (this.platform === 'win32' || !this.cards.signer) return undefined;
    await this.point();
    return watch.buildHooks({ spoolDir: this.cards.sharedDir, hookDir: this.cards.binDir, publicKey: this.cards.signer.publicKey, platform: this.platform, execPath: hookProgram.linkOf(this.cards.binDir) });
  }

  /** Bring the link the installed hook names up to this editor's program; a write in Familiar's own storage only. */
  point() {
    return hookProgram.point(this.cards.binDir, this.execPath, { risk: this.risk, platform: this.platform });
  }

  /** The first risk of what the hook would run: the editor's program, then Familiar's two scripts. */
  async riskOfRun() {
    const files = [await programSafety.resolved(this.execPath), ...[hookSettings.NODE_HOOK, hookSettings.SH_HOOK].map((name) => path.join(this.cards.binDir, name))];
    for (const file of files) {
      const found = await this.risk(file);
      if (found) return found;
    }
    return undefined;
  }

  /** Read how the settings stand and tell the panel. A hook that disappeared while we watched (removed by hand) turns the setting off with it. */
  async refresh() {
    const before = this.state;
    if (this.platform === 'win32') this.state = 'unsupported';
    else {
      const hooks = await this.hooks();
      const found = await watch.inspect({ configDir: this.configDir, hookDir: this.cards.binDir, hooks, risk: this.risk });
      // Without a key nothing can be compared; the panel already says that requests cannot be answered here.
      this.state = found === 'stale' && !hooks ? 'on' : found;
    }
    this.cards.setWatchAll(this.state);
    if (!this.busy && INSTALLED.includes(before) && this.state === 'off' && this.setting.get()) await this.setting.set(false);
    return this.state;
  }

  /** Run `task` alone: a second change, or the echo of our own setting change, is ignored meanwhile. */
  async exclusive(task) {
    if (this.busy) return 'busy';
    this.busy = true;
    try {
      return await task();
    } finally {
      this.busy = false;
    }
  }

  /**
   * The click on "Watch all sessions" (the popover button) is the consent: write the hook at once, then name the file changed and offer Undo.
   * Resolves `installed`, `unavailable` or `busy`; after `installed` only when the notification is closed or answered.
   */
  async turnOn() {
    const done = await this.exclusive(() => this.install());
    if (done !== 'installed') return done;
    const what = this.state === 'disabled'
      ? `Familiar added its hook to ${this.file}, but hooks are turned off there (disableAllHooks), so not every session is watched.`
      : `Familiar is watching all sessions on this computer. It added its hook to ${this.file}.`;
    const choice = await this.ui.info(what, UNDO, SHOW_FILE);
    if (choice === UNDO) await this.turnOff();
    else if (choice === SHOW_FILE) await this.ui.open(this.file);
    return done;
  }

  /**
   * A choice not made by a click in Familiar (the setting changed, or an earlier choice needs the hook again): show the change and ask, then as
   * `turnOn`. One question at a time, and it does not block a click meanwhile. Resolves also `declined`.
   */
  async askToTurnOn() {
    if (this.busy || this.asking) return 'busy';
    this.asking = true;
    try {
      const { hooks, refusal } = await this.plan();
      if (refusal) return await this.refuse(refusal);
      await this.ui.show(preview({ file: this.file, backupDir: watch.backupDirOf(this.storageDir), hooks }));
      if (await this.ui.ask(QUESTION, [WATCH, 'Cancel']) !== WATCH) return await this.abandon('declined');
    } finally {
      this.asking = false;
    }
    return this.turnOn();
  }

  /** What would be installed, `{ hooks }`, or why nothing may be, `{ refusal: { level, text } }`. */
  async plan() {
    const hooks = await this.hooks();
    if (!hooks) return { refusal: { level: 'info', text: this.platform === 'win32' ? WINDOWS_NOTE : NOT_READY } };
    const risk = await this.riskOfRun();
    if (risk) return { refusal: { level: 'error', text: `${UNSAFE[risk]}, so Familiar does not add a hook that runs it. Nothing was changed.` } };
    if (!await this.point()) return { refusal: { level: 'error', text: REFUSAL.link_program } };
    return { hooks };
  }

  /** Write the hook and the setting. Resolves `installed` or `unavailable`. */
  async install() {
    const { hooks, refusal } = await this.plan();
    if (refusal) return this.refuse(refusal);
    const done = await watch.install({ configDir: this.configDir, hookDir: this.cards.binDir, hooks, storageDir: this.storageDir, risk: this.risk });
    if (!done.ok) return this.refuse({ level: 'error', text: REFUSAL[done.reason] || REFUSAL.write });
    await this.setting.set(true);
    await this.refresh();
    return 'installed';
  }

  /** Say why nothing changed. The message is not waited for: an open error must not hold back the next click. */
  async refuse({ level, text }) {
    Promise.resolve(this.ui[level](text)).catch(() => undefined);
    return this.abandon('unavailable');
  }

  /** A turn-on that did not happen: the setting goes back off unless an earlier hook is still there. */
  async abandon(result) {
    await this.refresh();
    if (!INSTALLED.includes(this.state) && this.setting.get()) await this.setting.set(false);
    return result;
  }

  /** The user said stop (button, command, or the setting): the setting goes off and only Familiar's entries leave the file. */
  turnOff() {
    return this.exclusive(async () => {
      if (this.setting.get()) await this.setting.set(false);
      const done = await watch.uninstall({ configDir: this.configDir, hookDir: this.cards.binDir, storageDir: this.storageDir });
      await this.refresh();
      if (!done.ok) {
        await this.ui.error(REFUSAL[done.reason] || REFUSAL.write);
        return 'unavailable';
      }
      if (done.changed) await this.ui.info('Familiar removed its hook from your Claude Code settings.');
      return done.changed ? 'removed' : 'unchanged';
    });
  }

  /** The setting changed (Settings page, settings.json, another window). Only the focused window asks, so one question appears. */
  async onSettingChanged() {
    await this.refresh();
    if (!this.setting.get()) return INSTALLED.includes(this.state) ? this.turnOff() : 'unchanged';
    return this.state !== 'on' && this.ui.focused() ? this.askToTurnOn() : 'unchanged';
  }

  /** Once the signing key is known: look, and bring a choice made while Familiar was not running up to date. */
  async start() {
    await this.refresh();
    if (this.state === 'unsafe' && this.ui.focused()) {
      const choice = await this.ui.ask('Familiar\'s "watch all sessions" hook runs a program that another user could replace. Remove it?', [REMOVE, 'Later']);
      return choice === REMOVE ? this.turnOff() : 'unchanged';
    }
    const wanted = this.setting.get();
    // Turned off while we were not running: act only when this editor installed a hook (the removal takes every Familiar hook in the file).
    if (!wanted) return INSTALLED.includes(this.state) && await watch.installedHere(this.storageDir) ? this.turnOff() : 'unchanged';
    if (!this.ui.focused() || !this.cards.signer) return 'unchanged';
    if (this.state === 'off') return this.askToTurnOn();
    if (this.state !== 'stale') return 'unchanged';
    const answer = await this.ui.ask('Familiar\'s "watch all sessions" hook is out of date (Familiar or the editor changed), so those sessions are not watched. Review the change to renew it?', [REVIEW, 'Later']);
    return answer === REVIEW ? this.askToTurnOn() : 'unchanged';
  }

  /** Follow the settings file: an edit by the CLI, the user or another window changes what the panel says at once. Returns a disposable. */
  follow(life, watcher = fs.watch) {
    let timer;
    let handle;
    const look = () => {
      life.clearTimeout(timer);
      timer = life.setTimeout(() => { this.refresh().catch(() => undefined); }, SETTLE_MS);
    };
    try {
      handle = watcher(this.configDir, (event, name) => { if (!name || String(name) === 'settings.json') look(); });
      handle.on('error', () => handle.close());
    } catch {
      // The folder does not exist yet: the look on window focus covers it.
    }
    return { dispose: () => { life.clearTimeout(timer); if (handle) handle.close(); } };
  }
}

/** Wire it: the panel's two buttons, the two commands, the setting and the live state. */
function register({ context, cfg, panels, life, configDir }) {
  const setting = {
    get: () => cfg().inspect(SETTING).globalValue === true,
    set: (on) => cfg().update(SETTING, on ? true : undefined, vscode.ConfigurationTarget.Global),
  };
  const all = new WatchAll({ cards: panels.cards, configDir, storageDir: context.globalStorageUri.fsPath, setting, ui: editorUi(life) });
  const run = (task) => task().catch(() => undefined);
  panels.cards.onWatchAll = () => run(() => all.turnOn());
  panels.cards.onStopAll = () => run(() => all.turnOff());
  const onKeys = panels.cards.onKeys;
  let started = false;
  panels.cards.onKeys = () => {
    if (onKeys) onKeys();
    if (started) return;
    started = true;
    run(() => all.start());
  };
  run(() => all.refresh());
  context.subscriptions.push(all.follow(life), vscode.window.onDidChangeWindowState((state) => { if (state.focused) run(() => all.refresh()); }));
  // Any extension, task or launch input can run a command, so the command asks; only the panel's own button installs at once.
  const askWatchAll = () => run(() => all.askToTurnOn());
  return {
    all,
    commands: { 'familiar.watchAll': askWatchAll, 'familiar.stopWatchingAll': panels.cards.onStopAll },
    onConfigChanged: (e) => { if (e.affectsConfiguration(`familiar.${SETTING}`)) run(() => all.onSettingChanged()); },
  };
}

module.exports = { WatchAll, register, explanation, SETTING, WATCH, REVIEW, REMOVE, UNDO, SHOW_FILE };
