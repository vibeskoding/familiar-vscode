'use strict';
// Show a folder to the user: in the Explorer when it lies inside an open workspace folder, else in the operating system's file manager.
const path = require('path');
const vscode = require('vscode');

/** Show `dir` (absolute). O(workspace folders). */
async function revealFolder(dir) {
  const inside = (vscode.workspace.workspaceFolders || []).some((f) => {
    const rel = path.relative(f.uri.fsPath, dir);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  });
  await vscode.commands.executeCommand(inside ? 'revealInExplorer' : 'revealFileInOS', vscode.Uri.file(dir));
}

module.exports = { revealFolder };
