'use strict';
// Epic E8 (owner decision 2026-12-22): Open goes to the Familiar panel, and Attach to Terminal and the hand-off to the Claude Code
// panel are off by default, each behind its own setting. Here: the menus with each switch on and off, that no code path reaches a
// gated feature while it is off, and that Open, a row click and a notification button open a Familiar panel tab in this window.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { MANIFEST, REPO } = require('./fake-vscode');
const { window, job, sid, FOLDER, DEAD_PID } = require('./folders-fixture');
const { waitFor } = require('./harness');
const { holds } = require('./when');

const ATTACH = 'config.familiar.attachInTerminal.enabled';
const PANEL = 'config.familiar.officialPanel.enabled';
const ATTACH_SETTING = 'familiar.attachInTerminal.enabled';
const PANEL_SETTING = 'familiar.officialPanel.enabled';
const GATED = { 'familiar.attach': ATTACH, 'familiar.sendToBackground': PANEL, 'familiar.openInChatPanel': PANEL };
const MENUS = ['view/item/context', 'editor/title', 'editor/title/context', 'commandPalette'];
const HELD = 'Open in the Claude Code panel, or close it there first';
const OFF = { isWorkspaceTrusted: true };
const ON = { isWorkspaceTrusted: true, [ATTACH]: true, [PANEL]: true };

const entriesOf = (command) => MENUS.flatMap((menu) => MANIFEST.contributes.menus[menu].filter((e) => e.command === command).map((e) => ({ menu, ...e })));
/** The row values a context menu is evaluated against: every kind of session row, with the flags the retry mark adds. */
const ROWS = ['projects.saved', 'projects.saved.elsewhere.retry', 'projects.bg.running', 'projects.bg.stopped', 'projects.panelHere', 'projects.panelOther', 'active.panelHere',
  'background.bg.running.groupable', 'background.bg.stopped.groupable.retry', 'background.panelHere', 'background.panelOther', 'search.saved', 'search.bg.running', 'search.panelHere', 'search.hit',
  'archived', 'archived.running', 'folderGroup.background', 'projects.folder', 'projects.openGroup'];

// ---------- the settings ----------

test('Open in Terminal is on by default and the Claude Code panel hand-off is off, both with the window scope of the other settings', () => {
  const props = MANIFEST.contributes.configuration.properties;
  for (const key of [ATTACH_SETTING, PANEL_SETTING]) {
    assert.equal(props[key].type, 'boolean', key);
    assert.equal(props[key].default, key === ATTACH_SETTING, key);
    assert.equal(props[key].scope, undefined, `${key} keeps the default (window) scope`);
    assert.ok(props[key].markdownDescription.length > 40, key);
  }
});

test('the settings of the retained hand-off say that they apply only while familiar.officialPanel.enabled is on', () => {
  const props = MANIFEST.contributes.configuration.properties;
  for (const key of ['familiar.keepOnClose', 'familiar.continueOnClose', 'familiar.autoHandoff', 'familiar.otherFolderOpen']) {
    assert.match(props[key].markdownDescription, /Used only while `familiar\.officialPanel\.enabled` is on/, key);
  }
});

// ---------- the menu matrix ----------

test('every menu entry of a gated command carries the clause of its switch, and no other command does', () => {
  for (const [command, flag] of Object.entries(GATED)) {
    const entries = entriesOf(command);
    assert.ok(entries.length >= 2, `${command} has entries`);
    for (const e of entries) assert.match(e.when, new RegExp(`(^|&& )${flag.replace(/\./g, '\\.')}$`), `${e.menu} ${command}: ${e.when}`);
    assert.ok(entriesOf(command).some((e) => e.menu === 'commandPalette'), `${command} is in the palette table, so it can be hidden there`);
  }
  const mention = (e) => /config\.familiar\.(attachInTerminal|officialPanel)\.enabled/.test(e.when || '');
  for (const menu of MENUS) {
    for (const e of MANIFEST.contributes.menus[menu]) assert.equal(mention(e), Object.hasOwn(GATED, e.command), `${menu} ${e.command}`);
  }
});

