'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const plugin = require('../../src/core/approval-plugin');
const spoolAuth = require('../../src/core/spool-auth');

test.after(h.cleanup);

const KEY = spoolAuth.generateKeys().publicKey;
const POSIX = process.platform !== 'win32';

function options(root) {
  return { spoolDir: path.join(root, 'hook', 'spool', 'shared'), hookDir: path.join(root, 'hook', 'bin'), publicKey: KEY, platform: 'linux', execPath: '/apps/code/code' };
}
const listing = (dir) => fs.readdirSync(dir, { recursive: true }).map(String).sort();

test('renderFiles: a manifest whose name does not start with claude-, and exec-form hooks with the spool folder and public key as arguments', () => {
  const root = h.tempDir('plugin-render-');
  const files = plugin.renderFiles(options(root));
  assert.deepEqual(Object.keys(files).sort(), [path.join('.claude-plugin', 'plugin.json'), path.join('hooks', 'hooks.json')]);
  const manifest = JSON.parse(files[path.join('.claude-plugin', 'plugin.json')]);
  assert.equal(manifest.name, 'familiar-approvals');
  assert.ok(!manifest.name.startsWith('claude-'));
  const hooks = JSON.parse(files[path.join('hooks', 'hooks.json')]).hooks;
  const perm = hooks.PermissionRequest[0].hooks[0];
  assert.equal(perm.type, 'command');
  assert.equal(perm.command, '/usr/bin/env');
  assert.deepEqual(perm.args.slice(0, 2), ['ELECTRON_RUN_AS_NODE=1', '/apps/code/code']);
  assert.ok(perm.args.includes(options(root).spoolDir) && perm.args.includes(KEY));
  assert.ok(path.isAbsolute(perm.args[2]) && path.isAbsolute(options(root).spoolDir), 'the program and the spool folder are absolute paths');
  for (const text of Object.values(files)) assert.ok(!/ELECTRON_RUN_AS_NODE"?\s*:/.test(text), 'no env block that a session could inherit');
  assert.equal(plugin.digestOf(files), plugin.digestOf({ ...files }), 'the digest is stable');
  assert.notEqual(plugin.digestOf(files), plugin.digestOf({ ...files, [path.join('hooks', 'hooks.json')]: '{}' }));
});

test('renderFiles refuses a relative folder, a missing key and Windows (no hook is built there)', () => {
  const root = h.tempDir('plugin-refuse-');
  assert.throws(() => plugin.renderFiles({ ...options(root), hookDir: 'bin' }), /absolute/);
  assert.throws(() => plugin.renderFiles({ ...options(root), publicKey: '' }), /public key/);
  assert.throws(() => plugin.renderFiles({ ...options(root), platform: 'win32' }), /Windows/);
});

test('write: creates exactly the two files, folders 0700 and files 0600, and nothing outside the storage folder', async () => {
  const root = h.tempDir('plugin-write-');
  const dir = plugin.pluginDirOf(root);
  const files = plugin.renderFiles(options(root));
  const digest = await plugin.write(root, dir, files);
  assert.equal(digest, plugin.digestOf(files));
  assert.deepEqual(listing(root), ['terminal-plugin', path.join('terminal-plugin', '.claude-plugin'), path.join('terminal-plugin', '.claude-plugin', 'plugin.json'), path.join('terminal-plugin', 'hooks'), path.join('terminal-plugin', 'hooks', 'hooks.json')].sort());
  if (POSIX) {
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(dir, 'hooks', 'hooks.json')).mode & 0o777, 0o600);
  }
  assert.deepEqual((await plugin.inspect(dir, files)).state, 'ok');
});

test('write refuses a folder outside the storage folder, the storage folder itself, and a relative one', async () => {
  const root = h.tempDir('plugin-outside-');
  const other = h.tempDir('plugin-other-');
  const files = plugin.renderFiles(options(root));
  await assert.rejects(plugin.write(root, path.join(other, 'terminal-plugin'), files), /inside the extension storage/);
  await assert.rejects(plugin.write(root, root, files), /inside the extension storage/);
  await assert.rejects(plugin.write(root, path.join(root, '..', path.basename(other), 'x'), files), /inside the extension storage/);
  await assert.rejects(plugin.write(root, 'terminal-plugin', files), /inside the extension storage/);
  assert.deepEqual(fs.readdirSync(other), [], 'nothing was written elsewhere');
});

