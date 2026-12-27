'use strict';
// D-3: the views fire `onDidChangeTreeData` only when what a row shows, or what a command reads from it, changed. VS Code rebuilds every
// row on a fire, and a click that lands in that moment loses its row (an inline Delete then opens the "Session" picker).
const test = require('node:test');
const assert = require('node:assert/strict');
const { waitFor, refreshAndWait } = require('./harness');
const { window, job, FOLDER, DEAD_PID } = require('./folders-fixture');
const { listSignature, unitSignatures, sameUnits } = require('../../src/vscode/render-signature');

const TWO_MINUTES_MS = 120000;
const MINUTE_MS = 60000;
const START_IN_MINUTE_MS = 1000;

// Every fingerprint is taken for a minute (`inputKey`) and a working row's tooltip holds `Last active <time to the minute>`, so a test that
// runs across a minute boundary sees one fire more than it caused (CI run 52127036148, started at 15:12:59.5: "3 !== 2"). Each test therefore
// runs on a clock that starts just after a minute boundary and still moves.
const realNow = Date.now;
test.beforeEach(() => {
  const behind = (realNow() - START_IN_MINUTE_MS) % MINUTE_MS;
  Date.now = () => realNow() - behind;
});
test.afterEach(() => { Date.now = realNow; });

/** A window with one working job; the Background view counts as on screen. Returns helpers over the Background provider. */
async function shown(options = {}) {
  const t = window(options);
  // A second folder gives the view a group node (its id carries the Expand All generation).
  t.rows.push(job(1, { cwd: FOLDER, pid: DEAD_PID, state: 'working' }), job(2, { cwd: t.dir('other-project'), pid: DEAD_PID, state: 'done' }));
  const view = t.view('background');
  view.visible = true;
  const provider = view.options.treeDataProvider;
  let fires = 0;
  provider.onDidChangeTreeData(() => { fires += 1; });
  // Until the poll that this press starts has been processed, its late redraw could fire after a test took its baseline (a slow, busy runner
  // finishes the listing after the old fixed 150 ms: "a second later the label is the same: 2 !== 1"). refreshAndWait waits for that poll.
  await refreshAndWait(t.run, t.stub.listings);
  await waitFor(async () => (await provider.getChildren()).some((n) => n.session || n.children), 'the Background row');
  await provider.changed();
  return { t, provider, fires: () => fires, view };
}

/** Press Refresh and resolve when the redraw check of `provider` that follows the new listing is over, whether it fired or not. */
async function pollRedrawn(t, provider) {
  const before = t.stub.listings();
  const changed = provider.changed.bind(provider);
  let checked;
  provider.changed = () => {
    const done = changed();
    if (t.stub.listings() > before) checked = done;
    return done;
  };
  try {
    await t.command('familiar.refresh');
    // `waitFor` awaits what its check returns: ask whether there is a promise, not for the promise.
    await waitFor(() => checked !== undefined, 'the redraw of the poll');
    await checked;
  } finally {
    delete provider.changed;
  }
}

/** Run `fn` with the clock `ms` ahead until it settles (the rows are built in slices, so the clock stays shifted until then). */
async function atClock(ms, fn) {
  const real = Date.now;
  Date.now = () => real() + ms;
  try {
    return await fn();
  } finally {
    Date.now = real;
  }
}

test('a visible view fires the first time, and not again while nothing it shows has changed', async () => {
  const { t, provider, fires } = await shown();
  try {
    await provider.changed();
    const first = fires();
    assert.equal(provider.units !== undefined, true, 'the fingerprints are kept');
    for (let i = 0; i < 5; i += 1) await provider.changed();
    assert.equal(fires(), first, 'five more redraws with the same rows fire nothing');
    await pollRedrawn(t, provider);
    assert.equal(fires(), first, 'a poll that returns the same rows fires nothing');
  } finally {
    t.cleanup();
  }
});

test('a row whose age label moves to the next minute fires, and only then', async () => {
  const { t, provider, fires } = await shown();
  try {
    await provider.changed();
    const first = fires();
    await atClock(1000, () => provider.changed());
    assert.equal(fires(), first, 'a second later the label is the same');
    await atClock(TWO_MINUTES_MS, () => provider.changed());
    assert.equal(fires(), first + 1, 'two minutes later the age text differs');
    await atClock(TWO_MINUTES_MS, () => provider.changed());
    assert.equal(fires(), first + 1, 'and it is not fired again for the same text');
  } finally {
    t.cleanup();
  }
});

