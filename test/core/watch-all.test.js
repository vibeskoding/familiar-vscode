'use strict';
// "Watch all sessions" (src/core/watch-all.js) against a fake config folder under .cache: the real ~/.claude is never touched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('node:child_process');
const watch = require('../../src/core/watch-all');
const hookSettings = require('../../src/core/hook-settings');
const programSafety = require('../../src/core/program-safety');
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
  return { root, configDir, storageDir, hookDir, spoolDir, hooks, file, options: { configDir, hookDir, hooks, storageDir, risk: async () => undefined } };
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
  // The guarded hook refuses a program everyone can write, and a CI image may install Node that way: it runs a private launcher of it.
  const editor = path.join(w.root, 'editor');
  fs.writeFileSync(editor, `#!/bin/sh\nexec '${process.execPath}' "$@"\n`, { mode: 0o755 });
  const commands = Object.fromEntries(commandsOf(watch.buildHooks({ spoolDir: w.spoolDir, hookDir: w.hookDir, publicKey: KEYS.publicKey, execPath: editor })));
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

/** A fake HOME with a program in it; the temporary folders are named by the test, since the checkout may itself live anywhere. */
function home() {
  const root = tempDir('test-program-');
  const bin = path.join(root, 'home', 'editor');
  fs.mkdirSync(bin, { recursive: true });
  for (const dir of [root, path.join(root, 'home'), bin]) fs.chmodSync(dir, 0o755);
  const program = path.join(bin, 'code');
  fs.writeFileSync(program, '#!/bin/sh\n', { mode: 0o755 });
  return { root, bin, program };
}
/** Folders above the fake HOME are the checkout's, whatever their mode: they are reported as root's and closed. */
const stat = (root) => async (at) => (at.startsWith(root) ? fs.promises.stat(at) : { uid: 0, gid: 0, mode: 0o755 });
const risk = (root) => (file, over = {}) => programSafety.programRisk(file, { env: {}, tmpDirs: [], stat: stat(root), ...over });

test('programRisk: a private install passes; AppImage, temporary, foreign-owned and writable places do not', { skip: !POSIX }, async () => {
  const w = home();
  const check = risk(w.root);
  assert.equal(await check(w.program), undefined);
  for (const env of [{ APPIMAGE: '/a.AppImage' }, { APPDIR: '/tmp/.mount_x' }]) assert.equal(await check(w.program, { env }), 'appimage');
  assert.equal(await check(w.program, { tmpDirs: [w.root] }), 'temp');
  assert.equal(await check('/tmp/.mount_gone/code', { tmpDirs: ['/tmp'] }), 'temp', 'a path that is gone is judged by its place');
  const link = path.join(w.root, 'link');
  fs.symlinkSync(w.bin, link);
  assert.equal(await check(path.join(link, 'code'), { tmpDirs: [link] }), 'temp', 'links are resolved on both sides');
  assert.equal(await check(w.program, { uid: 4242 }), 'owner');
  for (const [target, mode] of [[w.program, 0o757], [w.bin, 0o777]]) {
    fs.chmodSync(target, mode);
    assert.equal(await check(w.program), 'writable', target);
    fs.chmodSync(target, 0o755);
  }
  fs.chmodSync(w.bin, 0o775);
  assert.equal(await check(w.program, { gid: 4242 }), 'writable', 'a group that is not the user\'s own');
});

test('privateGroup: only a group nobody else is in', { skip: !POSIX }, async () => {
  const w = home();
  const files = { group: path.join(w.root, 'group'), passwd: path.join(w.root, 'passwd') };
  const check = (group, passwd) => {
    fs.writeFileSync(files.group, group);
    fs.writeFileSync(files.passwd, passwd);
    return programSafety.privateGroup(1000, 'me', files);
  };
  assert.equal(await check('me:x:1000:\n', 'me:x:1000:1000::/h:/bin/sh\n'), true);
  assert.equal(await check('me:x:1000:me,other\n', 'me:x:1000:1000::/h:/bin/sh\n'), false);
  assert.equal(await check('me:x:1000:\n', 'me:x:1000:1000::/h:/bin/sh\nb:x:1001:1000::/b:/bin/sh\n'), false);
  assert.equal(await check('', ''), false);
});

