'use strict';
// Background and Archived grouped by folder (the default), the custom groups option and the toggle between them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { activateExtension, waitFor } = require('./harness');
const { grouping } = require('../../src/core');

const DEAD_PID = 2147483646;
const FOLDER = path.join(__dirname);
const REPO = path.resolve(__dirname, '..', '..');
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
  const run = activateExtension({ settings: { 'familiar.claudePath': process.execPath, ...options.settings }, folders: [FOLDER] });
  const projectA = path.join(run.scratch, 'proj-a');
  fs.mkdirSync(path.join(projectA, '.git'), { recursive: true });
  const view = (name) => run.fake.state.views[`familiar.${name}`].options.treeDataProvider;
  const command = (id) => run.fake.vscode.commands.executeCommand(id);
  const settled = (name, count) => waitFor(async () => {
    const roots = await view(name).getChildren();
    return roots.length >= count && roots;
  }, `${count} nodes in ${name}`);
  return {
    run, rows, projectA, view, command, settled,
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
  job(5, { cwd: path.join(t.run.scratch, 'solo') }),
  job(6, { cwd: undefined }),
);

test('Background groups by folder by default: this window first, a repository root next, the group without a folder last', async () => {
  const t = setup();
  try {
    fill(t);
    const roots = await t.settled('background', 4);
    assert.deepEqual(roots.map((n) => n.label), [path.basename(FOLDER), path.basename(REPO), 'proj-a', 'Unknown folder']);
    assert.deepEqual(roots.map((n) => n.contextValue), Array(4).fill('folderGroup.background'));
    assert.deepEqual(roots.map((n) => n.iconPath.id), ['root-folder', 'folder', 'folder', 'folder']);
    const home = os.homedir();
    assert.equal(roots[0].description, ['2', grouping.parentLabel(FOLDER, { home })].join(' · '), 'the count, then the folder that holds it');
    assert.equal(roots[2].description, ['2', grouping.parentLabel(t.projectA, { home })].join(' · '));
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
    const project = roots[2].children();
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
      assert.equal(roots[0].contextValue, 'folderGroup.background', String(value));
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
    assert.deepEqual(roots.map((n) => [n.label, n.contextValue, n.description.startsWith('2')]), [['proj-a', 'folderGroup.archived', true]]);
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
