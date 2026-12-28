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

/** Let promise callbacks run (setImmediate is not mocked by mock.timers). */
const flush = () => new Promise((resolve) => setImmediate(resolve));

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
    const repo = path.resolve(__dirname, '..', '..');
    assert.deepEqual(roots, [path.join(repo, 'media', 'panel'), path.join(repo, 'dist', 'webview')], 'only media/panel and the built page files');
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
    assert.equal(t.calls.readEdits.length, 0, 'no folder, no diff');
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
    assert.deepEqual(init.state, { v: 2, sessionId: sid(1), title: 'Session 1', bookmarksOpen: false, cwd: DOCS });
    assert.deepEqual([init.controls.addDir, init.controls.newChat], ['noLive', 'enabled']);
    const before = t.calls.readEdits.length;
    for (const bad of [undefined, null, 'ready', 7, { type: 'history.open' }, { v: 2, type: 'chat.new' }, { v: 1, type: 'nope' }, { v: 1, type: 'bookmarks.toggle', open: 'yes' }]) {
      panel.send(bad);
    }
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(t.all.length, 1, 'no new chat from a refused message');
    assert.equal(t.fake.state.quickPicks.length, 0);
    assert.equal(t.calls.readEdits.length, before);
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

test('add folder: only for a live session, through the folder picker starting at the session folder; a pick raises a typed event and calls the input stub', async () => {
  const picked = path.resolve('work-extra');
  const t = setup({ rows: { sessions: [{ sessionId: sid(1), name: 'live', pid: 4242, cwd: DOCS }] } });
  try {
    t.fake.state.openDialog = () => [{ fsPath: picked }];
    const panel = await t.open(1);
    assert.equal(panel.got('init')[0].controls.addDir, 'enabled');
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
    assert.equal(options.title, 'Choose a directory to add to this session');
    assert.equal(options.openLabel, 'Add Directory');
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
    assert.deepEqual(panel.got('controls').map((m) => m.addDir), ['enabled']);
    panel.send({ v: 1, type: 'addDir.pick' });
    await waitFor(() => asked === 1, 'the dialog');
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(t.calls.addDir, []);
    assert.deepEqual(t.events, []);
  } finally {
    t.cleanup();
  }
});

test('stubs: while the backends of Add folder and New chat are stubs both stay disabled with the coming-soon tooltip, and the host ignores their messages', async () => {
  const t = setup({ stubs: true, rows: { sessions: [{ sessionId: sid(1), name: 'live', pid: 4242, cwd: DOCS }] } });
  try {
    t.fake.state.openDialog = () => { throw new Error('the folder picker must not open'); };
    const panel = await t.open(1);
    assert.deepEqual([panel.got('init')[0].controls.addDir, panel.got('init')[0].controls.newChat], ['soon', 'soon']);
    panel.send({ v: 1, type: 'addDir.pick' });
    panel.send({ v: 1, type: 'chat.new' });
    await flush();
    assert.equal(t.all.length, 1, 'no new tab');
    assert.deepEqual(t.events, []);
    assert.deepEqual(t.fake.state.messages.filter((m) => m.level === 'error'), [], 'the picker was never asked for');
    assert.match(panel.webview.html, /data-off-soon="Adding a directory is coming soon"/);
    assert.equal(t.panels.size, 1);
  } finally {
    t.cleanup();
  }
});

test('limits: at most 30 panel tabs, then one notice and no tab; a draft tab from code counts too', async () => {
  const t = setup();
  try {
    for (let i = 1; i <= 30; i += 1) await t.panels.open({ sessionId: sid(i), name: `s${i}`, cwd: DOCS });
    assert.equal(t.panels.size, 30);
    assert.equal(await t.panels.open({ sessionId: sid(31), name: 's31', cwd: DOCS }), undefined);
    assert.equal(t.panels.openDraft(DOCS), undefined);
    assert.equal(t.all.length, 30);
    assert.deepEqual(t.fake.state.messages.filter((m) => m.level === 'warning').map((m) => m.message), ['Too many sessions are open here. Close one to open another', 'Too many sessions are open here. Close one to open another']);
    assert.deepEqual(t.calls.start, [], 'no session started for a tab that was not opened');
    t.all[0].dispose();
    assert.ok(await t.panels.open({ sessionId: sid(31), name: 's31', cwd: DOCS }), 'room again');
  } finally {
    t.cleanup();
  }
});

test('a page that cannot be built opens no blank tab and registers nothing: the tab is closed with one notice (open and restore)', async () => {
  const t = setup({ fake: { cspSource: 'https://x.net;script-src *' } });
  try {
    assert.equal(await t.panels.open({ sessionId: sid(1), name: 'a', cwd: DOCS }), undefined);
    assert.equal(t.all[0].disposed, true);
    assert.equal(t.panels.size, 0);
    const restored = await t.fake.restorePanel('familiar.panel', { v: 1, sessionId: sid(2), title: 't', bookmarksOpen: false });
    assert.equal(restored.disposed, true);
    assert.equal(t.panels.size, 0);
    assert.deepEqual(t.fake.state.messages.filter((m) => m.level === 'error').map((m) => m.message), ['This session could not load', 'This session could not load']);
  } finally {
    t.cleanup();
  }
});

