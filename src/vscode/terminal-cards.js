'use strict';
// The editor side of the terminal approval cards: the setting, the stop command, the first-run question, the notes after a change. The work
// itself is in terminal-env.js (no `vscode` import there). The setting is on by default (owner order 2026-12-22), so the first-run question became a
// one-time information notice; the stop command turns it off.
const vscode = require('vscode');
const notify = require('./notify');
const { TerminalEnv, STATES, INFO_TEXT, RESTART_TEXT } = require('./terminal-env');
const pluginEnv = require('../core/plugin-env');

const SETTING = 'cards.terminalSessions';
/** A new key: the old `familiar.terminalCards.asked` also marks a profile that answered "Not Now" to the earlier question, which has no stored false, so the new default turns it on and that profile must be told. */
const ASKED_KEY = 'familiar.terminalCards.informed';
const OLD_CLI_NOTE = `Approval cards for terminal sessions need Claude Code CLI ${pluginEnv.MIN_CLI_VERSION} or later. Familiar does not add anything to your terminals.`;
const WINDOWS_NOTE = 'Approval cards for terminal sessions are not available on Windows yet. Familiar does not add anything to your terminals.';
const STOPPED = `Approval cards in terminals are off and Familiar removed its environment variable. ${RESTART_TEXT}`;

/**
 * Wire the terminal environment. `cfg()` is the `familiar` configuration, `panels.cards` the cards of the chat panel, `cliVersion()` the installed
 * CLI version when known. Returns `{ env, commands, apply, onConfigChanged }`: `apply()` re-reads the setting and announces a change.
 */
function register({ context, cfg, panels, cliVersion, life }) {
  const env = new TerminalEnv({
    collection: context.environmentVariableCollection,
    storageDir: context.globalStorageUri.fsPath,
    enabled: () => cfg().get(SETTING) === true,
    inputs: () => panels.cards.terminalInputs(),
    cliVersion,
  });
  let announced = env.state;
  /** True from the moment the user turned the setting on until the variable is in place: only then is the restart note due. */
  let turnedOn = false;

  const apply = async (byUser = false) => {
    if (byUser && cfg().get(SETTING) === true) turnedOn = true;
    const state = await env.apply();
    if (state !== announced) {
      announced = state;
      if (state === STATES.on && turnedOn) notify.info(RESTART_TEXT);
      else if (state === STATES.oldCli) notify.info(OLD_CLI_NOTE);
      else if (state === STATES.unsupportedPlatform) notify.info(WINDOWS_NOTE);
    }
    if (state !== STATES.waiting) turnedOn = false;
    return state;
  };
  panels.cards.onKeys = () => { apply().catch(() => undefined); };

  let telling = false;
  /** Once per profile, when the first Familiar panel tab opens with the setting on: say so in one information notice (no question, nothing to answer). */
  panels.cards.onTab = async () => {
    if (telling || cfg().get(SETTING) !== true || context.globalState.get(ASKED_KEY) === true) return;
    telling = true;
    try {
      await context.globalState.update(ASKED_KEY, true);
      notify.info(INFO_TEXT);
    } finally {
      telling = false;
    }
  };

  const commands = {
    'familiar.stopTerminalCards': async () => {
      await cfg().update(SETTING, false, vscode.ConfigurationTarget.Global);
      await env.stop();
      announced = env.state;
      notify.info(STOPPED);
    },
  };
  const onConfigChanged = (e) => {
    if (e.affectsConfiguration(`familiar.${SETTING}`)) apply(true).catch(() => undefined);
  };
  return { env, commands, apply, onConfigChanged };
}

module.exports = { register, SETTING, ASKED_KEY, OLD_CLI_NOTE, WINDOWS_NOTE, STOPPED };