test('a state change, a new row and a new process fire; a change that shows nothing and no command reads does not', async () => {
  const { t, provider, fires } = await shown();
  try {
    await provider.changed();
    let count = fires();
      provider.data.sessions = provider.data.sessions.map((s) => ({ ...s, state: 'blocked', waitingFor: 'input' }));
    await provider.changed();
    assert.equal(fires(), count += 1, 'state');
    provider.data.sessions = provider.data.sessions.map((s) => ({ ...s, pid: DEAD_PID - 1 }));
    await provider.changed();
    assert.equal(fires(), count += 1, 'a new process id: the commands act on the row, so they must see it');
    provider.data.sessions = [...provider.data.sessions, { ...provider.data.sessions[0], id: 'ab12cd77', sessionId: '0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e77', name: 'Chat 77' }];
    await provider.changed();
    assert.equal(fires(), count += 1, 'a new row');
    provider.data.sessions = provider.data.sessions.map((s) => ({ ...s, summaryNotShown: 'x' }));
    await provider.changed();
    assert.equal(fires(), count, 'a field no row shows and no command reads');
    await provider.setExpanded(true);
    assert.equal(fires(), count += 1, 'Expand All changes the node ids');
  } finally {
    t.cleanup();
  }
});

test('a hidden view fires on every change as before, and the first change after it is shown fires again', async () => {
  const { t, provider, fires, view } = await shown();
  try {
    await provider.changed();
    const first = fires();
    view.visible = false;
    await provider.changed();
    await provider.changed();
    assert.equal(fires(), first + 2, 'hidden: VS Code ignores the event and builds the view when it is shown');
    assert.equal(provider.units, undefined);
    view.visible = true;
    await provider.changed();
    assert.equal(fires(), first + 3);
    await provider.changed();
    assert.equal(fires(), first + 3);
  } finally {
    t.cleanup();
  }
});

test('a render that throws fires (it never hides a change)', async () => {
  const { t, provider, fires } = await shown();
  try {
    await provider.changed();
    const first = fires();
    const original = provider.rootsGen;
    provider.rootsGen = function* rootsGen() { throw new Error('boom'); };
    provider.data.sessions = [...provider.data.sessions];
    await provider.changed();
    provider.rootsGen = original;
    assert.equal(fires(), first + 1);
  } finally {
    t.cleanup();
  }
});

test('listSignature: label, description, icon, context value, tooltip and what a command reads are part of it, and so is the order; the rows below are not', () => {
  const row = (over = {}) => ({ id: 'a', label: 'A', description: '· 1m', contextValue: 'x', iconPath: { id: 'circle', color: { id: 'c1' } }, tooltip: { value: 'tip' }, ...over });
  const base = listSignature([row()]);
  assert.equal(listSignature([row()]), base, 'same rows, same fingerprint');
  for (const over of [{ label: 'B' }, { description: '· 2m' }, { contextValue: 'y' }, { iconPath: { id: 'circle', color: { id: 'c2' } } }, { tooltip: { value: 'tip 2' } }, { id: 'b' }, { collapsibleState: 2 }]) {
    assert.notEqual(listSignature([row(over)]), base, JSON.stringify(over));
  }
  assert.notEqual(listSignature([row({ id: 'a' }), row({ id: 'b' })]), listSignature([row({ id: 'b' }), row({ id: 'a' })]), 'the order');
  assert.notEqual(listSignature([row({ session: { pid: 1 } })]), listSignature([row({ session: { pid: 2 } })]), 'what a command reads');
  assert.equal(listSignature([row({ children: () => [row({ id: 'deep' })] })]), listSignature([row({ children: () => [] })]), 'a list is hashed without its rows below');
  assert.equal(listSignature([]), listSignature([]));
});

/** A tree of `groups` nodes of `per` rows each; `built.rows` counts the rows built below the groups, `state.version` is shown by every row of the group `state.changed`. */
function bigTree(groups, per) {
  const built = { rows: 0 };
  const state = { changed: -1, version: 0 };
  const node = (g) => ({
    id: `g${g}`, label: `Group ${g}`, description: `· ${per}`, collapsibleState: 1,
    children: () => Array.from({ length: per }, (_, i) => { built.rows += 1; return { id: `g${g}:${i}`, label: `Row ${i}`, description: g === state.changed ? `v${state.version}` : '' }; }),
  });
  return { roots: () => Array.from({ length: groups }, (_, g) => node(g)), built, state };
}

test('listSignature: the hidden jobs of a row (the jobs Dismiss records) are part of it, in a session row and in a folder\'s sessions', () => {
  const row = (session) => ({ id: 'a', label: 'A', session });
  assert.notEqual(listSignature([row({ id: 'j1' })]), listSignature([row({ id: 'j1', hiddenJobs: ['j2'] })]));
  assert.notEqual(listSignature([row({ id: 'j1', hiddenJobs: ['j2'] })]), listSignature([row({ id: 'j1', hiddenJobs: ['j2', 'j3'] })]));
  const folder = (sessions) => ({ id: 'f', label: 'F', folder: { section: 'background', key: 'k', label: 'F', unknown: false, sessions } });
  assert.notEqual(listSignature([folder([{ id: 'j1' }])]), listSignature([folder([{ id: 'j1', hiddenJobs: ['j2'] }])]));
});

