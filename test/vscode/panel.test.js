'use strict';
// The Familiar chat panel container against the fake editor: open and reveal, the messages of the page, the header buttons History,
// Add folder, New chat and Bookmarks, the serializer after a reload, and teardown.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createFake, installFake } = require('./fake-vscode');
const { waitFor } = require('./harness');
const protocol = require('../../src/core/panel-protocol');
const { cleanup } = require('../core/helpers');
const { setup, sid, DOCS, OTHER, NOW, MIN } = require('./panel-fixture');

test.after(cleanup);

// ---------- open and reveal ----------

test('open: one webview tab in the editor area, titled with the session label, with strict options and page', async () => {
  const t = setup();
  try {
    await t.panels.open({ sessionId: sid(1), name: 'Docs sweep', cwd: DOCS });
    assert.equal(t.all.length, 1);
    const panel = t.all[0];
    assert.equal(panel.viewType, 'familiar.panel');
    assert.equal(panel.title, 'Docs sweep');
    assert.deepEqual(panel.showOptions, { viewColumn: -1 }, 'the active editor group');
    assert.equal(panel.webview.options.enableScripts, true);
    assert.equal(panel.creationOptions.retainContextWhenHidden, false, 'nothing is kept while the tab is hidden');
    const roots = panel.webview.options.localResourceRoots.map((u) => u.fsPath);
    assert.deepEqual(roots, [path.join(path.resolve(__dirname, '..', '..'), 'media', 'panel')], 'only media/panel');
    const html = panel.webview.html;
    const nonce = /script-src 'nonce-([0-9a-f]+)'/.exec(html)[1];
    assert.match(html, new RegExp(`<script nonce="${nonce}" src="https://fake\\.vscode-cdn\\.net/[^"]*media/panel/panel\\.js">`));
    assert.doesNotMatch(html, /unsafe-inline|unsafe-eval/);
    assert.match(html, /default-src 'none'/);
  } finally {
    t.cleanup();
  }
});

test('open: each page gets its own nonce', async () => {
  const t = setup();
  try {
    await t.panels.open({ sessionId: sid(1), name: 'a', cwd: DOCS });
    await t.panels.open({ sessionId: sid(2), name: 'b', cwd: DOCS });
    const nonces = t.all.map((p) => /nonce-([0-9a-f]+)/.exec(p.webview.html)[1]);
    assert.equal(new Set(nonces).size, 2);
    assert.ok(nonces.every((n) => n.length >= 16));
  } finally {
    t.cleanup();
  }
});

test('reopening a session reveals its existing tab; another session gets its own', async () => {
  const t = setup();
  try {
    await t.panels.open({ sessionId: sid(1), name: 'a', cwd: DOCS });
    await t.panels.open({ sessionId: sid(1), name: 'renamed meanwhile', cwd: DOCS });
    assert.equal(t.all.length, 1, 'one tab per session');
    assert.equal(t.all[0].revealed.length, 1);
    assert.equal(t.all[0].title, 'a', 'the title follows the session through sync, not through a second open');
    await t.panels.open({ sessionId: sid(2), name: 'b', cwd: DOCS });
    assert.equal(t.all.length, 2);
    assert.equal(t.panels.size, 2);
  } finally {
    t.cleanup();
  }
});

test('open: a row without a valid session id opens nothing; a title is cleaned; a relative folder is not kept', async () => {
  const t = setup();
  try {
    for (const bad of [undefined, null, {}, { sessionId: 'x' }, { sessionId: 42 }]) assert.equal(await t.panels.open(bad), undefined);
    assert.equal(t.all.length, 0);
    await t.panels.open({ sessionId: sid(1), name: ' a\n\u202eb ', cwd: 'relative/dir' });
    assert.equal(t.all[0].title, 'a b');
    t.all[0].send({ v: 1, type: 'ready' });
    await waitFor(() => t.all[0].got('init').length, 'init');
    assert.equal(t.all[0].got('init')[0].state.cwd, undefined);
    assert.equal(t.calls.readDiff.length, 0, 'no folder, no diff');
  } finally {
    t.cleanup();
  }
});

test('closing a tab forgets it: the session can be opened again', async () => {
  const t = setup();
  try {
    await t.panels.open({ sessionId: sid(1), name: 'a', cwd: DOCS });
    t.all[0].dispose();
    assert.equal(t.panels.size, 0);
    await t.panels.open({ sessionId: sid(1), name: 'a', cwd: DOCS });
    assert.equal(t.all.length, 2);
  } finally {
    t.cleanup();
  }
});

// ---------- messages ----------

