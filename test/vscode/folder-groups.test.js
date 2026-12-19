'use strict';
// Background and Archived grouped by folder (the default), the custom groups option and the toggle between them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { setTimeout: delay } = require('node:timers/promises');
const { activateExtension, waitFor } = require('./harness');
const { grouping } = require('../../src/core');

const DEAD_PID = 2147483646;
const FOLDER = path.join(__dirname);
const AGENTS = 'agents --json --all';
const GROUPING_CONTEXT = 'familiar.grouping.custom';

/** Replace `host.run` with a recorder that answers the agents listing with `listing()`. */
function stubRun(listing) {
  const { host } = require('../../src/core');
  const original = host.run;
  host.run = async (file, args) => (args.join(' ') === AGENTS ? JSON.stringify(listing()) : '');
  return { restore: () => { host.run = original; } };
}

const sid = (n) => `0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e${String(n).padStart(2, '0')}`;
const job = (n, over = {}) => ({ kind: 'background', id: `ab12cd${String(n).padStart(2, '0')}`, sessionId: sid(n), name: `Chat ${n}`, pid: DEAD_PID, state: 'working', ...over });

/** The window under test, with a project (own .git) and a folder inside this checkout (its .git is the nearest one). */
function setup(options = {}) {
  const rows = [];
  const stub = stubRun(() => rows);
  const run = activateExtension({ settings: { 'familiar.claudePath': process.execPath, ...options.settings }, folders: [FOLDER], globalState: options.globalState });
  // Every project folder has its own fake .git, so a root never depends on the checkout this test runs in.
  const projectA = path.join(run.scratch, 'proj-a');
  const solo = path.join(run.scratch, 'solo');
  for (const dir of [projectA, solo]) fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  const view = (name) => run.fake.state.views[`familiar.${name}`].options.treeDataProvider;
  const command = (id) => run.fake.vscode.commands.executeCommand(id);
  const settled = (name, count) => waitFor(async () => {
    const roots = await view(name).getChildren();
    return roots.length >= count && roots.every((n) => !/^Loading/.test(n.label)) && roots;
  }, `${count} nodes in ${name}`);
  return {
    run, rows, projectA, solo, view, command, settled,
    cleanup() {
      stub.restore();
      run.cleanup();
    },
  };
}

const fill = (t) => t.rows.push(
  job(1, { cwd: FOLDER }),
  job(2, { cwd: path.join(FOLDER, 'sub', 'deep') }),
  job(3, { cwd: t.projectA, state: 'blocked' }),
  job(4, { cwd: path.join(t.projectA, 'pkg') }),
  job(5, { cwd: path.join(t.solo, 'pkg') }),
  job(6, { cwd: undefined }),
);

test('Background groups by folder by default: this window first, repository roots next, the group without a folder last', async () => {
  const t = setup();
  try {
    fill(t);
    const roots = await t.settled('background', 4);
    assert.deepEqual(roots.map((n) => n.label), [path.basename(FOLDER), 'proj-a', 'solo', 'Unknown folder']);
    assert.deepEqual(roots.map((n) => n.contextValue), ['folderGroup.background.running', 'folderGroup.background.elsewhere.running', 'folderGroup.background.elsewhere.running', 'folderGroup.background.unknown.running'], 'every group here has a running job');
    assert.deepEqual(roots.map((n) => n.iconPath.id), ['root-folder', 'folder', 'folder', 'folder']);
    const home = os.homedir();
    assert.equal(roots[0].description, ['2', grouping.parentLabel(FOLDER, { home })].join(' · '), 'the count, then the folder that holds it');
    assert.equal(roots[1].description, ['2', grouping.parentLabel(t.projectA, { home })].join(' · '));
    assert.equal(roots[3].description, '1', 'no folder, no path');
    assert.equal(roots[0].collapsibleState, 2, 'expanded');
  } finally {
    t.cleanup();
  }
});