test('both switches off: no row, editor tab or palette entry offers Attach to Terminal, Send to Background or Retry in Chat Panel', () => {
  for (const command of Object.keys(GATED)) {
    for (const e of entriesOf(command)) {
      const values = e.menu === 'view/item/context' ? ROWS : [''];
      for (const value of values) assert.equal(holds(e.when, value, OFF, 'familiar.background'), false, `${e.menu} ${command} ${value}`);
    }
  }
});

test('each switch alone opens only its own commands, and with both on the old menus are back', () => {
  const shows = (command, flags) => entriesOf(command).some((e) => (e.menu === 'view/item/context' ? ROWS : ['']).some((v) => holds(e.when, v, { ...flags, activeWebviewPanelId: true }, 'familiar.background')));
  const flagsFor = (...keys) => ({ isWorkspaceTrusted: true, ...Object.fromEntries(keys.map((k) => [k, true])) });
  assert.equal(shows('familiar.attach', flagsFor(ATTACH)), true);
  assert.equal(shows('familiar.sendToBackground', flagsFor(ATTACH)), false);
  assert.equal(shows('familiar.openInChatPanel', flagsFor(ATTACH)), false);
  assert.equal(shows('familiar.attach', flagsFor(PANEL)), false);
  assert.equal(shows('familiar.openInChatPanel', flagsFor(PANEL)), true);
  assert.equal(holds(entriesOf('familiar.sendToBackground').find((e) => e.menu === 'view/item/context').when, 'projects.panelHere', flagsFor(PANEL), 'familiar.projects'), true);
  for (const command of Object.keys(GATED)) assert.equal(shows(command, ON), true, command);
});

test('Open and Rename stay on every row while both switches are off; the command ids all remain', () => {
  const offers = (command, value) => MANIFEST.contributes.menus['view/item/context'].some((e) => e.command === command && holds(e.when, value, OFF, 'familiar.background'));
  for (const value of ['projects.saved', 'background.bg.running.groupable', 'background.panelHere', 'search.saved']) {
    assert.equal(offers('familiar.open', value), true, `Open on ${value}`);
  }
  const ids = new Set(MANIFEST.contributes.commands.map((c) => c.command));
  for (const command of Object.keys(GATED)) assert.equal(ids.has(command), true, `${command} is still contributed`);
});

// ---------- no code path reaches a gated feature while it is off ----------

/** A window with both switches off (the panel hand-off by default, Open in Terminal set to false by the user): rows, a transcript each, and the list of everything that started. */
function offWindow(options = {}) {
  // The first-run question about terminal cards is asked when the first Familiar tab opens (test/vscode/terminal-cards.test.js); these tests are about the open flows.
  const t = window({ manifestDefaults: true, settings: { 'familiar.attachInTerminal.enabled': false }, ...options, globalState: { 'familiar.terminalCards.informed': true, ...options.globalState } });
  // The listing and the start-up version probe are not starts.
  const started = () => t.stub.calls.filter((a) => a.join(' ') !== 'agents --json --all' && a[0] !== '--version');
  return Object.assign(t, { started });
}

const panelOpenSession = (n, cwd, extra = {}) => ({ sessionId: sid(n), cwd, name: `Chat ${n}`, kind: 'background', id: `ab12cd${String(n).padStart(2, '0')}`, state: 'done', ...extra });

