'use strict';
// A session open in a chat panel (this window or another) stays listed in Background, view only: its folder group, the blue
// chat-panel state, a click that focuses its tab, and a context menu without anything that would start a second process.
const test = require('node:test');
const assert = require('node:assert/strict');
const { FakeTabInputWebview, MANIFEST } = require('./fake-vscode');
const { waitFor } = require('./harness');
const { window, job, sid, FOLDER, DEAD_PID } = require('./folders-fixture');
const { holds, SWITCHES } = require('./when');

const panel = (n, over = {}) => ({ kind: 'interactive', sessionId: sid(n), name: `Panel ${n}`, pid: DEAD_PID, inPanel: true, cwd: FOLDER, ...over });
const elsewhere = (n, over = {}) => panel(n, { inPanel: undefined, inOtherWindow: true, name: `Other window ${n}`, ...over });
const running = (n, over = {}) => job(n, { cwd: FOLDER, pid: DEAD_PID, state: 'working', ...over });

/** Every node below the view's provider, with each session row noted by its group label (undefined at the top level). */
async function rowsOf(t, view = 'background') {
  const out = [];
  const walk = async (items, group) => {
    for (const item of items) {
      if (item.session) out.push({ item, group });
      else if (typeof item.children === 'function') await walk(await item.children(), item.label);
    }
  };
  await walk(await t.view(view).options.treeDataProvider.getChildren(), undefined);
  return out;
}
const named = async (t, name, view) => (await rowsOf(t, view)).find((r) => r.item.session.name === name);
const shownRows = (t, count = 1, view) => waitFor(async () => { const r = await rowsOf(t, view); return r.length >= count && r; }, `${count} row(s)`);

const commandsFor = (viewItem, flags = { isWorkspaceTrusted: true, ...SWITCHES }) => [...new Set(MANIFEST.contributes.menus['view/item/context']
  .filter((e) => holds(e.when, viewItem, flags)).map((e) => e.command))].sort();

test('sessions open in a chat panel of this or another window are listed in Background, in their folder group, with their own status, the panel said in words', async () => {
  const t = window();
  try {
    const other = t.dir('other-project');
    t.rows.push(running(1), panel(2), elsewhere(3), panel(4, { cwd: other, name: 'Panel in other folder' }));
    const rows = await shownRows(t, 4);
    const by = (name) => rows.find((r) => r.item.session.name === name);
    for (const name of ['Panel 2', 'Other window 3']) {
      const { item, group } = by(name);
      assert.equal(group, undefined, `${name}: this window's folder has no folder row, its sessions come first`);
      assert.match(item.iconPath.dark.fsPath, /root-(idle|done)-dark\.svg$/, `${name}: its own status, no colour of the panel`);
      assert.match(item.tooltip.value, /\*\*Claude(&nbsp;| )Code(&nbsp;| )panel:\*\* open/, `${name}: the panel is named in the tooltip`);
      assert.match(item.accessibilityInformation.label, /in Claude Code panel/i, `${name}: said in words too`);
      assert.equal(item.command.command, 'familiar.open', `${name}: a click opens (focuses) it`);
    }
    assert.equal(by('Panel in other folder').group, 'other-project', 'in the group of its own folder');
    assert.equal(by('Chat 1').item.contextValue, 'background.bg.running.groupable', 'a background job is as before');
    assert.equal(by('Panel 2').item.contextValue, 'background.panelHere');
    assert.equal(by('Other window 3').item.contextValue, 'background.panelOther');
    assert.match(by('Other window 3').item.tooltip.value, /\*\*Window:\*\* another(&nbsp;| )VS(&nbsp;| )Code(&nbsp;| )window/);
    assert.match(by('Panel 2').item.tooltip.value, /\*\*Window:\*\* this(&nbsp;| )one/);
    const tree = await t.view('background').options.treeDataProvider.getChildren();
    const group = tree.find((n) => n.label === 'other-project');
    assert.equal(group.description, '· 1', 'the group counts its panel row');
  } finally {
    t.cleanup();
  }
});

