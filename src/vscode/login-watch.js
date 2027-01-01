'use strict';
// Watches the files that decide the login (core/login-state.js): the times of `.credentials.json` and `settings.json`, with the editor's file watchers.
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { CREDENTIALS_FILE } = require('../core/login-source');

const NOOP = () => undefined;

/** Where a linked `file` leads, else undefined (also when it leads nowhere). Never on the host's own thread: a link to a dead share answers after minutes. */
const linkTarget = (file) => fs.promises.realpath(file).then((target) => (target === file ? undefined : target), NOOP);

/** Disposables that come later: `add` closes them at once when the holder was disposed meanwhile. */
function laterDisposables() {
  const held = [];
  let disposed = false;
  const close = (items) => items.forEach((item) => item.dispose());
  return {
    add(items) {
      if (disposed) close(items);
      else held.push(...items);
    },
    dispose() {
      disposed = true;
      close(held.splice(0));
    },
  };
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
  const linked = laterDisposables();
  linkTarget(path.join(folder, 'settings.json')).then((target) => { if (target) linked.add(watch(path.dirname(target), path.basename(target))); }).catch(NOOP);
  setImmediate(look);
  const focus = platform === 'darwin' ? [vscode.window.onDidChangeWindowState(({ focused }) => { if (focused) login.focused(); })] : [];
  return [...watch(folder, `{settings.json,${CREDENTIALS_FILE}}`), linked, ...focus];
}

module.exports = { watchLogin };
