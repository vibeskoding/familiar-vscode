'use strict';
// One tab per session (the duplicate tabs of 2026-12-25): an open (list, search, the needs-input notification, Switch Session) reveals the tab
// the session already has, also one a reload restored that the editor has not revived yet, and one whose job went on under another id. Fake editor.
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, sid, DOCS } = require('./panel-fixture');
const { FakeTabInputWebview, FakeWebviewPanel } = require('./fake-vscode');
const { cleanup } = require('../core/helpers');
const panelProtocol = require('../../src/core/panel-protocol');
const panelHistory = require('../../src/core/panel-history');

test.after(cleanup);

const VIEW = 'mainThreadWebview-familiar.panel';
const row = (n, extra = {}) => ({ sessionId: sid(n), name: `Session ${n}`, cwd: DOCS, ...extra });
const job = (n, extra = {}) => ({ id: `aa${String(n).padStart(6, '0')}`, kind: 'background', ...row(n), ...extra });
const titleOf = (r) => panelProtocol.cleanTitle(panelHistory.tabTitle([r], [DOCS]), 'session');
const stateOf = (n, extra = {}) => ({ v: panelProtocol.STATE_VERSION, sessionId: sid(n), title: titleOf(row(n)), bookmarksOpen: false, cwd: DOCS, ...extra });

/**
 * A window after a reload: one editor group whose tabs are Familiar tabs with these saved states, none revived yet. Showing a tab
 * (`workbench.action.openEditorAtIndex`) makes the editor revive it, as VS Code does; `revives: false` plays an editor that does not.
 */
function reloaded(states, { revives = true, ...options } = {}) {
  const tabs = states.map((state) => ({ label: state.title, input: new FakeTabInputWebview(VIEW), state }));
  const t = setup({ ...options, fake: { tabGroups: [{ viewColumn: 1, tabs }] } });
  const shown = [];
  t.fake.state.registered.set('workbench.action.openEditorAtIndex', async (index) => {
    shown.push(index);
    if (!revives) return;
    const panel = new FakeWebviewPanel('familiar.panel', tabs[index].label, {}, {}, 'https://fake.vscode-cdn.net');
    tabs[index].panel = panel;
    await t.fake.state.serializers.get('familiar.panel').deserializeWebviewPanel(panel, tabs[index].state);
  });
  return { t, tabs, shown };
}

test('open of a session whose restored tab is not revived yet shows that tab and makes no second one', async () => {
  const { t, tabs, shown } = reloaded([stateOf(2), stateOf(1)]);
  try {
    const entry = await t.panels.open(row(1));
    assert.equal(t.all.length, 0, 'no new tab');
    assert.equal(t.panels.entries.size, 1);
    assert.equal(entry.panel, tabs[1].panel, 'the restored tab is the one');
    assert.deepEqual(shown, [1]);
    assert.ok(t.fake.state.executed.some(([id]) => id === 'workbench.action.focusFirstEditorGroup'), 'its group gets the focus first');
    await t.panels.open(row(1));
    assert.equal(t.all.length, 0, 'a second open reveals it again');
    assert.deepEqual(shown, [1], 'without showing restored tabs again');
  } finally {
    t.cleanup();
  }
});

test('a restored tab of another session with the same title is revived as that session, and the session asked for gets its own tab', async () => {
  const { t, tabs } = reloaded([stateOf(2, { title: titleOf(row(1)) })]);
  try {
    const entry = await t.panels.open(row(1));
    assert.equal(t.panels.entries.get(sid(2)).panel, tabs[0].panel, 'the other session keeps its tab');
    assert.equal(t.all.length, 1);
    assert.equal(entry.panel, t.all[0]);
    assert.equal(entry.state.sessionId, sid(1));
  } finally {
    t.cleanup();
  }
});

test('a restored tab the editor does not revive costs one bounded wait, then the session opens in a new tab', async () => {
  const { t, shown } = reloaded([stateOf(1)], { revives: false });
  try {
    const started = Date.now();
    const entry = await t.panels.open(row(1));
    assert.deepEqual(shown, [0]);
    assert.ok(Date.now() - started < 5000, 'bounded');
    assert.equal(entry.panel, t.all[0]);
  } finally {
    t.cleanup();
  }
});

test('no restored tab: no tab is shown and nothing waits', async () => {
  const { t, shown } = reloaded([stateOf(2)]);
  try {
    await t.panels.open(row(1));
    assert.deepEqual(shown, [], 'a tab of another title is not shown');
    assert.equal(t.all.length, 1);
  } finally {
    t.cleanup();
  }
});

test('clicking a restored second tab of an open session closes it and shows the open one', async () => {
  const t = setup();
  try {
    const panel = await t.open(1);
    const before = panel.revealed.length;
    const restored = new FakeWebviewPanel('familiar.panel', titleOf(row(1)), {}, {}, 'https://fake.vscode-cdn.net');
    await t.panels.revive(restored, stateOf(1));
    assert.equal(restored.disposed, true);
    assert.equal(panel.revealed.length, before + 1);
    assert.equal(t.panels.entries.size, 1);
  } finally {
    t.cleanup();
  }
});

test('the notification row of a job that went on under a new id (a /clear, a resume, a fork) reveals the tab of the job, which follows it', async () => {
  const t = setup({ rows: { sessions: [job(1)] } });
  try {
    const panel = await t.open(1);
    const before = panel.revealed.length;
    // The job's row as the notification kept it, and the listing now.
    t.data.sessions = [job(1, { sessionId: sid(2) })];
    const entry = await t.panels.open(job(1, { sessionId: sid(2) }));
    assert.equal(entry.panel, panel);
    assert.equal(t.all.length, 1, 'no second tab');
    assert.equal(panel.revealed.length, before + 1, 'focused');
    assert.equal(t.panels.entries.get(sid(2)).panel, panel, 'the tab follows the job');
    // A row the notification kept from before the change: the tab of its job, too.
    assert.equal((await t.panels.open(job(1))).panel, panel);
    assert.equal(t.all.length, 1);
  } finally {
    t.cleanup();
  }
});
