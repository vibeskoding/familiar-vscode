'use strict';
// The two feature switches (owner decision 2026-12-22): Attach to Terminal and the hand-off to the chat panel of the Claude
// Code extension are off by default. Each is read from the settings on every use, never cached, so a change applies at once.
// The menus hide the commands with `when` clauses on `config.familiar...`; this module is the code-side half: the one place
// that says whether a feature is on and what is told when something still asks for one that is off.
const notify = require('./notify');
const { cfg } = require('./editor');

const ATTACH = 'attachInTerminal';
const CLAUDE_PANEL = 'claudePanel';
const SETTING = { [ATTACH]: 'familiar.attachInTerminal.enabled', [CLAUDE_PANEL]: 'familiar.claudePanel.enabled' };
const WHAT = { [ATTACH]: 'Attach to Terminal', [CLAUDE_PANEL]: 'The hand-off to the Claude Code panel' };

/** True only when the setting is the boolean `true`: any other value (unset, a string, null) counts as off. */
const isOn = (which) => cfg().get(`${which}.enabled`) === true;

/** The note that says why a request was refused and where to turn the feature on. */
const refusal = (which) => `${WHAT[which]} is off. Turn on the setting ${SETTING[which]} to use it.`;

/** True (after saying so, once) when `which` is off: the caller does nothing more. O(1). */
function refuseIfOff(which) {
  if (isOn(which)) return false;
  notify.info(refusal(which));
  return true;
}

module.exports = { ATTACH, CLAUDE_PANEL, SETTING, isOn, isAttachOn: () => isOn(ATTACH), isClaudePanelOn: () => isOn(CLAUDE_PANEL), refusal, refuseIfOff };
