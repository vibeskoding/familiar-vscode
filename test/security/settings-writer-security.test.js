'use strict';
// Independent security review, round 13: the shared writer of the CLI's user settings file (src/core/claude-settings.js, used by the menu toggle
// `switchModelsOnFlag` and the footer clock's `promptCacheTtl`). Tests named F-14 to F-17 assert the SECURE behaviour and FAIL where the writer or
// reader breaks; every other test is a control that must stay green. They use only folders under .cache and never touch the real ~/.claude.
// No product code is changed here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('node:child_process');
const settings = require('../../src/core/claude-settings');
const { tempDir, cleanup } = require('../core/helpers');

test.after(cleanup);

const WRITER = path.resolve(__dirname, '..', '..', 'src', 'core', 'claude-settings.js');
const fresh = (name) => {
  const config = path.join(tempDir(`test-settings-sec-${name}-`), 'claude');
  fs.mkdirSync(config, { recursive: true });
  return { config, file: path.join(config, 'settings.json') };
};
const readText = (file) => fs.readFileSync(file, 'utf8');

test('F-14 HIGH: a repository that links .claude/settings.local.json to /dev/zero must not exhaust the memory of the extension host (read of project files)', { skip: process.platform === 'win32' }, () => {
  const dir = tempDir('test-settings-sec-zero-');
  const project = path.join(dir, 'proj');
  const config = path.join(dir, 'claude');
  fs.mkdirSync(path.join(project, '.claude'), { recursive: true });
  fs.mkdirSync(config, { recursive: true });
  fs.symlinkSync('/dev/zero', path.join(project, '.claude', 'settings.local.json'));
  // The call runs in a child with a small heap and a time limit, so a failure cannot take the test runner down.
  const script = `require(${JSON.stringify(WRITER)}).read({ configDir: ${JSON.stringify(config)}, cwd: ${JSON.stringify(project)} }).then((r) => { console.log(JSON.stringify(r)); process.exit(0); }, () => process.exit(0));`;
  const run = spawnSync(process.execPath, ['--max-old-space-size=128', '-e', script], { timeout: 8000, encoding: 'utf8', killSignal: 'SIGKILL' });
  assert.equal(run.status, 0, `the read of a device file ended with status ${run.status}, signal ${run.signal} (out of memory or never ends): ${String(run.stderr).split('\n')[0].slice(0, 120)}`);
  assert.equal(run.stdout.trim(), '{}', 'a project file that is not a regular file says nothing');
});

test('F-15 MEDIUM: two writes at the same moment (two windows, or the toggle and the lifetime popover) must keep both keys; today the later rename drops the other', async () => {
  let lost = 0;
  const rounds = 25;
  for (let i = 0; i < rounds; i += 1) {
    const { config, file } = fresh(`race${i}`);
    fs.writeFileSync(file, '{\n  "permissions": { "deny": ["Bash(rm *)"] }\n}\n');
    const [a, b] = await Promise.all([
      settings.write({ configDir: config, key: 'switchModelsOnFlag', value: false }),
      settings.write({ configDir: config, key: 'promptCacheTtl', value: '1h' }),
    ]);
    const json = JSON.parse(readText(file));
    const complete = json.switchModelsOnFlag === false && json.promptCacheTtl === '1h' && JSON.stringify(json.permissions) === '{"deny":["Bash(rm *)"]}';
    // A write that reports ok must be in the file; a refused one (the writer saw a change) is allowed to ask for a retry.
    const reported = [a, b].every((r) => r.ok === false) || complete;
    if (!reported) lost += 1;
  }
  assert.equal(lost, 0, `${lost} of ${rounds} rounds reported two successful writes but the file lost one of them (a lost update can also drop a permissions.deny rule written by the CLI)`);
});

test('F-16 LOW: the keys the writer does not touch must come back byte for byte (numbers, escapes and number-like names survive)', async () => {
  const { config, file } = fresh('lossy');
  const original = '{\n  "big": 12345678901234567890,\n  "one": 1.0,\n  "esc": "\\u00e9\\u003c",\n  "2": "b",\n  "1": "a"\n}\n';
  fs.writeFileSync(file, original);
  assert.equal((await settings.write({ configDir: config, key: 'promptCacheTtl', value: '5m' })).ok, true);
  const after = readText(file);
  for (const part of ['12345678901234567890', '1.0', '\\u00e9\\u003c']) assert.ok(after.includes(part), `lost ${part}: ${after.replace(/\n/g, ' ')}`);
  assert.ok(after.indexOf('"2"') < after.indexOf('"1"'), 'the order of the keys changed (the engine sorts number-like names first)');
});

test('F-17 LOW: the writer must accept only the keys a caller writes (switchModelsOnFlag, promptCacheTtl); ultracode has a reader but no writer caller', async () => {
  const { config } = fresh('keys');
  const result = await settings.write({ configDir: config, key: 'ultracode', value: true });
  assert.equal(result.ok, false, 'a third key can be written although no caller uses it');
});

