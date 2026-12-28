'use strict';
// The highlight of the active session: one file decoration on the URI that every row of a session carries (src/vscode/active-session.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createFake, installFake, FakeEmitter, FakeTabInputTerminal, FakeTabInputWebview } = require('./fake-vscode');
const { waitFor } = require('./harness');
const { window, job, sid, FOLDER } = require('./folders-fixture');

const CHAT_TAB = 'mainThreadWebview-claudeVSCodePanel';
const [A, B] = [sid(1), sid(2)];
const TEXT = { label: 'notes.md', input: {} };
const chat = (label) => ({ label, input: new FakeTabInputWebview(CHAT_TAB) });
const terminalTab = (label) => ({ label, input: new FakeTabInputTerminal() });

/** An ActiveSession over a fake editor whose active tab, terminal and Familiar tab the test sets; `redrawn` holds the session ids of each fire. */
function setup({ sessions = [] } = {}) {
  const fake = createFake();
  const hook = installFake(fake);
  const { ActiveSession, uriOf } = require('../../src/vscode/active-session');
  const { Terminals } = require('../../src/vscode/terminals');
  const active = new FakeEmitter();
  const emitted = new FakeEmitter();
  const panels = { session: undefined, activeSession() { return this.session; }, onDidChangeActive: active.event, onDidEmit: emitted.event };
  const terminals = new Terminals({ program: () => 'claude', onError: (e) => { throw e; }, plan: async (file, args) => ({ file, args }) });
  const data = { sessions };
  const mark = new ActiveSession({ panels, terminals, data });
  const redrawn = [];
  mark.onDidChangeFileDecorations((uris) => redrawn.push(uris.map((u) => u.path.slice(1))));
  const disposables = mark.register();
  const { window: win } = fake.vscode;
  return {
    fake, mark, data, panels, terminals, redrawn, disposables, uriOf,
    familiar(id) { panels.session = id; active.fire(); },
    follow(id) { panels.session = id; emitted.fire({}); },
    tab(tab) { win.tabGroups.activeTabGroup = { activeTab: tab }; fake.state.tabsChanged.fire({ opened: [], closed: [], changed: [tab] }); },
    group(tab) { win.tabGroups.activeTabGroup = { activeTab: tab }; fake.state.tabGroupsChanged.fire({}); },
    terminal(terminal) { win.activeTerminal = terminal; fake.state.activeTerminalChanged.fire(terminal); },
    marked: (id) => mark.provideFileDecoration(uriOf(id)) !== undefined,
    done: hook.uninstall,
  };
}

test('the session of the active Familiar tab is marked; a switch redraws only the two sessions that changed, the same tab again nothing', () => {
  const t = setup();
  try {
    t.familiar(A);
    assert.deepEqual([t.marked(A), t.marked(B)], [true, false]);
    t.familiar(A);
    t.familiar(B);
    assert.deepEqual([t.marked(A), t.marked(B)], [false, true]);
    t.familiar(undefined);
    assert.deepEqual([t.marked(A), t.marked(B)], [false, false]);
    assert.deepEqual(t.redrawn, [[A], [A, B], [B]]);
  } finally {
    t.done();
  }
});

test('the mark is one style: a theme colour made for highlighted list labels, and a sign so that it is not colour alone', () => {
  const t = setup();
  try {
    t.familiar(A);
    const { badge, color } = t.mark.provideFileDecoration(t.uriOf(A));
    assert.equal(color.id, 'list.highlightForeground');
    assert.ok(badge.length >= 1 && badge.length <= 2, 'the editor refuses a longer badge');
  } finally {
    t.done();
  }
});

test('nothing else is marked: a file of the Explorer with the same path, a row without a session, a start with no tab', () => {
  const t = setup();
  try {
    const { Uri } = t.fake.vscode;
    assert.equal(t.mark.provideFileDecoration(Uri.from({ scheme: t.uriOf(A).scheme, path: '/undefined' })), undefined);
    t.familiar(A);
    assert.equal(t.mark.provideFileDecoration(Uri.from({ scheme: 'file', path: `/${A}` })), undefined);
    assert.equal(t.uriOf(undefined), undefined);
    assert.equal(t.uriOf(''), undefined);
  } finally {
    t.done();
  }
});

