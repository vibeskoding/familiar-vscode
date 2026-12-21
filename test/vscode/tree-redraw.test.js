'use strict';
// D-3: the views fire `onDidChangeTreeData` only when what a row shows, or what a command reads from it, changed. VS Code rebuilds every
// row on a fire, and a click that lands in that moment loses its row (an inline Delete then opens the "Session" picker).
const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { waitFor } = require('./harness');
const { window, job, FOLDER, DEAD_PID } = require('./folders-fixture');
const { renderSignature } = require('../../src/vscode/render-signature');

const SETTLE_MS = 150;
const TWO_MINUTES_MS = 120000;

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
  await t.command('familiar.refresh');
  await waitFor(async () => (await provider.getChildren()).some((n) => n.session || n.children), 'the Background row');
  await delay(SETTLE_MS);
  return { t, provider, fires: () => fires, view };
}

/** Run `fn` with the clock `ms` ahead, for a synchronous render (`changed` walks the tree at once). */
function atClock(ms, fn) {
  const real = Date.now;
  Date.now = () => real() + ms;
  try {
    return fn();
  } finally {
    Date.now = real;
  }
}

test('a visible view fires the first time, and not again while nothing it shows has changed', async () => {
  const { t, provider, fires } = await shown();
  try {
    provider.changed();
    const first = fires();
    assert.equal(provider.signature !== undefined, true, 'the fingerprint is kept');
    for (let i = 0; i < 5; i += 1) provider.changed();
    assert.equal(fires(), first, 'five more redraws with the same rows fire nothing');
    const before = t.stub.listings();
    await t.command('familiar.refresh');
    await waitFor(() => t.stub.listings() > before, 'another listing');
    await delay(SETTLE_MS);
    assert.equal(fires(), first, 'a poll that returns the same rows fires nothing');
  } finally {
    t.cleanup();
  }
});

test('a row whose age label moves to the next minute fires, and only then', async () => {
  const { t, provider, fires } = await shown();
  try {
    provider.changed();
    const first = fires();
    atClock(1000, () => provider.changed());
    assert.equal(fires(), first, 'a second later the label is the same');
    atClock(TWO_MINUTES_MS, () => provider.changed());
    assert.equal(fires(), first + 1, 'two minutes later the age text differs');
    atClock(TWO_MINUTES_MS, () => provider.changed());
    assert.equal(fires(), first + 1, 'and it is not fired again for the same text');
  } finally {
    t.cleanup();
  }
});

test('a state change, a new row and a new process fire; a change that shows nothing and no command reads does not', async () => {
  const { t, provider, fires } = await shown();
  try {
    provider.changed();
    let count = fires();
      provider.data.sessions = provider.data.sessions.map((s) => ({ ...s, state: 'blocked', waitingFor: 'input' }));
    provider.changed();
    assert.equal(fires(), count += 1, 'state');
    provider.data.sessions = provider.data.sessions.map((s) => ({ ...s, pid: DEAD_PID - 1 }));
    provider.changed();
    assert.equal(fires(), count += 1, 'a new process id: the commands act on the row, so they must see it');
    provider.data.sessions = [...provider.data.sessions, { ...provider.data.sessions[0], id: 'ab12cd77', sessionId: '0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e77', name: 'Chat 77' }];
    provider.changed();
    assert.equal(fires(), count += 1, 'a new row');
    provider.data.sessions = provider.data.sessions.map((s) => ({ ...s, summaryNotShown: 'x' }));
    provider.changed();
    assert.equal(fires(), count, 'a field no row shows and no command reads');
    provider.setExpanded(true);
    assert.equal(fires(), count += 1, 'Expand All changes the node ids');
  } finally {
    t.cleanup();
  }
});

test('a hidden view fires on every change as before, and the first change after it is shown fires again', async () => {
  const { t, provider, fires, view } = await shown();
  try {
    provider.changed();
    const first = fires();
    view.visible = false;
    provider.changed();
    provider.changed();
    assert.equal(fires(), first + 2, 'hidden: VS Code ignores the event and builds the view when it is shown');
    assert.equal(provider.signature, undefined);
    view.visible = true;
    provider.changed();
    assert.equal(fires(), first + 3);
    provider.changed();
    assert.equal(fires(), first + 3);
  } finally {
    t.cleanup();
  }
});

test('a render that throws fires (it never hides a change)', async () => {
  const { t, provider, fires } = await shown();
  try {
    provider.changed();
    const first = fires();
    const original = provider.roots;
    provider.roots = () => { throw new Error('boom'); };
    provider.changed();
    provider.roots = original;
    assert.equal(fires(), first + 1);
  } finally {
    t.cleanup();
  }
});

test('renderSignature: label, description, icon, context value, tooltip and the rows below are part of it; the order of rows is too', () => {
  const row = (over = {}) => ({ id: 'a', label: 'A', description: '· 1m', contextValue: 'x', iconPath: { id: 'circle', color: { id: 'c1' } }, tooltip: { value: 'tip' }, ...over });
  const base = renderSignature([row()]);
  assert.equal(renderSignature([row()]), base, 'same rows, same fingerprint');
  for (const over of [{ label: 'B' }, { description: '· 2m' }, { contextValue: 'y' }, { iconPath: { id: 'circle', color: { id: 'c2' } } }, { tooltip: { value: 'tip 2' } }, { id: 'b' }, { collapsibleState: 2 }]) {
    assert.notEqual(renderSignature([row(over)]), base, JSON.stringify(over));
  }
  const parent = (children) => ({ id: 'p', label: 'P', children: () => children });
  assert.notEqual(renderSignature([parent([row()])]), renderSignature([parent([row({ label: 'B' })])]), 'a row below a node');
  assert.notEqual(renderSignature([parent([row()])]), renderSignature([parent([]), row()]), 'a row below or beside a node');
  assert.notEqual(renderSignature([row({ id: 'a' }), row({ id: 'b' })]), renderSignature([row({ id: 'b' }), row({ id: 'a' })]), 'the order');
  assert.notEqual(renderSignature([row({ session: { pid: 1 } })]), renderSignature([row({ session: { pid: 2 } })]), 'what a command reads');
  assert.equal(renderSignature([]), renderSignature([]));
});
