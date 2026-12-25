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

const { spawnSync } = require('node:child_process');
const { execFileSync } = require('node:child_process');

const projectOf = (name) => {
  const dir = tempDir(`test-settings-read-${name}-`);
  const config = path.join(dir, 'claude');
  const project = path.join(dir, 'proj');
  fs.mkdirSync(config, { recursive: true });
  fs.mkdirSync(path.join(project, '.claude'), { recursive: true });
  return { dir, config, project, shared: path.join(project, '.claude', 'settings.json'), local: path.join(project, '.claude', 'settings.local.json') };
};

test('read merges the user file and the project files in the CLI order (a trusted folder); a non-boolean is ignored; a broken file reads as nothing', async () => {
  const { config, project, local } = projectOf('merge');
  assert.deepEqual(await settings.read({ configDir: config, cwd: project, trusted: true }), {}, 'no file, no key');
  fs.writeFileSync(path.join(config, 'settings.json'), '{"switchModelsOnFlag":false,"ultracode":true,"promptCacheTtl":"1h"}');
  fs.writeFileSync(local, '{"switchModelsOnFlag":true,"ultracode":"yes","promptCacheTtl":"forever"}');
  assert.deepEqual(await settings.read({ configDir: config, cwd: project, trusted: true }), { switchModelsOnFlag: true, ultracode: true, promptCacheTtl: '1h' }, 'the local file wins; a wrong type or value is ignored');
  fs.writeFileSync(path.join(config, 'settings.json'), 'not json');
  assert.deepEqual(await settings.read({ configDir: config }), {});
});

test('read: the project files of an untrusted folder are ignored (decision 24); the user file is still read', async () => {
  const { config, project, shared, local } = projectOf('untrusted');
  fs.writeFileSync(path.join(config, 'settings.json'), '{"ultracode":true}');
  fs.writeFileSync(shared, '{"switchModelsOnFlag":false}');
  fs.writeFileSync(local, '{"promptCacheTtl":"5m"}');
  assert.deepEqual(await settings.read({ configDir: config, cwd: project }), { ultracode: true }, 'trust unknown is no trust');
  assert.deepEqual(await settings.read({ configDir: config, cwd: project, trusted: false }), { ultracode: true });
  assert.deepEqual(await settings.read({ configDir: config, cwd: project, trusted: 'yes' }), { ultracode: true }, 'only the boolean true counts');
  assert.deepEqual(await settings.read({ configDir: config, cwd: project, trusted: true }), { ultracode: true, switchModelsOnFlag: false, promptCacheTtl: '5m' });
});

test('F-14: a project file that is a link to /dev/zero (or any device) cannot exhaust memory: the read ends at once with nothing', { skip: process.platform === 'win32' }, () => {
  const { config, project, local } = projectOf('zero');
  fs.symlinkSync('/dev/zero', local);
  // In a child with a small heap and a time limit, so a failure cannot take the runner down.
  const script = `require(${JSON.stringify(path.resolve(__dirname, '..', '..', 'src', 'core', 'claude-settings.js'))}).read({ configDir: ${JSON.stringify(config)}, cwd: ${JSON.stringify(project)}, trusted: true }).then((r) => { console.log(JSON.stringify(r)); process.exit(0); }, () => process.exit(3));`;
  const run = spawnSync(process.execPath, ['--max-old-space-size=128', '-e', script], { timeout: 8000, encoding: 'utf8', killSignal: 'SIGKILL' });
  assert.equal(run.status, 0, `status ${run.status}, signal ${run.signal}: ${String(run.stderr).split('\n')[0].slice(0, 120)}`);
  assert.equal(run.stdout.trim(), '{}');
});

