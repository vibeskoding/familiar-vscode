'use strict';
// Watches the files that decide the login (core/login-state.js): the times of `.credentials.json` and `settings.json`, with the editor's file watchers.
const path = require('path');
const vscode = require('vscode');
const { CREDENTIALS_FILE } = require('../core/login-source');

const NOOP = () => undefined;

/**
 * Start watching for `login` (a LoginState) in `configDir`; returns the disposables. The first look is off the activation path. On macOS a `/login`
 * changes no file (the Keychain holds it), so the window's focus asks too.
 */
function watchLogin(login, configDir, { platform = process.platform } = {}) {
  const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(path.resolve(configDir)), `{settings.json,${CREDENTIALS_FILE}}`));
  const look = () => login.check().catch(NOOP);
  setImmediate(look);
  const focus = platform === 'darwin' ? [vscode.window.onDidChangeWindowState(({ focused }) => { if (focused) login.focused(); })] : [];
  return [watcher, watcher.onDidCreate(look), watcher.onDidChange(look), watcher.onDidDelete(look), ...focus];
}

module.exports = { watchLogin };