test('unitSignatures: with only the roots fetched, 10,000 rows below are never built; a fetched row, collapsed or not, is hashed', () => {
  const tree = bigTree(20, 500);
  const started = process.hrtime.bigint();
  const none = unitSignatures(tree.roots(), new Set());
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  assert.equal(tree.built.rows, 0, 'no row below a group is built');
  assert.equal(none.size, 1, 'the root list only');
  assert.ok(ms < 50, `roots only: ${ms} ms`);
  const some = unitSignatures(tree.roots(), new Set(['g3']));
  assert.equal(tree.built.rows, 500, 'only the fetched group is built');
  assert.equal([...some.keys()].sort().join(), ',g3');
  tree.state.changed = 3;
  tree.state.version = 1;
  assert.equal(sameUnits(some, unitSignatures(tree.roots(), new Set(['g3']))), false, 'a change below a fetched group');
  assert.equal(sameUnits(unitSignatures(tree.roots(), new Set(['g4'])), unitSignatures(tree.roots(), new Set(['g4']))), true);
  assert.equal(sameUnits(none, unitSignatures(tree.roots(), new Set())), true, 'a change below a group that was never fetched is not seen');
  assert.equal(sameUnits(undefined, none), false);
});

/** A Projects provider over `groups` sub-folders of `per` sessions each, on the fake window's vscode; `view.visible` is true. */
function projectsOf(groups, per) {
  const { ProjectsProvider } = require('../../src/vscode/views');
  const { model } = require('../../src/core');
  const root = FOLDER;
  const projects = [];
  for (let g = 0; g < groups; g += 1) {
    for (let i = 0; i < per; i += 1) projects.push({ sessionId: `00000000-0000-4000-8000-${String(g * per + i).padStart(12, '0')}`, cwd: `${root}/g${g}`, name: `Session ${g}-${i}`, kind: 'saved', lastActivity: 1000 + i });
  }
  const data = {
    folders: [root], sessions: [], projects, projectsLoading: false, store: () => ({ alias: {} }), compare: () => model.comparator('timeDesc'), retryable: () => false,
    folderGroups: () => [], chatPanelIcon: undefined,
  };
  const provider = new ProjectsProvider(data);
  provider.isVisible = () => true;
  let fires = 0;
  provider.onDidChangeTreeData(() => { fires += 1; });
  return { provider, data, fires: () => fires };
}

test('Projects with 10,000 sessions: a poll builds no session row while only the folders are fetched; fetching, collapsing and changing below a folder is seen', async () => {
  const t = window();
  const tooltips = require('../../src/vscode/tooltips');
  const original = tooltips.session;
  let rowsBuilt = 0;
  tooltips.session = (...args) => { rowsBuilt += 1; return original(...args); };
  try {
    const { provider, data, fires } = projectsOf(20, 500);
    await provider.changed();
    const first = fires();
    rowsBuilt = 0;
    for (let i = 0; i < 5; i += 1) await provider.changed();
    assert.equal(fires(), first, 'a poll with nothing changed fires nothing');
    assert.equal(rowsBuilt, 0, 'no session row is built while only the folders are fetched');
    // A change in a folder nobody expanded is not seen (VS Code builds it fresh on expand).
    data.projects = data.projects.map((p) => (p.cwd.endsWith('/g7') ? { ...p, title: 'a new title', lastActivity: 5000 } : p));
    await provider.changed();
    assert.equal(fires(), first, 'never fetched: no fire (what the rows below show is built fresh on expand)');
    // VS Code expands g3 (fetches its children), then the user collapses it again: it stays fetched.
    const folders = await provider.getChildren();
    const g3 = folders.find((n) => /g3$/.test(n.label));
    const children = await provider.getChildren(g3);
    assert.equal(children.length, 500);
    await provider.changed();
    assert.equal(fires(), first, 'expanding a folder does not by itself fire the next poll');
    data.projects = data.projects.map((p) => (p.cwd.endsWith('/g3') ? { ...p, title: 'a new title', lastActivity: 5000 } : p));
    await provider.changed();
    assert.equal(fires(), first + 1, 'a change below a fetched (even collapsed) folder fires');
    await provider.changed();
    assert.equal(fires(), first + 1, 'and once');
    // Expand All: every folder is fetched, and a change anywhere fires.
    await provider.setExpanded(true);
    assert.equal(fires(), first + 2, 'Expand All renews the node ids');
    for (const n of await provider.getChildren()) await provider.getChildren(n);
    await provider.changed();
    assert.equal(fires(), first + 2, 'fetching every folder fires nothing by itself');
    data.projects = data.projects.map((p) => (p.cwd.endsWith('/g7') ? { ...p, name: `${p.name} again` } : p));
    await provider.changed();
    assert.equal(fires(), first + 3, 'after Expand All a change in any folder fires');
    assert.equal(provider.fetched.size, 20, 'the fetched set holds the 20 folders');
    // A collapse-all renews the ids, so the old ones leave the set at the next poll.
    await provider.setExpanded(false);
    await provider.changed();
    assert.equal(provider.fetched.size, 0, 'ids that no longer exist are pruned');
  } finally {
    tooltips.session = original;
    t.cleanup();
  }
});