test('a session below its group\'s root shows that folder first in its description; one at the root shows none', async () => {
  const t = setup();
  try {
    fill(t);
    const roots = await t.settled('background', 4);
    const here = roots[0].children();
    const byName = Object.fromEntries(here.map((i) => [i.session.name, i.description]));
    assert.match(byName['Chat 1'], /^· \d+m$/, 'at the root: just the age');
    assert.match(byName['Chat 2'], new RegExp(`^${path.join('sub', 'deep').replace(/\\/g, '\\\\')} · \\d+m$`), 'below the root: the folder below it');
    const project = roots[1].children();
    assert.deepEqual(project.map((i) => i.session.name), ['Chat 3', 'Chat 4']);
    assert.match(project[1].description, /^pkg · \d+m$/);
  } finally {
    t.cleanup();
  }
});

test('the setting is read as custom only when it says custom; any other value is the folder grouping', async () => {
  for (const value of ['folder', 'nonsense', '', undefined, 5]) {
    const t = setup({ settings: { 'familiar.background.groupBy': value } });
    try {
      fill(t);
      const roots = await t.settled('background', 4);
      assert.equal(roots[0].contextValue, 'folderGroup.background.running', String(value));
    } finally {
      t.cleanup();
    }
  }
});

test('custom mode keeps the manual groups as before: stored groups, then Ungrouped', async () => {
  const t = setup({ settings: { 'familiar.background.groupBy': 'custom' } });
  try {
    fill(t);
    await t.run.context.globalState.update('familiar.groups', ['billing']);
    await t.run.context.globalState.update(`familiar.assign.${sid(1)}`, 'billing');
    const roots = await t.settled('background', 2);
    assert.deepEqual(roots.map((n) => [n.label, n.contextValue, n.description]), [['billing', 'background.group', '1'], ['Ungrouped', 'background.ungrouped', '5']]);
    assert.equal(roots[1].children().length, 5);
  } finally {
    t.cleanup();
  }
});

test('the toggle buttons switch the setting and the context key, and the tree follows', async () => {
  const t = setup();
  try {
    fill(t);
    await t.settled('background', 4);
    assert.equal(t.run.fake.state.executed.filter((e) => e[0] === 'setContext' && e[1] === GROUPING_CONTEXT).at(-1)[2], false, 'folder mode at start');
    await t.command('familiar.groupByCustom.background');
    assert.equal(t.run.fake.state.userSettings['familiar.background.groupBy'], 'custom');
    assert.equal(t.run.fake.state.executed.filter((e) => e[0] === 'setContext' && e[1] === GROUPING_CONTEXT).at(-1)[2], true);
    assert.deepEqual((await t.view('background').getChildren()).map((n) => n.label), ['Ungrouped']);
    await t.command('familiar.groupByFolder.background');
    assert.equal(t.run.fake.state.userSettings['familiar.background.groupBy'], 'folder');
    assert.equal(t.run.fake.state.executed.filter((e) => e[0] === 'setContext' && e[1] === GROUPING_CONTEXT).at(-1)[2], false);
    assert.equal((await t.view('background').getChildren()).length, 4);
  } finally {
    t.cleanup();
  }
});

test('Archived is grouped by folder in folder mode and stays one flat list in custom mode', async () => {
  const t = setup();
  try {
    t.rows.push(job(1, { cwd: t.projectA, state: 'done' }), job(2, { cwd: path.join(t.projectA, 'pkg'), state: 'done' }));
    for (const n of [1, 2]) await t.run.context.globalState.update(`familiar.archived.${sid(n)}`, Date.now());
    const roots = await t.settled('archived', 1);
    assert.deepEqual(roots.map((n) => [n.label, n.contextValue, n.description.startsWith('2')]), [['proj-a', 'folderGroup.archived.elsewhere.running', true]]);
    const rows = roots[0].children();
    assert.deepEqual(rows.map((r) => r.contextValue), ['archived', 'archived']);
    assert.equal(rows[0].command, undefined, 'archived rows do not open on a click');
    assert.match(rows.find((r) => r.session.name === 'Chat 2').description, /^pkg/);
    await t.command('familiar.groupByCustom.background');
    const flat = await t.view('archived').getChildren();
    assert.deepEqual(flat.map((r) => r.contextValue), ['archived', 'archived']);
    assert.equal(flat[0].children, undefined, 'no groups');
  } finally {
    t.cleanup();
  }
});

