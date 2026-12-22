'use strict';
// The editor side of the terminal approval cards: the setting, the stop command, the first-run question, the notes after a change. The work
// itself is in terminal-env.js (no `vscode` import there).
const vscode = require('vscode');
const notify = require('./notify');
const { TerminalEnv, STATES, CONSENT_TEXT, RESTART_TEXT } = require('./terminal-env');
const pluginEnv = require('../core/plugin-env');

const SETTING = 'cards.terminalSessions';
const ASKED_KEY = 'familiar.terminalCards.asked';
const TURN_ON = 'Turn On';
const NOT_NOW = 'Not Now';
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
    panels.cards.syncAllApprovals();
    return state;
  };
  panels.cards.onKeys = () => { apply().catch(() => undefined); };

  panels.cards.terminals = { enabled: () => cfg().get(SETTING) === true, state: () => env.state };

  let asking = false;
  /** The consent question: the text of O-4d and two buttons. Turn On sets the machine setting; Not Now, or closing it, changes nothing. */
  const consent = async () => {
    const choice = await notify.choose(CONSENT_TEXT, [TURN_ON, NOT_NOW], { severity: 'info', life });
    if (choice === TURN_ON) await cfg().update(SETTING, true, vscode.ConfigurationTarget.Global);
  };
  /** Once per profile, when the first Familiar panel tab opens with the setting off: explain, and offer to turn it on. Closing the question is "Not Now". */
  panels.cards.onTab = async () => {
    if (asking || cfg().get(SETTING) === true || context.globalState.get(ASKED_KEY) === true) return;
    asking = true;
    try {
      await context.globalState.update(ASKED_KEY, true);
      await consent();
    } finally {
      asking = false;
    }
  };
  /** The popover's "Turn on for terminals": the same question, whenever the user asks for it, even after the first-run one was answered. One at a time. */
  panels.cards.onTurnOn = async () => {
    if (asking || cfg().get(SETTING) === true) return;
    asking = true;
    try {
      await consent();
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
