'use strict';
// The header pill of the chat panel: the figures, the throttle, the trust rules (nothing is read in Restricted Mode or outside the
// open folders), and the changes view a click opens.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { waitFor } = require('./harness');
const { cleanup, tempDir } = require('../core/helpers');
const { setup, sid, DOCS, OTHER, entry } = require('./panel-fixture');

test.after(cleanup);

/** Let promise callbacks run (setImmediate is not mocked by mock.timers). */
const flush = () => new Promise((resolve) => setImmediate(resolve));
/** A diff result for the folder `dir` with the repository's three directories. */
const result = (dir, entries) => ({ repo: true, root: dir, dirs: [dir, dir, dir], entries });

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
  const states = { repo: result(DOCS, [entry({ added: 925, removed: 5512 })]), none: { repo: false }, clean: result(DOCS, []) };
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

test('the pill: a read within 2 seconds of the last is reused, a forced one is fresh, a failed read keeps the last figures', async () => {
  let fail = false;
  const t = setup({ diff: () => (fail ? new Error('git timed out') : result(DOCS, [entry({ added: 5 })])) });
  try {
    await t.open(1);
    const entry1 = t.panels.entries.get(sid(1));
    await waitFor(() => entry1.result, 'the first read to finish');
    await entry1.poller.trigger();
    await entry1.poller.trigger();
    assert.equal(t.calls.readDiff.length, 1, 'throttled');
    fail = true;
    await entry1.poller.trigger({ force: true });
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
    await t.panels.entries.get(sid(1)).poller.trigger({ force: true });
    assert.equal(t.panels.entries.get(sid(1)).view, null);
  } finally {
    t.cleanup();
  }
});

test('the pill: a repository whose directories lie outside the trusted folders (EOUTSIDE) shows the outside dash, and a click does nothing', async () => {
  const t = setup({ diff: Object.assign(new Error('outside'), { code: 'EOUTSIDE' }) });
  try {
    const panel = await t.open(1);
    await waitFor(() => panel.got('diff').length, 'the dash');
    assert.match(panel.got('diff')[0].diff.tip, /not open in this window/);
    panel.send({ v: 1, type: 'diff.open' });
    await flush();
    assert.deepEqual(t.fake.state.executed.filter((e) => e[0] === 'vscode.changes' || e[0] === 'workbench.trust.manage'), []);
  } finally {
    t.cleanup();
  }
});