test('ready: the host answers with init (state, diff, add-folder state); messages the protocol refuses do nothing', async () => {
  const t = setup();
  try {
    const panel = await t.open(1);
    const init = panel.got('init')[0];
    assert.equal(init.v, protocol.PROTOCOL_VERSION);
    assert.deepEqual(init.state, { v: 1, sessionId: sid(1), title: 'Session 1', bookmarksOpen: false, cwd: DOCS });
    assert.equal(init.canAddDir, false);
    const before = t.calls.readDiff.length;
    for (const bad of [undefined, null, 'ready', 7, { type: 'history.open' }, { v: 2, type: 'chat.new' }, { v: 1, type: 'nope' }, { v: 1, type: 'bookmarks.toggle', open: 'yes' }]) {
      panel.send(bad);
    }
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(t.all.length, 1, 'no new chat from a refused message');
    assert.equal(t.fake.state.quickPicks.length, 0);
    assert.equal(t.calls.readDiff.length, before);
  } finally {
    t.cleanup();
  }
});

test('nothing is posted before the page says ready, and nothing while it is hidden', async () => {
  const t = setup();
  try {
    await t.panels.open({ sessionId: sid(1), name: 'a', cwd: DOCS });
    const panel = t.all[0];
    t.panels.setTitle(t.panels.entries.get(sid(1)), 'renamed');
    assert.deepEqual(panel.got(), [], 'the page is not there yet');
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => panel.got('init').length, 'init');
    panel.hide();
    panel.webview.posted.length = 0;
    t.panels.setTitle(t.panels.entries.get(sid(1)), 'renamed again');
    assert.deepEqual(panel.got(), [], 'a hidden page is gone');
    panel.show();
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => panel.got('init').length, 'init again');
    assert.equal(panel.got('init')[0].state.title, 'renamed again', 'the page is given the current state');
  } finally {
    t.cleanup();
  }
});

// ---------- the other header buttons ----------

test('bookmarks: the toggle is remembered by the host, so a page that comes back is given the pane open', async () => {
  const t = setup();
  try {
    const panel = await t.open(1);
    panel.send({ v: 1, type: 'bookmarks.toggle', open: true });
    await new Promise((resolve) => setImmediate(resolve));
    panel.hide();
    panel.show();
    panel.webview.posted.length = 0;
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => panel.got('init').length, 'init');
    assert.equal(panel.got('init')[0].state.bookmarksOpen, true);
    panel.send({ v: 1, type: 'bookmarks.toggle', open: false });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(t.panels.entries.get(sid(1)).state.bookmarksOpen, false);
  } finally {
    t.cleanup();
  }
});

test('history: a quick pick of the known sessions, newest first with their age; the choice opens in the panel', async () => {
  const rows = {
    projects: [
      { sessionId: sid(10), title: 'Old one', lastActivity: NOW - 3 * 24 * 60 * MIN, cwd: DOCS },
      { sessionId: sid(11), title: 'Fresh $(sparkle) one', lastActivity: NOW - 2 * MIN, cwd: DOCS },
    ],
    sessions: [{ sessionId: sid(12), name: 'Background job', kind: 'background', updatedAt: NOW - 90 * MIN, cwd: OTHER }],
  };
  const t = setup({ rows });
  try {
    t.fake.state.quickPick = (items) => items[1];
    const panel = await t.open(1);
    panel.send({ v: 1, type: 'history.open' });
    await waitFor(() => t.fake.state.quickPicks.length === 1, 'the quick pick');
    const { items, options } = t.fake.state.quickPicks[0];
    assert.deepEqual(items.map((i) => [i.label, i.description]), [['Fresh \\$(sparkle) one', '2m'], ['Background job', '1h'], ['Old one', '3d']]);
    assert.equal(options.placeHolder, 'Search past chats');
    await waitFor(() => t.all.length === 2, 'the chosen session in a panel');
    assert.equal(t.all[1].title, 'Background job');
    assert.equal(t.panels.entries.has(sid(12)), true);
  } finally {
    t.cleanup();
  }
});