for (const command of ['familiar.attach', 'familiar.sendToBackground', 'familiar.openInChatPanel']) {
  test(`${command} run by a keybinding, a task or a command link while its switch is off is refused with one note and starts nothing`, async () => {
    const t = offWindow();
    try {
      const other = t.dir('elsewhere');
      t.write(other, sid(1));
      const session = panelOpenSession(1, other, { inPanel: command === 'familiar.sendToBackground', pid: DEAD_PID });
      await t.command(command, { session });
      await t.command(command);
      assert.deepEqual(t.started(), [], 'no claude call');
      assert.deepEqual(t.run.fake.state.terminals, [], 'no terminal');
      assert.deepEqual(t.run.fake.state.opened, [], 'no URL for the Claude Code panel');
      assert.deepEqual(t.run.fake.state.quickPicks, [], 'no list to pick from');
      assert.equal(t.run.fake.state.panels.length, 0);
      const notes = t.messages('info');
      assert.equal(notes.length, 2, 'one note per request');
      assert.match(notes[0].message, command === 'familiar.attach' ? /Open in Terminal is off\. Turn on the setting familiar\.attachInTerminal\.enabled/ : /hand-off to the Claude Code panel is off\. Turn on the setting familiar\.officialPanel\.enabled/);
    } finally {
      t.cleanup();
    }
  });
}

test('the settings are read on every use: turning a switch on makes its command work at once, turning it off refuses it again', async () => {
  const t = offWindow();
  try {
    const other = t.dir('elsewhere');
    t.write(other, sid(1));
    const session = panelOpenSession(1, other, { pid: undefined });
    t.rows.push(job(1, { cwd: other }));
    await t.command('familiar.attach', { session });
    assert.deepEqual(t.run.fake.state.terminals, []);
    t.run.fake.state.userSettings[ATTACH_SETTING] = true;
    t.run.fake.state.configChanged.fire({ affectsConfiguration: () => true });
    await t.command('familiar.attach', { session });
    assert.equal(t.run.fake.state.terminals.length, 1, 'attached once the setting is on');
    t.run.fake.state.userSettings[ATTACH_SETTING] = false;
    t.run.fake.state.configChanged.fire({ affectsConfiguration: () => true });
    await t.command('familiar.attach', { session });
    assert.equal(t.run.fake.state.terminals.length, 1, 'refused again once it is off');
  } finally {
    t.cleanup();
  }
});

test('only the boolean true counts as on: a string, a number or null leave the features off', async () => {
  for (const value of ['true', 1, null, 'yes']) {
    const t = offWindow({ settings: { [ATTACH_SETTING]: value, [PANEL_SETTING]: value } });
    try {
      const other = t.dir('elsewhere');
      t.write(other, sid(1));
      await t.command('familiar.attach', { session: panelOpenSession(1, other) });
      await t.command('familiar.openInChatPanel', { session: panelOpenSession(1, other) });
      assert.deepEqual([t.run.fake.state.terminals.length, t.started().length, t.run.fake.state.opened.length], [0, 0, 0], `value ${JSON.stringify(value)}`);
    } finally {
      t.cleanup();
    }
  }
});

test('a notification button, a row click and Open never attach or hand off: with both switches off they only open the Familiar panel', async () => {
  const t = offWindow({ answers: ['Open'] });
  try {
    const other = t.dir('elsewhere');
    t.write(other, sid(1));
    await t.command('familiar.refresh');
    await waitFor(() => t.stub.listings() >= 1, 'the first listing');
    t.rows.push(job(1, { cwd: other, state: 'blocked', status: 'waiting', pid: DEAD_PID, waitingFor: 'dialog open' }));
    await t.command('familiar.refresh');
    await waitFor(() => t.run.fake.state.panels.length === 1, 'the panel opened by the notification button');
    assert.deepEqual(t.run.fake.state.terminals, [], 'a running job is not attached');
    assert.deepEqual(t.started(), [], 'nothing stopped, started or removed');
    assert.deepEqual(t.run.fake.state.opened, []);
    assert.equal(t.run.fake.state.closedTabs.length, 0);
  } finally {
    t.cleanup();
  }
});