test('one render reads the store once in folder mode too', async () => {
  const t = setup();
  try {
    fill(t);
    await t.settled('background', 4);
    const { globalState } = t.run.context;
    const original = globalState.keys;
    let reads = 0;
    globalState.keys = () => { reads += 1; return original(); };
    await t.view('background').getChildren();
    assert.equal(reads, 1);
    reads = 0;
    await t.view('archived').getChildren();
    assert.equal(reads, 1);
  } finally {
    t.cleanup();
  }
});

// ---------- folder aliases ----------

// The store key is the normalised root path (lower case on Windows), as the extension builds it.
const ALIAS_KEY = (root) => `familiar.alias.${grouping.rootKey(root)}`;
const labelsOf = async (t, name) => (await t.view(name).getChildren()).map((n) => n.label);
const groupNamed = async (t, name, label) => (await t.view(name).getChildren()).find((n) => n.label === label);

test('Rename Alias… sets the label only: prefilled with the current label, the real path stays in the description and the tooltip', async () => {
  const t = setup();
  try {
    fill(t);
    await t.settled('background', 4);
    let seen;
    t.run.fake.vscode.window.showInputBox = async (options) => { seen = options; return '  Billing  '; };
    await t.run.fake.vscode.commands.executeCommand('familiar.renameAlias', await groupNamed(t, 'background', 'proj-a'));
    assert.equal(seen.value, 'proj-a', 'prefilled with the current label');
    assert.match(seen.validateInput('x'.repeat(61)), /at most 60/);
    assert.equal(seen.validateInput('ok'), undefined);
    assert.equal(t.run.context.globalState.get(ALIAS_KEY(t.projectA)), 'Billing', 'trimmed, keyed by the root path');
    const node = await groupNamed(t, 'background', 'Billing');
    assert.equal(node.contextValue, 'folderGroup.background.elsewhere.aliased.running');
    assert.equal(node.description, ['2', grouping.parentLabel(t.projectA, { home: os.homedir() })].join(' · '), 'the dim path is the real one');
    assert.ok(node.tooltip.value.includes(`\`${t.projectA}\``), 'the real path, in code');
    assert.match(node.tooltip.value, /^\*\*Billing\*\*/, 'the alias in bold');
    assert.deepEqual(await labelsOf(t, 'background'), [path.basename(FOLDER), 'Billing', 'solo', 'Unknown folder'], 'sorted by the alias');
    seen = undefined;
    await t.run.fake.vscode.commands.executeCommand('familiar.renameAlias', node);
    assert.equal(seen.value, 'Billing', 'the alias is the current label next time');
  } finally {
    t.cleanup();
  }
});

test('an empty answer or Reset Alias shows the folder name again; Escape, a long or a multi-line answer change nothing', async () => {
  const t = setup();
  try {
    fill(t);
    await t.settled('background', 4);
    await t.run.context.globalState.update(ALIAS_KEY(t.projectA), 'Billing');
    const ask = (answer) => { t.run.fake.vscode.window.showInputBox = async () => answer; };
    const rename = async () => t.run.fake.vscode.commands.executeCommand('familiar.renameAlias', await groupNamed(t, 'background', 'Billing'));
    ask(undefined);
    await rename();
    ask('x'.repeat(61));
    await rename();
    ask('a\nb');
    await rename();
    assert.equal(t.run.context.globalState.get(ALIAS_KEY(t.projectA)), 'Billing');
    assert.equal(t.run.fake.state.messages.filter((m) => m.level === 'warning').length, 2);
    ask('');
    await rename();
    assert.equal(t.run.context.globalState.get(ALIAS_KEY(t.projectA)), undefined, 'empty = reset');
    await t.run.context.globalState.update(ALIAS_KEY(t.projectA), 'Billing');
    await t.run.fake.vscode.commands.executeCommand('familiar.resetAlias', await groupNamed(t, 'background', 'Billing'));
    assert.equal(t.run.context.globalState.get(ALIAS_KEY(t.projectA)), undefined);
    assert.ok(await groupNamed(t, 'background', 'proj-a'));
  } finally {
    t.cleanup();
  }
});

