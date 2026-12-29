'use strict';
// The views build their rows in time slices (slices.js) and once per change: the same rows as a build at once, no mixed trees when a newer
// poll overtakes an older build, one build for the redraw check and VS Code's fetch, and none when a poll brought nothing new.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { window, job, sid, FOLDER, DEAD_PID } = require('./folders-fixture');
const { drain, drainAsync, mapSliced, STALE, slice: ownSlice } = require('../../src/vscode/slices');
// Installing the fake `vscode` (every `window()`) clears the extension's modules from the require cache: the slice settings of a window are the
// ones of the module loaded after it, which `slicesOf()` returns.
const slicesOf = () => require('../../src/vscode/slices');
const { stableRows } = require('../../src/vscode/stable-rows');

/**
 * A window with something in every view: two folders, a chat-panel session, an archived session. The process query is answered at once: on Windows
 * each poll would ask PowerShell about these ended processes, up to 10 s every time.
 */
function populated() {
  const { ProcessTable } = require('../../src/core').host;
  const { snapshot } = ProcessTable.prototype;
  ProcessTable.prototype.snapshot = async () => new Map();
  const t = window({ globalState: { [`familiar.archived.${sid(3)}`]: Date.now() } });
  const sub = path.join(FOLDER, 'sub-a');
  const other = t.dir('other-project');
  t.write(sub, sid(1));
  t.write(other, sid(2));
  t.write(other, sid(3));
  t.rows.push(
    job(1, { cwd: sub }),
    job(2, { cwd: other, pid: DEAD_PID }),
    job(3, { cwd: other, pid: DEAD_PID, state: 'done' }),
    { kind: 'interactive', sessionId: sid(4), cwd: FOLDER, name: 'Panel chat', pid: DEAD_PID, inPanel: true },
  );
  const { cleanup } = t;
  t.cleanup = () => {
    ProcessTable.prototype.snapshot = snapshot;
    cleanup();
  };
  return t;
}

const isLoading = (rows) => !rows.length || /Loading/.test(String(rows[0].label));

/** Resolves once `provider` shows rows, looked at again at each of its redraws: how long a poll takes on a loaded runner does not count. */
async function rowsShown(provider) {
  let redrawn;
  const subscription = provider.onDidChangeTreeData(() => redrawn());
  try {
    for (;;) {
      const next = new Promise((resolve) => { redrawn = resolve; });
      if (!isLoading(await provider.getChildren())) return;
      await next;
    }
  } finally {
    subscription.dispose();
  }
}

const textOf = (v) => (v === undefined || v === null ? '' : (typeof v === 'string' ? v : String(v.label !== undefined ? v.label : v.value)));
const iconOf = (i) => (i && typeof i.id === 'string' ? `${i.id}/${i.color ? i.color.id : ''}` : JSON.stringify(i || ''));

/** Everything a row shows, and its rows below, as plain data. `viaAsync` builds the rows below with `childrenAsync` (time slices). */
async function dump(items, viaAsync) {
  const out = [];
  for (const item of items) {
    const node = {
      id: item.id, label: textOf(item.label), description: textOf(item.description), state: item.collapsibleState, context: item.contextValue,
      icon: iconOf(item.iconPath), tooltip: textOf(item.tooltip), name: item.accessibilityInformation && item.accessibilityInformation.label,
      session: item.session && item.session.sessionId, folder: item.folder && [item.folder.path, item.folder.key, item.folder.sessions.map((s) => s.sessionId)],
    };
    if (typeof item.children === 'function') node.below = await dump(viaAsync && item.childrenAsync ? await item.childrenAsync() : item.children(), viaAsync);
    out.push(node);
  }
  return out;
}

