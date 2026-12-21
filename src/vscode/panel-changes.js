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

/** Serves the last-commit text of a file of a folder this window opened a changes view for, while the folder stays trusted. */
class BaseContent {
  /** `trustOf(cwd)` answers `ok`, `untrusted` or `outside` (panel-trust); `readBase` is injectable for tests. */
  constructor({ life, trustOf, readBase = gitdiff.readBase }) {
    this.life = life;
    this.trustOf = trustOf;
    this.readBase = readBase;
    // The folders a changes view was built for: a crafted address for any other folder reads nothing. Bounded by the folders the user opens.
    this.roots = new Set();
  }

  allow(cwd) {
    this.roots.add(cwd);
  }

  /** The address of `rel` at the last commit in `cwd`. The path part is the file's own, so the editor shows its name and language. */
  uriOf(cwd, rel, absolute) {
    return vscode.Uri.file(absolute).with({ scheme: SCHEME, query: new URLSearchParams({ cwd, rel }).toString() });
  }

  async provideTextDocumentContent(uri) {
    const query = new URLSearchParams(uri.query);
    const cwd = query.get('cwd');
    if (!this.roots.has(cwd) || this.trustOf(cwd) !== panelTrust.TRUSTED) return '';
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

/** Open the changes of folder `cwd` (`entries` from gitdiff.readDiff) in a tab titled with `session` and the file count. */
async function openChanges({ cwd, entries, session, content }) {
  const shown = entries.slice(0, MAX_FILES);
  content.allow(cwd);
  const title = panelCopy.copy(entries.length === 1 ? 'chg.tab.one' : 'chg.tab', { session, n: entries.length });
  try {
    await vscode.commands.executeCommand(COMMAND, title, resourcesFor(cwd, shown, content));
  } catch (err) {
    notify.error(`The changes could not be opened: ${err && err.message ? err.message : 'unknown error'}`);
    return;
  }
  if (entries.length > shown.length) notify.info(panelCopy.copy('chg.capped', { n: shown.length }));
}

module.exports = { SCHEME, COMMAND, MAX_FILES, BaseContent, resourcesFor, openChanges };