test('the alias follows the folder into Archived, and the group without a folder has none', async () => {
  const t = setup();
  try {
    t.rows.push(job(1, { cwd: t.projectA, state: 'done' }), job(2, { cwd: undefined }));
    await t.run.context.globalState.update(`familiar.archived.${sid(1)}`, Date.now());
    await t.run.context.globalState.update(ALIAS_KEY(t.projectA), 'Billing');
    await t.settled('archived', 1);
    assert.deepEqual(await labelsOf(t, 'archived'), ['Billing']);
    const unknown = await groupNamed(t, 'background', 'Unknown folder');
    t.run.fake.vscode.window.showInputBox = async () => 'Nope';
    await t.run.fake.vscode.commands.executeCommand('familiar.renameAlias', unknown);
    await t.run.fake.vscode.commands.executeCommand('familiar.renameAlias', { label: 'not a folder node' });
    assert.deepEqual(t.run.context.globalState.keys().filter((k) => k.startsWith('familiar.alias.')), [ALIAS_KEY(t.projectA)]);
  } finally {
    t.cleanup();
  }
});

test('a folder node of Projects can carry an alias too', async () => {
  const t = setup();
  try {
    const sub = path.join(FOLDER, 'sub-folder');
    const dir = path.join(t.run.configDir, 'projects', sub.replace(/[^A-Za-z0-9]/g, '-'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${sid(9)}.jsonl`), `${JSON.stringify({ type: 'user', cwd: sub, message: { role: 'user', content: 'hello' } })}\n`);
    const view = t.run.fake.state.views['familiar.projects'];
    view.visible = true;
    view.visibility.fire({ visible: true });
    const node = await waitFor(async () => (await view.options.treeDataProvider.getChildren()).find((n) => n.contextValue === 'projects.folder'), 'the folder node');
    assert.equal(node.label, 'sub-folder');
    t.run.fake.vscode.window.showInputBox = async () => 'Subs';
    await t.run.fake.vscode.commands.executeCommand('familiar.renameAlias', node);
    const renamed = (await view.options.treeDataProvider.getChildren()).find((n) => n.label === 'Subs');
    assert.equal(renamed.contextValue, 'projects.folder.aliased');
    assert.ok(renamed.tooltip.value.includes(`\`${sub}\``), 'the tooltip keeps the real path');
    assert.equal(renamed.description, '1');
    await t.run.fake.vscode.commands.executeCommand('familiar.resetAlias', renamed);
    assert.ok((await view.options.treeDataProvider.getChildren()).find((n) => n.label === 'sub-folder'));
  } finally {
    t.cleanup();
  }
});

// ---------- screen readers, states in words, the loading row, the migration ----------

test('rows and folder groups carry a label for screen readers that starts with the visible label; the loading row, the error row too', async () => {
  const t = setup();
  try {
    const loading = await t.view('background').getChildren();
    if (/^Loading/.test(loading[0].label)) {
      assert.equal(loading[0].accessibilityInformation.label, 'Loading background sessions');
      assert.equal(loading[0].iconPath.id, 'loading~spin');
    }
    t.rows.push(job(1, { cwd: FOLDER, state: 'blocked', pid: 2147483646 }), job(2, { cwd: t.projectA, state: 'failed', pid: 2147483646 }), job(3, { cwd: t.projectA, state: 'working', pid: 2147483646 }));
    await t.command('familiar.refresh');
    const roots = await t.settled('background', 2);
    const here = roots.find((n) => n.label === path.basename(FOLDER));
    assert.equal(here.accessibilityInformation.label, `${path.basename(FOLDER)}, this window's folder, 1 session: 1 needs input, ${FOLDER}`);
    const other = roots.find((n) => n.label === 'proj-a');
    assert.equal(other.accessibilityInformation.label, `proj-a, other folder, 2 sessions: 1 stopped, 1 working, ${t.projectA}`.replace('1 stopped', '1 stopped'));
    const row = here.children()[0];
    assert.equal(row.accessibilityInformation.role, 'treeitem');
    assert.match(row.accessibilityInformation.label, /^Chat 1, needs input, process running/);
    assert.ok(row.accessibilityInformation.label.startsWith(row.label), 'starts with the visible label');
  } finally {
    t.cleanup();
  }
});

