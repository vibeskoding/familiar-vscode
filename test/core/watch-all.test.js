'use strict';
// "Watch all sessions" (src/core/watch-all.js) against a fake config folder under .cache: the real ~/.claude is never touched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('node:child_process');
const watch = require('../../src/core/watch-all');
const hookSettings = require('../../src/core/hook-settings');
const { tempDir, cleanup } = require('./helpers');
const { KEYS, HOOK_DIR, makeSpool, payload, until } = require('./hook-fixture');

const POSIX = process.platform !== 'win32';
test.after(cleanup);

/** A fake world: config folder, Familiar storage with copies of the hook programs, and the hooks that would be installed. */
function world(settings) {
  const root = tempDir('test-watch-all-');
  const configDir = path.join(root, 'config');
  const storageDir = path.join(root, 'storage', 'vibeskoding.familiar');
  const hookDir = path.join(storageDir, 'hook', 'bin');
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(hookDir, { recursive: true });
  for (const name of fs.readdirSync(HOOK_DIR)) fs.copyFileSync(path.join(HOOK_DIR, name), path.join(hookDir, name));
  const spoolDir = makeSpool();
  const hooks = POSIX ? watch.buildHooks({ spoolDir, hookDir, publicKey: KEYS.publicKey }) : undefined;
  const file = path.join(configDir, 'settings.json');
  if (settings !== undefined) fs.writeFileSync(file, settings, { mode: 0o640 });
  return { root, configDir, storageDir, hookDir, spoolDir, hooks, file, options: { configDir, hookDir, hooks, storageDir } };
}

const read = (file) => fs.readFileSync(file, 'utf8');
const USER = '{\n    "model": "x",\n    "unknownKey": {"a": [1, 2]},\n    "hooks": {\n        "Stop": [{"hooks": [{"type": "command", "command": "/home/u/familiar-hook.sh", "args": ["/home/u/scripts/familiar-hook.sh"]}]}],\n        "Notification": []\n    }\n}\n';