test('the bounded reader refuses a link (even to a valid file), a FIFO, a device, a directory and a file over 1 MiB, and reads a regular file; a FIFO nobody writes to does not block', { skip: process.platform === 'win32' }, async () => {
  const { project, shared, local } = projectOf('bounded');
  const valid = path.join(project, 'valid.json');
  fs.writeFileSync(valid, '{"switchModelsOnFlag":true}');
  fs.writeFileSync(shared, '{"switchModelsOnFlag":true}');
  assert.equal(await settings.boundedText(shared), '{"switchModelsOnFlag":true}', 'a normal file is read');
  fs.symlinkSync(valid, local);
  await assert.rejects(settings.boundedText(local), { code: 'ELOOP' }, 'a link to a valid file is refused');
  const fifo = path.join(project, 'fifo.json');
  execFileSync('mkfifo', [fifo]);
  const started = Date.now();
  await assert.rejects(settings.boundedText(fifo, { timeoutMs: 500 }), { code: 'ENOTFILE' });
  assert.ok(Date.now() - started < 1500, 'a pipe nobody writes to never blocks');
  await assert.rejects(settings.boundedText('/dev/zero'), { code: 'ENOTFILE' });
  await assert.rejects(settings.boundedText(project), { code: 'ENOTFILE' });
  const big = path.join(project, 'big.json');
  fs.writeFileSync(big, Buffer.alloc(2 * 1024 * 1024, 0x20));
  await assert.rejects(settings.boundedText(big), { code: 'ETOOBIG' }, 'a 2 MiB file');
  const edge = path.join(project, 'edge.json');
  fs.writeFileSync(edge, Buffer.alloc(settings.MAX_BYTES, 0x20));
  assert.equal((await settings.boundedText(edge)).length, settings.MAX_BYTES, 'exactly 1 MiB is read');
  fs.writeFileSync(edge, Buffer.alloc(settings.MAX_BYTES + 1, 0x20));
  await assert.rejects(settings.boundedText(edge), { code: 'ETOOBIG' }, 'one byte more is not');
});

test('read: every odd project file reads as absent with one quiet line; the user file keeps the same bounds, a link into the config folder is followed, one outside is not', { skip: process.platform === 'win32' }, async () => {
  const { dir, config, project, shared, local } = projectOf('odd');
  const lines = [];
  fs.symlinkSync('/dev/zero', local);
  fs.writeFileSync(shared, Buffer.alloc(2 * 1024 * 1024, 0x20));
  assert.deepEqual(await settings.read({ configDir: config, cwd: project, trusted: true, log: (l) => lines.push(l) }), {});
  assert.deepEqual(lines.sort(), ['settings: settings.json ignored (ETOOBIG)', 'settings: settings.local.json ignored (ELOOP)']);
  fs.writeFileSync(path.join(config, 'settings.json'), Buffer.alloc(2 * 1024 * 1024, 0x20));
  assert.deepEqual(await settings.read({ configDir: config }), {}, 'a 2 MiB user file is unreadable');
  fs.rmSync(path.join(config, 'settings.json'));
  const inner = path.join(config, 'real.json');
  fs.writeFileSync(inner, '{"ultracode":true}');
  fs.symlinkSync(inner, path.join(config, 'settings.json'));
  assert.deepEqual(await settings.read({ configDir: config }), { ultracode: true }, 'a link inside the config folder is a deliberate layout');
  fs.rmSync(path.join(config, 'settings.json'));
  const outside = path.join(dir, 'elsewhere.json');
  fs.writeFileSync(outside, '{"ultracode":true}');
  fs.symlinkSync(outside, path.join(config, 'settings.json'));
  assert.deepEqual(await settings.read({ configDir: config }), {}, 'a link outside it is not');
});

test('write: a settings file over 1 MiB or a device is refused and left alone (the same bounded reader)', { skip: process.platform === 'win32' }, async () => {
  const { config, file } = fresh('bigwrite');
  fs.writeFileSync(file, Buffer.alloc(2 * 1024 * 1024, 0x20));
  assert.deepEqual(await settings.write({ configDir: config, key: KEY, value: true }), { ok: false, reason: 'parse' });
  assert.equal(fs.statSync(file).size, 2 * 1024 * 1024);
  assert.deepEqual(fs.readdirSync(config), ['settings.json'], 'no backup, no temporary file');
});

test('write: the untouched keys come back byte for byte (big numbers, 1.0, escapes, number-like names, order); a key present twice is refused', async () => {
  const { config, file } = fresh('splice');
  const original = '{\n  "big": 12345678901234567890,\n  "one": 1.0,\n  "esc": "\\u00e9\\u003c",\n  "2": "b",\n  "1": "a"\n}\n';
  fs.writeFileSync(file, original);
  await settings.write({ configDir: config, key: KEY, value: true });
  assert.equal(fs.readFileSync(file, 'utf8'), original.replace('\n}\n', ',\n  "switchModelsOnFlag": true\n}\n'));
  await settings.write({ configDir: config, key: KEY, value: false });
  assert.equal(fs.readFileSync(file, 'utf8'), original.replace('\n}\n', ',\n  "switchModelsOnFlag": false\n}\n'), 'a present key is replaced in place');
  const twice = fresh('twice');
  const text = '{"a":{"switchModelsOnFlag":true},"switchModelsOnFlag":true}';
  fs.writeFileSync(twice.file, text);
  assert.deepEqual(await settings.write({ configDir: twice.config, key: KEY, value: false }), { ok: false, reason: 'parse' });
  assert.equal(fs.readFileSync(twice.file, 'utf8'), text);
});

