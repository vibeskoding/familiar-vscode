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
    assert.match(v.note, /added to .*git-home[\\/]\.config[\\/]git[\\/]ignore to keep it out of git/);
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

// ---------- F3: removing a marketplace names its file, passes its scope, and says its plugins are uninstalled (plugins/cli-reference.md) ----------

const MARKETS = JSON.stringify([{ name: 'team', source: 'github', repo: 'acme/plugins' }, { name: 'loose', source: 'github', repo: 'x/y' }]);
const marketCli = (args) => (args[1] === 'list' ? '[]' : args[2] === 'list' ? MARKETS : '{"outcome":"ok","message":"Successfully removed marketplace: team"}');
const declared = { extraKnownMarketplaces: { team: { source: { source: 'github', repo: 'acme/plugins' } } } };

test('F3: a marketplace the project declares is removed with --scope project after a question naming .claude/settings.json and the uninstall', async () => {
  const s = setup({ cli: marketCli, files: { 'work/.claude/settings.json': declared } });
  try {
    await s.commands.run(s.entry, 'plugin');
    const detail = await s.click('team');
    assert.ok(!/keeps the plugins/.test(detail.note));
    await s.click('Remove from Project settings');
    const ask = s.view();
    assert.match(ask.sections[0].rows[0].label, /uninstalls every plugin installed from it/);
    assert.equal(ask.sections[0].rows[1].label, 'claude plugin marketplace remove team --scope project');
    assert.match(ask.sections[0].rows[2].label, /work[\\/]\.claude[\\/]settings\.json$/);
    assert.equal(s.calls.filter((c) => c.args[2] === 'remove').length, 0);
    await s.click((x) => x.primary === true);
    assert.deepEqual(s.calls.find((c) => c.args[2] === 'remove').args, ['plugin', 'marketplace', 'remove', 'team', '--scope', 'project', '--json']);
  } finally {
    s.done();
  }
});

test('F3: a marketplace declared in two files offers each; one no settings file declares offers no Remove; Add names the user scope', async () => {
  const s = setup({ cli: marketCli, files: { 'work/.claude/settings.json': declared, 'config/settings.json': declared } });
  try {
    await s.commands.run(s.entry, 'plugin');
    const both = await s.click('team');
    assert.deepEqual(both.buttons.map((b) => b.label), ['Back', 'Remove from User settings', 'Remove from Project settings']);
    await s.click('Remove from User settings');
    assert.ok(!/uninstalls/.test(s.view().sections[0].rows[0].label), 'another file still declares it: nothing is uninstalled');
    await s.click('Cancel');
    await s.click('Back');
    const loose = await s.click('loose');
    assert.deepEqual(loose.buttons.map((b) => b.label), ['Back']);
    await s.click('Back');
    await s.click('Add marketplace');
    await s.click('Add', 'acme/more');
    assert.equal(s.view().sections[0].rows[1].label, 'claude plugin marketplace add acme/more --scope user');
  } finally {
    s.done();
  }
});

// ---------- F4: an address with a secret part never goes to the committed .mcp.json; the CLI's output is not echoed ----------

const KEY = ['k', 'e', 'y', 'Q1w2E3r4T5y6U7i8O9p0'].join('');
const addHttp = async (s, scope, url) => {
  await s.commands.run(s.entry, 'mcp');
  await s.click('Add HTTP server');
  await s.click(scope);
  await s.click('Next', 'docs');
  return s.click('Add server', url);
};

test('F4: Project scope refuses an address with a user part, query or fragment before anything runs', async () => {
  for (const url of [`https://mcp.example.com/mcp?key=${KEY}`, `https://u:${KEY}@mcp.example.com/mcp`, `https://mcp.example.com/mcp#${KEY}`]) {
    const s = setup({ cli: () => `Added HTTP MCP server docs with URL: ${url}\n` });
    try {
      const v = await addHttp(s, 'Project: in .mcp.json, shared with the repository', url);
      assert.equal(v.tone, 'error', url);
      assert.match(v.note, /shared with the repository/);
      assert.equal(s.calls.length, 0, 'nothing ran');
    } finally {
      s.done();
    }
  }
});

test('F4: a user or local address with a hidden part says where the full address is kept; the note after it is fixed text, not the CLI output', async () => {
  const s = setup({ cli: (args) => `Added HTTP MCP server docs with URL: ${args[args.length - 1]} to local config\n` });
  try {
    const ask = await addHttp(s, 'Local: only you, in this project', `https://mcp.example.com/mcp?key=${KEY}`);
    assert.match(ask.sections[0].rows[0].label, /the part after the host.s path is not shown; the full address is kept in the CLI.s own config file/);
    const done = await s.click((x) => x.primary === true);
    assert.equal(done.note, 'Added the server docs');
    assert.ok(!JSON.stringify(s.posted).includes(KEY));
  } finally {
    s.done();
  }
});

// ---------- F5: whether a widening pick asks is decided at the click, from the files as they are then ----------

test('F5: a local file changed after the view was drawn does not let a widening pick skip its question', async () => {
  const s = setup({ files: { 'work/.claude/settings.local.json': { sandbox: { enabled: true, autoAllowBashIfSandboxed: true } } } });
  try {
    sandboxReady(s);
    await s.commands.run(s.entry, 'sandbox');
    fs.writeFileSync(localFile(s), JSON.stringify({ sandbox: { enabled: true, autoAllowBashIfSandboxed: false } }));
    const v = await s.click('Auto-allow');
    assert.equal(v.sections[0].rows[0].label, 'sandbox.enabled: true, sandbox.autoAllowBashIfSandboxed: true', 'the question is shown');
    assert.equal(readJson(localFile(s)).sandbox.autoAllowBashIfSandboxed, false, 'nothing written yet');
  } finally {
    s.done();
  }
  const k = setup({ files: { 'config/skills/deploy/SKILL.md': '---\nname: deploy\n---\n', 'work/.claude/settings.local.json': { skillOverrides: { deploy: 'on' } } } });
  try {
    await k.commands.run(k.entry, 'skills');
    await k.click('deploy');
    fs.writeFileSync(localFile(k), JSON.stringify({ skillOverrides: { deploy: 'off' } }));
    const v = await k.click('On');
    assert.equal(v.sections[0].rows[0].label, 'skillOverrides.deploy: on');
  } finally {
    k.done();
  }
});

// ---------- F6: a command that did not reach the session is said in the view, not as typed ----------

test('F6: no live session, a refused or a failed send is an error in the view; a queued or held one says so', async () => {
  for (const [status, re, tone] of [['noLive', /was not typed/, 'error'], ['refused', /was not typed/, 'error'], ['failed', /was not typed/, 'error'], ['startFailed', /was not typed/, 'error'], ['queued', /queued/, undefined], ['held', /once the session has started/, undefined], ['sent', /^Typed \/mcp disable files/, undefined]]) {
    const s = setup({ sendStatus: status });
    try {
      fs.writeFileSync(path.join(s.configDir, '.claude.json'), JSON.stringify({ mcpServers: { files: { command: 'x' } } }));
      await s.commands.run(s.entry, 'mcp');
      await s.click('files');
      const v = await s.click('Turn off');
      assert.match(v.note, re, String(status));
      assert.equal(v.tone, tone, String(status));
    } finally {
      s.done();
    }
  }
});