test('a Claude Code chat tab that opens or closes starts and stops nothing while familiar.officialPanel.enabled is off', async () => {
  const t = offWindow();
  try {
    const other = t.dir('elsewhere');
    t.write(other, sid(1));
    t.rows.push(job(1, { cwd: other, name: 'Chat 1', state: 'done' }));
    await t.command('familiar.refresh');
    await waitFor(() => t.stub.listings() >= 1, 'the listing');
    const { FakeTabInputWebview } = require('./fake-vscode');
    const tab = { label: 'Chat 1', input: new FakeTabInputWebview('claudeVSCodePanel') };
    t.run.fake.state.tabGroups.push({ viewColumn: 1, tabs: [tab] });
    t.run.fake.state.tabsChanged.fire({ opened: [tab], closed: [], changed: [] });
    await new Promise((resolve) => setTimeout(resolve, 200));
    t.run.fake.state.tabsChanged.fire({ opened: [], closed: [tab], changed: [] });
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.deepEqual(t.started(), [], 'no stop, no rm, no --resume --bg');
    assert.equal(t.run.fake.state.closedTabs.length, 0, 'no tab closed');
    assert.deepEqual(t.run.fake.state.opened, []);
    assert.equal(t.messages('info').length + t.messages('warning').length, 0, 'no question');
  } finally {
    t.cleanup();
  }
});

// ---------- Open goes to the Familiar panel ----------

/** Every tree item under `view` that has a command, whatever its depth. */
async function itemsOf(view) {
  const found = [];
  const walk = async (items) => {
    for (const item of items) {
      if (item.command) found.push(item);
      if (typeof item.children === 'function') await walk(await item.children());
    }
  };
  await walk(await view.options.treeDataProvider.getChildren());
  return found;
}

/** Refresh and wait until Background lists session `id`: the extension's data holds the row the test pushed. */
async function listed(t, id) {
  await t.command('familiar.refresh');
  await waitFor(async () => (await itemsOf(t.view('background'))).some((i) => i.session && i.session.sessionId === id), `Background to list ${id}`);
}

/** Click a tree item the way VS Code does: run its command with its arguments. */
const click = (t, item) => t.command(item.command.command, ...item.command.arguments);

const NESTED = path.join(FOLDER, 'packages', 'web');

test('a click on a row of a nested project in Projects opens a Familiar tab in this window: no window, no question, no terminal', async () => {
  const t = offWindow();
  try {
    t.write(NESTED, sid(1));
    t.write(FOLDER, sid(2));
    await t.command('familiar.refresh');
    await waitFor(async () => (await itemsOf(t.view('projects'))).some((i) => i.session && i.session.sessionId === sid(1)), 'the nested row');
    const item = (await itemsOf(t.view('projects'))).find((i) => i.session.sessionId === sid(1));
    assert.equal(item.command.command, 'familiar.open');
    await click(t, item);
    assert.equal(t.run.fake.state.panels.length, 1);
    assert.equal(t.run.fake.state.panels[0].viewType, 'familiar.panel');
    assert.equal(t.run.fake.state.panels[0].title, 'hello', 'inside an open folder: the label alone, no folder tag');
    assert.deepEqual(t.run.fake.state.executed.filter(([id]) => id === 'vscode.openFolder'), [], 'no other window');
    assert.deepEqual(t.messages('info').concat(t.messages('warning')), [], 'nothing asked');
    assert.deepEqual([t.run.fake.state.terminals, t.started(), t.run.fake.state.opened], [[], [], []]);
    await click(t, item);
    assert.equal(t.run.fake.state.panels.length, 1, 'a second click reveals the tab');
  } finally {
    t.cleanup();
  }
});