test('slices: drain and drainAsync give the same value; drainAsync pauses at every yield and drops a build that is stale', async () => {
  const saved = ownSlice.ms;
  ownSlice.ms = 0;
  try {
    const list = Array.from({ length: 10 }, (_, i) => i);
    assert.deepEqual(drain(mapSliced(list, (n) => n * 2)), list.map((n) => n * 2));
    let turns = 0;
    const counter = setInterval(() => { turns += 1; }, 0);
    assert.deepEqual(await drainAsync(mapSliced(list, (n) => n * 2)), list.map((n) => n * 2));
    clearInterval(counter);
    assert.ok(turns > 0, 'the event loop ran while the rows were built');
    let built = 0;
    const dropped = await drainAsync(mapSliced(list, (n) => { built += 1; return n; }), { stale: () => built >= 3 });
    assert.equal(dropped, STALE);
    assert.equal(built, 3, 'a stale build stops at its next pause');
    assert.equal(drain(mapSliced([], (n) => n)).length, 0);
  } finally {
    ownSlice.ms = saved;
  }
});

test('stableRows: the same rows give the same list, any change gives the new one', () => {
  const a = [{ id: 1, tags: ['x'], n: 1 }, { id: 2, tags: [], n: 2 }];
  const same = [{ id: 1, tags: ['x'], n: 1 }, { id: 2, tags: [], n: 2 }];
  assert.equal(stableRows(a, same), a, 'equal rows keep the previous array');
  for (const changed of [[{ id: 1, tags: ['y'], n: 1 }, same[1]], [same[0], { id: 2, tags: [], n: 3 }], [same[0]], [same[1], same[0]], [{ ...same[0], extra: 1 }, same[1]]]) {
    assert.equal(stableRows(a, changed), changed);
  }
  assert.equal(stableRows(undefined, same), same);
  assert.deepEqual(stableRows([], []), []);
});

test('the rows built in time slices are the rows built at once, in every view, below every row', async () => {
  const t = populated();
  const { slice } = slicesOf();
  const saved = slice.ms;
  try {
    await t.command('familiar.refresh');
    const providers = ['projects', 'background', 'archived'].map((name) => t.view(name).options.treeDataProvider);
    await Promise.all(providers.map(rowsShown));
    slice.ms = 0;
    for (const provider of providers) {
      const atOnce = await dump(drain(provider.rootItemsGen()), false);
      provider.memo = undefined;
      const sliced = await dump(await provider.getChildren(), true);
      assert.deepEqual(sliced, atOnce);
      assert.ok(atOnce.length > 0);
    }
    const projects = await dump(drain(providers[0].rootItemsGen()), false);
    assert.ok(JSON.stringify(projects).includes('Panel chat'), 'the Chat Panel group is part of the comparison');
  } finally {
    slice.ms = saved;
    t.cleanup();
  }
});

/** A Projects provider over `groups` folders of `per` sessions on the fake window; `builds` counts the row builds and what they did. */
function counted(groups, per) {
  const { ProjectsProvider } = require('../../src/vscode/views');
  const { model } = require('../../src/core');
  const root = FOLDER;
  const make = () => {
    const rows = [];
    for (let g = 0; g < groups; g += 1) for (let i = 0; i < per; i += 1) rows.push({ sessionId: `00000000-0000-4000-8000-${String(g * per + i).padStart(12, '0')}`, cwd: `${root}/g${g}`, name: `Session ${g}-${i}`, kind: 'saved', lastActivity: 1000 + i });
    return rows;
  };
  const data = {
    folders: [root], sessions: [], projects: make(), projectsLoading: false, store: () => ({ alias: {} }), compare: () => model.comparator('timeDesc'), retryable: () => false,
    setProjects(rows) { data.projects = stableRows(data.projects, rows); },
  };
  const provider = new ProjectsProvider(data);
  provider.isVisible = () => true;
  const builds = { started: 0, finished: 0, aborted: 0 };
  const original = provider.rootItemsGen.bind(provider);
  provider.rootItemsGen = function* counting() {
    builds.started += 1;
    let done = false;
    try {
      const rows = yield* original();
      done = true;
      return rows;
    } finally {
      if (done) builds.finished += 1;
      else builds.aborted += 1;
    }
  };
  let fires = 0;
  provider.onDidChangeTreeData(() => { fires += 1; });
  return { provider, data, builds, make, fires: () => fires };
}

