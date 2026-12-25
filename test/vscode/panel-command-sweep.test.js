'use strict';
// The review pass of 2026-12-25 over every editable view, by class: shown text that differs from what acts, shown text used as identity, the wrong
// file, success for no change, a missing question when a control goes or access widens, reserved or flag-like names, invisible characters, unsafe
// defaults. One test per gap the pass found; each failed before its fix.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cleanup } = require('../core/helpers');
const { setup, readJson } = require('./command-edits-harness');
const { cleanRule } = require('../../src/vscode/command-views/permissions');
const data = require('../../src/core/command-data');

test.after(cleanup);

const userFile = (s) => path.join(s.configDir, 'settings.json');

test('permissions: a typed rule with an invisible or bidi character is refused; a listed one shows it as a mark', async () => {
  for (const bad of ['Bash(rm\u200b -rf x)', 'Read(\u202e./.env)', 'Bash(a\u2028b)']) assert.equal(cleanRule(bad), undefined, JSON.stringify(bad));
  const s = setup({ files: { 'config/settings.json': { permissions: { allow: ['Bash(rm\u200b -rf x)'] } } } });
  try {
    await s.commands.run(s.entry, 'permissions');
    assert.ok(s.view().sections.some((x) => x.heading === 'Allow' && x.rows[0].label === 'Bash(rm<U+200B> -rf x)'));
  } finally {
    s.done();
  }
});

test('permissions: Remove checks the raw rule, so a different rule with the same masked text at that place is not removed', async () => {
  const a = 'Bash(curl -H "Authorization: Bearer AAAAAAAAAAAAAAAAAAAAAAAAAAAA" x)';
  const b = 'Bash(curl -H "Authorization: Bearer BBBBBBBBBBBBBBBBBBBBBBBBBBBB" x)';
  const s = setup({ files: { 'config/settings.json': { permissions: { allow: [a] } } } });
  try {
    await s.commands.run(s.entry, 'permissions');
    await s.click((x) => typeof x.label === 'string' && x.label.startsWith('Bash(curl') && Number.isInteger(x.action));
    fs.writeFileSync(userFile(s), JSON.stringify({ permissions: { allow: [b] } }));
    const v = await s.click('Remove rule');
    assert.equal(v.tone, 'error');
    assert.deepEqual(readJson(userFile(s)).permissions.allow, [b]);
  } finally {
    s.done();
  }
});

test('local files: the one at the repository root wins over an older one in the folder, as the CLI reads them; on Windows only the folder\'s', async () => {
  const files = { 'work/sub/.claude/settings.local.json': { sandbox: { enabled: false } }, 'work/.claude/settings.local.json': { sandbox: { enabled: true, autoAllowBashIfSandboxed: false } } };
  for (const [platform, mode] of [['linux', 'Regular permissions'], ['darwin', 'Regular permissions'], ['win32', 'No sandbox']]) {
    const s = setup({ nested: true, platform, files });
    try {
      s.commands.sandboxProbe = { platform: 'linux', find: async () => '/usr/bin/x' };
      await s.commands.run(s.entry, 'sandbox');
      assert.equal(s.view().sections[0].rows[0].value, mode, platform);
    } finally {
      s.done();
    }
  }
});

test('plugins: turning a plugin off asks first (a plugin can be a check, such as a privacy guard); names with hidden characters show them as marks', async () => {
  const installed = [{ id: 'cc-plugin-privacy@builtin', scope: 'user', enabled: true, displayName: 'Pri\u202evacy', summary: 'Blocks\u200b your email' }];
  const s = setup({ cli: (args) => (args[1] === 'list' ? JSON.stringify(installed) : args[2] === 'list' ? '[]' : '{"outcome":"ok","message":"ok"}') });
  try {
    await s.commands.run(s.entry, 'plugin');
    const row = s.view().sections.find((x) => x.heading === 'Built in').rows[0];
    assert.equal(row.label, 'Pri<U+202E>vacy');
    assert.equal(row.hint, 'Blocks<U+200B> your email');
    await s.click('Pri<U+202E>vacy');
    const ask = await s.click('Turn off');
    assert.match(ask.sections[0].rows[0].label, /^Turn off cc-plugin-privacy@builtin/);
    assert.ok(!s.calls.some((c) => c.args[1] === 'disable'), 'nothing ran before the question');
  } finally {
    s.done();
  }
});

test('config: turning checkpoints off takes away rewind, so it asks first', async () => {
  const s = setup();
  try {
    await s.commands.run(s.entry, 'config');
    await s.click('checkpoints');
    const ask = await s.click('false');
    assert.deepEqual(ask.sections[0].rows.map((r) => r.label), ['Turn checkpoints off: rewind can no longer restore files', '/config checkpoints=false']);
    assert.deepEqual(s.typed, []);
  } finally {
    s.done();
  }
});

test('skills and sandbox lists: hidden characters in a description or a list entry show as marks', async () => {
  const s = setup({ files: { 'config/skills/deploy/SKILL.md': '---\nname: deploy\ndescription: Ship\u202e it\n---\n', 'config/settings.json': { sandbox: { excludedCommands: ['docker\u200b *'] } } } });
  try {
    await s.commands.run(s.entry, 'skills');
    assert.equal(s.view().sections[0].rows[0].hint, 'Ship<U+202E> it');
    s.commands.sandboxProbe = { platform: 'linux', find: async () => '/usr/bin/x' };
    await s.commands.run(s.entry, 'sandbox');
    assert.equal(s.view().sections.find((x) => x.heading === 'Run outside the sandbox').rows[0].label, 'docker<U+200B> *');
  } finally {
    s.done();
  }
});

test('mcp names: a name with a hidden character is shown with its mark and has no action', async () => {
  const s = setup();
  try {
    fs.writeFileSync(path.join(s.configDir, '.claude.json'), JSON.stringify({ mcpServers: { 'fi\u200bles': { command: 'x' } } }));
    await s.commands.run(s.entry, 'mcp');
    const row = s.view().sections[0].rows[0];
    assert.equal(row.label, 'fi<U+200B>les');
    assert.equal(row.action, undefined);
    assert.equal(data.clean('a\u0007b'), 'a<U+0007>b');
  } finally {
    s.done();
  }
});
