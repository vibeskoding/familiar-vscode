'use strict';
// The /plugin view on a stub CLI (docs/command-views.md): what it lists, the exact argument arrays it runs, which actions ask first, the refusal
// of a hostile id or source, a marketplace that needs a terminal, an untrusted folder and a CLI that fails.
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanup } = require('../core/helpers');
const { setup } = require('./command-edits-harness');
const plugins = require('../../src/core/plugin-list');

test.after(cleanup);

const INSTALLED = [
  { id: 'formatter@team', version: '1.2.0', scope: 'project', enabled: true, installPath: '/x' },
  { id: 'broken@team', version: '0.1.0', scope: 'user', enabled: false, errors: ['hooks path not found: ./hooks.json'] },
  { id: 'cc-plugin-privacy@builtin', version: 'unknown', scope: 'user', enabled: true, displayName: 'Privacy', summary: 'Blocks your email' },
];
const AVAILABLE = [
  { pluginId: 'deploy@team', name: 'deploy', marketplaceName: 'team', description: 'Ship <b>it</b>', version: '2.0.0' },
  { pluginId: 'lint@other', name: 'lint', marketplaceName: 'other', description: 'Style checks' },
  { pluginId: '--evil@team', name: 'evil', marketplaceName: 'team' },
];
const MARKETS = [{ name: 'team', source: 'github', repo: 'acme/plugins' }, { name: 'private', source: 'git', url: 'https://user:ghp_secrettoken123456789012345678@git.example.com/p.git' }];

/** A stub CLI that answers the listings and records every action. */
function cli(overrides = {}) {
  return (args) => {
    const key = args.filter((a) => !a.startsWith('-')).slice(0, 3).join(' ');
    if (overrides[key]) return overrides[key](args);
    if (key === 'plugin list' && args.includes('--available')) return JSON.stringify({ installed: INSTALLED, available: AVAILABLE }, null, 2);
    if (key === 'plugin list') return JSON.stringify(INSTALLED, null, 2);
    if (key === 'plugin marketplace list') return JSON.stringify(MARKETS);
    return `${JSON.stringify({ command: args[1], outcome: 'ok', message: `Successfully did ${args[1]}` })}\n`;
  };
}
const actions = (calls) => calls.map((c) => c.args).filter((a) => !['list'].includes(a[1]) && a[2] !== 'list');

test('/plugin lists installed, built-in plugins and marketplaces; no marketplace secret reaches the page', async () => {
  const s = setup({ cli: cli() });
  try {
    await s.commands.run(s.entry, 'plugin');
    const v = s.view();
    assert.equal(v.heading, 'Plugins');
    assert.deepEqual(v.sections.map((x) => [x.heading, x.rows.map((r) => r.label)]), [['Installed', ['formatter', 'broken']], ['Built in', ['Privacy']], ['Marketplaces', ['team', 'private']]]);
    assert.deepEqual(v.sections[0].rows[1].chips.map((c) => c.text), ['Off', '1 errors', 'User']);
    assert.equal(v.sections[2].rows[1].hint, 'git.example.com');
    assert.ok(!JSON.stringify(s.posted).includes('ghp_secret'));
    assert.deepEqual(v.buttons.map((b) => b.label), ['Discover', 'Add marketplace', 'Reload plugins']);
    assert.ok(s.calls.every((c) => c.file === '/opt/claude' && c.group === true && c.timeoutMs > 0 && c.cwd === s.cwd));
  } finally {
    s.done();
  }
});

test('/plugin: turning a plugin off or on and uninstalling ask first, naming the command and the file, then run with the plugin\'s scope', async () => {
  const s = setup({ cli: cli() });
  try {
    await s.commands.run(s.entry, 'plugin');
    await s.click('formatter');
    await s.click('Turn off');
    assert.equal(actions(s.calls).length, 0, 'nothing ran before the question');
    const listed = await s.click((x) => x.primary === true);
    assert.equal(listed.note, 'Successfully did disable');
    assert.deepEqual(actions(s.calls), [['plugin', 'disable', 'formatter@team', '--scope', 'project', '--json']]);
    await s.click('broken');
    const confirm = await s.click('Turn on');
    assert.deepEqual(confirm.sections[0].rows.map((r) => r.label).slice(0, 2), ['Turn on broken@team, and the plugins it depends on if you turned them off: their skills, hooks and servers run in new turns', 'claude plugin enable broken@team --scope user']);
    assert.match(confirm.sections[0].rows[2].label, /config[\\/]settings\.json$/);
    assert.equal(actions(s.calls).length, 1, 'nothing ran before the confirmation');
    await s.click((x) => x.primary === true);
    assert.deepEqual(actions(s.calls)[1], ['plugin', 'enable', 'broken@team', '--scope', 'user', '--json']);
    await s.click('broken');
    await s.click('Uninstall');
    await s.click('Cancel');
    assert.equal(actions(s.calls).length, 2, 'Cancel ran nothing');
    await s.click('Back');
    await s.click('Privacy');
    assert.deepEqual(s.view().buttons.map((b) => b.label), ['Back', 'Turn off'], 'a built-in plugin cannot be uninstalled');
  } finally {
    s.done();
  }
});