test('a newer poll overtakes an older build: the old one is dropped at its next pause, only the new one fires and is kept, and no tree mixes the two', async () => {
  const t = window();
  const { provider, data, builds, make, fires } = counted(20, 50);
  const { slice } = slicesOf();
  const saved = slice.ms;
  try {
    slice.ms = 0;
    const first = provider.changed();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(builds.started, 1);
    assert.equal(builds.finished, 0, 'the first build is still running');
    data.projects = [...make(), { sessionId: '00000000-0000-4000-8000-ffffffffffff', cwd: `${FOLDER}/g-new`, name: 'New folder session', kind: 'saved', lastActivity: 1 }];
    const second = provider.changed();
    await Promise.all([first, second]);
    assert.equal(builds.started, 2);
    assert.equal(builds.aborted, 1, 'the older build was dropped');
    assert.equal(builds.finished, 1);
    assert.equal(fires(), 1, 'one fire, for the newer data');
    assert.equal(provider.memo.rows.length, 21, 'the kept rows are the newer ones (21 folders)');
    assert.equal((await provider.getChildren()).length, 21, 'VS Code gets the newer rows too');
    assert.equal(builds.started, 2, 'and builds nothing for it');
  } finally {
    slice.ms = saved;
    t.cleanup();
  }
});

test('a changed poll builds the rows once for the redraw check and VS Code; a poll that brought equal rows builds nothing', async () => {
  const t = window();
  try {
    const { provider, data, builds, make, fires } = counted(5, 20);
    await provider.changed();
    assert.equal([builds.started, fires()].join(), '1,1');
    const rows = await provider.getChildren();
    assert.equal(rows.length, 5);
    assert.equal(builds.started, 1, 'VS Code\'s fetch after the fire shares the build');
    data.setProjects(make());
    await provider.changed();
    assert.equal(builds.started, 1, 'equal rows: the key is the same, nothing is built');
    assert.equal(fires(), 1);
    const changed = make();
    changed[0] = { ...changed[0], name: 'Renamed' };
    data.setProjects(changed);
    await provider.changed();
    assert.equal(builds.started, 2, 'a changed row builds once');
    assert.equal((await provider.getChildren()).length, 5);
    assert.equal(builds.started, 2);
  } finally {
    t.cleanup();
  }
});

// S-1: a poll that changes nothing a root row shows fires nothing, so VS Code keeps the node objects of the last fire. Expanding such a node
// must still show the current data (a renamed session, a panel chat under a new pid), not the data the held node captured.
const ROOT_FOLDER = path.join(FOLDER, 'work');
const sessionId = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const saved = (i, cwd, extra = {}) => ({ sessionId: sessionId(i), title: `Saved ${i}`, lastActivity: 1797800000000 - i * 60000, cwd, file: `/x/${i}.jsonl`, kind: 'saved', ...extra });
const panelChat = (i, pid, cwd, extra = {}) => ({ kind: 'interactive', sessionId: sessionId(i), name: `Chat ${i}`, cwd, pid, startKey: `K${pid}`, inPanel: true, status: 'idle', ...extra });
const labelOf = (x) => (typeof x.label === 'string' ? x.label : x.label && x.label.label);