test('write: two writes at the same moment keep both keys (one at a time per file); promptCacheTtl takes 5m or 1h only; ultracode is read only', async () => {
  const { config, file } = fresh('race');
  fs.writeFileSync(file, '{\n  "permissions": { "deny": ["Bash(rm *)"] }\n}\n');
  const results = await Promise.all([settings.write({ configDir: config, key: KEY, value: false }), settings.write({ configDir: config, key: 'promptCacheTtl', value: '1h' })]);
  assert.deepEqual(results.map((r) => r.ok), [true, true]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { permissions: { deny: ['Bash(rm *)'] }, switchModelsOnFlag: false, promptCacheTtl: '1h' });
  for (const [key, value] of [['promptCacheTtl', '2h'], ['promptCacheTtl', true], ['ultracode', true], ['permissions', {}]]) assert.deepEqual(await settings.write({ configDir: config, key, value }), { ok: false, reason: 'key' }, key);
});

test('write: a missing file is created with mode 0600 and no backup; only the two keys of the panel with a boolean are written', async () => {
  const { config, file } = fresh('new');
  assert.deepEqual(await settings.write({ configDir: config, key: KEY, value: false }), { ok: true, changed: true });
  assert.equal(fs.readFileSync(file, 'utf8'), '{\n  "switchModelsOnFlag": false\n}\n');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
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

test('write: the mode of the file is kept (0640, 0600 and 0644 stay as they were)', { skip: process.platform === 'win32' && 'Windows has no POSIX permission bits' }, async () => {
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

test('the module uses async fs only, logs nothing, and names no key but those of the panel, the agent view switch and the auto-compact switch', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'core', 'claude-settings.js'), 'utf8');
  assert.doesNotMatch(source, /\b(readFileSync|writeFileSync|renameSync|copyFileSync|statSync|lstatSync|openSync|existsSync|mkdirSync|rmSync|unlinkSync)\b/);
  assert.doesNotMatch(source, /console\.|process\.std/);
  assert.deepEqual([...settings.READ_KEYS], ['switchModelsOnFlag', 'ultracode', 'promptCacheTtl']);
  assert.deepEqual([...settings.WRITE_KEYS], ['switchModelsOnFlag', 'promptCacheTtl', 'disableAgentView', 'autoCompactEnabled']);
});

test('write autoCompactEnabled: a boolean only; every other key kept, a first copy, a link out of the config folder and a file that is not plain JSON refused', async () => {
  const { config, file } = fresh('autocompact');
  const before = '{\n  "model": "opus",\n  "autoCompactEnabled": false,\n  "env": { "A": "1" }\n}\n';
  fs.writeFileSync(file, before);
  for (const value of ['true', 1, null, undefined]) assert.deepEqual(await settings.write({ configDir: config, key: 'autoCompactEnabled', value }), { ok: false, reason: 'key' }, String(value));
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'a refused value writes nothing');
  assert.deepEqual(await settings.write({ configDir: config, key: 'autoCompactEnabled', value: true }), { ok: true, changed: true });
  assert.equal(fs.readFileSync(file, 'utf8'), '{\n  "model": "opus",\n  "autoCompactEnabled": true,\n  "env": { "A": "1" }\n}\n', 'only the value changed, in place');
  assert.equal(fs.readFileSync(`${file}${settings.BACKUP_SUFFIX}`, 'utf8'), before);
  assert.deepEqual(await settings.write({ configDir: config, key: 'autoCompactEnabled', value: true }), { ok: true, changed: false }, 'already so: nothing written');
  fs.writeFileSync(file, '{ // a comment\n "autoCompactEnabled": false }');
  assert.deepEqual(await settings.write({ configDir: config, key: 'autoCompactEnabled', value: true }), { ok: false, reason: 'parse' });
  const outside = fresh('autocompact-out');
  const target = path.join(tempDir('test-settings-autocompact-target-'), 'settings.json');
  fs.writeFileSync(target, '{"autoCompactEnabled":false}');
  fs.symlinkSync(target, outside.file);
  assert.deepEqual(await settings.write({ configDir: outside.config, key: 'autoCompactEnabled', value: true }), { ok: false, reason: 'link' });
  assert.equal(fs.readFileSync(target, 'utf8'), '{"autoCompactEnabled":false}');
});