test('a handler that fails shows one fixed sentence and nothing of the error', async () => {
  const t = setup();
  try {
    const panel = await t.open(1);
    t.fake.state.quickPick = () => { throw new Error(`secret path ${DOCS}`); };
    panel.send({ v: 1, type: 'chat.new' });
    await waitFor(() => t.fake.state.messages.some((m) => m.level === 'error'), 'the notice');
    assert.deepEqual(t.fake.state.messages.filter((m) => m.level === 'error').map((m) => m.message), ['The panel could not do that']);
  } finally {
    t.cleanup();
  }
});

test('the router handles every message type of the protocol (a new inbound type without a handler shows here)', async () => {
  const t = setup();
  try {
    assert.deepEqual(t.panels.router.unhandled(), []);
    const { Router } = require('../../src/vscode/panel-router');
    const router = new Router();
    assert.throws(() => router.on('nope', () => undefined), /not an inbound message type/);
    router.on('ready', () => undefined);
    assert.throws(() => router.on('ready', () => undefined), /already has a handler/);
    assert.deepEqual(await router.dispatch({}, { v: 1, type: 'chat.new' }), { ok: false, reason: 'unhandled' });
    assert.deepEqual(await router.dispatch({}, { v: 9, type: 'ready' }), { ok: false, reason: 'version' });
    assert.deepEqual(await router.dispatch({}, { v: 1, type: 'ready' }), { ok: true });
  } finally {
    t.cleanup();
  }
});

test('one label rule: a session opened from Switch Session keeps its tab title when the views redraw (no flip), and a rename follows', async () => {
  const rows = {
    projects: [{ sessionId: sid(10), title: 'ai title', lastActivity: NOW - MIN, cwd: DOCS }],
    sessions: [{ sessionId: sid(10), name: 'Docs sweep', kind: 'background', updatedAt: NOW - 2 * MIN, cwd: DOCS }],
  };
  const t = setup({ rows });
  try {
    await t.open(1);
    const [entry] = await t.panels.sessions.historyList();
    await t.panels.open({ sessionId: entry.sessionId, name: entry.label, cwd: entry.cwd });
    await waitFor(() => t.all.length === 2, 'the chosen session');
    const opened = t.all[1];
    assert.equal(opened.title, 'Docs sweep');
    opened.send({ v: 1, type: 'ready' });
    await waitFor(() => opened.got('init').length, 'init');
    t.panels.sync();
    assert.equal(opened.title, 'Docs sweep');
    assert.deepEqual(opened.got('title'), [], 'no flip at the first redraw');
    t.data.sessions[0] = { ...t.data.sessions[0], name: 'Renamed' };
    t.panels.sync();
    assert.equal(opened.title, 'Renamed');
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
    assert.deepEqual(panel.got('controls').map((m) => m.addDir), ['enabled']);
    t.panels.sync();
    assert.equal(panel.got('title').length, 1, 'no change, no message');
    t.data.sessions[0] = { sessionId: sid(1), name: 'second name', cwd: DOCS };
    t.panels.sync();
    assert.deepEqual(panel.got('controls').map((m) => m.addDir), ['enabled', 'noLive']);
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
    assert.deepEqual(panel.got('init')[0].state, { v: 2, sessionId: sid(5), title: 'Docs sweep', cwd: DOCS, bookmarksOpen: true, scroll: null }, 'a tab saved by version 1 is migrated, not closed');
    await t.panels.open({ sessionId: sid(5), name: 'x', cwd: DOCS });
    assert.equal(t.all.length, 1, 'opening the restored session reveals the restored tab');
  } finally {
    t.cleanup();
  }
});

test('reload: a draft chat comes back as a draft', async () => {
  const t = setup();
  try {
    const panel = await t.fake.restorePanel('familiar.panel', { v: 1, draftId: 'n1abc', title: 'New session', bookmarksOpen: false });
    assert.equal(panel.disposed, false);
    assert.equal(t.panels.entries.has('draft:n1abc'), true);
  } finally {
    t.cleanup();
  }
});

