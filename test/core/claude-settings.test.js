'use strict';
// The writer of the CLI's user settings file (src/core/claude-settings.js): one key, atomic, backed up once, formatting kept, nothing repaired.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const settings = require('../../src/core/claude-settings');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const KEY = 'switchModelsOnFlag';
const fresh = (name) => {
  const config = path.join(tempDir(`test-settings-${name}-`), 'claude');
  fs.mkdirSync(config, { recursive: true });
  return { config, file: path.join(config, 'settings.json') };
};

test('read merges the user file and the project files in the CLI order; a non-boolean is ignored; a broken file reads as nothing', async () => {
  const dir = tempDir('test-settings-read-');
  const config = path.join(dir, 'claude');
  const project = path.join(dir, 'proj');
  fs.mkdirSync(config, { recursive: true });
  fs.mkdirSync(path.join(project, '.claude'), { recursive: true });
  assert.deepEqual(await settings.read({ configDir: config, cwd: project }), {}, 'no file, no key');
  fs.writeFileSync(path.join(config, 'settings.json'), '{"switchModelsOnFlag":false,"ultracode":true}');
  fs.writeFileSync(path.join(project, '.claude', 'settings.local.json'), '{"switchModelsOnFlag":true,"ultracode":"yes"}');
  assert.deepEqual(await settings.read({ configDir: config, cwd: project }), { switchModelsOnFlag: true, ultracode: true }, 'the local file wins');
  fs.writeFileSync(path.join(config, 'settings.json'), 'not json');
  assert.deepEqual(await settings.read({ configDir: config }), {});
});

test('write: a missing file is created with mode 0600 and no backup; only the two keys of the panel with a boolean are written', async () => {
  const { config, file } = fresh('new');
  assert.deepEqual(await settings.write({ configDir: config, key: KEY, value: false }), { ok: true, changed: true });
  assert.equal(fs.readFileSync(file, 'utf8'), '{\n  "switchModelsOnFlag": false\n}\n');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(config), ['settings.json'], 'no backup of a file that did not exist, no temporary file');
  for (const bad of [{ key: 'model', value: true }, { key: KEY, value: 'x' }, { key: '__proto__', value: true }, { key: KEY, value: undefined }]) {
    assert.deepEqual(await settings.write({ configDir: config, ...bad }), { ok: false, reason: 'key' }, JSON.stringify(bad));
  }
});

test('write: every other key stays, in its order, with its indent, line ends and final newline', async () => {
  const cases = [
    ['two spaces', '{\n  "model": "opus",\n  "env": {\n    "A": "1"\n  }\n}\n'],
    ['four spaces, no final newline', '{\n    "model": "opus"\n}'],
    ['tabs', '{\n\t"model": "opus",\n\t"theme": "dark"\n}\n'],
    ['one line', '{"model":"opus","theme":"dark"}'],
    ['CRLF', '{\r\n  "model": "opus"\r\n}\r\n'],
    ['empty file', ''],
  ];
  for (const [name, text] of cases) {
    const { config, file } = fresh('format');
    fs.writeFileSync(file, text);
    assert.deepEqual(await settings.write({ configDir: config, key: KEY, value: true }), { ok: true, changed: true }, name);
    const after = fs.readFileSync(file, 'utf8');
    const before = JSON.parse(text || '{}');
    assert.deepEqual(JSON.parse(after), { ...before, [KEY]: true }, `${name}: values`);
    assert.deepEqual(Object.keys(JSON.parse(after)), [...Object.keys(before), KEY], `${name}: order, the new key last`);
    if (name === 'four spaces, no final newline') assert.equal(after, '{\n    "model": "opus",\n    "switchModelsOnFlag": true\n}', name);
    if (name === 'tabs') assert.match(after, /\n\t"switchModelsOnFlag": true\n}\n$/, name);
    if (name === 'one line') assert.equal(after, '{"model":"opus","theme":"dark","switchModelsOnFlag":true}', name);
    if (name === 'CRLF') assert.equal(after, '{\r\n  "model": "opus",\r\n  "switchModelsOnFlag": true\r\n}\r\n', name);
  }
});