test('a click on a Background job of a folder outside every open folder opens a Familiar tab in this window, named after that folder', async () => {
  const t = offWindow();
  try {
    const outside = t.dir('outside-project');
    t.write(outside, sid(3));
    t.rows.push(job(3, { cwd: outside, name: 'Outside job', state: 'done' }));
    await t.command('familiar.refresh');
    await waitFor(async () => (await itemsOf(t.view('background'))).some((i) => i.session && i.session.sessionId === sid(3)), 'the Background row');
    const item = (await itemsOf(t.view('background'))).find((i) => i.session.sessionId === sid(3));
    await click(t, item);
    assert.equal(t.run.fake.state.panels.length, 1);
    assert.equal(t.run.fake.state.panels[0].title, 'Outside job · outside-project');
    assert.deepEqual(t.messages('info').concat(t.messages('warning')), [], 'no Move, no Open Project, no Attach question');
    assert.deepEqual(t.run.fake.state.executed.filter(([id]) => id === 'vscode.openFolder'), []);
    assert.deepEqual([t.run.fake.state.terminals, t.started(), t.run.fake.state.opened], [[], [], []]);
  } finally {
    t.cleanup();
  }
});

test('a click on a Search result of a folder outside every open folder opens a Familiar tab in this window, with no prompt', async () => {
  const t = offWindow();
  try {
    const outside = t.dir('elsewhere-search');
    const session = { sessionId: sid(4), cwd: outside, title: 'Found it', kind: 'saved' };
    t.view('search').options.treeDataProvider.results = [{ session, hits: [{ sentence: 'a match', role: 'you' }], count: 1 }];
    const [result] = await t.view('search').options.treeDataProvider.getChildren();
    await click(t, result);
    const [hit] = await result.children();
    await click(t, hit);
    assert.equal(t.run.fake.state.panels.length, 1, 'the title and a match open the same tab');
    assert.equal(t.run.fake.state.panels[0].title, 'Found it · elsewhere-search');
    assert.deepEqual(t.messages('info').concat(t.messages('warning')), []);
    assert.deepEqual([t.run.fake.state.terminals, t.started(), t.run.fake.state.opened], [[], [], []]);
  } finally {
    t.cleanup();
  }
});

test('familiar.open on a running background job does not stop, restart or attach it, and sends no prompt', async () => {
  const t = offWindow();
  try {
    const outside = t.dir('running-outside');
    t.write(outside, sid(5));
    t.rows.push(job(5, { cwd: outside, name: 'Runner', state: 'working', pid: DEAD_PID }));
    await listed(t, sid(5));
    await t.command('familiar.open', { session: t.rows[0] });
    assert.equal(t.run.fake.state.panels.length, 1);
    assert.deepEqual([t.run.fake.state.terminals, t.started(), t.run.fake.state.opened], [[], [], []]);
  } finally {
    t.cleanup();
  }
});

// ---------- a session the Claude Code panel holds ----------

for (const [where, mark] of [['this window', { inPanel: true }], ['another window', { inOtherWindow: true }]]) {
  test(`Open on a session the Claude Code panel holds in ${where} says so in one line and opens nothing while familiar.officialPanel.enabled is off`, async () => {
    const t = offWindow();
    try {
      const outside = t.dir('held-outside');
      t.write(outside, sid(6));
      t.rows.push({ kind: 'interactive', sessionId: sid(6), cwd: outside, name: 'Held', pid: DEAD_PID, ...mark });
      await listed(t, sid(6));
      await t.command('familiar.open', { session: { sessionId: sid(6), cwd: outside, name: 'Held' } });
      assert.equal(t.run.fake.state.panels.length, 0, 'no second process on the conversation');
      assert.deepEqual(t.messages('info').map((m) => m.message), [HELD]);
      assert.deepEqual([t.run.fake.state.terminals, t.started(), t.run.fake.state.opened], [[], [], []]);
    } finally {
      t.cleanup();
    }
  });
}

