'use strict';
// The consented install of the approval hook into a user settings file (src/core/hook-install.js). Every test works on a file in a temporary
// folder under <repo>/.cache that the test names; nothing here reads or writes the real user settings.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const hookSettings = require('../../src/core/hook-settings');
const spoolAuth = require('../../src/core/spool-auth');
const installer = require('../../src/core/hook-install');

test.after(h.cleanup);

const KEYS = spoolAuth.generateKeys();
const HOOK_DIR = path.resolve(__dirname, '..', '..', 'media', 'hook');
const POSIX = process.platform !== 'win32';

/** A temporary "home": the settings file path (the file does not exist yet), a backup folder and a spool folder. */
function home() {
  const dir = h.tempDir('test-install-');
  const spool = path.join(dir, 'spool');
  fs.mkdirSync(spool);
  return { dir, file: path.join(dir, '.config', 'settings.json'), backups: path.join(dir, 'backups'), spool };
}

const wanted = (spool, key = KEYS.publicKey) => hookSettings.buildHooks({ spoolDir: spool, hookDir: HOOK_DIR, publicKey: key, platform: 'linux', execPath: process.execPath });
const put = (file, text, mode = 0o640) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode });
  fs.chmodSync(file, mode);
};
const read = (file) => fs.readFileSync(file, 'utf8');
const ownerHook = { type: 'command', command: '/usr/bin/true', args: ['mine'] };
const OWNER = { model: 'opus', permissions: { allow: ['Bash(git status)'] }, hooks: { PermissionRequest: [{ matcher: 'Bash', hooks: [ownerHook] }], PreToolUse: [{ hooks: [{ type: 'command', command: '/usr/bin/true' }] }] }, env: { A: 'é 日本語' } };