test('reload: a state that cannot be trusted closes the tab (another version, no identity, a bad id or folder, a duplicate)', async () => {
  const t = setup();
  try {
    const bad = [undefined, null, 'x', { v: 3, sessionId: sid(1), title: 't' }, { v: 1, title: 't' }, { v: 1, sessionId: 'nope', title: 't' },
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
  await waitFor(() => t.calls.readEdits.length > 0, 'a read');
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(t.life.pending.size > 0, 'a poll is armed while the tab is visible');
  t.panels.dispose();
  assert.equal(t.life.pending.size, 0, 'no timer');
  assert.equal(panel.disposed, false, 'the tab is not closed by deactivation');
  const before = t.calls.readEdits.length;
  panel.send({ v: 1, type: 'diff.open' });
  panel.send({ v: 1, type: 'chat.new' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(t.all.length, 1);
  assert.equal(t.calls.readEdits.length, before);
  t.cleanup();
});

test('a hidden tab is not polled: its timer is dropped at once, nothing reads while it is hidden, showing it reads again (mock timers)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const x = setup();
  try {
    await x.panels.open({ sessionId: sid(1), name: 'a', cwd: DOCS });
    const panel = x.all[0];
    panel.send({ v: 1, type: 'ready' });
    await flush();
    await flush();
    assert.equal(x.calls.readEdits.length, 1);
    assert.equal(x.life.pending.size, 1, 'a poll is armed while the tab is visible');
    panel.hide();
    assert.equal(x.life.pending.size, 0, 'dropped at once, not at the next tick');
    t.mock.timers.tick(5000);
    t.mock.timers.tick(60000);
    await flush();
    assert.equal(x.calls.readEdits.length, 1, 'no read for a hidden tab');
    panel.show();
    await flush();
    await flush();
    assert.equal(x.calls.readEdits.length, 2, 'showing it reads');
  } finally {
    x.cleanup();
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

// ---------- keybinding commands ----------

test('escapeActive (the Esc keybinding): the active tab whose page has no focus gets one Esc; a page with the focus handles its own; a page still being drawn stops a running turn from the host', async () => {
  const t = setup();
  try {
    const first = await t.open(1);
    const second = await t.open(2);
    first.active = false;
    second.webview.posted.length = 0;
    second.send({ v: 1, type: 'panel.focus', focused: true });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(t.panels.escapeActive(), false, 'the page has the focus: it saw the key itself');
    assert.equal(second.got('composer.escape').length, 0);
    second.send({ v: 1, type: 'panel.focus', focused: false });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(t.panels.escapeActive(), true);
    assert.equal(second.got('composer.escape').length, 1);
    assert.equal(first.got('composer.escape').length, 0, 'the other tab is left alone');
    const entry = [...t.panels.entries.values()].find((e) => e.panel.active);
    const stops = [];
    t.panels.composer.stop = async (e) => { stops.push(e); };
    entry.ready = false;
    entry.composer = entry.composer || {};
    entry.composer.facts = { working: false, live: true, readOnly: false };
    assert.equal(t.panels.escapeActive(), false, 'an idle session while the page is drawn: nothing to do');
    for (const facts of [{ working: true, live: true, readOnly: true }, { working: true, live: false, readOnly: false }]) {
      entry.composer.facts = facts;
      assert.equal(t.panels.escapeActive(), false, JSON.stringify(facts));
    }
    entry.composer.facts = { working: true, live: true, readOnly: false };
    assert.equal(t.panels.escapeActive(), true);
    assert.deepEqual(stops, [entry]);
    assert.equal(second.got('composer.escape').length, 1, 'nothing is posted to a page that is not up');
    second.active = false;
    assert.equal(t.panels.escapeActive(), false, 'no active Familiar tab');
    const contexts = () => t.fake.state.executed.filter((c) => c[0] === 'setContext' && c[1] === 'familiar.panelActive').map((c) => c[2]);
    assert.equal(contexts()[0], true, 'the keybinding\'s context key is set when a Familiar tab is active');
    second.dispose();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(contexts().at(-1), false, 'and cleared when none is');
  } finally {
    t.cleanup();
  }
});

test('focusActive: the active Familiar tab gets the focus message or the History toggle; no active tab gets nothing', async () => {
  const t = setup();
  try {
    const first = await t.open(1);
    const second = await t.open(2);
    // The focus of a tab the user just opened is not what is measured here.
    first.webview.posted.length = 0;
    second.webview.posted.length = 0;
    first.active = false;
    assert.equal(t.panels.focusActive('composer'), true);
    assert.equal(t.panels.focusActive('history'), true);
    assert.deepEqual(second.got('composer.focus').map((m) => m.v), [protocol.PROTOCOL_VERSION]);
    assert.equal(second.got('history.toggle').length, 1);
    assert.equal(first.got('composer.focus').length + first.got('history.toggle').length, 0, 'the other tab is left alone');
    second.active = false;
    assert.equal(t.panels.focusActive('composer'), false);
    assert.equal(second.got('composer.focus').length, 1);
  } finally {
    t.cleanup();
  }
});

test('the pages are told when the window loses and gets the focus; one that opens in a window without it is told at once, others hear nothing', async () => {
  const t = setup();
  try {
    const panel = await t.open(1);
    assert.deepEqual(panel.got('window.focus'), []);
    t.fake.state.windowState.fire({ focused: false });
    t.fake.state.windowState.fire({ focused: true });
    assert.deepEqual(panel.got('window.focus').map((m) => m.focused), [false, true]);
    t.fake.vscode.window.state = { focused: false };
    const second = await t.open(2);
    assert.deepEqual(second.got('window.focus').map((m) => m.focused), [false]);
    panel.hide();
    t.fake.state.windowState.fire({ focused: true });
    assert.equal(panel.got('window.focus').length, 2, 'a hidden page is gone');
  } finally {
    t.cleanup();
  }
});