test('/plugin Discover: the field searches every marketplace; a match installs at the scope picked, after the confirmation; a hostile id is never offered', async () => {
  const s = setup({ cli: cli() });
  try {
    await s.commands.run(s.entry, 'plugin');
    const empty = await s.click('Discover');
    assert.equal(empty.input.label, 'Search plugins');
    assert.match(empty.note, /^2 plugins in 2 marketplaces/);
    const found = await s.click('Search', 'ship');
    assert.deepEqual(found.sections[0].rows.map((r) => [r.label, r.hint]), [['deploy', 'Ship <b>it</b>']]);
    assert.equal(found.input.value, 'ship');
    const none = await s.click('Search', 'zzz');
    assert.match(none.note, /No plugin matches/);
    await s.click('Search', 'deploy');
    await s.click('deploy');
    await s.click('Local settings: only you, in this project');
    await s.click((x) => x.primary === true);
    assert.deepEqual(actions(s.calls), [['plugin', 'install', 'deploy@team', '--scope', 'local', '--json']]);
    assert.ok(s.calls.find((c) => c.args[1] === 'install').timeoutMs >= 300000);
  } finally {
    s.done();
  }
});

test('/plugin: a marketplace that runs an install command is left to the terminal; a CLI failure is said with Back', async () => {
  const shown = () => Object.assign(new Error('exit 1'), { code: 1, stdout: `$ ./install.sh\n${JSON.stringify({ command: 'install', outcome: 'failed', message: 'displayed only', shownCommand: { sha256: 'abc' } })}` });
  const s = setup({ cli: cli({ 'plugin install deploy@team': shown, 'plugin disable formatter@team': () => Object.assign(new Error('Plugin "formatter" is required by x'), { code: 1, stdout: '' }) }) });
  try {
    await s.commands.run(s.entry, 'plugin');
    await s.click('Discover');
    await s.click('Search', 'deploy');
    await s.click('deploy');
    await s.click('User settings: every project');
    const refused = await s.click((x) => x.primary === true);
    assert.equal(refused.tone, 'error');
    assert.match(refused.note, /runs a command to install/);
    assert.ok(!s.calls.some((c) => c.args.includes('-y') || c.args.includes('--yes')), 'the panel never accepts a command for the user');
    await s.click('Back');
    await s.click('Back');
    await s.click('Back');
    await s.click('formatter');
    await s.click('Turn off');
    const failed = await s.click((x) => x.primary === true);
    assert.equal(failed.note, 'The CLI did not do it: Plugin "formatter" is required by x');
  } finally {
    s.done();
  }
});

test('/plugin Add marketplace: a source that could read as an option or spans lines is refused before anything runs; a good one asks, then runs', async () => {
  const s = setup({ cli: cli(), files: { 'config/settings.json': { extraKnownMarketplaces: { team: {} } } } });
  try {
    await s.commands.run(s.entry, 'plugin');
    await s.click('Add marketplace');
    for (const bad of ['', '   ', '--scope=project', 'a\nb', 'x'.repeat(2049)]) {
      const v = await s.click('Add', bad);
      assert.equal(v.tone, 'error', JSON.stringify(bad));
    }
    await s.click('Add', ' acme/plugins ');
    assert.equal(s.view().sections[0].rows[1].label, 'claude plugin marketplace add acme/plugins --scope user');
    await s.click((x) => x.primary === true);
    assert.deepEqual(actions(s.calls), [['plugin', 'marketplace', 'add', 'acme/plugins', '--scope', 'user', '--json']]);
    await s.click('team');
    await s.click('Remove from User settings');
    await s.click((x) => x.primary === true);
    assert.deepEqual(actions(s.calls)[1], ['plugin', 'marketplace', 'remove', 'team', '--scope', 'user', '--json']);
  } finally {
    s.done();
  }
});

test('/plugin in an untrusted folder lists from the home folder and offers no change; a CLI that is missing is said', async () => {
  const s = setup({ trusted: false, cli: cli() });
  try {
    await s.commands.run(s.entry, 'plugin');
    const v = s.view();
    assert.match(v.note, /^Read only/);
    assert.deepEqual(v.buttons.map((b) => b.label), ['Reload plugins']);
    assert.ok(s.calls.every((c) => c.cwd !== s.cwd));
    await s.click('formatter');
    const refused = await s.click('Turn off');
    assert.equal(refused.tone, 'error');
    assert.equal(actions(s.calls).length, 0);
  } finally {
    s.done();
  }
  const missing = setup({ cli: () => Object.assign(new Error('claude was not found'), { code: 'ENOENT' }) });
  try {
    await missing.commands.run(missing.entry, 'plugin');
    assert.match(missing.view().note, /The CLI was not found/);
  } finally {
    missing.done();
  }
});