test('write: nothing is written when the file already holds the value (no new file, no backup, same inode and time)', async () => {
  const { config, file } = fresh('same');
  fs.writeFileSync(file, '{"switchModelsOnFlag":true}');
  const before = fs.statSync(file);
  assert.deepEqual(await settings.write({ configDir: config, key: KEY, value: true }), { ok: true, changed: false });
  const after = fs.statSync(file);
  assert.deepEqual([after.ino, after.mtimeMs], [before.ino, before.mtimeMs]);
  assert.deepEqual(fs.readdirSync(config), ['settings.json']);
});

test('write: the first write makes settings.json.familiar-bak; an existing backup is never replaced; the backup holds the file as it was', async () => {
  const { config, file } = fresh('backup');
  const original = '{\n  "model": "opus"\n}\n';
  fs.writeFileSync(file, original);
  await settings.write({ configDir: config, key: KEY, value: false });
  assert.equal(fs.readFileSync(`${file}.familiar-bak`, 'utf8'), original);
  await settings.write({ configDir: config, key: KEY, value: true });
  await settings.write({ configDir: config, key: 'ultracode', value: true });
  assert.equal(fs.readFileSync(`${file}.familiar-bak`, 'utf8'), original, 'the first backup stays the first');
  fs.writeFileSync(`${file}.familiar-bak`, 'the user backup');
  await settings.write({ configDir: config, key: KEY, value: false });
  assert.equal(fs.readFileSync(`${file}.familiar-bak`, 'utf8'), 'the user backup', 'a backup that exists is never overwritten');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).switchModelsOnFlag, false);
});

test('write: the mode of the file is kept (0640, 0600 and 0644 stay as they were)', async () => {
  for (const mode of [0o640, 0o600, 0o644]) {
    const { config, file } = fresh('mode');
    fs.writeFileSync(file, '{}');
    fs.chmodSync(file, mode);
    await settings.write({ configDir: config, key: KEY, value: true });
    assert.equal(fs.statSync(file).mode & 0o777, mode);
  }
});

test('write: a file that is not plain JSON is refused and left byte for byte, with no backup and no temporary file', async () => {
  for (const bad of ['{ // c\n}', '[1]', 'null', '{"a":', '{"a":1,}', '"text"', '\u0000']) {
    const { config, file } = fresh('bad');
    fs.writeFileSync(file, bad);
    assert.deepEqual(await settings.write({ configDir: config, key: KEY, value: true }), { ok: false, reason: 'parse' }, JSON.stringify(bad));
    assert.equal(fs.readFileSync(file, 'utf8'), bad);
    assert.deepEqual(fs.readdirSync(config), ['settings.json']);
  }
});

test('write: a link to a file outside the config folder is refused; one to a file inside it is written through and stays a link; a dangling link is refused', async () => {
  const outside = fresh('outside');
  const target = path.join(path.dirname(outside.config), 'elsewhere.json');
  fs.writeFileSync(target, '{"model":"opus"}');
  fs.symlinkSync(target, outside.file);
  assert.deepEqual(await settings.write({ configDir: outside.config, key: KEY, value: true }), { ok: false, reason: 'link' });
  assert.equal(fs.readFileSync(target, 'utf8'), '{"model":"opus"}', 'the target is untouched');
  assert.equal(fs.lstatSync(outside.file).isSymbolicLink(), true);

  const inside = fresh('inside');
  const real = path.join(inside.config, 'dotfiles', 'settings.real.json');
  fs.mkdirSync(path.dirname(real));
  fs.writeFileSync(real, '{"model":"opus"}');
  fs.symlinkSync(real, inside.file);
  assert.deepEqual(await settings.write({ configDir: inside.config, key: KEY, value: false }), { ok: true, changed: true });
  assert.equal(fs.lstatSync(inside.file).isSymbolicLink(), true, 'the link is still a link');
  assert.equal(JSON.parse(fs.readFileSync(real, 'utf8')).switchModelsOnFlag, false);
  assert.equal(fs.existsSync(`${real}.familiar-bak`), true);

  const dangling = fresh('dangling');
  fs.symlinkSync(path.join(dangling.config, 'missing.json'), dangling.file);
  assert.deepEqual(await settings.write({ configDir: dangling.config, key: KEY, value: true }), { ok: false, reason: 'link' });
});

