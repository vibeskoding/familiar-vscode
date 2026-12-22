'use strict';
// Small accessors of the editor state that several Familiar modules share.
const vscode = require('vscode');
const { host, text } = require('../core');
const { globalCwd, isTrusted, programFromSetting } = require('./cli');
const { ProgramCache } = require('../core/program-cache');

const CLAUDE_EXT = 'anthropic.claude-code';
const CHAT_VIEW_TYPE = 'claudeVSCodePanel';
const STATUS_MS = 4000;
const FOCUS_GROUP = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'];
/** A listing younger than this is reused instead of taking a fresh process snapshot (it costs a PowerShell run on Windows). */
const RECENT_LIST_MS = 1000;

const cfg = () => vscode.workspace.getConfiguration('familiar');

/** familiar.claudePath from the user's own settings only: a workspace's settings.json never picks the program we run. */
const configuredClaude = () => {
  const found = cfg().inspect('claudePath');
  return found ? found.globalValue : undefined;
};

/**
 * The claude program is found once and kept (audit B3): no call scans PATH or touches the disk, so a dead share on PATH cannot stall the
 * extension host. `warmClaudePath()` starts the lookup; `forgetClaudePath()` renews it after the setting changed.
 */
const claudeProgram = new ProgramCache('claude');
const warmClaudePath = () => claudeProgram.warm();
const forgetClaudePath = () => claudeProgram.invalidate();

/** The claude program: an absolute path from the setting (checked once, in the background), else the remembered default lookup; throws ENOENT for a setting that is not an absolute existing file. */
const claudePath = () => {
  const configured = programFromSetting(configuredClaude(), 'familiar.claudePath', { exists: (file) => claudeProgram.exists(file) });
  return configured || claudeProgram.get();
};

const folders = () => (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath);
const hasClaudeExtension = () => Boolean(vscode.extensions.getExtension(CLAUDE_EXT));
const isChatTab = (t) => t.input instanceof vscode.TabInputWebview && t.input.viewType.endsWith(CHAT_VIEW_TYPE);
const chatTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter(isChatTab);

/** Status-bar text; anything from the CLI or a session is cleaned (one line, no control characters, capped) first. */
const status = (message) => vscode.window.setStatusBarMessage(`Familiar: ${text.cleanDisplay(message)}`, STATUS_MS);

/** Cwd of a CLI call about session `s`: its folder in a trusted workspace, else the home folder (never a workspace). */
const cwdFor = (s) => (isTrusted() ? s.cwd : globalCwd());

/** Focus an existing editor tab: its group, then its position. */
async function focusTab(tab) {
  const group = vscode.window.tabGroups.all.find((g) => g.tabs.includes(tab));
  if (!group) return;
  const name = FOCUS_GROUP[group.viewColumn - 1];
  if (name) await vscode.commands.executeCommand(`workbench.action.focus${name}EditorGroup`);
  await vscode.commands.executeCommand('workbench.action.openEditorAtIndex', group.tabs.indexOf(tab));
}

module.exports = {
  RECENT_LIST_MS, cfg, claudePath, warmClaudePath, forgetClaudePath, configuredClaude, folders, hasClaudeExtension, isChatTab, chatTabs, status, cwdFor, focusTab,
};
