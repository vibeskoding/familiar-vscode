'use strict';
// The modifier that opens a link, per operating system and `editor.multiCursorModifier` (VS Code's terminal link convention).
const test = require('node:test');
const assert = require('node:assert/strict');
const { isMac, modifierOf, activates } = require('../../src/core/link-gesture');

test('the platform string of the page tells a Mac from the rest', () => {
  for (const mac of ['MacIntel', 'MacPPC', 'iPad']) assert.equal(isMac(mac), true, mac);
  for (const other of ['Linux x86_64', 'Win32', '', undefined]) assert.equal(isMac(other), false, String(other));
});

test('Ctrl on Linux and Windows, Cmd on macOS; Alt or Option when Ctrl or Cmd adds cursors', () => {
  assert.deepEqual(modifierOf(false, 'alt'), { key: 'ctrlKey', name: 'ctrl' });
  assert.deepEqual(modifierOf(false, undefined), { key: 'ctrlKey', name: 'ctrl' });
  assert.deepEqual(modifierOf(true, 'alt'), { key: 'metaKey', name: 'cmd' });
  assert.deepEqual(modifierOf(false, 'ctrlCmd'), { key: 'altKey', name: 'alt' });
  assert.deepEqual(modifierOf(true, 'ctrlCmd'), { key: 'altKey', name: 'option' });
});

test('a pointer click needs the right modifier; the keyboard does not', () => {
  const click = (keys) => ({ detail: 1, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...keys });
  const linux = modifierOf(false, 'alt');
  const mac = modifierOf(true, 'alt');
  assert.equal(activates(click({ ctrlKey: true }), linux), true);
  assert.equal(activates(click({ metaKey: true }), mac), true);
  for (const [event, modifier] of [[click({}), linux], [click({ metaKey: true }), linux], [click({ shiftKey: true }), linux], [click({ ctrlKey: true }), mac], [click({ altKey: true }), mac]]) assert.equal(activates(event, modifier), false, JSON.stringify(event));
  assert.equal(activates({ detail: 0 }, linux), true, 'Enter on a focused link');
});
