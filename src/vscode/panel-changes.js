'use strict';
// The changes view opened from the header pill (contract FC-CHG-01 to 06): Visual Studio Code's multi-file diff editor
// (`vscode.changes`, present since long before the minimum supported 1.94.0: src/vs/workbench/api/common/extHostApiCommands.ts
// at tag 1.94.0, read 2026-12-22), one section per file the session edited. Both sides are the read-only virtual documents that
// panel-diffs.js rebuilds from the transcript, so no repository and no folder read is involved.
const vscode = require('vscode');
const panelCopy = require('../core/panel-copy');
const notify = require('./notify');

const COMMAND = 'vscode.changes';
/** The multi-file editor lists at most this many files; a count above it is said in a notification. */
const MAX_FILES = 1000;

/** The editor tab labelled `title`, if one is open. The tab input of a multi-file diff has no class at 1.94, so the label is what is left to match. O(tabs). */
const findTab = (title) => vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((t) => t.label === title);

/**
 * Open `resources` (`[label, left, right]` triples, at most MAX_FILES) in a tab titled with `session` and `total`, the count of edited
 * files. A tab this view opened before (`previousTitle`) is closed first, so there is one changes tab per session: it is "focused and
 * refreshed" (FC-CHG-01) by being opened again with the current files. Resolves the title it opened, or undefined on a failure.
 */
async function openChanges({ resources, total, session, previousTitle }) {
  const title = panelCopy.copy(total === 1 ? 'chg.tab.one' : 'chg.tab', { session, n: total });
  try {
    const previous = previousTitle && findTab(previousTitle);
    if (previous) await vscode.window.tabGroups.close(previous);
    await vscode.commands.executeCommand(COMMAND, title, resources);
  } catch {
    notify.error(panelCopy.copy('chg.error'));
    return undefined;
  }
  if (total > resources.length) notify.info(panelCopy.copy('chg.capped', { n: resources.length }));
  return title;
}

module.exports = { COMMAND, MAX_FILES, openChanges, findTab };