test('S-1: expanding a held Projects folder and the Chat Panel group shows the current title and pid after a poll that fired nothing', async () => {
  const t = window();
  try {
    const { ProjectsProvider } = require('../../src/vscode/views');
    const { model } = require('../../src/core');
    const { stableRows: stable } = require('../../src/vscode/stable-rows');
    const store = { alias: {}, assign: {}, archived: {}, unarchivedAt: {}, groups: [] };
    const data = {
      sessions: [panelChat(100, 4001, ROOT_FOLDER)], projects: [saved(1, `${ROOT_FOLDER}/a`), saved(2, `${ROOT_FOLDER}/a`), saved(3, `${ROOT_FOLDER}/b`)],
      projectsLoading: false, agentsLoaded: true, folders: [ROOT_FOLDER], store: () => store, compare: () => model.comparator('lastActive'), retryable: () => false,
      setProjects(rows) { data.projects = stable(data.projects, rows); }, setSessions(rows) { data.sessions = stable(data.sessions, rows); },
    };
    const provider = new ProjectsProvider(data);
    provider.isVisible = () => true;
    let fires = 0;
    provider.onDidChangeTreeData(() => { fires += 1; });
    await provider.changed();
    const held = await provider.getChildren();
    const before = fires;
    data.setProjects([saved(1, `${ROOT_FOLDER}/a`, { title: 'Renamed title' }), saved(2, `${ROOT_FOLDER}/a`), saved(3, `${ROOT_FOLDER}/b`)]);
    data.setSessions([panelChat(100, 4999, ROOT_FOLDER)]);
    await provider.changed();
    assert.equal(fires, before, 'nothing a root row shows changed: no fire, VS Code keeps the old nodes');
    const folderA = held.find((x) => labelOf(x) === 'a');
    const group = held.find((x) => labelOf(x) === 'Chat Panel');
    assert.ok(folderA && group);
    assert.ok((await provider.getChildren(folderA)).map(labelOf).includes('Renamed title'), 'the folder shows the new title');
    const [chat] = await provider.getChildren(group);
    assert.equal(chat.session.pid, 4999, 'the Chat Panel row carries the current pid');
  } finally {
    t.cleanup();
  }
});

for (const view of ['background']) {
  // Archived folder groups are built by the same code (`folderNodesGen`, `groupRowsGen`), but Archived lists no panel rows.
  test(`S-1: a panel chat row inside a ${view} folder group carries the current pid when its held group is expanded after a poll that fired nothing`, async () => {
    const archivedKey = `familiar.archived.${sessionId(200)}`;
    const t = window({ globalState: view === 'archived' ? { [archivedKey]: Date.now() } : {} });
    try {
      const { BackgroundProvider, ArchivedProvider } = require('../../src/vscode/views');
      const { model, grouping } = require('../../src/core');
      const { stableRows: stable } = require('../../src/vscode/stable-rows');
      const other = path.join(FOLDER, 'other-project');
      const store = { alias: {}, assign: {}, archived: view === 'archived' ? { [sessionId(200)]: Date.now() } : {}, unarchivedAt: {}, groups: [] };
      const job200 = { kind: 'background', id: 'ab12cd00', sessionId: sessionId(200), cwd: other, name: 'Job', state: 'done' };
      const compare = model.comparator('lastActive');
      const data = {
        sessions: [job200, panelChat(100, 4001, other)], projects: [], projectsLoading: false, agentsLoaded: true, folders: [ROOT_FOLDER], store: () => store, compare: () => compare,
        retryable: () => false, groupBy: () => 'folder', background: () => data.sessions.filter((s) => s.kind === 'background'), panelRows: () => data.sessions.filter((s) => s.inPanel),
        archived: (s) => Boolean(store.archived[s.sessionId]),
        folderGroups: (sessions, aliases) => grouping.folderGroups(sessions, { folders: [ROOT_FOLDER], finder: new grouping.RootFinder(), compare, home: '/h', aliases }),
        setSessions(rows) { data.sessions = stable(data.sessions, rows); },
      };
      const provider = new (view === 'background' ? BackgroundProvider : ArchivedProvider)(data);
      provider.isVisible = () => true;
      let fires = 0;
      provider.onDidChangeTreeData(() => { fires += 1; });
      await provider.changed();
      const held = await provider.getChildren();
      const group = held.find((x) => typeof x.children === 'function');
      assert.ok(group, `a folder group in ${view}`);
      const before = fires;
      data.setSessions([job200, panelChat(100, 4999, other)]);
      await provider.changed();
      assert.equal(fires, before, 'the group fingerprint holds the jobs only: no fire');
      const rows = await provider.getChildren(group);
      const chat = rows.find((r) => r.session && r.session.inPanel);
      if (view === 'background') assert.equal(chat.session.pid, 4999, 'the panel row carries the current pid');
      else assert.equal(rows.some((r) => r.session && r.session.pid === 4001), false, 'no row carries the old pid');
    } finally {
      t.cleanup();
    }
  });
}
