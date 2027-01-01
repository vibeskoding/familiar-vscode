'use strict';
// Open Terminal: an ordinary terminal of the user's default profile, in the folder a session works in now. Nothing is typed into it and the
// session is not touched. The folder can come from a transcript, so it is looked at only through `realpathNoShare`.
// Complexity: O(components of the folder) file system calls, plus one read of the end of the transcript for a sidebar row.
const os = require('os');
const vscode = require('vscode');
const { currentFolder, folderOf } = require('../core/current-folder');
const host = require('../core/host');
const ids = require('../core/ids');
const panelCopy = require('../core/panel-copy');
const panelFollow = require('../core/panel-follow');
const { realpathNoShare } = require('../core/safe-path');
const text = require('../core/text');
const { requireTrust } = require('./cli');
const notify = require('./notify');
const { showWithKeyboard, refuseVariableFolder } = require('./terminals');

/** `found`, `gone`, `share` (a network place that neither `folders` nor the home folder holds) or `unreachable`. */
async function lookAt(folder, folders) {
  try {
    const real = await realpathNoShare(folder, [...folders, os.homedir()]);
    if (real === undefined) return 'share';
    return await host.isDirectory(real) ? 'found' : 'gone';
  } catch (e) {
    return e.code === 'ENOENT' || e.code === 'ENOTDIR' ? 'gone' : 'unreachable';
  }
}

/**
 * Where the session of a sidebar row works now: what the header of its tab shows; without a tab, by the header's rule: the folder its
 * transcript last named, unless that one is gone (a removed worktree), else the row's own.
 */
async function rowFolder(row, { panels, configDir, folders }) {
  const tab = row.sessionId && panels.tabOf(row.sessionId, row.kind === 'background' ? row.id : undefined);
  if (tab) return folderOf(tab);
  if (!ids.isSessionId(row.sessionId)) return row.cwd;
  const file = await panelFollow.locateTranscript(row.sessionId, { configDir, hint: row.cwd }).catch(() => undefined);
  const newest = file && await currentFolder(file);
  return newest && await lookAt(newest.cwd, folders) !== 'gone' ? newest.cwd : row.cwd;
}

/** A new terminal in the folder `find()` resolves, or one notice that says why there is none. Every call opens its own terminal. */
async function openFolderTerminal(find, folders) {
  if (!requireTrust(panelCopy.copy('smn.shell.trust'), 'starts a shell in the folder of a session')) return;
  const folder = await find();
  if (!ids.isAbsolutePath(folder)) {
    notify.info(panelCopy.copy('smn.shell.none'));
    return;
  }
  if (refuseVariableFolder(folder)) return;
  const state = await lookAt(folder, folders);
  if (state !== 'found') {
    notify.info(panelCopy.copy(`smn.shell.${state}`, { folder: text.forNotice(folder) }));
    return;
  }
  // Only the folder: profile, title and location are the user's own terminal settings.
  showWithKeyboard(vscode.window.createTerminal({ cwd: folder }));
}

module.exports = { openFolderTerminal, rowFolder, lookAt };
