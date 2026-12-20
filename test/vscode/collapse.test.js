'use strict';
// After Reload Window every folder, Chat Panel and group of Projects, Background and Archived starts collapsed (search results start
// expanded, as before: a search is a fresh action). VS Code restores a remembered expansion by TreeItem id, so a node's id must be
// new in each activation; Expand All and Collapse All keep working.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { waitFor, refreshAndWait } = require('./harness');
const { window, job, sid, FOLDER, DEAD_PID } = require('./folders-fixture');

// A bound for a condition, not a delay: waits end as soon as the condition holds. A slow runner (Windows in CI) needs more than 5 s for a poll, a project scan and a redraw.
const WAIT_MS = 15000;
const COLLAPSED = 1;
const EXPANDED = 2;
const VIEWS = ['projects', 'background', 'archived', 'search'];
const EXPAND_VIEWS = ['projects', 'background', 'search'];

/**
 * A window with something expandable in every view: a sub-folder and a chat-panel session (Projects), sessions of this folder and
 * of another one (Background groups), an archived session (Archived) and one search result with a matching sentence.
 */
function populated(options = {}) {
  const archivedAt = Date.now();
  const t = window({
    ...options,
    globalState: { [`familiar.archived.${sid(3)}`]: archivedAt, ...options.globalState },
  });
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
  return { ...t, sub, other };
}

/** Every node below `provider`, with its depth: expandable nodes (a `children` function) and plain rows. */
async function walk(provider) {
  const out = [];
  const visit = async (items) => {
    for (const item of items) {
      out.push(item);
      if (typeof item.children === 'function') await visit(await item.children());
    }
  };
  await visit(await provider.getChildren());
  return out;
}

const provider = (t, view) => t.view(view).options.treeDataProvider;

/** Wait until every view has its content: the project scan and the agents listing are done. */
async function ready(t, { custom = false } = {}) {
  t.view('search').options.treeDataProvider.results = [{
    session: { sessionId: sid(1), cwd: path.join(FOLDER, 'sub-a'), name: 'Chat 1', kind: 'saved' },
    hits: [{ sentence: 'a matching sentence', role: 'you' }],
    count: 1,
  }];
  await t.command('familiar.refresh');
  await waitFor(async () => {
    const [projects, background, archived] = await Promise.all(['projects', 'background', 'archived'].map((v) => walk(provider(t, v))));
    return projects.some((n) => n.label === 'sub-a') && projects.some((n) => n.label === 'Chat Panel')
      && background.some((n) => (custom ? n.label === 'Ungrouped' : /other-project/.test(n.label))) && archived.some((n) => n.session);
  }, 'every view to show its nodes', WAIT_MS);
}

const expandable = async (t, view) => (await walk(provider(t, view))).filter((n) => typeof n.children === 'function');
const expandedKey = (t, view) => t.run.fake.state.executed.filter((e) => e[0] === 'setContext' && e[1] === `familiar.expanded.${view}`).at(-1)[2];

/** What a node of `view` starts as: collapsed, except search results. */
const STARTS = (view) => (view === 'search' ? EXPANDED : COLLAPSED);

test('every folder and group of Projects, Background and Archived starts collapsed; search results start expanded', async () => {
  const t = populated();
  try {
    await ready(t);
    for (const view of VIEWS) {
      const nodes = await expandable(t, view);
      assert.ok(nodes.length > 0, `${view} has expandable nodes`);
      for (const node of nodes) assert.equal(node.collapsibleState, STARTS(view), `${view}: ${node.label}`);
    }
    const labels = (await expandable(t, 'projects')).map((n) => n.label);
    assert.ok(labels.includes('Chat Panel') && labels.includes('sub-a'), `Projects: ${labels}`);
  } finally {
    t.cleanup();
  }
});

test('custom groups of Background start collapsed too', async () => {
  const t = populated({ settings: { 'familiar.background.groupBy': 'custom' } });
  try {
    await ready(t, { custom: true });
    const groups = await expandable(t, 'background');
    assert.ok(groups.length > 0);
    for (const group of groups) assert.equal(group.collapsibleState, COLLAPSED, group.label);
  } finally {
    t.cleanup();
  }
});

test('node ids are new in every activation, so VS Code has no expansion to restore, and stay the same within one', async () => {
  const idsOf = async (t) => {
    await ready(t);
    return Object.fromEntries(await Promise.all(VIEWS.map(async (v) => [v, (await expandable(t, v)).map((n) => n.id)])));
  };
  const first = populated();
  let before;
  try {
    before = await idsOf(first);
    assert.deepEqual(await idsOf(first), before, 'stable inside the activation: a manual expansion lasts');
  } finally {
    first.cleanup();
  }
  const second = populated();
  try {
    const after = await idsOf(second);
    for (const view of VIEWS) {
      assert.ok(before[view].length > 0 && after[view].length === before[view].length, view);
      assert.equal(before[view].some((id) => after[view].includes(id)), false, `${view}: no id of the first activation returns`);
      assert.equal(new Set(after[view]).size, after[view].length, `${view}: ids are unique`);
    }
  } finally {
    second.cleanup();
  }
});

test('a node that appears later in the window session starts collapsed', async () => {
  const t = populated();
  try {
    await ready(t);
    const late = t.dir('late-project');
    t.write(late, sid(5));
    t.rows.push(job(5, { cwd: late, pid: DEAD_PID }));
    // A poll that began after the row was added has been processed and redrawn, then the node is looked for (still a condition, not a delay).
    await refreshAndWait(t.run, t.stub.listings, WAIT_MS);
    const group = await waitFor(async () => (await expandable(t, 'background')).find((n) => /late-project/.test(n.label)), 'the new folder group', WAIT_MS);
    assert.equal(group.collapsibleState, COLLAPSED);
  } finally {
    t.cleanup();
  }
});

test('Expand All and Collapse All still work in each view and keep their context keys', async () => {
  const t = populated();
  try {
    await ready(t);
    for (const view of EXPAND_VIEWS) assert.equal(expandedKey(t, view), view === 'search', `${view}: Expand All is offered, except where results start expanded`);
    for (const view of EXPAND_VIEWS) {
      const startId = (await expandable(t, view))[0].id;
      await t.command(`familiar.expandAll.${view}`);
      assert.equal(expandedKey(t, view), true, view);
      const opened = await expandable(t, view);
      assert.ok(opened.every((n) => n.collapsibleState === EXPANDED), `${view}: every node expanded`);
      assert.notEqual(opened[0].id, startId, `${view}: a new id, so the new state is applied`);
      await t.command(`familiar.collapseAll.${view}`);
      assert.equal(expandedKey(t, view), false, view);
      assert.ok((await expandable(t, view)).every((n) => n.collapsibleState === COLLAPSED), `${view}: every node collapsed`);
    }
    await t.command('familiar.expandAll.projects');
    assert.ok((await expandable(t, 'background')).every((n) => n.collapsibleState === COLLAPSED), 'Expand All of one view leaves the others');
  } finally {
    t.cleanup();
  }
});
