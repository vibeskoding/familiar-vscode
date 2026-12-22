'use strict';
// The session bullets as tree and quick pick icons: the SVG pair of media/status for a name of `model.iconNameOf`.
const path = require('path');
const vscode = require('vscode');

/** `(name) => { light, dark }` Uris below `extensionPath`, made once per name; no file is read. O(1) per call, at most one entry per image. */
function createStatusIcons(extensionPath = '') {
  const made = new Map();
  return (name) => {
    if (!made.has(name)) {
      const file = (theme) => vscode.Uri.file(path.join(extensionPath, 'media', 'status', `${name}-${theme}.svg`));
      made.set(name, { light: file('light'), dark: file('dark') });
    }
    return made.get(name);
  };
}

/** For a row built without the extension's folder (tests). */
const fallback = createStatusIcons();

module.exports = { createStatusIcons, fallback };