test('the context menu of a panel row has the panel menu only: never Attach, Stop, Kill, Remove, Move, Delete, Archive or a group', () => {
  const allowedHere = ['familiar.copyId', 'familiar.copyPath', 'familiar.copyTitle', 'familiar.fork', 'familiar.open', 'familiar.openTerminal', 'familiar.rename', 'familiar.sendToBackground'];
  assert.deepEqual(commandsFor('background.panelHere'), allowedHere);
  assert.deepEqual(commandsFor('background.panelOther'), ['familiar.copyId', 'familiar.copyPath', 'familiar.copyTitle', 'familiar.fork', 'familiar.open', 'familiar.openTerminal', 'familiar.rename'], 'another window\'s chat cannot be sent from here');
  const dangerous = ['attach', 'logs', 'stop', 'kill', 'respawn', 'remove', 'deletePermanently', 'archive', 'unarchive', 'moveToFolder', 'moveHere', 'moveToGroup', 'ungroup', 'openInChatPanel'];
  for (const value of ['background.panelHere', 'background.panelOther']) {
    for (const flags of [{ isWorkspaceTrusted: true, ...SWITCHES }, { isWorkspaceTrusted: true, ...SWITCHES, 'familiar.grouping.custom': true }]) {
      const shown = commandsFor(value, flags);
      for (const d of dangerous) assert.equal(shown.includes(`familiar.${d}`), false, `${d} on ${value}`);
    }
  }
  // The rows of background jobs keep their menu (true and false positives of the evaluator and of the changed Rename clause).
  assert.ok(commandsFor('background.bg.running.groupable').includes('familiar.stop'));
  assert.ok(commandsFor('background.bg.running.groupable').includes('familiar.rename'));
  assert.ok(commandsFor('background.bg.stopped.groupable').includes('familiar.remove'));
  assert.equal(commandsFor('background.bg.stopped.groupable').includes('familiar.sendToBackground'), false);
});

test('no inline or palette entry offers a dangerous action for a panel row: the commands filter them out', async () => {
  const offered = [];
  const t = window({ quickPick: (items) => { offered.push(items.map((i) => i.label)); return undefined; } });
  try {
    t.rows.push(panel(1), elsewhere(2));
    await shownRows(t, 2);
    for (const command of ['familiar.stop', 'familiar.kill', 'familiar.respawn', 'familiar.remove', 'familiar.archive', 'familiar.moveToGroup', 'familiar.logs']) {
      await t.command(command);
    }
    assert.deepEqual(offered, [], 'no pick list ever contains a panel row');
    assert.deepEqual(t.stub.jobCalls(), []);
    assert.deepEqual(t.stub.cdCalls(), []);
    assert.equal(t.messages('info').filter((m) => m.message === 'No matching session.').length, 7);
  } finally {
    t.cleanup();
  }
});

test('Remove on a panel row (a stray command call) refuses and runs nothing', async () => {
  const t = window({ restoreWindowMs: 500 });
  try {
    t.rows.push(panel(1));
    const { item } = (await shownRows(t))[0];
    for (const command of ['familiar.remove', 'familiar.stop', 'familiar.kill']) await t.command(command, item);
    assert.match(t.messages('warning')[0].message, /is not a background session/);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.deepEqual(t.stub.jobCalls().filter((c) => c[0] === 'rm'), []);
  } finally {
    t.cleanup();
  }
});

test('a panel session is never archived, however old its archive mark or transcript', async () => {
  const t = window({ globalState: { [`familiar.archived.${sid(1)}`]: 1, [`familiar.archived.${sid(2)}`]: 1 }, settings: { 'familiar.archiveAfterDays': 1 } });
  try {
    t.rows.push(panel(1), elsewhere(2));
    await shownRows(t, 2);
    assert.deepEqual((await rowsOf(t, 'archived')).map((r) => r.item.session.name), [], 'not in Archived');
    assert.deepEqual((await rowsOf(t)).map((r) => r.item.session.name).sort(), ['Other window 2', 'Panel 1']);
  } finally {
    t.cleanup();
  }
});

test('custom groups list a panel row under its group, Ungrouped by default', async () => {
  const t = window({ settings: { 'familiar.background.groupBy': 'custom' }, globalState: { 'familiar.groups': ['backend'], [`familiar.assign.${sid(2)}`]: 'backend' } });
  try {
    t.rows.push(panel(1), panel(2), running(3));
    const rows = await shownRows(t, 3);
    assert.equal(rows.find((r) => r.item.session.name === 'Panel 1').group, 'Ungrouped');
    assert.equal(rows.find((r) => r.item.session.name === 'Panel 2').group, 'backend');
  } finally {
    t.cleanup();
  }
});

