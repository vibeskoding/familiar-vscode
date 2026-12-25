'use strict';
// A session with no running job (finished, stopped, or not listed at all): whether Send can continue it in the background under its own id,
// and if not, why, with the one action that fixes it. Reads only; the hand-over itself is `ClaudeHold.continueHere`.
const path = require('path');
const vscode = require('vscode');
const { host, model, sources } = require('../core');
const { locateTranscript } = require('../core/panel-follow');
const { resumeBlock } = require('../core/session-state');
const { isTrusted } = require('./cli');
const agentView = require('./agent-view');

const TAIL_BYTES = 65536;
/** A folder that does not answer a `stat` in this time (a dead share) is treated as gone. */
const FOLDER_CHECK_MS = 500;

/** What the button of each reason runs. `noFolder` is given the session. */
const FIX = Object.freeze({
  noConversation: ['familiar.newSession'],
  noFolder: ['familiar.moveToFolder'],
  cli: ['workbench.action.openSettings', 'familiar.claudePath'],
  untrusted: ['workbench.trust.manage'],
  // Agent view off: Open in Terminal continues the conversation as an interactive session (extension.js `continueInTerminal`).
  agentView: ['familiar.attach'],
  agentViewKept: ['familiar.attach'],
});

/**
 * The folder the CLI can resume `sessionId` in: `cwd` when the conversation is kept under it, else the folder its records name for the
 * project folder that does keep it. `{ conversation, cwd }`. One stat, at most one folder listing and one bounded tail read.
 */
async function conversationOf(sessionId, cwd, configDir) {
  if (await sources.hasConversation(sessionId, cwd, configDir)) return { conversation: true, cwd };
  const file = await locateTranscript(sessionId, { configDir, hint: cwd });
  if (!file) return { conversation: false };
  const tail = await host.readTail(file, TAIL_BYTES).catch(() => '');
  const kept = model.cwdForProjectDir(path.basename(path.dirname(file)), model.extractCwds(tail), process.platform === 'win32');
  return { conversation: Boolean(model.lastTurn(tail)), cwd: kept || cwd };
}

/**
 * `{ cwd, blocked }` for a session nobody runs or holds: `blocked` is null when Send may continue it in `cwd`. Only the window's trust is
 * checked here: the folder's own trust is the CLI's, whose `--bg` refuses a folder it does not trust (`Workspace not trusted`, shown to the
 * user; code.claude.com/docs/en/permissions, checked on CLI 2.1.348 and 2.1.357).
 */
async function resumePlan({ sessionId, cwd, configDir, listed }) {
  // Agent view off in this folder: nothing can continue in the background, whatever an older listing said.
  if (await agentView.isOffAt(cwd)) return { cwd, blocked: agentView.isKeptOff() ? 'agentViewKept' : 'agentView' };
  if (!listed) return { cwd, blocked: 'cli' };
  const found = await conversationOf(sessionId, cwd, configDir);
  const folder = found.conversation && Boolean(found.cwd) && await host.isDirectoryWithin(found.cwd, FOLDER_CHECK_MS);
  return { cwd: found.cwd, blocked: resumeBlock({ listed, conversation: found.conversation, folder, trusted: isTrusted() }) };
}

/** The one action of reason `blocked`; `session` is the row or `{ sessionId, cwd }` of the tab. */
function fix(blocked, session) {
  const [command, argument] = FIX[blocked] || [];
  if (!command) return undefined;
  const withSession = blocked === 'noFolder' || blocked === 'agentView' || blocked === 'agentViewKept';
  return vscode.commands.executeCommand(command, ...(withSession ? [{ session }] : argument ? [argument] : []));
}

module.exports = { resumePlan, fix };
