'use strict';
// The session rows show the images of media/status (test/core/status-icons.test.js covers which one and how it looks).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createFake, installFake } = require('./fake-vscode');

const FOLDER = path.join(path.sep, 'w', 'repo');
const bg = (extra) => ({ kind: 'background', id: 'abc12345', sessionId: 'abc12345-u', cwd: FOLDER, startedAt: Date.now(), ...extra });

function rows(build) {
  const hook = installFake(createFake());
  try {
    const { SessionItem } = require('../../src/vscode/views');
    const { createStatusIcons } = require('../../src/vscode/status-icons');
    const { listSignature } = require('../../src/vscode/render-signature');
    return build({ SessionItem, createStatusIcons, listSignature });
  } finally {
    hook.uninstall();
  }
}

test('a row shows the light and dark pair of its image; a change of status, fork or archive redraws it', () => {
  rows(({ SessionItem, createStatusIcons, listSignature }) => {
    const icons = createStatusIcons('/x');
    const row = (session, options = {}) => new SessionItem(session, 'background', [FOLDER], { icons, ...options });
    const names = (item) => [item.iconPath.light, item.iconPath.dark].map((u) => path.basename(u.path || u.fsPath));
    assert.deepEqual(names(row(bg({ state: 'working', pid: 2 }))), ['running-light.svg', 'running-dark.svg']);
    assert.deepEqual(names(row(bg({ state: 'done' }))), ['root-done-light.svg', 'root-done-dark.svg']);
    assert.deepEqual(names(row(bg({ state: 'done' }), { archived: true })), ['root-archived-light.svg', 'root-archived-dark.svg']);
    assert.equal(icons('running'), icons('running'), 'one pair per name');
    const signature = (session, options) => listSignature([row(session, options)]);
    assert.notEqual(signature(bg({ state: 'done' })), signature(bg({ state: 'stopped' })));
    assert.notEqual(signature(bg({ state: 'done' })), signature(bg({ state: 'done', forkedFrom: ['00000000-0000-4000-8000-000000000001'] })));
    assert.notEqual(signature(bg({ state: 'done' })), signature(bg({ state: 'done' }), { archived: true }));
  });
});