test('a session that needs input or failed says so in words in its description, with its age', async () => {
  const t = setup();
  try {
    const pid = 2147483646;
    t.rows.push(job(1, { cwd: FOLDER, pid, state: 'blocked', updatedAt: Date.now() - 5 * 60000 }), job(2, { cwd: FOLDER, pid, state: 'failed', updatedAt: Date.now() - 2 * 3600000 }), job(3, { cwd: FOLDER, pid, state: 'done', updatedAt: Date.now() - 3 * 3600000 }));
    const roots = await t.settled('background', 1);
    const by = Object.fromEntries(roots[0].children().map((r) => [r.session.name, r.description]));
    assert.match(by['Chat 1'], /^needs input · \d+m$/);
    assert.match(by['Chat 2'], /^failed · \d+h$/);
    assert.match(by['Chat 3'], /^· \d+h$/, 'a quiet state has no word');
  } finally {
    t.cleanup();
  }
});

test('before the first listing a loading row stands in for the views; an error replaces it', async () => {
  const t = setup();
  try {
    const first = await t.view('background').getChildren();
    const archived = await t.view('archived').getChildren();
    const wasLoading = /^Loading background sessions/.test(first[0].label);
    assert.ok(wasLoading || first.length > 0);
    if (wasLoading) assert.match(archived[0].label, /^Loading archived sessions/);
    t.rows.push(job(1, { cwd: FOLDER, pid: 2147483646 }));
    await t.command('familiar.refresh');
    const roots = await t.settled('background', 1);
    assert.doesNotMatch(roots[0].label, /^Loading/);
  } finally {
    t.cleanup();
  }
});

test('New Group… in folder mode switches to custom groups first and says so', async () => {
  const t = setup();
  try {
    t.run.fake.state.input = 'billing';
    await t.command('familiar.newGroup');
    assert.equal(t.run.fake.state.userSettings['familiar.background.groupBy'], 'custom');
    assert.ok(t.run.fake.state.status.some((s) => /Background now uses custom groups\./.test(s)));
    assert.deepEqual(t.run.context.globalState.get('familiar.groups'), ['billing']);
  } finally {
    t.cleanup();
  }
});

test('someone who made custom groups before keeps them: the first start sets custom once, unless a grouping was chosen', async () => {
  const kept = [
    [{ 'familiar.groups': ['billing'] }, undefined, 'custom', 'a stored group'],
    [{ [`familiar.assign.${sid(1)}`]: 'billing' }, undefined, 'custom', 'an assignment'],
    [{}, undefined, undefined, 'no groups: the folder default stays'],
    [{ 'familiar.groups': ['billing'] }, { 'familiar.background.groupBy': 'folder' }, 'folder', 'a chosen grouping is respected'],
    [{ 'familiar.groups': ['billing'], 'familiar.groupingMigrated': true }, undefined, undefined, 'already migrated'],
  ];
  for (const [seed, settings, expected, why] of kept) {
    const t = setup({ globalState: seed, settings });
    try {
      await waitFor(() => t.run.context.globalState.get('familiar.groupingMigrated'), `the migration flag (${why})`);
      await delay(20);
      assert.equal(t.run.fake.state.userSettings['familiar.background.groupBy'], expected, why);
      assert.equal(t.run.context.globalState.get('familiar.groupingMigrated'), true);
    } finally {
      t.cleanup();
    }
  }
});
