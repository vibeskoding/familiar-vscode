'use strict';
// The changes view opened from the header pill (contract FC-CHG-01 to 06): Visual Studio Code's multi-file diff editor
// (`vscode.changes`, present since long before the minimum supported 1.94.0: src/vs/workbench/api/common/extHostApiCommands.ts
// at tag 1.94.0, read 2026-12-22), one section per changed file. The right side of a file is the file itself; the left side is
// its text at the last commit, served by a content provider of our own because the folder may not be one the Git extension opened.
const path = require('path');
const vscode = require('vscode');
const { gitdiff } = require('../core');
const panelCopy = require('../core/panel-copy');
const panelTrust = require('../core/panel-trust');
const notify = require('./notify');

const SCHEME = 'familiar-base';
const COMMAND = 'vscode.changes';
/** The multi-file editor lists at most this many files; a count above it is said in a notification. */
const MAX_FILES = 1000;

/** Serves the last-commit text of a file of a folder this window opened a changes view for, while the repository stays trusted. */
class BaseContent {
  /** `trustOf(cwd)` answers `ok`, `untrusted` or `outside` (panel-trust); `folders()` are the trusted workspace folders; `readBase` is injectable. */
  constructor({ life, trustOf, folders, readBase = gitdiff.readBase }) {
    this.life = life;
    this.trustOf = trustOf;
    this.folders = folders;
    this.readBase = readBase;
    // The folders a changes view was built for, with the directories of their repository (work tree and git directories): a crafted
    // address for any other folder reads nothing. Bounded by the folders the user opens.
    this.roots = new Map();
  }

  allow(cwd, dirs) {
    this.roots.set(cwd, dirs);
  }

  /** The address of `rel` at the last commit in `cwd`. The path part is the file's own, so the editor shows its name and language. */
  uriOf(cwd, rel, absolute) {
    return vscode.Uri.file(absolute).with({ scheme: SCHEME, query: new URLSearchParams({ cwd, rel }).toString() });
  }

  /** Same checks as the read that found the repository: the folder is trusted and every directory of the repository still is. */
  async provideTextDocumentContent(uri) {
    const query = new URLSearchParams(uri.query);
    const cwd = query.get('cwd');
    const dirs = this.roots.get(cwd);
    if (!dirs || this.trustOf(cwd) !== panelTrust.TRUSTED || !await panelTrust.dirsTrusted(dirs, this.folders())) return '';
    return this.readBase(cwd, query.get('rel'), { signal: this.life.signal });
  }
}

/**
 * `[label, left, right]` triples for `vscode.changes`: left is the file at the last commit (none for a file that is new), right is
 * the file in the folder (none for a deleted one); a renamed file reads its old path on the left. O(files).
 */
function resourcesFor(cwd, entries, content) {
  return entries.map((e) => {
    const file = vscode.Uri.file(path.join(cwd, e.path));
    const isNew = e.status === 'A' || e.untracked === true;
    const left = isNew ? undefined : content.uriOf(cwd, e.oldPath || e.path, path.join(cwd, e.oldPath || e.path));
    return [file, left, e.status === 'D' ? undefined : file];
  });
}

/** The editor tab labelled `title`, if one is open. The tab input of a multi-file diff has no class at 1.94, so the label is what is left to match. O(tabs). */
const findTab = (title) => vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((t) => t.label === title);

/**
 * Open the changes of folder `cwd` (`entries` and `dirs` from gitdiff.readDiff) in a tab titled with `session` and the file count.
 * A tab this view opened before (`previousTitle`) is closed first, so there is one changes tab per session: it is "focused and
 * refreshed" (FC-CHG-01) by being opened again with the current files. Resolves the title it opened, or undefined on a failure.
 */
async function openChanges({ cwd, dirs, entries, session, content, previousTitle }) {
  const shown = entries.slice(0, MAX_FILES);
  content.allow(cwd, dirs);
  const title = panelCopy.copy(entries.length === 1 ? 'chg.tab.one' : 'chg.tab', { session, n: entries.length });
  try {
    const previous = previousTitle && findTab(previousTitle);
    if (previous) await vscode.window.tabGroups.close(previous);
    await vscode.commands.executeCommand(COMMAND, title, resourcesFor(cwd, shown, content));
  } catch {
    notify.error(panelCopy.copy('chg.error'));
    return undefined;
  }
  if (entries.length > shown.length) notify.info(panelCopy.copy('chg.capped', { n: shown.length }));
  return title;
}

module.exports = { SCHEME, COMMAND, MAX_FILES, BaseContent, resourcesFor, openChanges, findTab };
