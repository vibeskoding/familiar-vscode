'use strict';
// The /hooks view (docs/command-views.md, owner decision 2026-12-25): read only, event, matcher and type grouped by file, Open per file, nothing of
// what a hook runs on the page, hidden characters marked, and no action that edits.
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanup } = require('../core/helpers');
const { setup } = require('./command-edits-harness');

test.after(cleanup);

const TOKEN = ['ghp', '_', 'Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2'].join('');
const HOOKS = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `notify --token ${TOKEN}`, args: ['--password', 'hunter2'] }] }], Stop: [{ hooks: [{ type: 'http', url: `https://h.example/${TOKEN}` }, { type: 'prompt', prompt: 'Is it done?' }] }] } };

test('/hooks: event, matcher and type grouped by file; nothing of what a hook runs reaches the page; Open per file; no edit', async () => {
  const s = setup({ files: { 'config/settings.json': HOOKS, 'work/.claude/settings.json': { hooks: { 'Pre\u200bToolUse': [{ matcher: 'Ed\u202eit', hooks: [{ type: 'command', command: 'x' }] }] } } } });
  try {
    await s.commands.run(s.entry, 'hooks');
    const v = s.view();
    assert.equal(v.heading, 'Hooks');
    assert.deepEqual(v.sections.map((x) => [x.heading.replace(/:.*/, ''), x.rows.map((r) => [r.label, r.hint, r.chips.map((c) => c.text)])]), [
      ['User settings', [['PreToolUse', 'Bash', ['command']], ['Stop', '', ['http']], ['Stop', '', ['prompt']]]],
      ['Project settings', [['Pre<U+200B>ToolUse', 'Ed<U+202E>it', ['command']]]],
    ]);
    const page = JSON.stringify(s.posted);
    for (const hidden of [TOKEN, 'notify', 'hunter2', 'Is it done?', 'h.example']) assert.ok(!page.includes(hidden), hidden);
    assert.ok(v.sections.flatMap((x) => x.rows).every((r) => r.action === undefined), 'no row acts');
    assert.deepEqual(v.buttons.map((b) => b.label), ['Open user settings file', 'Open project settings file']);
    assert.match(v.note, /^Read only/);
  } finally {
    s.done();
  }
});

test('/hooks: no hook says so and still offers the files; an untrusted folder shows the user file only', async () => {
  const s = setup({ files: { 'config/settings.json': { model: 'opus' } } });
  try {
    await s.commands.run(s.entry, 'hooks');
    assert.equal(s.view().note, 'No hooks in the settings files of this session');
    assert.deepEqual(s.view().buttons.map((b) => b.label), ['Open user settings file']);
  } finally {
    s.done();
  }
  const u = setup({ trusted: false, files: { 'config/settings.json': HOOKS, 'work/.claude/settings.json': HOOKS } });
  try {
    await u.commands.run(u.entry, 'hooks');
    assert.equal(u.view().sections.length, 1);
  } finally {
    u.done();
  }
});