test('plan is a dry run: it names the change, shows its text, and writes nothing (file, folder, backup)', async () => {
  const t = home();
  const preview = await installer.plan({ file: t.file, hooks: wanted(t.spool) });
  assert.equal(preview.changed, true);
  assert.equal(preview.exists, false);
  assert.deepEqual(preview.added.sort(), [...Object.keys(wanted(t.spool))].sort());
  assert.match(preview.diff, /^\+ \{/m);
  assert.ok(preview.diff.includes('"PermissionRequest"') && preview.diff.includes(KEYS.publicKey));
  assert.equal(fs.existsSync(t.file), false);
  assert.equal(fs.existsSync(path.dirname(t.file)), false, 'not even the folder');
  assert.equal(fs.existsSync(t.backups), false);
  put(t.file, `${JSON.stringify(OWNER, null, 2)}\n`);
  const before = fs.statSync(t.file);
  const again = await installer.plan({ file: t.file, hooks: wanted(t.spool) });
  assert.equal(again.exists, true);
  assert.ok(again.diff.includes('+'));
  assert.equal(read(t.file), `${JSON.stringify(OWNER, null, 2)}\n`);
  assert.equal(fs.statSync(t.file).mtimeMs, before.mtimeMs);
  assert.equal(fs.existsSync(t.backups), false);
});

test('install into no file creates it (mode 0600) with the hooks only, takes no backup, and a second install changes nothing', async () => {
  const t = home();
  const first = await installer.install({ file: t.file, hooks: wanted(t.spool), backupDir: t.backups });
  assert.deepEqual([first.changed, first.backup], [true, undefined]);
  const written = JSON.parse(read(t.file));
  assert.deepEqual(Object.keys(written), ['hooks']);
  assert.deepEqual(written.hooks, wanted(t.spool));
  if (POSIX) assert.equal(fs.statSync(t.file).mode & 0o777, 0o600);
  const second = await installer.install({ file: t.file, hooks: wanted(t.spool), backupDir: t.backups });
  assert.deepEqual([second.changed, second.backup], [false, undefined], 'idempotent: no write, no backup');
  assert.equal(fs.existsSync(t.backups), false);
});

test('install keeps the owner\'s settings, hooks, key order, indentation, line endings, final newline and mode; the owner\'s hook of the same event stays', async () => {
  for (const [indent, eol, finalNewline] of [['  ', '\n', true], ['\t', '\n', true], ['    ', '\r\n', true], ['  ', '\n', false]]) {
    const t = home();
    const original = JSON.stringify(OWNER, null, indent).replace(/\n/g, eol) + (finalNewline ? eol : '');
    put(t.file, original, 0o640);
    const result = await installer.install({ file: t.file, hooks: wanted(t.spool), backupDir: t.backups });
    assert.equal(result.changed, true);
    const text = read(t.file);
    const value = JSON.parse(text);
    assert.deepEqual(Object.keys(value), Object.keys(OWNER), 'key order kept');
    assert.equal(value.model, 'opus');
    assert.deepEqual(value.permissions, OWNER.permissions);
    assert.equal(value.env.A, 'é 日本語');
    assert.deepEqual(value.hooks.PermissionRequest[0], OWNER.hooks.PermissionRequest[0], 'the owner\'s hook is still first and untouched');
    assert.equal(value.hooks.PermissionRequest.length, 2);
    assert.ok(installer.isOursHook(value.hooks.PermissionRequest[1].hooks[0]));
    assert.deepEqual(value.hooks.PreToolUse, OWNER.hooks.PreToolUse);
    assert.equal(text.endsWith(eol), finalNewline, 'final newline kept');
    assert.equal(text.includes('\r\n'), eol === '\r\n', 'line endings kept');
    assert.ok(text.includes(`${eol}${indent}"model"`), `indent ${JSON.stringify(indent)} kept`);
    if (POSIX) assert.equal(fs.statSync(t.file).mode & 0o777, 0o640, 'mode kept');
    assert.equal(read(result.backup), original, 'the backup is the original, byte for byte');
  }
});

test('install replaces an earlier Familiar entry (new key, new folder) instead of adding a second one', async () => {
  const t = home();
  await installer.install({ file: t.file, hooks: wanted(t.spool), backupDir: t.backups });
  const other = spoolAuth.generateKeys().publicKey;
  const result = await installer.install({ file: t.file, hooks: wanted(t.spool, other), backupDir: t.backups });
  assert.equal(result.changed, true);
  const value = JSON.parse(read(t.file));
  assert.equal(value.hooks.PermissionRequest.length, 1);
  assert.ok(JSON.stringify(value).includes(other) && !JSON.stringify(value).includes(KEYS.publicKey));
  assert.ok(read(result.backup).includes(KEYS.publicKey), 'the backup holds the entry that was replaced');
});

test('uninstall removes only Familiar\'s entries: the owner\'s hooks, even in the same group, and every other setting stay; a second uninstall changes nothing', async () => {
  const t = home();
  const mixed = JSON.parse(JSON.stringify(OWNER));
  const ours = wanted(t.spool).PermissionRequest[0].hooks[0];
  mixed.hooks.PermissionRequest[0].hooks.push(ours);
  mixed.hooks.Stop = [{ hooks: [wanted(t.spool).Stop[0].hooks[0]] }];
  put(t.file, `${JSON.stringify(mixed, null, 2)}\n`);
  const result = await installer.uninstall({ file: t.file, backupDir: t.backups });
  assert.equal(result.changed, true);
  assert.deepEqual(JSON.parse(read(t.file)), OWNER, 'back to exactly the owner\'s settings');
  assert.equal(read(result.backup), `${JSON.stringify(mixed, null, 2)}\n`);
  const again = await installer.uninstall({ file: t.file, backupDir: t.backups });
  assert.deepEqual([again.changed, again.backup], [false, undefined]);
});

test('install then uninstall on a file with no hooks leaves the owner\'s file as it was (no empty "hooks" key)', async () => {
  const t = home();
  const original = `${JSON.stringify({ model: 'haiku' }, null, 2)}\n`;
  put(t.file, original);
  await installer.install({ file: t.file, hooks: wanted(t.spool), backupDir: t.backups });
  await installer.uninstall({ file: t.file, backupDir: t.backups });
  assert.equal(read(t.file), original);
});

test('restore puts a backup back byte for byte, and saves what it replaced as one more backup', async () => {
  const t = home();
  const original = `{\n\t"model": "opus",\r\n\t"x": "é"\n}`;
  put(t.file, original);
  const installed = await installer.install({ file: t.file, hooks: wanted(t.spool), backupDir: t.backups });
  const afterInstall = read(t.file);
  assert.notEqual(afterInstall, original);
  const restored = await installer.restore({ file: t.file, from: installed.backup, backupDir: t.backups });
  assert.equal(read(t.file), original, 'byte for byte, mixed line endings included');
  assert.equal(read(restored.backup), afterInstall, 'the file that was replaced is kept too');
});

test('a file that is not a JSON object, or whose hooks have an unexpected shape, is refused and left untouched, with no backup', async () => {
  const bad = {
    'not json': 'this is { not json',
    'a list': '[1, 2]',
    'a string': '"x"',
    'hooks is a list': '{"hooks": []}',
    'hooks is a string': '{"hooks": "no"}',
    'an event is an object': '{"hooks": {"PermissionRequest": {"hooks": []}}}',
  };
  for (const [name, text] of Object.entries(bad)) {
    const t = home();
    put(t.file, text);
    await assert.rejects(installer.install({ file: t.file, hooks: wanted(t.spool), backupDir: t.backups }), (e) => e.code === 'invalid', name);
    await assert.rejects(installer.uninstall({ file: t.file, backupDir: t.backups }), (e) => e.code === 'invalid', name);
    await assert.rejects(installer.plan({ file: t.file, hooks: wanted(t.spool) }), (e) => e.code === 'invalid', name);
    assert.equal(read(t.file), text, `${name}: untouched`);
    assert.equal(fs.existsSync(t.backups), false, `${name}: no backup`);
  }
});

test('an empty file, a file of whitespace and a BOM are handled; a relative path and an empty hook set are refused', async () => {
  for (const text of ['', '  \n', '﻿{}']) {
    const t = home();
    put(t.file, text);
    const result = await installer.install({ file: t.file, hooks: wanted(t.spool), backupDir: t.backups });
    assert.equal(result.changed, true);
    assert.deepEqual(Object.keys(JSON.parse(read(t.file))), ['hooks']);
  }
  await assert.rejects(installer.plan({ file: 'settings.json', hooks: {} }), (e) => e.code === 'invalid');
  const t = home();
  await assert.rejects(installer.install({ file: t.file, hooks: {}, backupDir: t.backups }), (e) => e.code === 'invalid');
  await assert.rejects(installer.install({ file: t.file, hooks: undefined, backupDir: t.backups }), (e) => e.code === 'invalid');
});

test('the write is refused when the file changed while it was being edited: nothing is overwritten and no temporary file is left', async () => {
  const t = home();
  put(t.file, `${JSON.stringify({ model: 'a' }, null, 2)}\n`);
  const realCopy = fs.promises.copyFile;
  fs.promises.copyFile = async (...args) => {
    const done = await realCopy(...args);
    fs.appendFileSync(t.file, ' '); // the CLI (or the owner) saves the file between our read and our write
    return done;
  };
  try {
    await assert.rejects(installer.install({ file: t.file, hooks: wanted(t.spool), backupDir: t.backups }), (e) => e.code === 'changed');
  } finally {
    fs.promises.copyFile = realCopy;
  }
  assert.equal(read(t.file), `${JSON.stringify({ model: 'a' }, null, 2)}\n `, 'the owner\'s newer file is what stays');
  assert.deepEqual(fs.readdirSync(path.dirname(t.file)), ['settings.json'], 'no temporary file left');
});

test('a settings file that is a link is followed: the real file is written and the link stays a link', { skip: !POSIX }, async () => {
  const t = home();
  const real = path.join(t.dir, 'dotfiles', 'claude-settings.json');
  put(real, `${JSON.stringify({ model: 'x' }, null, 2)}\n`);
  fs.mkdirSync(path.dirname(t.file), { recursive: true });
  fs.symlinkSync(real, t.file);
  await installer.install({ file: t.file, hooks: wanted(t.spool), backupDir: t.backups });
  assert.ok(fs.lstatSync(t.file).isSymbolicLink(), 'still a link');
  assert.ok(JSON.parse(read(real)).hooks.PermissionRequest, 'the real file holds the hook');
  await installer.uninstall({ file: t.file, backupDir: t.backups });
  assert.deepEqual(JSON.parse(read(real)), { model: 'x' });
});

test('drift: absent, current, and stale for a new key, a changed entry, an entry this version no longer installs, and a program that is gone', { skip: !POSIX }, async () => {
  const t = home();
  assert.deepEqual(await installer.drift({ file: t.file, hooks: wanted(t.spool) }), { state: 'absent', problems: [] });
  put(t.file, `${JSON.stringify(OWNER, null, 2)}\n`);
  assert.equal((await installer.drift({ file: t.file, hooks: wanted(t.spool) })).state, 'absent', 'the owner\'s hooks are not ours');
  await installer.install({ file: t.file, hooks: wanted(t.spool), backupDir: t.backups });
  assert.deepEqual(await installer.drift({ file: t.file, hooks: wanted(t.spool) }), { state: 'current', problems: [] });
  const newKey = await installer.drift({ file: t.file, hooks: wanted(t.spool, spoolAuth.generateKeys().publicKey) });
  assert.equal(newKey.state, 'stale');
  assert.ok(newKey.problems.some((p) => p.startsWith('PermissionRequest')));
  const fewer = wanted(t.spool);
  delete fewer.Stop;
  const dropped = await installer.drift({ file: t.file, hooks: fewer });
  assert.equal(dropped.state, 'stale');
  assert.ok(dropped.problems.some((p) => p.startsWith('Stop') && p.includes('no longer installs')));
  const gone = JSON.parse(read(t.file));
  gone.hooks.Stop[0].hooks[0].args[0] = path.join(t.dir, 'missing', 'familiar-hook.sh');
  put(t.file, JSON.stringify(gone, null, 2));
  const missing = await installer.drift({ file: t.file, hooks: wanted(t.spool) });
  assert.equal(missing.state, 'stale');
  put(t.file, '{ nope');
  assert.equal((await installer.drift({ file: t.file, hooks: wanted(t.spool) })).state, 'invalid');
});

test('lineDiff: only the changed lines with three lines of context; nothing for equal texts', () => {
  assert.equal(installer.lineDiff('a\nb', 'a\nb'), '');
  const before = ['1', '2', '3', '4', '5', '6', '7', '8', '9'].join('\n');
  const after = ['1', '2', '3', '4', 'five', '6', '7', '8', '9'].join('\n');
  assert.equal(installer.lineDiff(before, after), ['  2', '  3', '  4', '- 5', '+ five', '  6', '  7', '  8'].join('\n'));
  assert.equal(installer.lineDiff('a', 'a\nb'), '  a\n+ b');
});

test('the module never looks for a home folder or the real user settings: it edits only the file it is handed', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '..', '..', 'src', 'core', 'hook-install.js'), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n');
  assert.doesNotMatch(source, /homedir|process\.env|os\.|\.claude|configDir/);
});
