'use strict';
// The session bullets as tree and quick pick icons: the SVG pair of media/status for a name of `model.iconNameOf`.
const path = require('path');
const vscode = require('vscode');

/**
 * True in the light high-contrast theme. Visual Studio Code 1.94 draws the `dark` image there, whose colours are too weak on white
 * (WCAG 1.4.11), so both images of a pair are then the light one.
 */
function highContrastLight() {
  const theme = vscode.window && vscode.window.activeColorTheme;
  const kinds = vscode.ColorThemeKind;
  return Boolean(theme && kinds && theme.kind === kinds.HighContrastLight);
}

/** `(name) => { light, dark }` Uris below `extensionPath`, made once per name and theme case; no file is read. O(1) per call, at most two entries per image. */
function createStatusIcons(extensionPath = '') {
  const made = new Map();
  return (name) => {
    const onWhite = highContrastLight();
    const key = onWhite ? `${name} on white` : name;
    if (!made.has(key)) {
      const file = (theme) => vscode.Uri.file(path.join(extensionPath, 'media', 'status', `${name}-${theme}.svg`));
      made.set(key, { light: file('light'), dark: file(onWhite ? 'light' : 'dark') });
    }
    return made.get(key);
  };
}

/** For a row built without the extension's folder (tests). */
const fallback = createStatusIcons();

module.exports = { createStatusIcons, fallback, highContrastLight };