test('a tab that goes on as another session (a /clear, a new session that got its id) takes the mark along', () => {
  const t = setup();
  try {
    t.follow(A);
    t.follow(B);
    assert.deepEqual([t.marked(A), t.marked(B)], [false, true]);
  } finally {
    t.done();
  }
});

test('a Claude Code tab marks its session by title, in this window only, and none when two chats share the title', () => {
  const t = setup({ sessions: [
    { sessionId: A, name: 'Login', inPanel: true }, { sessionId: B, name: 'Login', inOtherWindow: true }, { sessionId: sid(3), name: 'Other', inPanel: true },
  ] });
  try {
    t.tab(chat('Login'));
    assert.deepEqual([t.marked(A), t.marked(B)], [true, false]);
    t.tab(chat('No such chat'));
    assert.equal(t.marked(A), false);
    t.data.sessions = [...t.data.sessions, { sessionId: sid(4), name: 'Login', inPanel: true }];
    t.tab(chat('Login'));
    assert.equal(t.mark.current, undefined);
  } finally {
    t.done();
  }
});

test('an editor that is no session clears the mark, also when only the focused group changed; no tab at all does too', () => {
  const t = setup({ sessions: [{ sessionId: A, name: 'Login', inPanel: true }] });
  try {
    for (const leave of [() => t.tab(TEXT), () => t.group(TEXT), () => t.group(undefined), () => t.group({ label: 'untyped', input: undefined })]) {
      t.group(chat('Login'));
      assert.equal(t.marked(A), true);
      leave();
      assert.equal(t.marked(A), false);
    }
  } finally {
    t.done();
  }
});

test('a terminal tab marks the session Familiar opened there: an attach by its job, a resumed conversation by its id', async () => {
  const t = setup({ sessions: [{ kind: 'background', id: 'ab12cd01', sessionId: A }] });
  try {
    await t.terminals.open('attach:ab12cd01', 'one', []);
    await t.terminals.open(`resume:${B}`, 'two', []);
    await t.terminals.open('new:1', 'three', []);
    for (const [label, expected] of [['one', A], ['two', B], ['three', undefined], ['one', A], ['closed', undefined]]) {
      t.tab(terminalTab(label));
      assert.equal(t.mark.current, expected, label);
    }
  } finally {
    t.done();
  }
});

test('a click on a terminal of the panel area keeps the session of the terminal tab, whether that one runs a session or none', async () => {
  const t = setup({ sessions: [{ kind: 'background', id: 'ab12cd01', sessionId: A }] });
  try {
    const inTab = await t.terminals.open('attach:ab12cd01', 'one', []);
    const other = await t.terminals.open(`resume:${B}`, 'two', [], undefined, { panel: true });
    const plain = await t.terminals.open('new:1', 'three', [], undefined, { panel: true });
    t.tab(terminalTab('one'));
    for (const terminal of [inTab, other, plain, undefined]) {
      t.terminal(terminal);
      assert.equal(t.mark.current, A);
    }
    t.group(TEXT);
    t.terminal(inTab);
    assert.equal(t.mark.current, undefined, 'a file is in front, whatever the panel area shows');
  } finally {
    t.done();
  }
});

test('two terminals of one title name no session: the tab could be either', async () => {
  const t = setup();
  try {
    await t.terminals.open(`resume:${B}`, 'same', []);
    t.tab(terminalTab('same'));
    assert.equal(t.mark.current, B);
    await t.terminals.open('new:1', 'same', [], undefined, { panel: true });
    t.terminal(undefined);
    assert.equal(t.mark.current, undefined);
  } finally {
    t.done();
  }
});

test('a terminal where the user started the session is known by its process: the shell is its parent, or the terminal is the session', async () => {
  const t = setup({ sessions: [{ sessionId: A, pid: 900, ppid: 800 }, { sessionId: B, pid: 901, ppid: 1 }] });
  try {
    const cases = [[async () => 800, A], [async () => 901, B], [async () => 777, undefined], [async () => undefined, undefined], [async () => { throw new Error('gone'); }, undefined]];
    for (const [i, [processId, expected]] of cases.entries()) {
      t.fake.state.terminals.push({ name: `shell ${i}`, processId: processId() });
      t.tab(terminalTab(`shell ${i}`));
      await new Promise(setImmediate);
      assert.equal(t.mark.current, expected);
    }
  } finally {
    t.done();
  }
});

