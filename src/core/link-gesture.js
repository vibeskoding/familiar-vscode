'use strict';
// Which click opens a link (no `vscode` import; the page uses it). As VS Code does for terminal links (terminalLinkManager.ts, read at tag
// 1.151.0 on 2026-12-22): Cmd+click on macOS, Ctrl+click elsewhere, and Alt+click (Option on macOS) when `editor.multiCursorModifier` is
// `ctrlCmd`, because Ctrl or Cmd then adds cursors. A click with no pointer (Enter on a focused link, assistive technology) always opens.

/** True for the platform string of a Mac (`navigator.platform`): the page runs on the user's machine, the host may not (Remote-SSH). */
const isMac = (platform) => /^(Mac|iP)/.test(String(platform || ''));

/** `{ key, name }`: the event property that must be true, and the modifier's name in the tooltip (`ctrl`, `cmd`, `alt`, `option`). */
function modifierOf(mac, multiCursor) {
  if (multiCursor === 'ctrlCmd') return { key: 'altKey', name: mac ? 'option' : 'alt' };
  return mac ? { key: 'metaKey', name: 'cmd' } : { key: 'ctrlKey', name: 'ctrl' };
}

/** True when this click opens: the keyboard's (`detail` 0) or one with the modifier held. */
const activates = (event, modifier) => event.detail === 0 || event[modifier.key] === true;

module.exports = { isMac, modifierOf, activates };