test('install adds only our hooks and keeps every other key and hook; uninstall gives the original bytes back', { skip: !POSIX }, async () => {
  const w = world(USER);
  assert.equal(await watch.inspect(w.options), 'off');
  const done = await watch.install(w.options);
  assert.equal(done.ok && done.changed, true);
  const now = JSON.parse(read(w.file));
  assert.equal(now.model, 'x');
  assert.deepEqual(now.unknownKey, { a: [1, 2] });
  assert.equal(now.hooks.Stop.length, 2, 'the user\'s Stop hook, even with our file name, stays');
  assert.deepEqual(now.hooks.Notification, []);
  assert.deepEqual(Object.keys(now.hooks).sort(), ['Interrupt', 'Notification', 'PermissionDenied', 'PermissionRequest', 'PostToolUse', 'PostToolUseFailure', 'SessionStart', 'Stop']);
  assert.match(read(w.file), /^\{\n {4}"model"/, 'the indent is kept');
  assert.equal(fs.statSync(w.file).mode & 0o777, 0o640);
  assert.equal(read(done.backup), USER);
  assert.equal(fs.statSync(done.backup).mode & 0o777, 0o600);
  assert.equal(await watch.inspect(w.options), 'on');
  const again = await watch.install(w.options);
  assert.equal(again.changed, false, 'idempotent');
  const removed = await watch.uninstall(w.options);
  assert.equal(removed.ok && removed.changed, true);
  assert.equal(read(w.file), USER, 'byte for byte');
  assert.equal(await watch.inspect(w.options), 'off');
});

test('uninstall after other edits removes exactly our entries and keeps the edits', { skip: !POSIX }, async () => {
  const w = world(USER);
  await watch.install(w.options);
  const edited = JSON.parse(read(w.file));
  edited.theme = 'dark';
  edited.hooks.Stop[1].hooks.push({ type: 'command', command: 'mine' });
  edited.hooks.PreToolUse = [{ hooks: [{ type: 'command', command: 'mine2' }] }];
  fs.writeFileSync(w.file, JSON.stringify(edited, null, 4));
  await watch.uninstall(w.options);
  const now = JSON.parse(read(w.file));
  assert.equal(now.theme, 'dark');
  assert.deepEqual(Object.keys(now.hooks).sort(), ['Notification', 'PreToolUse', 'Stop']);
  assert.deepEqual(now.hooks.Stop.map((g) => g.hooks.map((h) => h.command)), [['/home/u/familiar-hook.sh'], ['mine']]);
});

test('a settings file made by the install is removed again; no file and nothing of ours changes nothing', { skip: !POSIX }, async () => {
  const w = world();
  assert.deepEqual(await watch.uninstall(w.options), { ok: true, changed: false, file: w.file });
  assert.equal(fs.existsSync(w.file), false);
  await watch.install(w.options);
  assert.equal(fs.statSync(w.file).mode & 0o777, 0o600);
  await watch.uninstall(w.options);
  assert.equal(fs.existsSync(w.file), false);
});

test('a file that is not plain JSON, or has another hooks shape, is refused and left as it is', { skip: !POSIX }, async () => {
  for (const bad of ['{ "a": 1, // no\n}', '[]', '"x"', '{"hooks": []}', '{"hooks": {"Stop": {}}}', 'x'.repeat(2 * 1024 * 1024)]) {
    const w = world(bad);
    assert.equal(await watch.inspect(w.options), 'unreadable');
    assert.deepEqual(await watch.install(w.options), { ok: false, reason: 'parse' });
    assert.deepEqual(await watch.uninstall(w.options), { ok: false, reason: 'parse' });
    assert.equal(read(w.file), bad);
  }
});

test('a link out of the config folder is never written through; a link inside it is followed', { skip: !POSIX }, async () => {
  const w = world();
  const outside = path.join(w.root, 'outside.json');
  fs.writeFileSync(outside, '{}\n');
  fs.symlinkSync(outside, w.file);
  assert.equal(await watch.inspect(w.options), 'link');
  assert.deepEqual(await watch.install(w.options), { ok: false, reason: 'link' });
  assert.equal(read(outside), '{}\n');
  fs.unlinkSync(w.file);
  const inside = path.join(w.configDir, 'real.json');
  fs.writeFileSync(inside, '{}\n');
  fs.symlinkSync(inside, w.file);
  assert.equal((await watch.install(w.options)).ok, true);
  assert.equal(fs.lstatSync(w.file).isSymbolicLink(), true);
  assert.equal(await watch.inspect(w.options), 'on');
});

test('inspect: another key or folder is stale, a refresh replaces it once, disableAllHooks is not watching', { skip: !POSIX }, async () => {
  const w = world('{}\n');
  await watch.install(w.options);
  const other = watch.buildHooks({ spoolDir: makeSpool(), hookDir: w.hookDir, publicKey: KEYS.publicKey });
  assert.equal(await watch.inspect({ ...w.options, hooks: other }), 'stale');
  assert.equal(await watch.inspect({ ...w.options, hooks: undefined }), 'stale');
  await watch.install({ ...w.options, hooks: other });
  assert.equal(JSON.parse(read(w.file)).hooks.Stop.length, 1);
  await watch.uninstall(w.options);
  assert.equal(read(w.file), '{}\n', 'the original survives a refresh');
  fs.writeFileSync(w.file, '{"disableAllHooks": true}\n');
  await watch.install(w.options);
  assert.equal(await watch.inspect(w.options), 'disabled');
});

test('isOursHook: our programs in our storage or another editor\'s; never a user\'s script of the same name elsewhere', () => {
  const dir = path.join(path.sep, 's', 'vibeskoding.familiar', 'hook', 'bin');
  const hook = (arg) => ({ type: 'command', command: '/bin/sh', args: [arg] });
  assert.equal(watch.isOursHook(hook(path.join(dir, 'familiar-hook.sh')), dir), true);
  assert.equal(watch.isOursHook(hook('/o/globalStorage/vibeskoding.familiar/hook/bin/familiar-hook.js'), dir), true);
  assert.equal(watch.isOursHook(hook('/home/u/familiar-hook.sh'), dir), false);
  assert.equal(watch.isOursHook(hook('/o/vibeskoding.familiar/hook/bin/other.sh'), dir), false);
  assert.equal(watch.isOursHook({ type: 'command', command: path.join(dir, 'familiar-hook.sh') }, dir), false);
  assert.equal(watch.isOursHook(null, dir), false);
});

/** Run one installed hook as the CLI does (exec form). */
const run = (hook, stdin) => new Promise((resolve) => {
  const child = spawn(hook.command, hook.args, { stdio: ['pipe', 'pipe', 'pipe'], timeout: 15000 });
  let stdout = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.on('close', (code) => resolve({ code, stdout }));
  child.stdin.on('error', () => {});
  child.stdin.end(stdin);
});
const commandsOf = (hooks) => Object.entries(hooks).map(([event, groups]) => [event, groups[0].hooks[0]]);

test('installed hooks fail open: programs gone (uninstalled), editor program gone, or no window: exit 0 and no output', { skip: !POSIX }, async () => {
  const w = world();
  const noWindow = watch.buildHooks({ spoolDir: makeSpool({ lease: false }), hookDir: w.hookDir, publicKey: KEYS.publicKey });
  const goneEditor = watch.buildHooks({ spoolDir: w.spoolDir, hookDir: w.hookDir, publicKey: KEYS.publicKey, execPath: path.join(w.root, 'no-editor') });
  for (const hooks of [noWindow, goneEditor]) {
    for (const [event, hook] of commandsOf(hooks)) assert.deepEqual(await run(hook, payload()), { code: 0, stdout: '' }, event);
  }
  fs.rmSync(w.storageDir, { recursive: true, force: true });
  for (const [event, hook] of commandsOf(w.hooks)) assert.deepEqual(await run(hook, payload()), { code: 0, stdout: '' }, event);
});

test('the guarded hook runs: with a window it writes the request and gives up without an acknowledgement; a log hook appends its line', { skip: !POSIX }, async () => {
  const w = world();
  const commands = Object.fromEntries(commandsOf(w.hooks));
  const started = Date.now();
  const waiting = run(commands.PermissionRequest, payload());
  await until(() => fs.readdirSync(path.join(w.spoolDir, 'req')).some((n) => n.endsWith('.json')), 'the request file');
  assert.deepEqual(await waiting, { code: 0, stdout: '' });
  assert.ok(Date.now() - started < 10000, 'falls open after the acknowledgement bound, not after the 600 s wait');
  assert.equal((await run(commands.Stop, payload())).code, 0);
  assert.match(read(path.join(w.spoolDir, 'events.jsonl')), /"ev":"Stop"/);
});

test('a session\'s own settings hooks stay unguarded and unbounded (no change to sessions Familiar starts)', { skip: !POSIX }, () => {
  const own = hookSettings.buildHooks({ spoolDir: '/s', hookDir: '/h', publicKey: KEYS.publicKey });
  assert.equal(own.PermissionRequest[0].hooks[0].command, '/usr/bin/env');
  assert.equal(own.Stop[0].hooks[0].args[0], '/h/familiar-hook.sh');
});