test('control: invalid JSON, a non-object, a BOM and an array are refused and the file is untouched; the validators refuse a wrong value or key', async () => {
  for (const text of ['{ "a": 1, }', '[]', 'null', '﻿{}', '// comment\n{}', '']) {
    const { config, file } = fresh('bad');
    fs.writeFileSync(file, text);
    const result = await settings.write({ configDir: config, key: 'switchModelsOnFlag', value: true });
    if (text === '') assert.equal(result.ok, true, 'an empty file is a new file');
    else {
      assert.equal(result.ok, false, JSON.stringify(text));
      assert.equal(readText(file), text, 'untouched');
    }
  }
  const { config } = fresh('values');
  for (const [key, value] of [['promptCacheTtl', '2h'], ['promptCacheTtl', true], ['switchModelsOnFlag', 'yes'], ['switchModelsOnFlag', 1], ['__proto__', true], ['permissions', {}], ['env', { A: '1' }]]) {
    assert.deepEqual(await settings.write({ configDir: config, key, value }), { ok: false, reason: 'key' }, `${key}=${JSON.stringify(value)}`);
  }
  assert.equal(fs.existsSync(path.join(config, 'settings.json')), false, 'nothing was created');
});

test('control: other keys, indent, CRLF, final newline and mode are kept; a backup is made once and never replaced; no temporary file stays; an unchanged value writes nothing', async () => {
  const { config, file } = fresh('keep');
  fs.writeFileSync(file, '{\r\n\t"permissions": { "allow": ["Read"] },\r\n\t"hooks": {}\r\n}\r\n', { mode: 0o640 });
  assert.deepEqual(await settings.write({ configDir: config, key: 'promptCacheTtl', value: '1h' }), { ok: true, changed: true });
  const text = readText(file);
  assert.ok(text.startsWith('{\r\n\t"permissions"') && text.endsWith('}\r\n'), JSON.stringify(text));
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o640);
  const backup = `${file}.familiar-bak`;
  assert.equal(readText(backup), '{\r\n\t"permissions": { "allow": ["Read"] },\r\n\t"hooks": {}\r\n}\r\n');
  fs.writeFileSync(backup, 'MINE');
  await settings.write({ configDir: config, key: 'promptCacheTtl', value: '5m' });
  assert.equal(readText(backup), 'MINE', 'an existing backup is never replaced');
  const before = fs.statSync(file).mtimeMs;
  assert.deepEqual(await settings.write({ configDir: config, key: 'promptCacheTtl', value: '5m' }), { ok: true, changed: false });
  assert.equal(fs.statSync(file).mtimeMs, before);
  assert.deepEqual(fs.readdirSync(config).filter((n) => n.endsWith('.tmp')), []);
});

test('control: a settings.json that is a link outside the config folder, a dangling link and a link inside it', { skip: process.platform === 'win32' }, async () => {
  const outside = tempDir('test-settings-sec-outside-');
  const target = path.join(outside, 'dotfiles.json');
  fs.writeFileSync(target, '{"keep":true}');
  const { config, file } = fresh('link');
  fs.symlinkSync(target, file);
  assert.deepEqual(await settings.write({ configDir: config, key: 'switchModelsOnFlag', value: false }), { ok: false, reason: 'link' });
  assert.equal(readText(target), '{"keep":true}', 'nothing was written through the link');
  fs.rmSync(file);
  fs.symlinkSync(path.join(outside, 'missing.json'), file);
  assert.equal((await settings.write({ configDir: config, key: 'switchModelsOnFlag', value: false })).ok, false, 'dangling');
  fs.rmSync(file);
  const inner = path.join(config, 'real-settings.json');
  fs.writeFileSync(inner, '{"a":1}');
  fs.symlinkSync(inner, file);
  assert.equal((await settings.write({ configDir: config, key: 'switchModelsOnFlag', value: false })).ok, true);
  assert.equal(JSON.parse(readText(inner)).switchModelsOnFlag, false, 'a link into the config folder is a deliberate layout');
});

test('control: read ignores a wrong type, takes the project files over the user file and never throws', async () => {
  const dir = tempDir('test-settings-sec-read-');
  const config = path.join(dir, 'claude');
  const project = path.join(dir, 'proj');
  fs.mkdirSync(config, { recursive: true });
  fs.mkdirSync(path.join(project, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(config, 'settings.json'), '{"promptCacheTtl":"1h"}');
  fs.writeFileSync(path.join(project, '.claude', 'settings.json'), '{"promptCacheTtl":"forever"}');
  assert.deepEqual(await settings.read({ configDir: config, cwd: project }), { promptCacheTtl: '1h' });
  assert.deepEqual(await settings.read({ configDir: path.join(dir, 'none'), cwd: path.join(dir, 'none2') }), {});
});
