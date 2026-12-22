'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const settings = require('../../src/core/hook-settings');

test.after(h.cleanup);

const HOOKS = path.resolve('/ext/media/hook');
const SPOOL = path.resolve('/store/spool/abc');

test('hookCommand: sh on every system but Windows, the editor\'s own program on Windows (never a bare node)', () => {
  assert.deepEqual(settings.hookCommand(HOOKS, 'linux'), { command: '/bin/sh', args: [path.join(HOOKS, 'familiar-hook.sh')] });
  assert.deepEqual(settings.hookCommand(HOOKS, 'darwin').command, '/bin/sh');
  const exe = path.resolve('/apps/Code.exe');
  assert.deepEqual(settings.hookCommand(HOOKS, 'win32', exe), { command: exe, args: [path.join(HOOKS, 'familiar-hook.js')] });
  assert.equal(settings.hookCommand(HOOKS, 'win32').command, process.execPath);
  assert.notEqual(settings.hookCommand(HOOKS, 'win32').command, 'node');
});

test('buildSettings on Windows runs the editor as Node through the settings env; elsewhere that variable is absent', () => {
  const exe = path.resolve('/apps/Code.exe');
  const win = settings.buildSettings({ spoolDir: SPOOL, hookDir: HOOKS, platform: 'win32', execPath: exe });
  assert.deepEqual(win.env, { FAMILIAR_SPOOL: SPOOL, FAMILIAR_WAIT: '45', ELECTRON_RUN_AS_NODE: '1' });
  assert.equal(win.hooks.PermissionRequest[0].hooks[0].command, exe);
  assert.equal('ELECTRON_RUN_AS_NODE' in settings.buildSettings({ spoolDir: SPOOL, hookDir: HOOKS, platform: 'linux' }).env, false);
});

test('buildSettings: the blocking hook waits for the margin, the other events only log, and nothing sets a permission mode', () => {
  const built = settings.buildSettings({ spoolDir: SPOOL, hookDir: HOOKS, platform: 'linux' });
  assert.deepEqual(built.env, { FAMILIAR_SPOOL: SPOOL, FAMILIAR_WAIT: '45' });
  const blocking = built.hooks.PermissionRequest[0].hooks[0];
  assert.deepEqual(blocking, { type: 'command', command: '/bin/sh', args: [path.join(HOOKS, 'familiar-hook.sh'), 'PermissionRequest'], timeout: 60 });
  for (const event of settings.LOG_EVENTS) {
    const entry = built.hooks[event][0].hooks[0];
    assert.equal(entry.args[1], event);
    assert.equal(entry.timeout, 10);
  }
  assert.deepEqual(Object.keys(built).sort(), ['env', 'hooks'], 'no permissions, no model, nothing else of the owner\'s');
});

test('buildSettings: relative folders are refused, and the wait is configurable', () => {
  assert.throws(() => settings.buildSettings({ spoolDir: 'rel', hookDir: HOOKS }), /absolute/);
  assert.throws(() => settings.buildSettings({ spoolDir: SPOOL, hookDir: 'rel' }), /absolute/);
  const built = settings.buildSettings({ spoolDir: SPOOL, hookDir: HOOKS, waitSeconds: 5 });
  assert.equal(built.env.FAMILIAR_WAIT, '5');
  assert.equal(built.hooks.PermissionRequest[0].hooks[0].timeout, 20);
});

test('writeSettingsFile: writes valid JSON with mode 0600 under the key, and refuses a key that could leave the folder', () => {
  const dir = path.join(h.tempDir('test-settings-'), 'settings');
  const file = settings.writeSettingsFile({ dir, key: 'draft_1-a', spoolDir: SPOOL, hookDir: HOOKS });
  assert.equal(file, path.join(dir, 'draft_1-a.json'));
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).env.FAMILIAR_SPOOL, SPOOL);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  for (const key of ['', '../x', 'a/b', 'a\\b', 'a.b', 'x'.repeat(65), undefined, 5]) {
    assert.throws(() => settings.writeSettingsFile({ dir, key, spoolDir: SPOOL, hookDir: HOOKS }), /key/, String(key));
  }
});

test('settingsArgs: the one flag that applies the file to one session', () => {
  assert.deepEqual(settings.settingsArgs('/x/y.json'), ['--settings', '/x/y.json']);
});
