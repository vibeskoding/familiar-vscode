'use strict';
// The header pill of the chat panel: the figures, the throttle, the trust rules (nothing is read in Restricted Mode or outside the
// open folders), and the changes view a click opens.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { waitFor } = require('./harness');
const { cleanup } = require('../core/helpers');
const { setup, sid, DOCS, OTHER, entry } = require('./panel-fixture');

test.after(cleanup);

// ---------- the diff pill ----------

test('the pill: the diff of the folder reaches the page as figures, tooltip and accessible name', async () => {
  const t = setup();
  try {
    const panel = await t.open(1);
    await waitFor(() => t.calls.readDiff.length > 0, 'the diff read');
    const view = (panel.got('init')[0].diff) || (await waitFor(() => panel.got('diff')[0], 'the diff message')).diff;
    assert.deepEqual(view, {
      added: '+12', removed: '\u22123', aria: '12 lines added, 3 lines removed in this session',
      tip: '1 file changed in work-docs: 12 added, 3 removed. Click to review',
    });
    assert.equal(t.calls.readDiff[0].cwd, DOCS);
    assert.ok(t.calls.readDiff[0].options.signal, 'a read ends with the extension');
  } finally {
    t.cleanup();
  }
});

test('the pill: abbreviates large figures and hides when the folder is not a repository or nothing changed', async () => {
  const states = { repo: { repo: true, root: DOCS, entries: [entry({ added: 925, removed: 5512 })] }, none: { repo: false }, clean: { repo: true, root: DOCS, entries: [] } };
  for (const [name, diff] of Object.entries(states)) {
    const t = setup({ diff });
    try {
      const panel = await t.open(1);
      await waitFor(() => t.calls.readDiff.length > 0, 'read');
      await new Promise((resolve) => setImmediate(resolve));
      const last = [...panel.got('init'), ...panel.got('diff')].map((m) => m.diff).filter((d) => d !== undefined).pop();
      if (name === 'repo') assert.deepEqual([last.added, last.removed], ['+925', '\u22125.5k']);
      else assert.equal(last, null, name);
    } finally {
      t.cleanup();
    }
  }
});

test('the pill: a read within 2 seconds of the last is reused, a click forces a fresh one, a failed read keeps the last figures', async () => {
  let fail = false;
  const t = setup({ diff: () => (fail ? new Error('git timed out') : { repo: true, root: DOCS, entries: [entry({ added: 5 })] }) });
  try {
    await t.open(1);
    const entry1 = t.panels.entries.get(sid(1));
    await waitFor(() => entry1.result, 'the first read to finish');
    await t.panels.refresh(entry1);
    await t.panels.refresh(entry1);
    assert.equal(t.calls.readDiff.length, 1, 'throttled');
    fail = true;
    await t.panels.refresh(entry1, { force: true });
    assert.equal(t.calls.readDiff.length, 2);
    assert.equal(entry1.view.added, '+5', 'the last figures stay');
  } finally {
    t.cleanup();
  }
});

test('the pill: a repository with a filter that cannot be switched off shows no count', async () => {
  const t = setup({ diff: Object.assign(new Error('unsafe'), { code: 'EUNSAFE' }) });
  try {
    await t.open(1);
    await t.panels.refresh(t.panels.entries.get(sid(1)), { force: true });
    assert.equal(t.panels.entries.get(sid(1)).view, null);
  } finally {
    t.cleanup();
  }
});

test('trust: in Restricted Mode no repository is read, a dash with the reason shows, and a click opens the trust dialog', async () => {
  const t = setup({ fake: { trusted: false } });
  try {
    const panel = await t.open(1);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(t.calls.readDiff.length, 0, 'git never ran');
    const view = [...panel.got('init'), ...panel.got('diff')].map((m) => m.diff).filter(Boolean).pop();
    assert.deepEqual([view.added, view.removed, view.off], ['\u2013', null, true]);
    assert.match(view.tip, /Restricted Mode/);
    panel.send({ v: 1, type: 'diff.open' });
    await waitFor(() => t.fake.state.executed.some((e) => e[0] === 'workbench.trust.manage'), 'the trust command');
    assert.ok(!t.fake.state.executed.some((e) => e[0] === 'vscode.changes'));
  } finally {
    t.cleanup();
  }
});

