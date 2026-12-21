'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { folderTrust, TRUSTED, WINDOW_UNTRUSTED, OUTSIDE } = require('../../src/core/panel-trust');

const OPEN = { workspaceTrusted: true, folders: ['/work/docs', '/work/app'], platform: 'linux' };

test('folderTrust: a trusted window and a folder inside an open folder is trusted (the folder itself, and below it)', () => {
  assert.equal(folderTrust('/work/docs', OPEN), TRUSTED);
  assert.equal(folderTrust('/work/docs/sub/deeper', OPEN), TRUSTED);
  assert.equal(folderTrust('/work/app', OPEN), TRUSTED);
});

test('folderTrust: a folder outside the open folders is not covered, siblings with a shared name prefix included', () => {
  for (const cwd of ['/work', '/work/docs-old', '/work/docsx/a', '/other', '/', '/work/docs/../other', '/home/me']) {
    assert.equal(folderTrust(cwd, OPEN), OUTSIDE, cwd);
  }
  assert.equal(folderTrust('/work/docs', { ...OPEN, folders: [] }), OUTSIDE, 'an empty window has no folder to trust');
});

test('folderTrust: a window in Restricted Mode is untrusted whatever the folder (trusting the window is the fix)', () => {
  for (const workspaceTrusted of [false, undefined, null, 'true', 1]) {
    assert.equal(folderTrust('/work/docs', { ...OPEN, workspaceTrusted }), WINDOW_UNTRUSTED, String(workspaceTrusted));
    assert.equal(folderTrust('/elsewhere', { ...OPEN, workspaceTrusted }), WINDOW_UNTRUSTED);
  }
});

test('folderTrust: a missing, relative or oversized folder is outside, never trusted', () => {
  for (const cwd of [undefined, null, '', 'docs', './docs', '/a\0b', `/${'a'.repeat(5000)}`, 42]) assert.equal(folderTrust(cwd, OPEN), OUTSIDE, String(cwd));
});

test('folderTrust: case folds on Windows and macOS only', () => {
  assert.equal(folderTrust('/WORK/Docs/x', { ...OPEN, platform: 'darwin' }), TRUSTED);
  assert.equal(folderTrust('/WORK/Docs/x', { ...OPEN, platform: 'linux' }), OUTSIDE);
});