test('write repairs drift: a changed file, an extra file, a missing file, a changed mode; the result is exactly the rendering', async () => {
  const root = h.tempDir('plugin-drift-');
  const dir = plugin.pluginDirOf(root);
  const files = plugin.renderFiles(options(root));
  await plugin.write(root, dir, files);
  const hooksFile = path.join(dir, 'hooks', 'hooks.json');
  const cases = {
    'changed content': () => fs.writeFileSync(hooksFile, '{"hooks":{}}'),
    'extra file': () => fs.writeFileSync(path.join(dir, 'hooks', 'evil.sh'), 'x'),
    'missing file': () => fs.unlinkSync(hooksFile),
    'extra folder': () => fs.mkdirSync(path.join(dir, 'skills')),
    'group-writable folder': () => POSIX && fs.chmodSync(dir, 0o770),
    'world-readable file': () => POSIX && fs.chmodSync(hooksFile, 0o644),
  };
  for (const [name, damage] of Object.entries(cases)) {
    damage();
    if (name === 'group-writable folder' || name === 'world-readable file') {
      if (!POSIX) continue;
    }
    assert.equal((await plugin.inspect(dir, files)).state, 'drift', `${name} is seen`);
    await plugin.write(root, dir, files);
    assert.equal((await plugin.inspect(dir, files)).state, 'ok', `${name} is repaired`);
    assert.equal(fs.readFileSync(hooksFile, 'utf8'), files[path.join('hooks', 'hooks.json')]);
  }
});

test('a plugin folder replaced by a link is never written through: the link is removed and a real folder made', { skip: !POSIX }, async () => {
  const root = h.tempDir('plugin-link-');
  const elsewhere = h.tempDir('plugin-target-');
  fs.writeFileSync(path.join(elsewhere, 'keep.txt'), 'mine');
  const dir = plugin.pluginDirOf(root);
  fs.symlinkSync(elsewhere, dir);
  const files = plugin.renderFiles(options(root));
  assert.equal((await plugin.inspect(dir, files)).state, 'drift');
  await plugin.write(root, dir, files);
  assert.ok(fs.lstatSync(dir).isDirectory() && !fs.lstatSync(dir).isSymbolicLink());
  assert.deepEqual(fs.readdirSync(elsewhere), ['keep.txt'], 'the link target was not touched');
  assert.equal((await plugin.inspect(dir, files)).state, 'ok');
});

test('a file replaced by a link, or a hook file that is a link, is drift', { skip: !POSIX }, async () => {
  const root = h.tempDir('plugin-filelink-');
  const dir = plugin.pluginDirOf(root);
  const files = plugin.renderFiles(options(root));
  await plugin.write(root, dir, files);
  const decoy = path.join(root, 'decoy.json');
  fs.writeFileSync(decoy, files[path.join('hooks', 'hooks.json')], { mode: 0o600 });
  fs.unlinkSync(path.join(dir, 'hooks', 'hooks.json'));
  fs.symlinkSync(decoy, path.join(dir, 'hooks', 'hooks.json'));
  const seen = await plugin.inspect(dir, files);
  assert.equal(seen.state, 'drift');
  assert.match(seen.reason, /unexpected entry|plain file/);
});

test('no temporary file stays behind and a failed write leaves no half-written file named like the real one', async () => {
  const root = h.tempDir('plugin-atomic-');
  const dir = plugin.pluginDirOf(root);
  const files = plugin.renderFiles(options(root));
  await Promise.all([plugin.write(root, dir, files), plugin.write(root, dir, files)]).catch(() => undefined);
  await plugin.write(root, dir, files);
  assert.ok(!listing(dir).some((name) => name.endsWith('.tmp')));
  assert.equal((await plugin.inspect(dir, files)).state, 'ok');
});

test('remove deletes the folder and what is below it, unlinks a link without following it, and says false when nothing is there', async () => {
  const root = h.tempDir('plugin-remove-');
  const dir = plugin.pluginDirOf(root);
  assert.equal(await plugin.remove(dir), false);
  await plugin.write(root, dir, plugin.renderFiles(options(root)));
  assert.equal(await plugin.remove(dir), true);
  assert.deepEqual(fs.readdirSync(root), []);
  if (POSIX) {
    const elsewhere = h.tempDir('plugin-remove-target-');
    fs.writeFileSync(path.join(elsewhere, 'keep.txt'), 'mine');
    fs.symlinkSync(elsewhere, dir);
    assert.equal(await plugin.remove(dir), true);
    assert.deepEqual(fs.readdirSync(elsewhere), ['keep.txt']);
  }
});

test('inspect: a missing folder is missing, a file in its place is drift', async () => {
  const root = h.tempDir('plugin-inspect-');
  const dir = plugin.pluginDirOf(root);
  const files = plugin.renderFiles(options(root));
  assert.equal((await plugin.inspect(dir, files)).state, 'missing');
  fs.writeFileSync(dir, 'x');
  assert.equal((await plugin.inspect(dir, files)).state, 'drift');
  await plugin.write(root, dir, files);
  assert.equal((await plugin.inspect(dir, files)).state, 'ok');
});
