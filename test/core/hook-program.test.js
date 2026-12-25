'use strict';
// The link the hooks name (src/core/hook-program.js), against fake programs under .cache.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('node:child_process');
const hookProgram = require('../../src/core/hook-program');
const watch = require('../../src/core/watch-all');
const { tempDir, cleanup } = require('./helpers');
const { KEYS, HOOK_DIR, makeSpool } = require('./hook-fixture');

const skip = process.platform === 'win32';
test.after(cleanup);
const safe = { risk: async () => undefined };

function world() {
  const root = tempDir('test-hook-program-');
  const hookDir = path.join(root, 'vibeskoding.familiar', 'hook', 'bin');
  const configDir = path.join(root, 'config');
  for (const dir of [hookDir, configDir]) fs.mkdirSync(dir, { recursive: true });
  for (const name of fs.readdirSync(HOOK_DIR)) fs.copyFileSync(path.join(HOOK_DIR, name), path.join(hookDir, name));
  const editor = (name) => {
    const file = path.join(root, name);
    fs.writeFileSync(file, `#!/bin/sh\nprintf '%s' "$0" > '${root}/ran'\n`, { mode: 0o755 });
    return fs.realpathSync(file);
  };
  const link = hookProgram.linkOf(hookDir);
  const hooks = watch.buildHooks({ spoolDir: makeSpool(), hookDir, publicKey: KEYS.publicKey, execPath: link });
  const run = () => {
    fs.rmSync(path.join(root, 'ran'), { force: true });
    const hook = hooks.PermissionRequest[0].hooks[0];
    const done = spawnSync(hook.command, hook.args, { input: '{}', encoding: 'utf8', timeout: 15000 });
    const ran = fs.existsSync(path.join(root, 'ran')) ? fs.readFileSync(path.join(root, 'ran'), 'utf8') : undefined;
    return { code: done.status, stdout: done.stdout, ran };
  };
  return { root, hookDir, configDir, storageDir: path.join(root, 'vibeskoding.familiar'), editor, link, hooks, run };
}

test('the installed hook stays on across an update and runs the new program by its real path', { skip }, async () => {
  const w = world();
  const old = w.editor('server-aaa');
  assert.equal(await hookProgram.point(w.hookDir, old, safe), w.link);
  const options = { configDir: w.configDir, hookDir: w.hookDir, hooks: w.hooks, storageDir: w.storageDir, risk: async () => undefined };
  await watch.install(options);
  assert.equal(w.run().ran, old);
  const next = w.editor('server-bbb');
  await hookProgram.point(w.hookDir, next, safe);
  fs.rmSync(old);
  assert.equal(await watch.inspect(options), 'on');
  assert.equal(w.run().ran, next);
  assert.deepEqual(fs.readdirSync(w.hookDir).filter((n) => n.startsWith('familiar-editor')), ['familiar-editor']);
  fs.rmSync(next);
  assert.deepEqual(w.run(), { code: 0, stdout: '', ran: undefined });
  assert.equal(await watch.inspect(options), 'stale');
});

test('a risky or missing program is never linked, and the guard and the risk check judge the link\'s target', { skip }, async () => {
  const w = world();
  const good = w.editor('good');
  await hookProgram.point(w.hookDir, good, safe);
  const bad = w.editor('bad');
  assert.equal(await hookProgram.point(w.hookDir, bad, { risk: async () => 'writable' }), undefined);
  assert.equal(await hookProgram.point(w.hookDir, path.join(w.root, 'none'), safe), undefined);
  assert.equal(await hookProgram.point(w.hookDir, bad, { ...safe, platform: 'win32' }), undefined);
  assert.equal(fs.readlinkSync(w.link), good);
  fs.chmodSync(good, 0o757);
  assert.deepEqual(w.run(), { code: 0, stdout: '', ran: undefined });
  const options = { configDir: w.configDir, hookDir: w.hookDir, hooks: w.hooks, storageDir: w.storageDir };
  assert.deepEqual(await watch.install(options), { ok: false, reason: 'program', risk: (await require('../../src/core/program-safety').programRisk(w.link)) });
});
