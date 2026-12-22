'use strict';
// Approval cards for Claude Code CLI sessions started in an editor terminal (plan E5b B6a, spike hook-in-extension, owner decisions O-4a to O-4d,
// 2026-12-22). The one thing this does is put `CLAUDE_CODE_PLUGIN_DIRS` into the environment of terminals the editor opens, through the
// extension's environment variable collection, pointing at a plugin folder in Familiar's own storage (src/core/approval-plugin.js). It writes
// no file the user maintains and no setting. It is off unless the user turned the setting `familiar.cards.terminalSessions` on; the stop
// command turns it off again and removes the folder.
//
// What a change reaches: only terminals opened after it (the editor marks older terminals with its own "restart to apply" notice). The
// collection is not persistent, so the variable lives only while this extension is active: disabling or uninstalling the extension ends it for
// every terminal opened afterwards, and a terminal that was already open keeps the value until it is restarted. A leftover value after an
// uninstall points at a folder whose hook program is gone: the CLI reports a non-blocking hook error and its own dialog stays.
const approvalPlugin = require('../core/approval-plugin');
const pluginEnv = require('../core/plugin-env');

/** The one-time notice that the setting is on (owner order 2026-12-22: on by default in the development line, an information notice instead of a question). */
const INFO_TEXT = 'Familiar now watches approval requests of Claude Code sessions started in Visual Studio Code terminals. Turn off in settings.';
const RESTART_TEXT = 'Terminals that are already open keep their old environment: open a new terminal (or restart the open ones) for this to take effect.';
const COLLECTION_DESCRIPTION = 'Familiar: lets approval requests of Claude Code sessions started in this terminal be answered in the Familiar panel.';

const STATES = Object.freeze({
  off: 'off',
  on: 'on',
  oldCli: 'oldCli',
  unsupportedPlatform: 'unsupportedPlatform',
  waiting: 'waiting',
  failed: 'failed',
});

class TerminalEnv {
  /**
   * `collection` is the extension's `environmentVariableCollection`. `storageDir` is the extension's global storage folder. `enabled()` is the
   * setting. `inputs()` resolves `{ spoolDir, hookDir, publicKey }` once the cards know their signing key (else undefined). `cliVersion()` is the
   * installed CLI version when known. `beforeApply()` is awaited right before the variable is first put in place (the one-time notice is shown there, so no terminal carries the variable before the user was told). `platform` and `execPath` are for tests.
   */
  constructor({ collection, storageDir, enabled, inputs, cliVersion = () => undefined, beforeApply = async () => {}, platform = process.platform, execPath = process.execPath }) {
    this.collection = collection;
    this.storageDir = storageDir;
    this.enabled = enabled;
    this.inputs = inputs;
    this.cliVersion = cliVersion;
    this.beforeApply = beforeApply;
    this.platform = platform;
    this.execPath = execPath;
    this.state = STATES.off;
    this.digest = undefined;
    this.chain = Promise.resolve();
  }

  get pluginDir() {
    return approvalPlugin.pluginDirOf(this.storageDir);
  }

  /** Bring the environment in line with the setting, the platform, the CLI version and the keys. Serialised; never rejects; resolves the state. */
  apply() {
    this.chain = this.chain.then(() => this.run(), () => this.run());
    return this.chain;
  }

  /** Clear the variable and remove the plugin folder now, whatever the setting says (the stop command turns the setting off itself). */
  stop() {
    this.chain = this.chain.then(() => this.withdraw(STATES.off), () => this.withdraw(STATES.off));
    return this.chain;
  }

  async run() {
    if (!this.storageDir || !this.collection) return this.withdraw(STATES.off);
    if (this.enabled() !== true) return this.withdraw(STATES.off);
    if (this.platform === 'win32') return this.withdraw(STATES.unsupportedPlatform);
    if (pluginEnv.cliSupport(this.cliVersion()) === 'unsupported') return this.withdraw(STATES.oldCli);
    let given;
    try {
      given = await this.inputs();
    } catch {
      given = undefined;
    }
    if (!given) {
      this.state = STATES.waiting;
      return this.state;
    }
    try {
      const files = approvalPlugin.renderFiles({ ...given, platform: this.platform, execPath: this.execPath });
      this.digest = await approvalPlugin.write(this.storageDir, this.pluginDir, files);
      await Promise.resolve(this.beforeApply()).catch(() => undefined);
      this.collection.clear();
      this.collection.persistent = false;
      this.collection.description = COLLECTION_DESCRIPTION;
      this.collection.prepend(pluginEnv.VARIABLE, pluginEnv.pluginValue(this.pluginDir, this.platform), { applyAtProcessCreation: true, applyAtShellIntegration: true });
      this.state = STATES.on;
    } catch {
      return this.withdraw(STATES.failed);
    }
    return this.state;
  }

  async withdraw(state) {
    if (this.collection) this.collection.clear();
    this.digest = undefined;
    if (this.storageDir) await approvalPlugin.remove(this.pluginDir);
    this.state = state;
    return this.state;
  }
}

module.exports = { TerminalEnv, STATES, INFO_TEXT, RESTART_TEXT, COLLECTION_DESCRIPTION };