test('with familiar.officialPanel.enabled on, Open on a session the Claude Code panel holds focuses that chat instead of refusing', async () => {
  const t = offWindow({ settings: { [PANEL_SETTING]: true } });
  try {
    const { FakeTabInputWebview } = require('./fake-vscode');
    const tab = { label: 'Held', input: new FakeTabInputWebview('claudeVSCodePanel') };
    t.run.fake.state.tabGroups.push({ viewColumn: 1, tabs: [tab] });
    t.write(FOLDER, sid(7));
    t.rows.push({ kind: 'interactive', sessionId: sid(7), cwd: FOLDER, name: 'Held', pid: DEAD_PID, inPanel: true });
    await listed(t, sid(7));
    await t.command('familiar.open', { session: { sessionId: sid(7), cwd: FOLDER, name: 'Held' } });
    assert.equal(t.run.fake.state.panels.length, 0, 'no Familiar tab');
    assert.deepEqual(t.messages('info').map((m) => m.message), [], 'no refusal');
    assert.ok(t.run.fake.state.executed.some(([id]) => /workbench\.action\.(focus\w+EditorGroup|openEditorAtIndex)/.test(id)), 'the chat tab was focused');
  } finally {
    t.cleanup();
  }
});

// ---------- the label of a session open in a Familiar tab ----------

test('a session with a tab in the Familiar panel is marked in its tooltip and screen reader label; its state and bullet are unchanged', async () => {
  const t = offWindow();
  try {
    const outside = t.dir('marked');
    t.write(outside, sid(8));
    t.rows.push(job(8, { cwd: outside, name: 'Marked', state: 'done' }));
    await t.command('familiar.refresh');
    await waitFor(async () => (await itemsOf(t.view('background'))).some((i) => i.session && i.session.sessionId === sid(8)), 'the row');
    const find = async () => (await itemsOf(t.view('background'))).find((i) => i.session.sessionId === sid(8));
    const before = await find();
    assert.doesNotMatch(before.tooltip.value, /Familiar panel/);
    assert.doesNotMatch(before.accessibilityInformation.label, /Familiar panel/);
    await click(t, before);
    await waitFor(async () => /Familiar panel/.test((await find()).tooltip.value), 'the mark after the tab opened');
    const after = await find();
    assert.match(after.tooltip.value, /Familiar panel:\*\* open(&nbsp;| )in(&nbsp;| )this(&nbsp;| )window/);
    assert.match(after.accessibilityInformation.label, /open in Familiar panel/);
    assert.deepEqual([after.iconPath.id, after.iconPath.color.id], [before.iconPath.id, before.iconPath.color.id], 'the state bullet does not change');
    assert.doesNotMatch(before.description, /\bFamiliar\b/);
    assert.match(after.description, /\bFamiliar$/, 'the row says so in a word, not by colour');
    const panel = t.run.fake.state.panels[0];
    assert.equal(panel.iconPath.light.fsPath, path.join(REPO, 'media', 'chat-panel-light.svg'), 'the tab carries the Familiar mark');
    assert.equal(panel.iconPath.dark.fsPath, path.join(REPO, 'media', 'chat-panel-dark.svg'));
    t.run.fake.state.panels[0].dispose();
    await waitFor(async () => !/Familiar panel/.test((await find()).tooltip.value), 'the mark gone after the tab closed');
  } finally {
    t.cleanup();
  }
});

test('a project folder that holds a session with a tab in the Familiar panel shows the Familiar mark; the other folders keep the folder icon', async () => {
  const t = offWindow();
  try {
    t.write(NESTED, sid(7));
    t.write(FOLDER, sid(6));
    await t.command('familiar.refresh');
    const rows = () => itemsOf(t.view('projects'));
    await waitFor(async () => (await rows()).some((i) => i.session.sessionId === sid(7)), 'the row in Projects');
    const folders = async () => {
      const found = [];
      const walk = async (nodes) => { for (const n of nodes) { if (/^projects\.folder/.test(n.contextValue || '')) found.push(n); if (typeof n.children === 'function') await walk(await n.children()); } };
      await walk(await t.view('projects').options.treeDataProvider.getChildren());
      return found;
    };
    assert.equal((await folders()).every((f) => f.iconPath.id === 'folder'), true, 'no tab yet: the plain folder');
    await click(t, (await rows()).find((i) => i.session.sessionId === sid(7)));
    await waitFor(async () => (await folders()).some((f) => f.iconPath.light), 'the mark after the tab opened');
    const marked = (await folders()).find((f) => f.iconPath.light);
    assert.equal(marked.iconPath.light.fsPath, path.join(REPO, 'media', 'chat-panel-light.svg'));
    assert.equal(marked.iconPath.dark.fsPath, path.join(REPO, 'media', 'chat-panel-dark.svg'));
  } finally {
    t.cleanup();
  }
});