test('an unsafe editor program is refused at install, and an installed one is reported and can be removed', { skip: !POSIX }, async () => {
  const w = world('{}\n');
  assert.deepEqual(await watch.install({ ...w.options, risk: async () => 'temp' }), { ok: false, reason: 'program', risk: 'temp' });
  assert.equal(read(w.file), '{}\n');
  await watch.install(w.options);
  const seen = [];
  assert.equal(await watch.inspect({ ...w.options, risk: async (program) => { seen.push(program); return 'writable'; } }), 'unsafe');
  assert.deepEqual(seen, [process.execPath], 'the first risk ends the look');
  const all = [];
  await watch.inspect({ ...w.options, risk: async (file) => { all.push(file); return undefined; } });
  assert.deepEqual(all.map((file) => path.basename(file)).sort(), [path.basename(process.execPath), 'familiar-hook.js', 'familiar-hook.sh'].sort(), 'the scripts are checked too');
  assert.equal((await watch.uninstall(w.options)).changed, true);
  assert.equal(read(w.file), '{}\n');
});

test('the guard never runs a program that everyone can write', { skip: !POSIX }, async () => {
  const w = world();
  const prog = home();
  const mark = path.join(prog.root, 'ran');
  fs.writeFileSync(prog.program, `#!/bin/sh\n: > '${mark}'\n`);
  const hooks = watch.buildHooks({ spoolDir: w.spoolDir, hookDir: w.hookDir, publicKey: KEYS.publicKey, execPath: prog.program });
  const hook = hooks.PermissionRequest[0].hooks[0];
  fs.chmodSync(prog.program, 0o757);
  assert.deepEqual(await run(hook, payload()), { code: 0, stdout: '' });
  assert.equal(fs.existsSync(mark), false);
  fs.chmodSync(prog.program, 0o755);
  await run(hook, payload());
  assert.equal(fs.existsSync(mark), true, 'the same program runs once it is private');
});

test('the guard never runs a hook script that everyone can write', { skip: !POSIX }, async () => {
  const w = world();
  const commands = Object.fromEntries(commandsOf(w.hooks));
  const events = path.join(w.spoolDir, 'events.jsonl');
  const sh = path.join(w.hookDir, 'familiar-hook.sh');
  fs.chmodSync(sh, 0o606);
  await run(commands.Stop, payload());
  assert.equal(fs.existsSync(events), false);
  fs.chmodSync(sh, 0o600);
  await run(commands.Stop, payload());
  assert.equal(fs.existsSync(events), true);
  fs.chmodSync(path.join(w.hookDir, 'familiar-hook.js'), 0o606);
  assert.deepEqual(await run(commands.PermissionRequest, payload()), { code: 0, stdout: '' });
  assert.equal(fs.readFileSync(events, 'utf8').includes('"ev":"PermissionRequest"'), false);
});

test('only the last few copies of the settings are kept, and the original of a byte-for-byte removal survives', { skip: !POSIX }, async () => {
  const w = world(USER);
  const dir = watch.backupDirOf(w.storageDir);
  let time = Date.parse('2026-12-23T00:00:00Z');
  const now = () => { time += 1000; return time; };
  await watch.install({ ...w.options, now });
  for (let i = 0; i < watch.KEPT_BACKUPS + 3; i += 1) {
    const hooks = watch.buildHooks({ spoolDir: makeSpool(), hookDir: w.hookDir, publicKey: KEYS.publicKey });
    await watch.install({ ...w.options, hooks, now });
    assert.ok(fs.readdirSync(dir).length <= watch.KEPT_BACKUPS + 1);
  }
  await watch.uninstall({ ...w.options, now });
  assert.equal(read(w.file), USER);
  assert.equal(fs.readdirSync(dir).length, watch.KEPT_BACKUPS);
});