test('plugin-list: ids that are not safe as arguments are dropped; argument arrays need a known scope', () => {
  assert.deepEqual(plugins.listOf(JSON.stringify({ installed: [{ id: '-x@y' }, { id: 'a@b', enabled: true }], available: AVAILABLE })).available.map((p) => p.id), ['deploy@team', 'lint@other']);
  assert.equal(plugins.argsOf('enable', { id: 'a@b', scope: 'managed' }), undefined);
  assert.equal(plugins.argsOf('enable', { id: '--all', scope: 'user' }), undefined);
  assert.equal(plugins.argsOf('nope', { id: 'a@b', scope: 'user' }), undefined);
  assert.deepEqual(plugins.search(plugins.listOf(JSON.stringify({ available: AVAILABLE })).available, 'STYLE other').map((p) => p.id), ['lint@other']);
  assert.deepEqual(plugins.search([], ''), []);
  assert.equal(plugins.listOf('not json').installed.length, 0);
});

// Security review 2026-12-25 (M2): Install also installs and enables the plugin's dependencies, and Enable also re-enables those the user turned
// off (plugins/install.md, "Plugins with dependencies", read 2026-12-25). The question says so, and the CLI's message, which lists them, is shown whole.
test('/plugin Install and Turn on: the question names the dependencies too; the CLI message listing them is shown in full', async () => {
  const told = () => `${JSON.stringify({ command: 'install', outcome: 'ok', message: 'Installed plugin: deploy@team (scope: local)\nAlso installed dependencies: base@team, shared@team' })}\n`;
  const s = setup({ cli: cli({ 'plugin install deploy@team': told }) });
  try {
    await s.commands.run(s.entry, 'plugin');
    await s.click('Discover');
    await s.click('Search', 'deploy');
    await s.click('deploy');
    const ask = await s.click('Local settings: only you, in this project');
    assert.match(ask.sections[0].rows[0].label, /^Install deploy@team, and the plugins it depends on at the same scope: .*lists them, and they show under Installed$/);
    assert.equal(ask.buttons.find((b) => b.primary).label, 'Install');
    const done = await s.click((x) => x.primary === true);
    assert.equal(done.note, 'Installed plugin: deploy@team (scope: local) Also installed dependencies: base@team, shared@team');
    await s.click('broken');
    const enable = await s.click('Turn on');
    assert.match(enable.sections[0].rows[0].label, /^Turn on broken@team, and the plugins it depends on if you turned them off/);
  } finally {
    s.done();
  }
});

// Security review 2026-12-25 (P-1): Discover redacted every plugin of every marketplace on each search and stalled the extension host.
test('/plugin Discover: matches are drawn 100 at a time; every match is reached with Next, Back returns to its page, and no page shows a token', async () => {
  const many = Array.from({ length: 250 }, (_, i) => ({ pluginId: `tool-${i}@team`, name: `tool-${i}`, marketplaceName: 'team', description: `Useful glpat-${'a1B2'.repeat(5)}${100 + i}` }));
  const s = setup({ cli: cli({ 'plugin list': (args) => JSON.stringify(args.includes('--available') ? { installed: INSTALLED, available: many } : INSTALLED) }) });
  const buttons = () => s.view().buttons.map((b) => b.label);
  try {
    await s.commands.run(s.entry, 'plugin');
    await s.click('Discover');
    const first = await s.click('Search', 'useful');
    assert.equal(first.note, '250 plugins match \u201cuseful\u201d. Showing 1 to 100');
    assert.deepEqual(buttons(), ['Back', 'Next', 'Search']);
    const reached = s.labels();
    assert.equal(reached.length, 100);
    await s.click('Next');
    assert.deepEqual(buttons(), ['Back', 'Previous', 'Next', 'Search']);
    reached.push(...s.labels());
    const last = await s.click('Next');
    assert.equal(last.note, '250 plugins match \u201cuseful\u201d. Showing 201 to 250');
    assert.equal(last.input.value, 'useful');
    assert.deepEqual(buttons(), ['Back', 'Previous', 'Search']);
    reached.push(...s.labels());
    assert.deepEqual(reached, many.map((p) => p.name));
    const opened = await s.click('tool-249');
    assert.equal(opened.note, 'Useful [redacted]');
    await s.click('Back');
    assert.equal(s.labels()[0], 'tool-200', 'Back returns to the page the plugin was on');
    await s.click('Previous');
    assert.equal(s.labels()[0], 'tool-100');
    const one = await s.click('Search', 'tool-249');
    assert.deepEqual([one.note, s.labels(), buttons()], ['1 plugins match \u201ctool-249\u201d', ['tool-249'], ['Back', 'Search']]);
    assert.ok(!JSON.stringify(s.posted).includes('glpat-'));
  } finally {
    s.done();
  }
});