test('the read gets the trusted folders to check the repository against, and a signal', async () => {
  const t = setup();
  try {
    await t.open(1);
    await waitFor(() => t.calls.readDiff.length, 'a read');
    assert.deepEqual(t.calls.readDiff[0].options.trustedRoots, [DOCS]);
    assert.ok(t.calls.readDiff[0].options.signal);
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
  const diff = result(DOCS, [
    entry({ path: 'a.txt' }), entry({ status: 'A', path: 'new.txt', untracked: true }), entry({ status: 'D', path: 'gone.txt' }),
    entry({ status: 'R', path: 'moved.txt', oldPath: 'old.txt' }), entry({ status: 'A', path: 'staged.txt' }),
  ]);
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
  const one = setup({ diff: result(DOCS, [entry()]) });
  try {
    (await one.open(1)).send({ v: 1, type: 'diff.open' });
    const call = await waitFor(() => one.fake.state.executed.find((e) => e[0] === 'vscode.changes'), 'vscode.changes');
    assert.equal(call[1], 'Changes in Session 1 \u00b7 1 file');
  } finally {
    one.cleanup();
  }
  const none = setup({ diff: result(DOCS, []) });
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
  const t = setup({ diff: result(DOCS, entries) });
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

test('the left side is served only for a folder a changes view was built for, while its repository stays trusted', async () => {
  const dir = tempDir('test-panel-docs-');
  const reads = [];
  const t = setup({ fake: { folders: [dir] }, diff: result(dir, [entry()]), readBase: async (cwd, rel) => { reads.push([cwd, rel]); return `base of ${rel}`; } });
  try {
    await t.panels.open({ sessionId: sid(1), name: 'a', cwd: dir });
    const panel = t.all[0];
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => panel.got('init').length, 'init');
    panel.send({ v: 1, type: 'diff.open' });
    const call = await waitFor(() => t.fake.state.executed.find((e) => e[0] === 'vscode.changes'), 'vscode.changes');
    const provider = t.fake.state.contentProviders.get('familiar-base');
    assert.equal(await provider.provideTextDocumentContent(call[2][0][1]), 'base of a.txt');
    const forged = call[2][0][1].with({ query: new URLSearchParams({ cwd: OTHER, rel: 'a.txt' }).toString() });
    assert.equal(await provider.provideTextDocumentContent(forged), '', 'a folder nobody opened a view for');
    t.fake.state.folders = [path.join(dir, 'elsewhere')];
    assert.equal(await provider.provideTextDocumentContent(call[2][0][1]), '', 'the repository is no longer inside a trusted folder');
    t.fake.state.folders = [dir];
    t.fake.state.trusted = false;
    assert.equal(await provider.provideTextDocumentContent(call[2][0][1]), '', 'trust withdrawn');
    assert.deepEqual(reads, [[dir, 'a.txt']]);
  } finally {
    t.cleanup();
  }
});

test('the left side is refused when a directory of the repository (the git directory) is outside the trusted folders', async () => {
  const dir = tempDir('test-panel-docs-');
  const gitDir = tempDir('test-panel-gitdir-');
  const t = setup({ fake: { folders: [dir] }, diff: { repo: true, root: dir, dirs: [dir, gitDir, gitDir], entries: [entry()] }, readBase: async () => 'must not be read' });
  try {
    await t.panels.open({ sessionId: sid(1), name: 'a', cwd: dir });
    const panel = t.all[0];
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => panel.got('init').length, 'init');
    panel.send({ v: 1, type: 'diff.open' });
    const call = await waitFor(() => t.fake.state.executed.find((e) => e[0] === 'vscode.changes'), 'vscode.changes');
    assert.equal(await t.fake.state.contentProviders.get('familiar-base').provideTextDocumentContent(call[2][0][1]), '');
  } finally {
    t.cleanup();
  }
});

// ---------- cadence, clicks and closing (mock timers) ----------

test('two clicks within two seconds read once; a click while the changes view is being opened is ignored', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const x = setup();
  try {
    await x.panels.open({ sessionId: sid(1), name: 'a', cwd: DOCS });
    const panel = x.all[0];
    panel.send({ v: 1, type: 'ready' });
    await flush();
    await flush();
    assert.equal(x.calls.readDiff.length, 1);
    panel.send({ v: 1, type: 'diff.open' });
    panel.send({ v: 1, type: 'diff.open' });
    await flush();
    await flush();
    assert.equal(x.calls.readDiff.length, 1, 'the clicks reuse the read of the last two seconds');
    assert.equal(x.fake.state.executed.filter((e) => e[0] === 'vscode.changes').length, 1, 'the second click came while the first was opening');
    t.mock.timers.tick(2000);
    panel.send({ v: 1, type: 'diff.open' });
    await flush();
    await flush();
    assert.equal(x.calls.readDiff.length, 2, 'after two seconds a click reads again');
  } finally {
    x.cleanup();
  }
});

test('a pill click focuses and refreshes the changes tab this session already has: the old one is closed and the view opens again, one tab', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const x = setup();
  try {
    await x.panels.open({ sessionId: sid(1), name: 'a', cwd: DOCS });
    const panel = x.all[0];
    panel.send({ v: 1, type: 'ready' });
    await flush();
    await flush();
    panel.send({ v: 1, type: 'diff.open' });
    await flush();
    await flush();
    const first = x.fake.state.executed.find((e) => e[0] === 'vscode.changes');
    assert.equal(first[1], 'Changes in a \u00b7 1 file');
    assert.deepEqual(x.fake.state.closedTabs, [], 'nothing to close the first time');
    x.fake.state.tabGroups.push({ tabs: [{ label: first[1] }] });
    t.mock.timers.tick(2000);
    panel.send({ v: 1, type: 'diff.open' });
    await flush();
    await flush();
    assert.deepEqual(x.fake.state.closedTabs, ['Changes in a \u00b7 1 file']);
    assert.equal(x.fake.state.executed.filter((e) => e[0] === 'vscode.changes').length, 2);
  } finally {
    x.cleanup();
  }
});

