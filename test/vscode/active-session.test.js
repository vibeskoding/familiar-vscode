'use strict';
// The session of the active editor tab (src/vscode/active-session.js), its selected row in each section (active-session-mark.js), and what the
// address of a row opens as an editor (session-editor.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { createFake, installFake, FakeEmitter, FakeTabInputTerminal, FakeTabInputWebview } = require('./fake-vscode');
const { waitFor } = require('./harness');
const { window, job, sid, FOLDER, DEAD_PID } = require('./folders-fixture');

const CHAT_TAB = 'mainThreadWebview-claudeVSCodePanel';
const [A, B] = [sid(1), sid(2)];
const TEXT = { label: 'notes.md', input: {} };
const chat = (label) => ({ label, input: new FakeTabInputWebview(CHAT_TAB) });
const terminalTab = (label) => ({ label, input: new FakeTabInputTerminal() });

/** An ActiveSession over a fake editor whose active tab, terminal and Familiar tab the test sets; `told` holds the session of each event. */
function setup({ sessions = [] } = {}) {
  const fake = createFake();
  const hook = installFake(fake);
  const { ActiveSession } = require('../../src/vscode/active-session');
  const { Terminals } = require('../../src/vscode/terminals');
  const active = new FakeEmitter();
  const emitted = new FakeEmitter();
  const panels = { session: undefined, activeSession() { return this.session; }, onDidChangeActive: active.event, onDidEmit: emitted.event };
  const terminals = new Terminals({ program: () => 'claude', onError: (e) => { throw e; }, plan: async (file, args) => ({ file, args }) });
  const data = { sessions };
  const mark = new ActiveSession({ panels, terminals, data });
  const told = [];
  mark.onDidChange(() => told.push(mark.current));
  const disposables = mark.register();
  const { window: win } = fake.vscode;
  return {
    fake, mark, data, panels, terminals, told, disposables,
    familiar(id) { panels.session = id; active.fire(); },
    follow(id) { panels.session = id; emitted.fire({}); },
    tab(tab) { win.tabGroups.activeTabGroup = { activeTab: tab }; fake.state.tabsChanged.fire({ opened: [], closed: [], changed: [tab] }); },
    group(tab) { win.tabGroups.activeTabGroup = { activeTab: tab }; fake.state.tabGroupsChanged.fire({}); },
    terminal(terminal) { win.activeTerminal = terminal; fake.state.activeTerminalChanged.fire(terminal); },
    marked: (id) => mark.current === id,
    done: hook.uninstall,
  };
}

