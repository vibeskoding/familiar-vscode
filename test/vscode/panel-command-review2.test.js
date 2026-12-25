'use strict';
// Independent security review of next/2.1 at a5188cca (2026-12-25), findings F1 to F7 on the editable command views. Each test failed before its
// fix. Every file lives in a temporary tree under .cache; git runs only with its global config, excludes file and home in that tree.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cleanup } = require('../core/helpers');
const { setup, readJson } = require('./command-edits-harness');
const { overridesOf } = require('../../src/core/skill-list');

test.after(cleanup);

const localFile = (s) => path.join(s.cwd, '.claude', 'settings.local.json');

// ---------- F1: skillOverrides values are the CLI's, not the menu's labels (skills.md, settings-reference.md, read 2026-12-25) ----------

test('F1: User only writes user-invocable-only; that value reads as User only; an unknown value reads as unknown, never on', async () => {
  const read = overridesOf([{ json: { skillOverrides: { a: 'user-invocable-only', b: 'user-only', c: 'name-only' } } }]);
  assert.deepEqual([read('a'), read('b'), read('c'), read('d')], ['user-invocable-only', 'unknown', 'name-only', 'on']);
  const s = setup({ files: { 'config/skills/deploy/SKILL.md': '---\nname: deploy\n---\n', 'config/skills/lint/SKILL.md': '---\nname: lint\n---\n', 'work/.claude/settings.local.json': { skillOverrides: { lint: 'bogus' } } } });
  try {
    await s.commands.run(s.entry, 'skills');
    assert.deepEqual(s.view().sections[0].rows.map((r) => r.chips[0].text), ['On', 'Unknown value']);
    await s.click('deploy');
    await s.click('User only');
    assert.deepEqual(readJson(localFile(s)).skillOverrides, { lint: 'bogus', deploy: 'user-invocable-only' });
    await s.click('lint');
    const ask = await s.click('Name only');
    assert.equal(ask.sections[0].rows[0].label, 'skillOverrides.lint: name-only', 'from an unknown value, a state the model sees asks');
  } finally {
    s.done();
  }
});