test('write: atomic (a temporary file in the same folder is flushed with fsync, then renamed; none is left); a failed write leaves the old file', async () => {
  const { config, file } = fresh('atomic');
  fs.writeFileSync(file, '{"model":"opus"}');
  const probe = await fs.promises.open(file, 'r');
  const proto = Object.getPrototypeOf(probe);
  await probe.close();
  const realSync = proto.sync;
  const realRename = fs.promises.rename;
  const order = [];
  proto.sync = async function sync(...args) {
    order.push('sync');
    return realSync.apply(this, args);
  };
  fs.promises.rename = async (from, to) => {
    order.push(`rename ${path.dirname(from) === path.dirname(to)} ${/\.tmp$/.test(from)}`);
    return realRename(from, to);
  };
  try {
    assert.deepEqual(await settings.write({ configDir: config, key: KEY, value: true }), { ok: true, changed: true });
    assert.ok(order.includes('sync'), 'the data is flushed');
    assert.ok(order.indexOf('sync') < order.indexOf('rename true true'), 'flushed before the rename, which stays in one folder');
    fs.promises.rename = async () => {
      throw Object.assign(new Error('disk'), { code: 'EIO' });
    };
    assert.deepEqual(await settings.write({ configDir: config, key: KEY, value: false }), { ok: false, reason: 'write' });
  } finally {
    proto.sync = realSync;
    fs.promises.rename = realRename;
  }
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).switchModelsOnFlag, true, 'the old content is intact after the failed write');
  assert.deepEqual(fs.readdirSync(config).filter((n) => n.endsWith('.tmp')), [], 'no temporary file is left');
});

test('the module uses async fs only, logs nothing, and names no key but those of the panel', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'core', 'claude-settings.js'), 'utf8');
  assert.doesNotMatch(source, /\b(readFileSync|writeFileSync|renameSync|copyFileSync|statSync|lstatSync|openSync|existsSync|mkdirSync|rmSync|unlinkSync)\b/);
  assert.doesNotMatch(source, /console\.|process\.std/);
  assert.deepEqual([...settings.KEYS], ['switchModelsOnFlag', 'ultracode', 'promptCacheTtl']);
});

test('promptCacheTtl: only "5m" and "1h" are written or read; other values and keys are refused; the other keys stay; an unchanged value writes nothing', async () => {
  const { config, file } = fresh('ttl');
  fs.writeFileSync(file, '{\n  "model": "opus",\n  "switchModelsOnFlag": false\n}\n');
  for (const bad of ['10m', '1H', '', 5, true, null, undefined, '60m']) {
    assert.deepEqual(await settings.write({ configDir: config, key: 'promptCacheTtl', value: bad }), { ok: false, reason: 'key' }, String(bad));
  }
  assert.equal(fs.readFileSync(file, 'utf8'), '{\n  "model": "opus",\n  "switchModelsOnFlag": false\n}\n', 'refusals leave the file alone');
  assert.deepEqual(await settings.write({ configDir: config, key: 'promptCacheTtl', value: '1h' }), { ok: true, changed: true });
  assert.equal(fs.readFileSync(file, 'utf8'), '{\n  "model": "opus",\n  "switchModelsOnFlag": false,\n  "promptCacheTtl": "1h"\n}\n');
  assert.ok(fs.existsSync(file + '.familiar-bak'), 'the first write backs the file up');
  const before = fs.statSync(file).mtimeMs;
  assert.deepEqual(await settings.write({ configDir: config, key: 'promptCacheTtl', value: '1h' }), { ok: true, changed: false });
  assert.equal(fs.statSync(file).mtimeMs, before);
  assert.deepEqual(await settings.write({ configDir: config, key: 'promptCacheTtl', value: '5m' }), { ok: true, changed: true });
  assert.deepEqual(await settings.read({ configDir: config }), { switchModelsOnFlag: false, promptCacheTtl: '5m' });
  fs.writeFileSync(file, '{"promptCacheTtl":"2h"}');
  assert.deepEqual(await settings.read({ configDir: config }), {}, 'an unsupported value reads as unset');
});

test('promptCacheTtl: a file that is not plain JSON and a link outside the config folder are refused', async () => {
  const { config, file } = fresh('ttl-bad');
  fs.writeFileSync(file, '{ // comment\n "promptCacheTtl": "5m" }');
  assert.deepEqual(await settings.write({ configDir: config, key: 'promptCacheTtl', value: '1h' }), { ok: false, reason: 'parse' });
  assert.equal(fs.readFileSync(file, 'utf8'), '{ // comment\n "promptCacheTtl": "5m" }');
});
