'use strict';
// The consent step for the approval hook in the owner's user settings (E5b B6, owner decision O-4). OFF by default: nothing here runs on its
// own except a read-only check at start-up, and only for an owner who already consented. Installing is a command the owner runs; it shows
// the exact change (a dry run, in a text tab), asks once, takes a backup of the settings file, and only then writes. Removing is one command
// that takes out only Familiar's entries. The file edit itself is src/core/hook-install.js; this class asks, shows, and tells the panel.
// Not available on Windows (src/core/hook-settings.js says why).
const path = require('path');
const installer = require('../core/hook-install');
const hookSettings = require('../core/hook-settings');
const notify = require('./notify');

const MEMENTO_KEY = 'familiar.approvalHook';
const INSTALL = 'Install';
const REMOVE = 'Remove';
const REVIEW = 'Review';

const REFUSAL = Object.freeze({
  invalid: 'Your Claude Code settings file could not be read as JSON, so nothing was changed.',
  changed: 'Your Claude Code settings changed while Familiar was editing them, so nothing was written. Run the command again.',
});

/** The text of the dry run: what will happen, the exact change, where the backup goes and how to undo it. */
function previewText({ file, backupDir, change, removing }) {
  const lines = removing
    ? ['Familiar will remove its approval hook from your Claude Code settings.', '', `File: ${file}`]
    : [
      'Familiar will add an approval hook to your Claude Code user settings, so that permission requests of every Claude Code session on this',
      'computer (started in a terminal, by another editor panel, or by Familiar) can be answered in the Familiar chat.', '',
      `File: ${file}`,
      'What the hook does: when Claude Code asks for a permission, it hands the request to Familiar and waits; when you answer in the chat it',
      'returns your answer. If Familiar is not running, nothing changes: the terminal asks as it always does. The hook never sets a permission',
      'mode and never answers by itself; an answer counts only when it is signed by this editor.',
    ];
  lines.push(`Backup of the file before the change: ${backupDir}`, `Undo: run "Familiar: Remove the Approval Hook" (only Familiar's entries are removed).`, '', 'The change:', '');
  lines.push(change.diff || '(no change)');
  return lines.join('\n');
}

/** The real windows of the editor, behind a small interface so tests can answer without them. */
function editorUi() {
  const vscode = require('vscode');
  return {
    showText: async (content) => {
      const doc = await vscode.workspace.openTextDocument({ language: 'diff', content });
      await vscode.window.showTextDocument(doc, { preview: true });
    },
    ask: (question, buttons) => notify.choose(question, buttons, { severity: 'info', timeoutMs: 10 * 60 * 1000 }),
    info: (text) => notify.info(text),
    error: (text) => notify.error(text),
  };
}

class HookConsent {
  /**
   * `cards` is the PanelCards (its `sharedDir`, `binDir`, `signer`, `ready`, `setUserHook`); `configDir` the folder of the user settings (a path
   * or a function); `storageDir` the extension's own storage (backups go under it); `memento` the extension's global state; `ui` the windows.
   */
  constructor({ cards, configDir, storageDir, memento, ui = editorUi(), platform = process.platform, now = Date.now }) {
    this.cards = cards;
    this.configDir = configDir;
    this.storageDir = storageDir;
    this.memento = memento;
    this.ui = ui;
    this.platform = platform;
    this.now = now;
  }

  get file() {
    return path.join(typeof this.configDir === 'function' ? this.configDir() : this.configDir, 'settings.json');
  }

  get backupDir() {
    return path.join(this.storageDir, 'hook', 'backups');
  }

  /** The hooks this version of Familiar would install, or undefined when it cannot (no storage, no key yet, Windows). */
  async wanted() {
    if (!this.storageDir || this.platform === 'win32') return undefined;
    await this.cards.ready;
    if (!this.cards.signer) return undefined;
    return hookSettings.buildHooks({ spoolDir: this.cards.sharedDir, hookDir: this.cards.binDir, publicKey: this.cards.signer.publicKey, platform: this.platform });
  }

  consented() {
    const stored = this.memento.get(MEMENTO_KEY);
    return Boolean(stored && stored.consented === true);
  }

  async remember(consented) {
    await this.memento.update(MEMENTO_KEY, consented ? { consented: true, at: new Date(this.now()).toISOString() } : undefined);
  }