test('the state label of the official panel says so: "In Claude Code panel"', () => {
  const { model } = require('../../src/core');
  assert.equal(model.STATES.panel.label, 'In Claude Code panel');
  assert.deepEqual(model.stateCounts([{ inPanel: true, sessionId: sid(9) }]), [['in Claude Code panel', 1]]);
});

// ---------- New Session ----------

test('New Session opens a new chat tab in the Familiar panel while the official panel switch is off: no URL, no terminal, no window', async () => {
  const t = offWindow();
  try {
    await t.command('familiar.newSession');
    assert.equal(t.run.fake.state.panels.length, 1);
    assert.equal(t.run.fake.state.panels[0].viewType, 'familiar.panel');
    assert.equal(t.run.fake.state.panels[0].title, 'New session');
    assert.deepEqual([t.run.fake.state.opened, t.run.fake.state.terminals, t.started().map((a) => a[0])], [[], [], ["--bg"]]);
    await t.command('familiar.newSession');
    assert.equal(t.run.fake.state.panels.length, 2, 'every New Session is a new tab');
  } finally {
    t.cleanup();
  }
});

test('New Session in Folder opens a new chat tab here for this folder and for another one, never another window or a terminal, while the switch is off', async () => {
  for (const pick of [FOLDER, path.join(FOLDER, '..', 'somewhere-else')]) {
    const t = offWindow({ openDialog: () => [{ fsPath: pick }] });
    try {
      await t.command('familiar.newSessionIn');
      assert.equal(t.run.fake.state.panels.length, 1, pick);
      assert.deepEqual(t.run.fake.state.executed.filter(([id]) => id === 'vscode.openFolder'), [], 'no other window');
      assert.deepEqual([t.run.fake.state.opened, t.run.fake.state.terminals, t.started().map((a) => a[0])], [[], [], pick === FOLDER ? ["--bg"] : []]); // the E7 starter runs `claude --bg` only in a folder that exists
    } finally {
      t.cleanup();
    }
  }
});

test('a new-session request from another window opens a Familiar tab while the switch is off, and the official panel URL when it is on', async () => {
  const core = require('../../src/core');
  for (const on of [false, true]) {
    const t = offWindow({ settings: { [PANEL_SETTING]: on } });
    try {
      const store = new core.pending.PendingStore(path.join(t.run.scratch, 'global-storage', 'pending.json'));
      await store.add({ action: 'new', folder: FOLDER });
      t.run.fake.state.windowState.fire({ focused: true });
      await waitFor(() => t.run.fake.state.panels.length + t.run.fake.state.opened.length === 1, `the new chat (switch ${on})`);
      assert.equal(t.run.fake.state.panels.length, on ? 0 : 1);
      assert.equal(t.run.fake.state.opened.length, on ? 1 : 0);
      if (on) assert.match(t.run.fake.state.opened[0], /anthropic\.claude-code\/open/);
    } finally {
      t.cleanup();
    }
  }
});

test('with the official panel switch on, New Session keeps its older behaviour: the Claude Code panel URL, no Familiar tab', async () => {
  const t = offWindow({ settings: { [PANEL_SETTING]: true } });
  try {
    await t.command('familiar.newSession');
    assert.equal(t.run.fake.state.panels.length, 0);
    assert.equal(t.run.fake.state.opened.length, 1);
    assert.match(t.run.fake.state.opened[0], /anthropic\.claude-code\/open/);
  } finally {
    t.cleanup();
  }
});