test('a failure to open the changes shows one fixed sentence, never git output or a path', async () => {
  const t = setup();
  try {
    t.fake.vscode.commands.registerCommand('vscode.changes', () => { throw new Error(`fatal: ${DOCS}/secret failed`); });
    (await t.open(1)).send({ v: 1, type: 'diff.open' });
    await waitFor(() => t.fake.state.messages.some((m) => m.level === 'error'), 'the notice');
    const messages = t.fake.state.messages.filter((m) => m.level === 'error').map((m) => m.message);
    assert.deepEqual(messages, ['The changes could not be opened']);
  } finally {
    t.cleanup();
  }
});

test('closing a tab aborts the git behind it: the signal ends, nothing is posted afterwards, no timer stays', async () => {
  let signal;
  const t = setup();
  try {
    t.panels.readDiff = (cwd, options) => { signal = options.signal; return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })); };
    await t.panels.open({ sessionId: sid(1), name: 'a', cwd: DOCS });
    const panel = t.all[0];
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => signal, 'the read to start');
    assert.equal(signal.aborted, false);
    panel.dispose();
    assert.equal(signal.aborted, true, 'the closed tab killed its read');
    await flush();
    assert.deepEqual(panel.got('diff'), []);
    assert.equal(t.life.pending.size, 0);
  } finally {
    t.cleanup();
  }
});

test('reads never overlap: reveal, view state, ready and clicks together keep one read in flight', async () => {
  let inflight = 0;
  let worst = 0;
  const t = setup();
  try {
    t.panels.readDiff = async () => {
      inflight += 1;
      worst = Math.max(worst, inflight);
      await new Promise((resolve) => setTimeout(resolve, 15));
      inflight -= 1;
      return result(DOCS, [entry()]);
    };
    await t.panels.open({ sessionId: sid(1), name: 'a', cwd: DOCS });
    const panel = t.all[0];
    panel.send({ v: 1, type: 'ready' });
    panel.hide();
    panel.show();
    await t.panels.open({ sessionId: sid(1), name: 'a', cwd: DOCS });
    panel.send({ v: 1, type: 'diff.open' });
    t.panels.refreshAll();
    await waitFor(() => t.panels.entries.get(sid(1)).view, 'a figure');
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(worst, 1, 'one read at a time');
  } finally {
    t.cleanup();
  }
});

test('saving a file under the folder reads again two seconds later; a file elsewhere, and a hidden tab, read nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const x = setup();
  try {
    await x.panels.open({ sessionId: sid(1), name: 'a', cwd: DOCS });
    const panel = x.all[0];
    panel.send({ v: 1, type: 'ready' });
    await flush();
    await flush();
    assert.equal(x.calls.readDiff.length, 1);
    const save = (file) => x.fake.state.saved.fire({ uri: { scheme: 'file', fsPath: file } });
    save(path.join(OTHER, 'x.txt'));
    save(path.join(DOCS, '..', 'work-docs-old', 'x.txt'));
    t.mock.timers.tick(2000);
    await flush();
    assert.equal(x.calls.readDiff.length, 1, 'a file outside the folder');
    save(path.join(DOCS, 'sub', 'a.txt'));
    save(path.join(DOCS, 'b.txt'));
    t.mock.timers.tick(1999);
    await flush();
    assert.equal(x.calls.readDiff.length, 1, 'limit - 1');
    t.mock.timers.tick(1);
    await flush();
    await flush();
    assert.equal(x.calls.readDiff.length, 2, 'one read for the burst');
    panel.hide();
    save(path.join(DOCS, 'c.txt'));
    t.mock.timers.tick(5000);
    await flush();
    assert.equal(x.calls.readDiff.length, 2, 'hidden: nothing');
    x.fake.state.saved.fire({ uri: { scheme: 'untitled', fsPath: path.join(DOCS, 'u.txt') } });
    x.fake.state.saved.fire(undefined);
  } finally {
    x.cleanup();
  }
});