  /** The command "Allow approvals for every session": dry run, one question, backup, write. Resolves `'installed'`, `'unchanged'`, `'declined'` or `'unavailable'`. */
  async install() {
    const hooks = await this.wanted();
    if (!hooks) {
      await this.ui.info(this.platform === 'win32' ? 'The approval hook for every session is not available on Windows. Sessions started from Familiar keep asking in the chat through the other route.' : 'Familiar is not ready yet. Try again in a moment.');
      return 'unavailable';
    }
    let change;
    try {
      change = await installer.plan({ file: this.file, hooks });
    } catch (e) {
      await this.ui.error(REFUSAL[e && e.code] || 'Familiar could not read your Claude Code settings, so nothing was changed.');
      return 'unavailable';
    }
    if (!change.changed) {
      await this.remember(true);
      this.cards.setUserHook(true);
      await this.ui.info('The approval hook is already installed for every session.');
      return 'unchanged';
    }
    await this.ui.showText(previewText({ file: change.file, backupDir: this.backupDir, change }));
    const answer = await this.ui.ask('Allow Familiar to answer permission requests of every Claude Code session in its chat? The exact change is open in the editor; nothing is written until you choose Install.', [INSTALL, 'Cancel']);
    if (answer !== INSTALL) return 'declined';
    try {
      const done = await installer.install({ file: this.file, hooks, backupDir: this.backupDir, now: this.now });
      await this.remember(true);
      this.cards.setUserHook(true);
      await this.ui.info(done.backup ? `The approval hook is installed. Your settings file was saved first: ${done.backup}` : 'The approval hook is installed.');
      return 'installed';
    } catch (e) {
      await this.ui.error(REFUSAL[e && e.code] || 'Familiar could not write your Claude Code settings, so nothing was changed.');
      return 'unavailable';
    }
  }

  /** The command "Remove the approval hook": only Familiar's entries go. Resolves `'removed'`, `'unchanged'`, `'declined'` or `'unavailable'`. */
  async uninstall() {
    let change;
    try {
      change = await installer.plan({ file: this.file, hooks: undefined });
    } catch (e) {
      await this.ui.error(REFUSAL[e && e.code] || 'Familiar could not read your Claude Code settings, so nothing was changed.');
      return 'unavailable';
    }
    if (!change.removed.length) {
      await this.remember(false);
      this.cards.setUserHook(false);
      await this.ui.info('No Familiar approval hook is installed.');
      return 'unchanged';
    }
    await this.ui.showText(previewText({ file: change.file, backupDir: this.backupDir, change, removing: true }));
    const answer = await this.ui.ask('Remove the Familiar approval hook from your Claude Code settings? Sessions then ask in the terminal again unless Familiar started them.', [REMOVE, 'Cancel']);
    if (answer !== REMOVE) return 'declined';
    try {
      await installer.uninstall({ file: this.file, backupDir: this.backupDir, now: this.now });
    } catch (e) {
      await this.ui.error(REFUSAL[e && e.code] || 'Familiar could not write your Claude Code settings, so nothing was changed.');
      return 'unavailable';
    }
    await this.remember(false);
    this.cards.setUserHook(false);
    await this.ui.info('The approval hook is removed from your Claude Code settings.');
    return 'removed';
  }

  /**
   * At start-up, only for an owner who consented: read the settings (never write) and tell the panel whether the hook is in place. An entry that
   * is gone is forgotten; one that is out of date (another editor version, key or folder) is not trusted, and the owner is offered a review.
   * Resolves the drift state, or `'off'` for an owner who never consented.
   */
  async check() {
    if (!this.consented()) return 'off';
    const hooks = await this.wanted();
    if (!hooks) return 'off';
    const found = await installer.drift({ file: this.file, hooks });
    if (found.state === 'current') this.cards.setUserHook(true);
    else {
      this.cards.setUserHook(false);
      if (found.state === 'absent') await this.remember(false);
      if (found.state === 'stale' && (await this.ui.ask('Familiar\'s approval hook in your Claude Code settings is out of date (the editor was updated). Review the change to refresh it?', [REVIEW, 'Later'])) === REVIEW) await this.install();
    }
    return found.state;
  }
}

module.exports = { HookConsent, previewText, MEMENTO_KEY, INSTALL, REMOVE, REVIEW };