test('trust: a folder outside the open folders is not read either, and a click does nothing', async () => {
  const t = setup();
  try {
    await t.panels.open({ sessionId: sid(1), name: 'elsewhere', cwd: OTHER });
    const panel = t.all[0];
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => panel.got('init').length, 'init');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(t.calls.readDiff.length, 0);
    const view = [...panel.got('init'), ...panel.got('diff')].map((m) => m.diff).filter(Boolean).pop();
    assert.match(view.tip, /not open in this window/);
    panel.send({ v: 1, type: 'diff.open' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(t.fake.state.executed.filter((e) => e[0] === 'vscode.changes' || e[0] === 'workbench.trust.manage'), []);
  } finally {
    t.cleanup();
  }
});

test('trust: granting trust reads the folders at once', async () => {
  const t = setup({ fake: { trusted: false } });
  try {
    await t.open(1);
    t.fake.state.trusted = true;
    t.panels.refreshAll();
    await waitFor(() => t.panels.entries.get(sid(1)).view && t.panels.entries.get(sid(1)).view.added === '+12', 'the figures after trust');
    assert.equal(t.calls.readDiff.length, 1);
  } finally {
    t.cleanup();
  }
});

test('click on the pill: the multi-file changes view with a title, left sides at the last commit, new files with none, deleted with none', async () => {
  const diff = { repo: true, root: DOCS, entries: [
    entry({ path: 'a.txt' }), entry({ status: 'A', path: 'new.txt', untracked: true }), entry({ status: 'D', path: 'gone.txt' }),
    entry({ status: 'R', path: 'moved.txt', oldPath: 'old.txt' }), entry({ status: 'A', path: 'staged.txt' }),
  ] };
  const t = setup({ diff });
  try {
    const panel = await t.open(1);
    panel.send({ v: 1, type: 'diff.open' });
    const call = await waitFor(() => t.fake.state.executed.find((e) => e[0] === 'vscode.changes'), 'vscode.changes');
    assert.equal(call[1], 'Changes in Session 1 \u00b7 5 files');
    const [a, created, gone, moved, staged] = call[2];
    assert.equal(a[1].scheme, 'familiar-base');
    assert.equal(new URLSearchParams(a[1].query).get('rel'), 'a.txt');
    assert.equal(new URLSearchParams(a[1].query).get('cwd'), DOCS);
    assert.equal(a[2].fsPath, path.join(DOCS, 'a.txt'));
    assert.equal(created[1], undefined, 'an untracked file has no left side');
    assert.equal(created[2].fsPath, path.join(DOCS, 'new.txt'));
    assert.equal(gone[2], undefined, 'a deleted file has no right side');
    assert.notEqual(gone[1], undefined);
    assert.equal(new URLSearchParams(moved[1].query).get('rel'), 'old.txt', 'a rename reads the old path');
    assert.equal(moved[2].fsPath, path.join(DOCS, 'moved.txt'));
    assert.equal(staged[1], undefined, 'a file added to the index has no left side');
    assert.ok(a[0].fsPath.endsWith('a.txt'), 'the label is the file');
  } finally {
    t.cleanup();
  }
});

test('click on the pill: the title says one file in the singular; nothing opens when nothing changed', async () => {
  const one = setup({ diff: { repo: true, root: DOCS, entries: [entry()] } });
  try {
    (await one.open(1)).send({ v: 1, type: 'diff.open' });
    const call = await waitFor(() => one.fake.state.executed.find((e) => e[0] === 'vscode.changes'), 'vscode.changes');
    assert.equal(call[1], 'Changes in Session 1 \u00b7 1 file');
  } finally {
    one.cleanup();
  }
  const none = setup({ diff: { repo: true, root: DOCS, entries: [] } });
  try {
    (await none.open(1)).send({ v: 1, type: 'diff.open' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(none.fake.state.executed.some((e) => e[0] === 'vscode.changes'), false);
  } finally {
    none.cleanup();
  }
});

test('click on the pill: more than 1,000 files list the first 1,000 and say so', async () => {
  const entries = Array.from({ length: 1001 }, (_, i) => entry({ path: `f${i}.txt` }));
  const t = setup({ diff: { repo: true, root: DOCS, entries } });
  try {
    (await t.open(1)).send({ v: 1, type: 'diff.open' });
    const call = await waitFor(() => t.fake.state.executed.find((e) => e[0] === 'vscode.changes'), 'vscode.changes');
    assert.equal(call[2].length, 1000);
    assert.equal(call[1], 'Changes in Session 1 \u00b7 1001 files', 'the title keeps the true count (FC-CHG-05)');
    await waitFor(() => t.fake.state.messages.some((m) => /first 1000 changed files/.test(m.message)), 'the notice');
  } finally {
    t.cleanup();
  }
});

test('the left side is served only for a folder a changes view was built for, while it stays trusted', async () => {
  const reads = [];
  const t = setup({ readBase: async (cwd, rel) => { reads.push([cwd, rel]); return `base of ${rel}`; } });
  try {
    (await t.open(1)).send({ v: 1, type: 'diff.open' });
    const call = await waitFor(() => t.fake.state.executed.find((e) => e[0] === 'vscode.changes'), 'vscode.changes');
    const provider = t.fake.state.contentProviders.get('familiar-base');
    assert.equal(await provider.provideTextDocumentContent(call[2][0][1]), 'base of a.txt');
    const forged = call[2][0][1].with({ query: new URLSearchParams({ cwd: OTHER, rel: 'a.txt' }).toString() });
    assert.equal(await provider.provideTextDocumentContent(forged), '', 'a folder nobody opened a view for');
    t.fake.state.trusted = false;
    assert.equal(await provider.provideTextDocumentContent(call[2][0][1]), '', 'trust withdrawn');
    assert.deepEqual(reads, [[DOCS, 'a.txt']]);
  } finally {
    t.cleanup();
  }
});

