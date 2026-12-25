'use strict';
// The editable /hooks view (docs/command-views.md): the hooks with their text redacted, Remove of the exact entry in the file it was read from, Add in
// four steps that always asks, turning all hooks off and on, an event key that is not plain, an untrusted folder and a file that cannot be written.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cleanup } = require('../core/helpers');
const { setup, readJson } = require('./command-edits-harness');
const { EVENTS, cleanCommand, cleanMatcher } = require('../../src/core/hook-list');

test.after(cleanup);

const TOKEN = ['ghp', '_', 'Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2'].join('');
const userFile = (s) => path.join(s.configDir, 'settings.json');
const localFile = (s) => path.join(s.cwd, '.claude', 'settings.local.json');
const HOOKS = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `notify --token ${TOKEN}` }, { type: 'command', command: './check.sh <b>x</b>' }] }], Stop: [{ hooks: [{ type: 'http', url: 'https://h.example/hook' }] }] } };

test('typed values: a matcher may be empty, a command may not; neither may span lines', () => {
  assert.equal(cleanMatcher(''), '');
  assert.equal(cleanMatcher(' Edit|Write '), 'Edit|Write');
  assert.equal(cleanMatcher('a\nb'), undefined);
  assert.equal(cleanCommand(''), undefined);
  assert.equal(cleanCommand('echo hi'), 'echo hi');
  assert.equal(cleanCommand('echo\nrm -rf ~'), undefined);
  assert.equal(EVENTS.length, 35);
});

test('/hooks: every hook with type and file; the detail shows what it runs with the token masked; Remove takes out exactly that one', async () => {
  const s = setup({ files: { 'config/settings.json': HOOKS } });
  try {
    await s.commands.run(s.entry, 'hooks');
    const v = s.view();
    assert.deepEqual(v.sections[1].rows.map((r) => [r.label, r.hint, r.chips.map((c) => c.text)]), [['PreToolUse', 'Bash', ['command', 'User']], ['PreToolUse', 'Bash', ['command', 'User']], ['Stop', '', ['http', 'User']]]);
    assert.ok(!JSON.stringify(s.posted).includes(TOKEN));
    const detail = await s.click((x) => x.label === 'PreToolUse' && Number.isInteger(x.action));
    assert.equal(detail.sections[0].rows[0].label, 'notify --token [redacted]');
    await s.click('Remove hook');
    await s.click((x) => x.primary === true);
    assert.deepEqual(readJson(userFile(s)).hooks.PreToolUse, [{ matcher: 'Bash', hooks: [{ type: 'command', command: './check.sh <b>x</b>' }] }]);
    assert.match(s.view().note, /^Saved in/);
  } finally {
    s.done();
  }
});

test('/hooks: Add asks first, naming the event, matcher, command and file, and writes a command hook there; Cancel writes nothing', async () => {
  const s = setup();
  try {
    await s.commands.run(s.entry, 'hooks');
    await s.click('Add hook');
    await s.click('PostToolUse');
    await s.click('Local settings: only you, in this project');
    assert.equal((await s.click('Next', 'a\nb')).tone, 'error');
    await s.click('Next', 'Edit|Write');
    assert.equal((await s.click('Add hook', '   ')).tone, 'error');
    const ask = await s.click('Add hook', 'npx prettier --write .');
    assert.deepEqual(ask.sections[0].rows.map((r) => r.label).slice(0, 1), ['Run npx prettier --write . on PostToolUse for Edit|Write']);
    assert.match(ask.sections[0].rows[1].label, /\.claude\/settings\.local\.json$/);
    await s.click('Cancel');
    assert.ok(!fs.existsSync(localFile(s)));
    await s.click('Add hook', 'npx prettier --write .');
    await s.click((x) => x.primary === true);
    assert.deepEqual(readJson(localFile(s)), { hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'npx prettier --write .' }] }] } });
  } finally {
    s.done();
  }
});

test('/hooks: turning all hooks off and on both ask, then write the local file', async () => {
  const s = setup({ files: { 'config/settings.json': HOOKS } });
  try {
    await s.commands.run(s.entry, 'hooks');
    assert.equal(s.view().sections[0].rows[0].value, 'On');
    await s.click('Turn hooks off');
    const off = await s.click((x) => x.primary === true);
    assert.deepEqual(readJson(localFile(s)), { disableAllHooks: true });
    assert.equal(off.sections[0].rows[0].value, 'All off');
    const ask = await s.click('Turn hooks on');
    assert.equal(ask.sections[0].rows[0].label, 'disableAllHooks: false. Every configured hook runs again');
    await s.click((x) => x.primary === true);
    assert.deepEqual(readJson(localFile(s)), { disableAllHooks: false });
  } finally {
    s.done();
  }
});

test('/hooks: a hook under an event key that is not plain, or in a file a change does not write, has no Remove; a gone hook is not reported removed', async () => {
  const s = setup({ files: { 'config/settings.json': { hooks: { 'Pre\u200bToolUse': [{ hooks: [{ type: 'command', command: 'x' }] }], PreToolUse: [{ hooks: [{ type: 'command', command: 'x' }] }] } } } });
  try {
    await s.commands.run(s.entry, 'hooks');
    const odd = await s.click('Pre<U+200B>ToolUse');
    assert.ok(!odd.buttons.some((b) => b.label === 'Remove hook'), 'the event with an invisible character, shown as a mark');
    await s.click('Back');
    await s.click('PreToolUse');
    fs.writeFileSync(userFile(s), JSON.stringify({ hooks: {} }));
    await s.click('Remove hook');
    const gone = await s.click((x) => x.primary === true);
    assert.equal(gone.tone, 'error');
    assert.match(gone.note, /was not removed/);
  } finally {
    s.done();
  }
});

test('/hooks: an untrusted folder lists user hooks with no action; a local file that is not JSON is refused and left alone', async () => {
  const s = setup({ trusted: false, files: { 'config/settings.json': HOOKS, 'work/.claude/settings.json': { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'p' }] }] } } } });
  try {
    await s.commands.run(s.entry, 'hooks');
    const v = s.view();
    assert.equal(v.sections[1].rows.length, 3, 'the project file of an untrusted folder is not read');
    assert.ok(v.sections[1].rows.every((r) => r.action === undefined));
    assert.ok(!v.buttons.some((b) => b.label === 'Add hook'));
  } finally {
    s.done();
  }
  const bad = setup({ files: { 'work/.claude/settings.local.json': '{ broken' } });
  try {
    await bad.commands.run(bad.entry, 'hooks');
    await bad.click('Turn hooks off');
    const v = await bad.click((x) => x.primary === true);
    assert.equal(v.tone, 'error');
    assert.equal(fs.readFileSync(localFile(bad), 'utf8'), '{ broken');
  } finally {
    bad.done();
  }
});