test('write: a change made by another process between the read and the rename is not lost (F-15): the file is re-read, the write retried; after three changes it gives up with `changed`', async () => {
  const { config, file } = fresh('xproc');
  fs.writeFileSync(file, '{\n  "permissions": { "deny": ["Bash(rm *)"] }\n}\n');
  const realCopy = fs.promises.copyFile;
  let injected = 0;
  fs.promises.copyFile = async (...args) => {
    const done = await realCopy(...args);
    if (injected < 1) {
      injected += 1;
      fs.writeFileSync(file, '{\n  "permissions": { "deny": ["Bash(rm *)"] },\n  "theme": "dark"\n}\n');
    }
    return done;
  };
  try {
    assert.deepEqual(await settings.write({ configDir: config, key: KEY, value: false }), { ok: true, changed: true });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { permissions: { deny: ['Bash(rm *)'] }, theme: 'dark', switchModelsOnFlag: false }, 'the other writer\'s key survived');
    fs.promises.copyFile = realCopy;
    const realStat = fs.promises.stat;
    let n = 0;
    fs.promises.stat = async (...args) => {
      const st = await realStat(...args);
      n += 1;
      fs.writeFileSync(file, `{"theme":"dark","n":${n}}`);
      return st;
    };
    try {
      fs.writeFileSync(file, '{"theme":"dark"}');
      assert.deepEqual(await settings.write({ configDir: config, key: KEY, value: true }), { ok: false, reason: 'changed' });
      assert.equal(n, 3, 'three tries');
    } finally {
      fs.promises.stat = realStat;
    }
  } finally {
    fs.promises.copyFile = realCopy;
  }
});

test('write: the spliced text must change only the key asked for: a nested key of the same name is never rewritten (F-18)', async () => {
  const { config, file } = fresh('nested');
  const text = '{"switchModelsOnFlag":1,"env":{"switchModelsOnFlag":true}}';
  fs.writeFileSync(file, text);
  assert.deepEqual(await settings.write({ configDir: config, key: KEY, value: false }), { ok: false, reason: 'parse' });
  assert.equal(fs.readFileSync(file, 'utf8'), text);
});

/** Runs `fn` with a rename onto `file` that fails as Windows does while the file is open elsewhere, `times` times (`before(n)` runs at each). */
async function busyRename(file, times, fn, before = () => {}) {
  const real = fs.promises.rename;
  let tries = 0;
  fs.promises.rename = async (from, to) => {
    if (to === file && tries < times) {
      tries += 1;
      before(tries);
      throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
    }
    return real(from, to);
  };
  try {
    return await fn();
  } finally {
    fs.promises.rename = real;
  }
}

test('write: a rename that Windows refuses for a moment is tried again; one that stays refused fails and leaves no temporary file', async () => {
  const { config, file } = fresh('busy');
  fs.writeFileSync(file, '{"model":"opus"}');
  const passing = await busyRename(file, 2, () => settings.write({ configDir: config, key: KEY, value: true }));
  assert.deepEqual(passing, { ok: true, changed: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { model: 'opus', [KEY]: true });
  const stuck = await busyRename(file, Infinity, () => settings.write({ configDir: config, key: KEY, value: false }));
  assert.deepEqual(stuck, { ok: false, reason: 'write' });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8'))[KEY], true, 'the file is left as it was');
  assert.deepEqual(fs.readdirSync(config).filter((n) => n.endsWith('.tmp')), []);
});

test('write: a file another process changed while the rename was refused is read again, not overwritten', async () => {
  const { config, file } = fresh('busy-changed');
  fs.writeFileSync(file, '{"model":"opus"}');
  const out = await busyRename(file, 1, () => settings.write({ configDir: config, key: KEY, value: true }), () => fs.writeFileSync(file, '{"model":"haiku"}'));
  assert.deepEqual(out, { ok: true, changed: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { model: 'haiku', [KEY]: true });
});