/** Every session row below a view, folders included. */
async function sessionRows(t, view) {
  const provider = t.view(view).options.treeDataProvider;
  const walk = async (items) => (await Promise.all(items.map(async (item) => [...(item.session ? [item] : []), ...(typeof item.children === 'function' ? await walk(await provider.getChildren(item)) : [])]))).flat();
  return walk(await provider.getChildren());
}

test('in the extension: every row of the active session in every view is marked, no tree is redrawn or scrolled for it, and closing the tab clears it', async () => {
  const t = window();
  try {
    t.write(FOLDER, A);
    t.write(FOLDER, B);
    t.rows.push(job(1, { cwd: FOLDER }), job(2, { cwd: FOLDER }));
    t.view('projects').visible = true;
    await t.command('familiar.refresh');
    const rowsOf = async (id) => (await Promise.all(['projects', 'background'].map((v) => sessionRows(t, v)))).map((rows) => rows.filter((r) => r.session.sessionId === id));
    await waitFor(async () => (await rowsOf(A)).every((rows) => rows.length === 1) && (await rowsOf(B)).every((rows) => rows.length === 1), 'both sessions in both views');
    const [provider] = t.run.fake.state.decorationProviders;
    const marks = async (id) => (await rowsOf(id)).flat().map((row) => provider.provideFileDecoration(row.resourceUri) !== undefined);
    assert.deepEqual(await marks(A), [false, false]);
    await t.command('familiar.openPanel', { session: { sessionId: A, name: 'Chat 1', cwd: FOLDER } });
    assert.deepEqual([await marks(A), await marks(B)], [[true, true], [false, false]]);
    let redraws = 0;
    for (const view of ['projects', 'background', 'archived']) t.view(view).options.treeDataProvider.onDidChangeTreeData(() => { redraws += 1; });
    const [panel] = t.run.fake.state.panels;
    const setActive = (active) => { panel.active = active; panel.viewStateEmitter.fire({ webviewPanel: panel }); };
    setActive(false);
    assert.deepEqual(await marks(A), [false, false]);
    setActive(true);
    assert.deepEqual(await marks(A), [true, true]);
    assert.equal(redraws, 0, 'a tab switch redraws no tree');
    panel.dispose();
    assert.deepEqual(await marks(A), [false, false]);
  } finally {
    t.cleanup();
  }
});

test('the URI of a session row, opened as an editor (a drop in another window), opens its session and leaves no other tab, also when this window has not listed it; one that is nowhere is said', async () => {
  const t = window();
  try {
    const { MANIFEST } = require('./fake-vscode');
    const { SCHEME } = require('../../src/vscode/active-session');
    const [editor] = MANIFEST.contributes.customEditors;
    assert.deepEqual([editor.selector, editor.priority], [[{ filenamePattern: `${SCHEME}:/**` }], 'default'], 'VS Code finds it for the URI of every row');
    t.write(FOLDER, A);
    t.rows.push(job(1, { cwd: FOLDER }));
    await t.command('familiar.refresh');
    const [row] = await waitFor(async () => { const rows = await sessionRows(t, 'background'); return rows.length && rows; }, 'the row');
    const provider = t.run.fake.state.customEditors.get(editor.viewType);
    const drop = async (uri) => {
      const tab = { disposed: false, dispose() { this.disposed = true; } };
      await provider.resolveCustomEditor(provider.openCustomDocument(uri), tab);
      return tab.disposed;
    };
    assert.equal(await drop(row.resourceUri), true);
    assert.deepEqual(t.run.fake.state.panels.map((p) => p.title), ['Chat 1']);
    const uri = (id) => t.run.fake.vscode.Uri.from({ scheme: SCHEME, path: `/${id}` });
    t.write(t.dir('other-project'), B);
    assert.equal(await drop(uri(B)), true);
    assert.deepEqual([t.run.fake.state.panels.length, t.messages('info')], [2, []], 'a conversation of a folder this window does not list');
    for (const id of [sid(9), '']) {
      assert.equal(await drop(uri(id)), true);
      assert.match(t.messages('info').pop().message, /not on the machine this window works on/);
    }
    assert.equal(t.run.fake.state.panels.length, 2);
    assert.deepEqual(t.messages('error'), []);
  } finally {
    t.cleanup();
  }
});