test('Remove from Group is offered for a row inside a group only, never under Ungrouped', async () => {
  const t = window({ settings: { 'familiar.background.groupBy': 'custom' }, globalState: { 'familiar.groups': ['backend'], [`familiar.assign.${sid(2)}`]: 'backend' } });
  try {
    t.rows.push(running(1), running(2));
    const rows = await shownRows(t, 2);
    const flags = { isWorkspaceTrusted: true, ...SWITCHES, 'familiar.grouping.custom': true };
    const offered = (name) => commandsFor(rows.find((r) => r.item.session.name === name).item.contextValue, flags).includes('familiar.ungroup');
    assert.equal(rows.find((r) => r.item.session.name === 'Chat 2').group, 'backend');
    assert.equal(offered('Chat 2'), true, 'a grouped row');
    assert.equal(offered('Chat 1'), false, 'an Ungrouped row');
  } finally {
    t.cleanup();
  }
});

test('one row per conversation: the panel row is shown whether the job row is stopped or running', async () => {
  const t = window();
  try {
    t.write(FOLDER, sid(1));
    t.rows.push(job(1, { cwd: FOLDER, pid: undefined, state: 'done' }), panel(1, { name: 'Panel 1' }));
    t.rows.push(running(2, { name: 'Job 2' }), panel(2, { name: 'Panel 2' }));
    await t.command('familiar.refresh');
    const rows = await waitFor(async () => { const r = await rowsOf(t); return r.length >= 2 && r; }, 'the rows');
    const names = rows.map((r) => r.item.session.name).sort();
    assert.deepEqual(names, ['Panel 1', 'Panel 2'], 'a panel row always wins: a second process next to a panel is the fork case');
  } finally {
    t.cleanup();
  }
});

test('when the tab closes and the session continues as a background job, the same folder group keeps its row', async () => {
  const t = window();
  try {
    const other = t.dir('other-project');
    t.rows.push(panel(1, { cwd: other }));
    const before = await shownRows(t);
    assert.equal(before[0].group, 'other-project');
    const groupId = (await t.view('background').options.treeDataProvider.getChildren())[0].id;
    t.rows.splice(0, t.rows.length, running(1, { cwd: other }));
    await t.command('familiar.refresh');
    const after = await waitFor(async () => { const r = await rowsOf(t); return r[0] && r[0].item.session.kind === 'background' && r; }, 'the background row');
    assert.equal(after.length, 1);
    assert.equal(after[0].group, 'other-project');
    assert.equal((await t.view('background').options.treeDataProvider.getChildren())[0].id, groupId, 'the folder group is the same node');
    assert.equal(after[0].item.contextValue, 'background.bg.running.groupable.elsewhere', 'now it has the background menu (Move to This Project: its folder is not open here)');
  } finally {
    t.cleanup();
  }
});

test('a click on a panel row opens the Familiar panel and starts nothing', async () => {
  const tab = { label: 'Panel 1', input: new FakeTabInputWebview('claudeVSCodePanel') };
  const t = window();
  try {
    t.run.fake.state.tabGroups.push({ viewColumn: 1, tabs: [tab] });
    t.rows.push(panel(1));
    const { item } = (await shownRows(t))[0];
    await t.command(item.command.command, ...item.command.arguments);
    assert.equal(t.run.fake.state.panels.length, 1, 'the Familiar panel opens');
    assert.deepEqual(t.stub.jobCalls(), []);
    assert.deepEqual(t.stub.cdCalls(), []);
    assert.deepEqual(t.run.fake.state.terminals, []);
    assert.deepEqual(t.run.fake.state.opened, []);
  } finally {
    t.cleanup();
  }
});

