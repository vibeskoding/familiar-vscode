'use strict';
// Watches the files that decide the login (core/login-state.js): the times of `.credentials.json` and `settings.json`, with the editor's file watchers.
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { CREDENTIALS_FILE } = require('../core/login-source');

const NOOP = () => undefined;

/** Where a linked `file` leads, else undefined (also when it leads nowhere). */
function linkTarget(file) {
  try {
    const target = fs.realpathSync(file);
    return target === file ? undefined : target;
  } catch {
    return undefined;
  }
}

/**
 * Start watching for `login` (a LoginState) in `configDir`; returns the disposables. The first look is off the activation path. On macOS a `/login`
 * changes no file (the Keychain holds it), so the window's focus asks too.
 */
function watchLogin(login, configDir, { platform = process.platform } = {}) {
  const look = () => login.check().catch(NOOP);
  const watch = (folder, pattern) => {
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(folder), pattern));
    return [watcher, watcher.onDidCreate(look), watcher.onDidChange(look), watcher.onDidDelete(look)];
  };
  const folder = path.resolve(configDir);
  // A linked settings.json (dotfiles) is written where it lies, and no event comes from the folder that holds the link.
  const target = linkTarget(path.join(folder, 'settings.json'));
  setImmediate(look);
  const focus = platform === 'darwin' ? [vscode.window.onDidChangeWindowState(({ focused }) => { if (focused) login.focused(); })] : [];
  return [...watch(folder, `{settings.json,${CREDENTIALS_FILE}}`), ...(target ? watch(path.dirname(target), path.basename(target)) : []), ...focus];
}

module.exports = { watchLogin };
