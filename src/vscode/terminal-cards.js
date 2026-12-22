'use strict';
// The editor side of the terminal approval cards: the setting, the stop command, the first-run question, the notes after a change. The work
// itself is in terminal-env.js (no `vscode` import there). The setting is off by default in a release; the approvals popover offers to turn it on
// (with the consent question). A profile that has it on without having been told gets a one-time information notice; the stop command turns it off.
const vscode = require('vscode');
const notify = require('./notify');
const { TerminalEnv, STATES, INFO_TEXT, RESTART_TEXT } = require('./terminal-env');
const pluginEnv = require('../core/plugin-env');

const SETTING = 'cards.terminalSessions';
const TURN_ON = 'Turn On';
const NOT_NOW = 'Not Now';
/** The text a user reads before the setting is turned on again from the popover (owner decision O-4d, 2026-12-22). */
const CONSENT_TEXT = 'Familiar will add one environment variable to the terminals it opens so that approval requests from Claude Code sessions started there can be answered in the Familiar panel. You can turn it off at any time.';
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
    beforeApply: () => inform(),
  });
  let announced = env.state;
  /** True from the moment the user turned the setting on until the variable is in place: only then is the restart note due. */
  let turnedOn = false;

  let telling = false;
  /** Once per profile, right before the variable is first put in place (TerminalEnv `beforeApply`: activation, or the moment the key arrives), so no terminal carries it before the user was told: one information notice, nothing to answer. */
  const inform = async () => {
    if (telling || context.globalState.get(ASKED_KEY) === true) return;
    telling = true;
    if (turnedOn) {
      // The user turned it on themselves a moment ago: they know. Remember it, say nothing.
      await context.globalState.update(ASKED_KEY, true).finally(() => { telling = false; });
      return;
    }
    try {
      await context.globalState.update(ASKED_KEY, true);
      notify.info(INFO_TEXT);
    } finally {
      telling = false;
    }
  };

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
    panels.cards.syncAllApprovals();
    return state;
  };
  panels.cards.onKeys = () => { apply().catch(() => undefined); };

  panels.cards.terminals = { enabled: () => cfg().get(SETTING) === true, state: () => env.state };

  let asking = false;
  /**
   * The popover's "Turn on for terminals", for a user who turned the setting off: the consent question (the text of O-4d) with Turn On and Not Now. Turn On sets the
   * machine setting; Not Now, or closing the question, changes nothing. One question at a time; nothing to ask while the setting is on.
   */
  panels.cards.onTurnOn = async () => {
    if (asking || cfg().get(SETTING) === true) return;
    asking = true;
    try {
      const choice = await notify.choose(CONSENT_TEXT, [TURN_ON, NOT_NOW], { severity: 'info', life });
      if (choice === TURN_ON) await cfg().update(SETTING, true, vscode.ConfigurationTarget.Global);
    } finally {
      asking = false;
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
    else if (e.affectsConfiguration('familiar.cards.keyAnswers')) panels.cards.syncAllApprovals();
  };
  return { env, commands, apply, onConfigChanged };
}

module.exports = { register, SETTING, ASKED_KEY, OLD_CLI_NOTE, WINDOWS_NOTE, STOPPED };
