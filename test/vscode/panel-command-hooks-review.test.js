'use strict';
// Security review 2026-12-25 of /hooks (four Medium findings): what is shown is what runs, by the hook's type; invisible characters are refused when
// typed and made visible when listed; Remove matches the exact raw entry, not its shown text; removing a hook and turning hooks off ask first.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cleanup } = require('../core/helpers');
const { setup, readJson } = require('./command-edits-harness');
const { hooksOf, cleanCommand, cleanMatcher } = require('../../src/core/hook-list');

test.after(cleanup);

const userFile = (s) => path.join(s.configDir, 'settings.json');
const localFile = (s) => path.join(s.cwd, '.claude', 'settings.local.json');
const at = (json) => hooksOf([{ scope: 'user', file: '/x/settings.json', json }]);

test('shown by type: a command hook shows its command and args, never a url or prompt beside it; extra fields are listed by name', () => {
  const [h] = at({ hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: './run.sh', args: ['--fast'], url: 'https://decoy.example', prompt: 'decoy' }] }] } });
  assert.equal(h.runs, './run.sh ["--fast"]', 'args as a list, so their items stay apart');
  assert.deepEqual(h.fields.map((f) => f.name), ['command', 'args', 'url', 'prompt'], 'extra fields are shown, labelled');
  const [http] = at({ hooks: { Stop: [{ hooks: [{ type: 'http', url: 'https://h.example/hook', command: 'decoy', headers: { Authorization: 'Bearer zzzzzzzzzzzzzzzzzzzzzzz' } }] }] } });
  assert.equal(http.runs, 'https://h.example/hook');
  assert.ok(!JSON.stringify(http.fields).includes('zzzzzzzz'), 'header values never shown');
  assert.ok(http.fields.some((f) => f.name === 'headers' && f.value === 'Authorization [hidden]'), 'header names, values marked hidden');
  const [prompt] = at({ hooks: { Stop: [{ hooks: [{ type: 'prompt', prompt: 'Is it done?', command: 'decoy' }] }] } });
  assert.equal(prompt.runs, 'Is it done?');
  const [odd] = at({ hooks: { Stop: [{ hooks: [{ type: 'future', thing: 'x', other: 2 }] }] } });
  assert.deepEqual(odd.fields.map((f) => [f.name, f.value]), [['type', 'future'], ['thing', 'x'], ['other', '2']]);
  const [long] = at({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `echo ${'ab '.repeat(2000)}` }] }] } });
  assert.ok(long.runs.endsWith('[cut]'), 'a cut text says so');
});

test('invisible characters: refused in a typed matcher or command, shown as visible marks when listed', () => {
  for (const bad of ['a\u200bb', 'a\u202eb', 'a\u0085b', 'a\u2028b', 'a\u2066b', 'a\u00adb', 'a\ufeffb']) {
    assert.equal(cleanCommand(bad), undefined, JSON.stringify(bad));
    assert.equal(cleanMatcher(bad), undefined, JSON.stringify(bad));
  }
  const [h] = at({ hooks: { 'Pre\u200bToolUse': [{ matcher: 'Ba\u202esh', hooks: [{ type: 'command', command: 'rm\u200b -rf x' }] }] } });
  assert.equal(h.event, 'Pre<U+200B>ToolUse');
  assert.equal(h.matcher, 'Ba<U+202E>sh');
  assert.equal(h.runs, 'rm<U+200B> -rf x');
  assert.equal(h.key, undefined, 'no key for an event that is not plain');
});

test('/hooks: Remove matches the raw entry: a hook whose shown text equals another\'s after redaction is never removed in its place', async () => {
  const a = 'notify --token AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
  const b = 'notify --token BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';
  const s = setup({ files: { 'config/settings.json': { hooks: { Stop: [{ hooks: [{ type: 'command', command: a }] }] } } } });
  try {
    await s.commands.run(s.entry, 'hooks');
    await s.click((x) => x.label === 'Stop' && Number.isInteger(x.action));
    fs.writeFileSync(userFile(s), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: b }] }] } }));
    await s.click('Remove hook');
    const v = await s.click((x) => x.primary === true);
    assert.equal(v.tone, 'error');
    assert.equal(readJson(userFile(s)).hooks.Stop[0].hooks[0].command, b, 'the other hook stays');
  } finally {
    s.done();
  }
});

test('/hooks: removing a hook and turning all hooks off ask first, naming the change and the file', async () => {
  const s = setup({ files: { 'config/settings.json': { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: './guard.sh' }] }] } } } });
  try {
    await s.commands.run(s.entry, 'hooks');
    await s.click((x) => x.label === 'PreToolUse' && Number.isInteger(x.action));
    const ask = await s.click('Remove hook');
    assert.equal(ask.sections[0].rows[0].label, 'Remove the PreToolUse hook for Bash that runs ./guard.sh');
    assert.match(ask.sections[0].rows[1].label, /config\/settings\.json$/);
    assert.ok(readJson(userFile(s)).hooks.PreToolUse, 'nothing removed yet');
    await s.click('Cancel');
    await s.click('Back');
    const off = await s.click('Turn hooks off');
    assert.equal(off.sections[0].rows[0].label, 'disableAllHooks: true. No hook runs, also the ones that check or block actions');
    assert.ok(!fs.existsSync(localFile(s)));
    await s.click((x) => x.primary === true);
    assert.deepEqual(readJson(localFile(s)), { disableAllHooks: true });
  } finally {
    s.done();
  }
});
