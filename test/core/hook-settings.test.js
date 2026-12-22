'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const settings = require('../../src/core/hook-settings');
const spoolAuth = require('../../src/core/spool-auth');

test.after(h.cleanup);

const HOOKS = path.resolve('/ext/media/hook');
const SPOOL = path.resolve('/store/spool/shared');
const KEY = spoolAuth.generateKeys().publicKey;
const EXE = path.resolve('/apps/Code/code');

test('hookCommand: the blocking event runs the editor\'s own program as Node through env, the log events run sh, Windows runs the editor directly (never a bare node)', () => {
  assert.deepEqual(settings.hookCommand(HOOKS, 'PermissionRequest', [SPOOL, KEY], 'linux', EXE), {
    command: '/usr/bin/env', args: ['ELECTRON_RUN_AS_NODE=1', EXE, path.join(HOOKS, 'familiar-hook.js'), 'PermissionRequest', SPOOL, KEY],
  });
  assert.deepEqual(settings.hookCommand(HOOKS, 'Stop', [SPOOL], 'darwin', EXE), { command: '/bin/sh', args: [path.join(HOOKS, 'familiar-hook.sh'), 'Stop', SPOOL] });
  assert.deepEqual(settings.hookCommand(HOOKS, 'Stop', [SPOOL], 'win32', EXE), { command: EXE, args: [path.join(HOOKS, 'familiar-hook.js'), 'Stop', SPOOL] });
  assert.equal(settings.hookCommand(HOOKS, 'Stop', [SPOOL], 'win32').command, process.execPath);
  for (const platform of ['linux', 'darwin', 'win32']) assert.notEqual(settings.hookCommand(HOOKS, 'PermissionRequest', [SPOOL, KEY], platform).command, 'node');
});

test('SECURITY: the settings never put the spool folder, the key or the wait into the session environment', () => {
  for (const platform of ['linux', 'darwin', 'win32']) {
    const built = settings.buildSettings({ spoolDir: SPOOL, hookDir: HOOKS, publicKey: KEY, platform, execPath: EXE });
    const text = JSON.stringify(built.env || {});
    assert.ok(!text.includes('FAMILIAR_SPOOL') && !text.includes(SPOOL) && !text.includes(KEY) && !text.includes('FAMILIAR_WAIT'), platform);
  }
  assert.deepEqual(settings.buildSettings({ spoolDir: SPOOL, hookDir: HOOKS, publicKey: KEY, platform: 'win32', execPath: EXE }).env, { ELECTRON_RUN_AS_NODE: '1' });
  assert.equal('env' in settings.buildSettings({ spoolDir: SPOOL, hookDir: HOOKS, publicKey: KEY, platform: 'linux' }), false);
});

test('buildSettings: the blocking hook waits for the margin, the other events only log, and nothing sets a permission mode', () => {
  const built = settings.buildSettings({ spoolDir: SPOOL, hookDir: HOOKS, publicKey: KEY, platform: 'linux', execPath: EXE });
  const blocking = built.hooks.PermissionRequest[0].hooks[0];
  assert.deepEqual(blocking, {
    type: 'command', command: '/usr/bin/env', timeout: 615,
    args: ['ELECTRON_RUN_AS_NODE=1', EXE, path.join(HOOKS, 'familiar-hook.js'), 'PermissionRequest', SPOOL, KEY, '600'],
  });
  for (const event of settings.LOG_EVENTS) {
    const entry = built.hooks[event][0].hooks[0];
    assert.deepEqual(entry.args, [path.join(HOOKS, 'familiar-hook.sh'), event, SPOOL]);
    assert.equal(entry.timeout, 10);
  }
  assert.deepEqual(Object.keys(built), ['hooks'], 'no permissions, no model, nothing else of the owner\'s');
});

test('buildHooks: relative folders and a missing or malformed key are refused, and the wait is configurable', () => {
  assert.throws(() => settings.buildHooks({ spoolDir: 'rel', hookDir: HOOKS, publicKey: KEY }), /absolute/);
  assert.throws(() => settings.buildHooks({ spoolDir: SPOOL, hookDir: 'rel', publicKey: KEY }), /absolute/);
  for (const publicKey of [undefined, '', 'short', `${KEY}!`]) assert.throws(() => settings.buildHooks({ spoolDir: SPOOL, hookDir: HOOKS, publicKey }), /public key/, String(publicKey));
  const built = settings.buildHooks({ spoolDir: SPOOL, hookDir: HOOKS, publicKey: KEY, waitSeconds: 5 });
  assert.equal(built.PermissionRequest[0].hooks[0].timeout, 20);
  assert.ok(built.PermissionRequest[0].hooks[0].args.includes('5'));
});

test('isOurs: recognises a group that runs one of the hook files, and nothing else (true and false positives and negatives)', () => {
  const ours = settings.buildHooks({ spoolDir: SPOOL, hookDir: HOOKS, publicKey: KEY, platform: 'linux', execPath: EXE });
  for (const groups of Object.values(ours)) assert.equal(settings.isOurs(groups[0]), true);
  const winPath = { hooks: [{ type: 'command', command: 'C:\\Code\\Code.exe', args: ['C:\\ext\\media\\hook\\familiar-hook.js', 'Stop'] }] };
  assert.equal(settings.isOurs(winPath), true, 'a Windows path');
  for (const other of [
    { hooks: [{ type: 'command', command: '/bin/echo', args: ['hi'] }] },
    { hooks: [{ type: 'command', command: '/usr/local/bin/my-familiar-hook.js.bak', args: [] }] },
    { hooks: [{ type: 'command', command: '/bin/sh', args: ['/x/not-familiar-hook.sh'] }] },
    { hooks: [{ type: 'command', command: 'familiar-hook.sh' }] },
    { hooks: [] }, { hooks: 'x' }, {}, null, undefined, 5,
  ]) assert.equal(settings.isOurs(other), false, JSON.stringify(other));
});

test('writeSettingsFile: writes valid JSON with mode 0600 under the key, and refuses a key that could leave the folder', () => {
  const dir = path.join(h.tempDir('test-settings-'), 'settings');
  const file = settings.writeSettingsFile({ dir, key: 'draft_1-a', spoolDir: SPOOL, hookDir: HOOKS, publicKey: KEY });
  assert.equal(file, path.join(dir, 'draft_1-a.json'));
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).hooks.PermissionRequest[0].hooks[0].args.includes(SPOOL));
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  for (const key of ['', '../x', 'a/b', 'a\\b', 'a.b', 'x'.repeat(65), undefined, 5]) {
    assert.throws(() => settings.writeSettingsFile({ dir, key, spoolDir: SPOOL, hookDir: HOOKS, publicKey: KEY }), /key/, String(key));
  }
});

test('settingsArgs: the one flag that applies the file to one session', () => {
  assert.deepEqual(settings.settingsArgs('/x/y.json'), ['--settings', '/x/y.json']);
});
