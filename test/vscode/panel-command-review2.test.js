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

// ---------- F2: a new local settings file is kept out of git as the CLI does (settings.md, read 2026-12-25) ----------

const { execFileSync } = require('child_process');
const gitStatus = (s) => execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: s.repo, env: s.gitEnv, encoding: 'utf8' });
const sandboxReady = (s) => { s.commands.sandboxProbe = { platform: 'linux', find: async () => '/usr/bin/x' }; };

test('F2: a sandbox pick in a fresh repository adds the pattern to the global excludes file of this tree, and git does not list the new file', async () => {
  const s = setup({ realGit: true });
  try {
    sandboxReady(s);
    await s.commands.run(s.entry, 'sandbox');
    const v = await s.click('Regular permissions');
    assert.match(v.note, /added to .*git-home\/\.config\/git\/ignore to keep it out of git/);
    assert.ok(fs.existsSync(localFile(s)));
    assert.equal(gitStatus(s), '', 'git status shows no settings.local.json');
    assert.equal(fs.readFileSync(path.join(s.gitHome, '.config', 'git', 'ignore'), 'utf8'), '**/.claude/settings.local.json\n');
    assert.ok(!fs.existsSync(path.join(s.repo, '.gitignore')), 'nothing of the repository is changed');
  } finally {
    s.done();
  }
});

test('F2: already ignored: no excludes change; core.excludesFile with ~ is honoured; an excludes file that cannot be written stops the write', async () => {
  const s = setup({ realGit: true, files: { 'work/.gitignore': '.claude/settings.local.json\n' } });
  try {
    sandboxReady(s);
    await s.commands.run(s.entry, 'sandbox');
    assert.match((await s.click('Regular permissions')).note, /^Saved in/);
    assert.ok(!fs.existsSync(path.join(s.gitHome, '.config', 'git', 'ignore')));
  } finally {
    s.done();
  }
  const t = setup({ realGit: true });
  try {
    fs.writeFileSync(path.join(t.gitHome, '.gitconfig'), '[core]\n\texcludesFile = ~/my-ignore\n');
    sandboxReady(t);
    await t.commands.run(t.entry, 'sandbox');
    await t.click('Regular permissions');
    assert.equal(fs.readFileSync(path.join(t.gitHome, 'my-ignore'), 'utf8'), '**/.claude/settings.local.json\n');
    assert.equal(gitStatus(t), '');
  } finally {
    t.done();
  }
  const u = setup({ realGit: true });
  try {
    fs.mkdirSync(path.join(u.gitHome, '.config', 'git', 'ignore'), { recursive: true });
    sandboxReady(u);
    await u.commands.run(u.entry, 'sandbox');
    const v = await u.click('Regular permissions');
    assert.equal(v.tone, 'error');
    assert.match(v.note, /could not be kept out of git/);
    assert.ok(!fs.existsSync(localFile(u)));
  } finally {
    u.done();
  }
});