test('the batch actions of a folder group never touch its panel rows; a group of panel rows only says there is nothing to do', async () => {
  const t = window({ answers: ['Stop', 'Kill', 'Remove', 'Delete', 'Move'] });
  try {
    const only = t.dir('only-panels');
    const mixed = t.dir('mixed');
    t.rows.push(panel(1, { cwd: only }), elsewhere(2, { cwd: only }), panel(3, { cwd: mixed }), job(4, { cwd: mixed, pid: DEAD_PID, state: 'done', status: 'waiting' }));
    const provider = t.view('background').options.treeDataProvider;
    const groups = await waitFor(async () => { const g = (await provider.getChildren()).filter((n) => n.folder); return g.length === 2 && g; }, 'two groups');
    const onlyGroup = groups.find((g) => g.label === 'only-panels');
    const mixedGroup = groups.find((g) => g.label === 'mixed');
    assert.deepEqual(onlyGroup.folder.sessions, [], 'panel rows are not batch targets');
    assert.deepEqual(mixedGroup.folder.sessions.map((s) => s.name), ['Chat 4']);
    assert.equal(onlyGroup.contextValue.includes('.running'), false, 'nothing runs that a batch could stop');
    for (const id of ['stop', 'kill', 'archive', 'remove', 'delete', 'moveToFolder']) {
      await t.command(`familiar.group.${id}`, onlyGroup);
    }
    assert.equal(t.messages('info').filter((m) => /Nothing to do in "only-panels"/.test(m.message)).length, 6);
    assert.deepEqual(t.stub.jobCalls(), []);
    assert.deepEqual(t.stub.cdCalls(), []);
    assert.deepEqual(t.messages('warning'), []);
    await t.command('familiar.group.stop', mixedGroup);
    assert.deepEqual(t.stub.jobCalls().map((c) => c[1]), ['ab12cd04'], 'only the background job of the mixed group is stopped');
  } finally {
    t.cleanup();
  }
});

test('a session that is open in a panel and still has a pending removal shows the panel row before and after the deadline, and the removal never runs', async () => {
  const t = window({ restoreWindowMs: 500 });
  try {
    t.rows.push(running(1));
    const row = (await shownRows(t))[0].item;
    await t.command('familiar.remove', row);
    t.rows.push(panel(1));
    await t.command('familiar.refresh');
    const contexts = async () => (await rowsOf(t)).map((r) => r.item.contextValue);
    // Wait for a listing that already holds the panel row: on a slow machine (Windows CI) the removal can reach its deadline,
    // and be dropped, while the tree still draws a listing taken before the chat opened, which shows the job alone.
    const panelOnly = async () => { const c = await contexts(); return c.length === 1 && c[0] === 'background.panelHere'; };
    await waitFor(panelOnly, 'the panel row as the only row');
    assert.deepEqual(await contexts(), ['background.panelHere'], 'a removal of the background job never hides a chat open in a panel');
    await waitFor(() => t.run.fake.state.status.some((x) => /is open in a chat panel again, so it stays in Background/.test(x)), 'the removal to be dropped at its deadline');
    await t.command('familiar.refresh');
    assert.deepEqual(await contexts(), ['background.panelHere'], 'and still, once the background job is shown again');
    assert.deepEqual(t.stub.jobCalls(), [], 'no claude rm on a session that is open in a panel');
  } finally {
    t.cleanup();
  }
});

test('a chat-panel process with no transcript (no tab, no message: not a chat) is listed nowhere; a panel chat with one is', async () => {
  const t = window();
  try {
    t.rows.push(panel(1, { noTranscript: true, name: 'ai-context-management-c5' }), elsewhere(2, { noTranscript: true, name: 'hidden-elsewhere' }), panel(3));
    const rows = await shownRows(t, 1);
    await t.command('familiar.refresh');
    const names = (await rowsOf(t)).map((r) => r.item.session.name);
    assert.deepEqual(names, ['Panel 3'], 'Background lists only the panel chat that has a transcript');
    const group = await waitFor(async () => (await t.view('projects').options.treeDataProvider.getChildren()).find((n) => n.contextValue === 'projects.openGroup'), 'the Chat Panel group');
    assert.equal(group.description, '· 1', 'the Chat Panel group counts the real chat only');
    assert.deepEqual((await group.children()).map((i) => i.session.name), ['Panel 3']);
    assert.equal(rows.length, 1);
  } finally {
    t.cleanup();
  }
});

test('a job row of a conversation that a panel process without a transcript holds is not shown either: nothing with the full menu next to a panel', async () => {
  const t = window();
  try {
    t.rows.push(running(1, { noTranscript: true }), panel(1, { noTranscript: true, name: 'ghost' }), panel(2));
    await shownRows(t, 1);
    await t.command('familiar.refresh');
    const rows = await rowsOf(t);
    assert.deepEqual(rows.map((r) => r.item.session.name), ['Panel 2']);
    assert.equal(rows.some((r) => /\.bg\./.test(r.item.contextValue)), false, 'no job menu for a conversation a panel holds');
  } finally {
    t.cleanup();
  }
});
