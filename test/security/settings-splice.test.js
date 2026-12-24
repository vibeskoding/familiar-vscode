'use strict';
// Independent security review, round 13b (fix/settings-read 8190744): the new `splice` edits the text of the user's settings file with a pattern, not a
// parser. Tests marked F-18 assert the SECURE behaviour (only the top-level key changes, every other byte stays, or the file is refused) and FAIL
// where the pattern edits the wrong place. Controls stay green. No product code is changed here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const settings = require('../../src/core/claude-settings');
const { tempDir, cleanup } = require('../core/helpers');

test.after(cleanup);

const fresh = (text) => {
  const config = path.join(tempDir('test-splice-'), 'claude');
  fs.mkdirSync(config, { recursive: true });
  const file = path.join(config, 'settings.json');
  fs.writeFileSync(file, text);
  return { config, file };
};

/** The write either refuses (and the file is untouched) or changes exactly the one top-level key. */
async function assertOnlyTopLevelChanged(text, key, value) {
  const { config, file } = fresh(text);
  const before = JSON.parse(text);
  const result = await settings.write({ configDir: config, key, value });
  const after = fs.readFileSync(file, 'utf8');
  if (!result.ok) {
    assert.equal(after, text, 'a refused write leaves the file as it was');
    return;
  }
  const expected = { ...before, [key]: value };
  assert.deepEqual(JSON.parse(after), expected, `the write reported ok but the file is ${after.replace(/\s+/g, ' ')}`);
}

test('F-18 MEDIUM: a top-level key of another type must not make the pattern rewrite a nested key of the same name', async () => {
  await assertOnlyTopLevelChanged('{"switchModelsOnFlag":1,"env":{"switchModelsOnFlag":true}}', 'switchModelsOnFlag', false);
});

test('F-18 MEDIUM: a null top-level value and a nested copy in an array of objects', async () => {
  await assertOnlyTopLevelChanged('{\n  "promptCacheTtl": null,\n  "hooks": [ { "promptCacheTtl": "5m" } ]\n}\n', 'promptCacheTtl', '1h');
});

test('control: ordinary files change only the one key; a duplicate name is refused; a missing key is added; formatting is kept', async () => {
  await assertOnlyTopLevelChanged('{\n  "a": 1,\n  "switchModelsOnFlag": true\n}\n', 'switchModelsOnFlag', false);
  await assertOnlyTopLevelChanged('{"a":1}', 'promptCacheTtl', '1h');
  await assertOnlyTopLevelChanged('{}\n', 'promptCacheTtl', '5m');
  await assertOnlyTopLevelChanged('{\n  "promptCacheTtl": "5m",\n  "x": {"promptCacheTtl": "5m"}\n}\n', 'promptCacheTtl', '1h');
  const { config, file } = fresh('{\r\n\t"permissions": {"deny": ["Bash(rm *)"]}\r\n}\r\n');
  assert.equal((await settings.write({ configDir: config, key: 'switchModelsOnFlag', value: false })).ok, true);
  assert.equal(fs.readFileSync(file, 'utf8'), '{\r\n\t"permissions": {"deny": ["Bash(rm *)"]},\r\n\t"switchModelsOnFlag": false\r\n}\r\n');
});

test('control: the reader refuses a device, a pipe, a link and a file over 1 MiB, and gives up quietly', { skip: process.platform === 'win32' }, async () => {
  const dir = tempDir('test-splice-read-');
  const project = path.join(dir, 'p');
  const config = path.join(dir, 'c');
  fs.mkdirSync(path.join(project, '.claude'), { recursive: true });
  fs.mkdirSync(config, { recursive: true });
  fs.symlinkSync('/dev/zero', path.join(project, '.claude', 'settings.local.json'));
  fs.writeFileSync(path.join(project, '.claude', 'settings.json'), `{"promptCacheTtl":"1h","pad":"${'x'.repeat(2 * 1024 * 1024)}"}`);
  assert.deepEqual(await settings.read({ configDir: config, cwd: project, trusted: true }), {});
  assert.deepEqual(await settings.read({ configDir: config, cwd: project, trusted: false }), {}, 'untrusted: project files are not read at all');
});