test('history: no past chat says so; a second click while the list is open adds nothing; cancelling opens nothing', async () => {
  const t = setup();
  try {
    const panel = await t.open(1);
    panel.send({ v: 1, type: 'history.open' });
    await waitFor(() => t.fake.state.messages.some((m) => m.message === 'No past chats yet'), 'the empty notice');
    t.data.projects.push({ sessionId: sid(10), title: 'One', lastActivity: NOW, cwd: DOCS });
    let release;
    t.fake.state.quickPick = () => new Promise((resolve) => { release = resolve; });
    panel.send({ v: 1, type: 'history.open' });
    await waitFor(() => t.fake.state.quickPicks.length === 1, 'the quick pick');
    panel.send({ v: 1, type: 'history.open' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(t.fake.state.quickPicks.length, 1);
    release(undefined);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(t.all.length, 1);
  } finally {
    t.cleanup();
  }
});

test('add folder: only for a live session, through the folder picker starting at the session folder; a pick raises a typed event and calls the input stub', async () => {
  const picked = path.resolve('work-extra');
  const t = setup({ rows: { sessions: [{ sessionId: sid(1), name: 'live', pid: 4242, cwd: DOCS }] } });
  try {
    t.fake.state.openDialog = () => [{ fsPath: picked }];
    const panel = await t.open(1);
    assert.equal(panel.got('init')[0].canAddDir, true);
    panel.send({ v: 1, type: 'addDir.pick' });
    await waitFor(() => t.calls.addDir.length === 1, 'the input call');
    assert.deepEqual(t.calls.addDir[0], [sid(1), picked]);
    assert.deepEqual(t.events, [{ sessionId: sid(1), path: picked, type: 'addDir.picked' }]);
  } finally {
    t.cleanup();
  }
});

test('add folder: the dialog asks with our copy and starts at the session folder', async () => {
  const t = setup({ rows: { sessions: [{ sessionId: sid(1), name: 'live', pid: 4242, cwd: DOCS }] } });
  try {
    let options;
    t.fake.state.openDialog = (o) => { options = o; return undefined; };
    (await t.open(1)).send({ v: 1, type: 'addDir.pick' });
    await waitFor(() => options, 'the dialog');
    assert.equal(options.title, 'Choose a folder to add to this chat');
    assert.equal(options.openLabel, 'Add folder');
    assert.deepEqual([options.canSelectFolders, options.canSelectFiles, options.canSelectMany], [true, false, false]);
    assert.equal(options.defaultUri.fsPath, DOCS);
    assert.deepEqual(t.calls.addDir, [], 'cancelled: nothing sent');
  } finally {
    t.cleanup();
  }
});

test('add folder: refused for a session that is not live (the host checks, whatever the page sends), and for a relative pick', async () => {
  const t = setup();
  try {
    let asked = 0;
    t.fake.state.openDialog = () => { asked += 1; return [{ fsPath: 'relative' }]; };
    const panel = await t.open(1);
    panel.send({ v: 1, type: 'addDir.pick' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(asked, 0, 'a saved session has no live chat');
    t.data.sessions.push({ sessionId: sid(1), name: 'live', pid: 7, cwd: DOCS });
    t.panels.sync();
    assert.deepEqual(panel.got('canAddDir').map((m) => m.value), [true]);
    panel.send({ v: 1, type: 'addDir.pick' });
    await waitFor(() => asked === 1, 'the dialog');
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(t.calls.addDir, []);
    assert.deepEqual(t.events, []);
  } finally {
    t.cleanup();
  }
});

test('new chat: always a new tab titled "New chat", the stub starter and a typed event; the current tab stays', async () => {
  const t = setup();
  try {
    const panel = await t.open(1);
    panel.send({ v: 1, type: 'chat.new' });
    panel.send({ v: 1, type: 'chat.new' });
    await waitFor(() => t.all.length === 3, 'two new tabs');
    assert.deepEqual(t.all.slice(1).map((p) => p.title), ['New chat', 'New chat']);
    assert.equal(panel.disposed, false);
    assert.equal(t.calls.start.length, 2);
    assert.equal(new Set(t.calls.start).size, 2, 'each chat has its own draft id');
    assert.deepEqual(t.events.map((e) => e.type), ['chat.newRequested', 'chat.newRequested']);
    const draft = t.all[1];
    draft.send({ v: 1, type: 'ready' });
    await waitFor(() => draft.got('init').length, 'init');
    assert.equal(draft.got('init')[0].state.draftId, t.calls.start[0]);
    assert.equal(draft.got('init')[0].state.sessionId, undefined);
    assert.equal(draft.got('init')[0].canAddDir, false);
    assert.equal(t.calls.readDiff.filter((c) => c.cwd === undefined).length, 0, 'a draft has no folder to read');
  } finally {
    t.cleanup();
  }
});

// ---------- keeping current ----------

test('sync: a rename reaches the tab title and the page; the add-folder button follows whether a process runs', async () => {
  const t = setup({ rows: { sessions: [{ sessionId: sid(1), name: 'first name', cwd: DOCS }] } });
  try {
    const panel = await t.open(1);
    t.data.sessions[0] = { sessionId: sid(1), name: 'second name', pid: 9, cwd: DOCS };
    t.panels.sync();
    assert.equal(panel.title, 'second name');
    assert.deepEqual(panel.got('title').map((m) => m.title), ['second name']);
    assert.deepEqual(panel.got('canAddDir').map((m) => m.value), [true]);
    t.panels.sync();
    assert.equal(panel.got('title').length, 1, 'no change, no message');
    t.data.sessions[0] = { sessionId: sid(1), name: 'second name', cwd: DOCS };
    t.panels.sync();
    assert.deepEqual(panel.got('canAddDir').map((m) => m.value), [true, false]);
  } finally {
    t.cleanup();
  }
});

// ---------- reload ----------

test('reload: the serializer gives the saved state back, validated; the tab comes back with its pane and title', async () => {
  const t = setup();
  try {
    assert.ok(t.fake.state.serializers.has('familiar.panel'));
    const saved = { v: 1, sessionId: sid(5), title: 'Docs sweep', cwd: DOCS, bookmarksOpen: true, extra: 'dropped' };
    const panel = await t.fake.restorePanel('familiar.panel', saved);
    assert.equal(panel.disposed, false);
    assert.equal(panel.title, 'Docs sweep');
    assert.equal(panel.webview.options.enableScripts, true, 'a restored page gets its options back');
    assert.match(panel.webview.html, /script-src 'nonce-/);
    assert.equal(t.panels.size, 1);
    panel.send({ v: 1, type: 'ready' });
    await waitFor(() => panel.got('init').length, 'init');
    assert.deepEqual(panel.got('init')[0].state, { v: 1, sessionId: sid(5), title: 'Docs sweep', cwd: DOCS, bookmarksOpen: true });
    await t.panels.open({ sessionId: sid(5), name: 'x', cwd: DOCS });
    assert.equal(t.all.length, 1, 'opening the restored session reveals the restored tab');
  } finally {
    t.cleanup();
  }
});

test('reload: a draft chat comes back as a draft', async () => {
  const t = setup();
  try {
    const panel = await t.fake.restorePanel('familiar.panel', { v: 1, draftId: 'n1abc', title: 'New chat', bookmarksOpen: false });
    assert.equal(panel.disposed, false);
    assert.equal(t.panels.entries.has('draft:n1abc'), true);
  } finally {
    t.cleanup();
  }
});

test('reload: a state that cannot be trusted closes the tab (another version, no identity, a bad id or folder, a duplicate)', async () => {
  const t = setup();
  try {
    const bad = [undefined, null, 'x', { v: 2, sessionId: sid(1), title: 't' }, { v: 1, title: 't' }, { v: 1, sessionId: 'nope', title: 't' },
      { v: 1, sessionId: sid(1), title: 't', cwd: 'relative' }, { v: 1, sessionId: sid(1), draftId: 'd', title: 't' }];
    for (const state of bad) {
      const panel = await t.fake.restorePanel('familiar.panel', state);
      assert.equal(panel.disposed, true, JSON.stringify(state));
    }
    assert.equal(t.panels.size, 0);
    const good = await t.fake.restorePanel('familiar.panel', { v: 1, sessionId: sid(1), title: 't', bookmarksOpen: false });
    const duplicate = await t.fake.restorePanel('familiar.panel', { v: 1, sessionId: sid(1), title: 't', bookmarksOpen: false });
    assert.equal(good.disposed, false);
    assert.equal(duplicate.disposed, true, 'one tab per session');
  } finally {
    t.cleanup();
  }
});

// ---------- teardown ----------

test('dispose: no timer stays armed, no listener answers, and the tabs stay open for the serializer', async () => {
  const t = setup();
  const panel = await t.open(1);
  await waitFor(() => t.calls.readDiff.length > 0, 'a read');
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(t.life.pending.size > 0, 'a poll is armed while the tab is visible');
  t.panels.dispose();
  assert.equal(t.life.pending.size, 0, 'no timer');
  assert.equal(panel.disposed, false, 'the tab is not closed by deactivation');
  const before = t.calls.readDiff.length;
  panel.send({ v: 1, type: 'diff.open' });
  panel.send({ v: 1, type: 'chat.new' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(t.all.length, 1);
  assert.equal(t.calls.readDiff.length, before);
  t.cleanup();
});

test('a hidden tab is not polled', async () => {
  const t = setup();
  try {
    const panel = await t.open(1);
    await waitFor(() => t.calls.readDiff.length > 0, 'a read');
    panel.hide();
    await new Promise((resolve) => setImmediate(resolve));
    t.panels.entries.get(sid(1)).loop.stop();
    t.panels.entries.get(sid(1)).loop.arm();
    assert.equal(t.life.pending.size, 0, 'nothing is armed for a hidden tab');
  } finally {
    t.cleanup();
  }
});

test('plainLabel: a title cannot ask for an icon in a quick pick', () => {
  const hook = installFake(createFake());
  try {
    const { plainLabel } = require('../../src/vscode/panel');
    assert.equal(plainLabel('a $(sparkle) b'), 'a \\$(sparkle) b');
    assert.equal(plainLabel('cost $5 (est)'), 'cost $5 (est)');
  } finally {
    hook.uninstall();
  }
});