test('the session of the active Familiar tab is the active one; a switch is told once, the same tab again not', () => {
  const t = setup();
  try {
    t.familiar(A);
    assert.deepEqual([t.marked(A), t.marked(B)], [true, false]);
    t.familiar(A);
    t.familiar(B);
    assert.deepEqual([t.marked(A), t.marked(B)], [false, true]);
    t.familiar(undefined);
    assert.deepEqual([t.marked(A), t.marked(B)], [false, false]);
    assert.deepEqual(t.told, [A, B, undefined]);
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


const SETTLE_MS = 50;
const row = (id, sessionId) => ({ id, session: { sessionId } });
const folder = (id, ...sessionIds) => ({ id, sessionIds, children: () => [] });

/** One section over a fake view: `draw(parent, rows)` is VS Code fetching a list, `redraw()` the view asking for it, `wait()` the settling time. */
function section(ctx, { active, visible = true } = {}) {
  ctx.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const fake = createFake();
  const hook = installFake(fake);
  ctx.after(() => hook.uninstall());
  const { ActiveSessionMark } = require('../../src/vscode/active-session-mark');
  const { DrawnRows } = require('../../src/vscode/views-drawn');
  const rows = new DrawnRows();
  const view = fake.vscode.window.createTreeView('familiar.background', { treeDataProvider: { getParent: (r) => rows.parentOf(r) } });
  view.visible = visible;
  const changed = new FakeEmitter();
  const session = { current: active, onDidChange: changed.event };
  const disposables = new ActiveSessionMark({ view, rows, active: session }).register();
  return {
    view, rows, disposables,
    draw: (parent, list) => rows.keep(parent, list),
    redraw: () => rows.outdate(),
    activate(id) { session.current = id; changed.fire(); },
    wait: (ms = SETTLE_MS) => ctx.mock.timers.tick(ms),
    show(on) { view.visible = on; view.visibility.fire({ visible: on }); },
    revealed: () => view.revealed.map((r) => r.row.id),
    selected: () => view.selection.map((r) => r.id),
  };
}

test('mark: the row of the active session is selected once, without focus or expand; it follows a switch, and no active session asks for nothing', (ctx) => {
  const t = section(ctx, { active: A });
  t.draw(undefined, [row('a', A), row('b', B)]);
  t.wait();
  assert.deepEqual(t.view.revealed.map((r) => [r.row.id, r.options]), [['a', { select: true, focus: false }]]);
  t.redraw();
  t.draw(undefined, [row('b', B), row('a', A)]);
  t.wait();
  assert.deepEqual(t.revealed(), ['a'], 'VS Code keeps the selection over a redraw, so the list is not scrolled again');
  t.activate(B);
  t.wait();
  t.activate(undefined);
  t.wait();
  assert.deepEqual([t.revealed(), t.selected()], [['a', 'b'], ['b']]);
});

test('mark: a session that is listed later is selected then; one that is not listed, and a row without a session id, never', (ctx) => {
  const t = section(ctx, { active: A });
  t.draw(undefined, [row('b', B), row('new', undefined), { id: undefined, label: 'Loading…' }]);
  t.wait();
  assert.deepEqual(t.revealed(), []);
  t.redraw();
  t.wait();
  t.draw(undefined, [row('b', B), row('a', A)]);
  t.wait();
  assert.deepEqual(t.revealed(), ['a']);
});

test('mark: a section that is collapsed or hidden is not opened: its row is selected when the section is shown', (ctx) => {
  const t = section(ctx, { active: A, visible: false });
  t.draw(undefined, [row('a', A)]);
  t.wait();
  assert.deepEqual(t.revealed(), []);
  t.show(true);
  t.wait();
  t.show(false);
  t.activate(B);
  t.wait();
  assert.deepEqual(t.revealed(), ['a']);
});

test('mark: the closed folder that holds the session is selected in its place, the innermost one on screen, and the row when the folder is open', (ctx) => {
  const t = section(ctx, { active: A });
  const [outer, inner, other] = [folder('outer', A, B), folder('inner', A), folder('other', B)];
  t.draw(undefined, [other, outer]);
  t.wait();
  assert.deepEqual(t.view.revealed.map((r) => [r.row.id, r.options]), [['outer', { select: true, focus: false }]], 'selected, not expanded');
  t.view.expand.fire({ element: outer });
  t.draw(outer, [inner]);
  t.wait();
  assert.deepEqual(t.selected(), ['inner']);
  t.view.expand.fire({ element: inner });
  t.draw(inner, [row('a', A)]);
  t.wait();
  assert.deepEqual(t.selected(), ['a']);
  assert.deepEqual([t.rows.parentOf(t.view.selection[0]), t.rows.parentOf(inner), t.rows.parentOf(outer)], [inner, outer, undefined]);
  t.view.collapse.fire({ element: outer });
  t.wait();
  assert.deepEqual(t.selected(), ['outer'], 'closed again');
  t.redraw();
  t.draw(undefined, [other, outer]);
  t.wait();
  assert.deepEqual(t.revealed(), ['outer', 'inner', 'a', 'outer']);
  t.activate(sid(3));
  t.wait();
  assert.deepEqual(t.selected(), ['outer'], 'no folder holds the session');
});

test('mark: an open folder whose list a redraw has not brought yet is not taken for a closed one', (ctx) => {
  const t = section(ctx, { active: A });
  const f = folder('f', A);
  t.draw(undefined, [f]);
  t.view.expand.fire({ element: f });
  t.draw(f, [row('a', A)]);
  t.wait();
  t.redraw();
  t.draw(undefined, [f]);
  t.wait();
  assert.deepEqual(t.revealed(), ['a']);
  const expanded = { ...folder('g', B), collapsibleState: 2 };
  t.activate(B);
  t.draw(undefined, [expanded]);
  t.wait();
  assert.deepEqual(t.revealed(), ['a'], 'one that Expand All drew open');
});

test('mark: what the user selects stays, one row or several, over redraws and a list that brings the session; the next active session is marked again', (ctx) => {
  const t = section(ctx, { active: A });
  const [a, b, c] = [row('a', A), row('b', B), row('c', sid(3))];
  t.draw(undefined, [a, b, c]);
  t.wait();
  for (const chosen of [[b], [b, c], [a, b, c], []]) {
    t.view.select(...chosen);
    t.redraw();
    t.draw(undefined, [a, b, c]);
    t.wait();
    assert.deepEqual(t.selected(), chosen.map((r) => r.id));
  }
  t.activate(B);
  t.wait();
  assert.deepEqual(t.revealed(), ['a', 'b']);
});

test('mark: another folder the user selects stays, also when the one that holds the session opens; a click on that one follows again', (ctx) => {
  const t = section(ctx, { active: A });
  const [f, other] = [folder('f', A), folder('other', B)];
  t.draw(undefined, [f, other]);
  t.wait();
  t.view.select(other);
  t.view.expand.fire({ element: f });
  t.draw(f, [row('a', A)]);
  t.wait();
  assert.deepEqual(t.selected(), ['other']);
  t.view.collapse.fire({ element: f });
  t.view.select(f);
  t.wait();
  t.view.expand.fire({ element: f });
  t.wait();
  assert.deepEqual(t.selected(), ['a']);
});

test('mark: a click on the label of the folder that holds the session follows, whichever VS Code tells first, the selection or the folder; its selection alone does not', (ctx) => {
  for (const toggleFirst of [true, false]) {
    const t = section(ctx, { active: A });
    const [f, other] = [folder('f', A), folder('other', B)];
    const click = (event) => {
      const steps = [() => event.fire({ element: f }), () => t.view.select(f)];
      for (const step of toggleFirst ? steps : steps.reverse()) step();
      t.wait();
    };
    t.draw(undefined, [f, other]);
    t.draw(f, [row('a', A)]);
    t.wait();
    assert.deepEqual(t.selected(), ['a']);
    click(t.view.collapse);
    assert.deepEqual(t.selected(), ['f'], 'closed');
    t.view.expand.fire({ element: f });
    t.wait();
    assert.deepEqual(t.selected(), ['a'], 'opened again');
    click(t.view.collapse);
    t.view.select(other);
    click(t.view.expand);
    assert.deepEqual(t.selected(), ['a'], 'opened by its label after another choice');
    t.wait(SETTLE_MS + 1);
    t.view.select(f);
    t.redraw();
    t.draw(undefined, [f, other]);
    t.draw(f, [row('a', A)]);
    t.wait();
    assert.deepEqual(t.selected(), ['f'], 'selected without opening or closing it');
    ctx.mock.timers.reset();
  }
});

test('mark: a click some time after the selected row went away without a word from VS Code is the user\'s', (ctx) => {
  const LATE_MS = 1001;
  for (const [ms, expected] of [[LATE_MS, 'c'], [LATE_MS - 1, 'a']]) {
    const t = section(ctx, { active: A });
    const [a, b, c] = [row('a', A), row('b', B), row('c', sid(3))];
    t.draw(undefined, [a, b, c]);
    t.wait();
    t.view.select(b);
    t.redraw();
    t.draw(undefined, [a, c]);
    t.wait(ms);
    t.view.select(c);
    t.wait();
    assert.deepEqual(t.selected(), [expected], `${ms} ms`);
    ctx.mock.timers.reset();
  }
});

test('mark: the click that opened the session is its mark: no second selection, no scroll', (ctx) => {
  const t = section(ctx, { active: A });
  const b = row('b', B);
  t.draw(undefined, [row('a', A), b]);
  t.wait();
  t.view.select(b);
  t.activate(B);
  t.wait();
  assert.deepEqual([t.revealed(), t.selected()], [['a'], ['b']]);
});

test('mark: a selection the tree lost or moved to the next row because the row went away is made again when the session has a row', (ctx) => {
  const t = section(ctx, { active: A });
  const b = row('b', B);
  t.draw(undefined, [row('job', A), b]);
  t.wait();
  for (const left of [[b], []]) {
    t.redraw();
    t.draw(undefined, [b]);
    t.view.select(...left);
    t.wait();
    t.redraw();
    t.draw(undefined, [row('panel', A), b]);
    t.wait();
    assert.deepEqual(t.selected(), ['panel']);
    t.redraw();
    t.draw(undefined, [row('job', A), b]);
    t.view.select(b);
    t.wait();
    assert.deepEqual(t.selected(), ['job']);
  }
});

test('mark: the late answer to a selection does not cancel the next one, a refused one is tried at the next list, and nothing runs after dispose', async (ctx) => {
  const t = section(ctx, { active: A });
  const [a, b] = [row('a', A), row('b', B)];
  t.draw(undefined, [a, b]);
  t.wait();
  t.activate(B);
  t.view.select(a);
  const { reveal } = t.view;
  t.view.reveal = async () => { throw new Error('Cannot resolve tree item'); };
  t.wait();
  await new Promise(setImmediate);
  t.view.reveal = reveal;
  t.draw(undefined, [a, b]);
  t.wait();
  assert.deepEqual(t.revealed(), ['a', 'b']);
  t.activate(A);
  for (const d of t.disposables) d.dispose();
  t.wait();
  assert.deepEqual(t.revealed(), ['a', 'b']);
});

test('drawn rows: lists of folders that are gone are forgotten', (ctx) => {
  const t = section(ctx);
  const [f, g] = [folder('f'), folder('g')];
  t.draw(undefined, [f]);
  t.draw(f, [g]);
  t.draw(g, [row('a', A)]);
  t.view.collapse.fire({ element: g });
  assert.deepEqual([t.rows.hasAny(['a']), t.rows.hasAny(['none', 'f'])], [true, true]);
  t.redraw();
  assert.equal(t.rows.hasAny(['a']), false, 'below a closed folder the tree drops what a redraw no longer brings');
  t.draw(undefined, [row('b', B)]);
  assert.deepEqual([[...t.rows.lists.keys()], t.rows.closed.size, t.rows.hasAny(['f', 'g', 'a'])], [[''], 0, false]);
});

test('in the extension: the active session is selected in every section on screen, no tree is redrawn for it, and a hidden section is left alone', async () => {
  const t = window();
  try {
    t.write(FOLDER, A);
    t.write(FOLDER, B);
    t.rows.push(job(1, { cwd: FOLDER }), job(2, { cwd: FOLDER }));
    const [projects, background, archived] = ['projects', 'background', 'archived'].map(t.view);
    projects.visible = true;
    background.visible = true;
    await t.command('familiar.refresh');
    const listed = async () => (await Promise.all(['projects', 'background', 'archived'].map((v) => sessionRows(t, v)))).map((rows) => rows.length);
    await waitFor(async () => (await listed()).join() === '2,2,0', 'both sessions in both views');
    let redraws = 0;
    // As VS Code does: a redraw fetches the lists again.
    for (const name of ['projects', 'background', 'archived']) {
      t.view(name).options.treeDataProvider.onDidChangeTreeData(() => {
        redraws += 1;
        sessionRows(t, name);
      });
    }
    const selected = () => [projects, background, archived].map((v) => v.selection.map((r) => r.session.sessionId));
    const marked = (id) => waitFor(() => JSON.stringify(selected()) === JSON.stringify([[id], [id], []]), `the rows of ${id} selected`);
    await t.command('familiar.openPanel', { session: { sessionId: A, name: 'Chat 1', cwd: FOLDER } });
    await marked(A);
    redraws = 0;
    const [panel] = t.run.fake.state.panels;
    const setActive = (active) => { panel.active = active; panel.viewStateEmitter.fire({ webviewPanel: panel }); };
    setActive(false);
    projects.select();
    background.select();
    setActive(true);
    await marked(A);
    assert.equal(redraws, 0, 'a tab switch redraws no tree');
    assert.deepEqual(archived.revealed, []);
  } finally {
    t.cleanup();
  }
});

test('in the extension: every folder and group names exactly the sessions below it, by folder and in custom groups; another session below it is a redraw', async () => {
  const { listSignature } = require('../../src/vscode/render-signature');
  const node = (...sessionIds) => ({ id: 'g', label: 'Chat Panel', sessionIds });
  assert.notEqual(listSignature([node(A)]), listSignature([node(B)]));
  assert.equal(listSignature([node(A, B)]), listSignature([node(B, A)]), 'a new order alone is none');
  for (const groupBy of ['folder', 'custom']) {
    const t = window({ settings: { 'familiar.background.groupBy': groupBy }, globalState: { 'familiar.groups': ['mine'], [`familiar.assign.${B}`]: 'mine', [`familiar.archived.${sid(3)}`]: Date.now() } });
    try {
      const [sub, other] = [path.join(FOLDER, 'sub-a'), t.dir('other-project')];
      for (const [cwd, id] of [[sub, A], [other, B], [other, sid(3)]]) t.write(cwd, id);
      t.rows.push(job(1, { cwd: sub }), job(2, { cwd: other }), job(3, { cwd: other }),
        { kind: 'interactive', sessionId: sid(4), cwd: other, name: 'Panel chat', pid: DEAD_PID, inPanel: true });
      t.view('projects').visible = true;
      await t.command('familiar.refresh');
      const found = new Set();
      const idsBelow = async (provider, item) => {
        if (item.session) return [item.session.sessionId];
        const below = (await Promise.all((await provider.getChildren(item)).map((row) => idsBelow(provider, row)))).flat();
        assert.deepEqual([...item.sessionIds].sort(), [...below].sort(), item.label);
        found.add(item.label);
        return below;
      };
      const labels = groupBy === 'folder' ? ['Chat Panel', 'other-project', 'sub-a'] : ['Chat Panel', 'Ungrouped', 'mine', 'sub-a'];
      await waitFor(async () => {
        found.clear();
        for (const name of ['projects', 'background', 'archived']) {
          const provider = t.view(name).options.treeDataProvider;
          for (const item of await provider.getChildren()) if (item.children || item.session) await idsBelow(provider, item);
        }
        return JSON.stringify([...found].sort()) === JSON.stringify(labels);
      }, `the folders ${labels}`);
    } finally {
      t.cleanup();
    }
  }
});

test('the URI of a session row, opened as an editor (a drop in another window), opens its session and leaves no other tab, also when this window has not listed it; one that is nowhere is said', async () => {
  const t = window();
  try {
    const { MANIFEST } = require('./fake-vscode');
    const { SCHEME } = require('../../src/vscode/session-uri');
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

test('a file an editor association sends to the session editor opens in the text editor of the same group, never a session: also while a listed session has no id yet', async () => {
  const t = window();
  try {
    const { MANIFEST } = require('./fake-vscode');
    t.rows.push(job(1, { cwd: FOLDER, sessionId: undefined }));
    await t.command('familiar.refresh');
    const { vscode, state } = t.run.fake;
    const opened = [];
    vscode.commands.registerCommand('vscode.openWith', (uri, editor, column) => opened.push([uri.scheme, uri.path, editor, column]));
    const provider = state.customEditors.get(MANIFEST.contributes.customEditors[0].viewType);
    const tab = { viewColumn: 2, disposed: false, dispose() { this.disposed = true; } };
    await provider.resolveCustomEditor(provider.openCustomDocument(vscode.Uri.from({ scheme: 'file', path: '/project/notes.md' })), tab);
    assert.deepEqual(opened, [['file', '/project/notes.md', 'default', 2]]);
    assert.equal(tab.disposed, true);
    assert.deepEqual([state.panels.length, t.messages('info')], [0, []], 'the listed row without an id is not opened');
    for (const id of [undefined, '']) assert.equal(await provider.find(id), undefined);
  } finally {
    t.cleanup();
  }
});

test('the rows of the active session have the orange text, those of the one left lose it, and only the two are redrawn', () => {
  const t = setup();
  try {
    const { ActiveSessionColor } = require('../../src/vscode/active-session-mark');
    const { uriOf } = require('../../src/vscode/session-uri');
    const color = new ActiveSessionColor(t.mark);
    const redrawn = [];
    color.onDidChangeFileDecorations((uris) => redrawn.push(uris.map((u) => u.path.slice(1))));
    color.register();
    const colorOf = (uri) => color.provideFileDecoration(uri)?.color.id;
    t.familiar(A);
    assert.deepEqual([colorOf(uriOf(A)), colorOf(uriOf(B))], ['familiar.activeSession', undefined]);
    t.familiar(B);
    t.familiar(undefined);
    assert.deepEqual([colorOf(uriOf(A)), colorOf(uriOf(B))], [undefined, undefined]);
    assert.equal(colorOf(t.fake.vscode.Uri.from({ scheme: 'file', path: `/${A}` })), undefined);
    assert.deepEqual(redrawn, [[A], [A, B], [B]]);
    const { MANIFEST } = require('./fake-vscode');
    assert.ok(MANIFEST.contributes.colors.some((c) => c.id === 'familiar.activeSession'), 'the colour is contributed');
  } finally {
    t.done();
  }
});
