'use strict';
// Batch 2, driven through the fake editor and a fake claude (test/vscode/folders-fixture.js): the Chat Panel group, Retry in
// Chat Panel only after a refusal, Copy Title and Copy Directory, `· <count>` on parent rows, this project's sessions at the
// top of Background and Archived in a one-folder window (and the batch commands without an argument), the setting
// familiar.move.addPreviousFolder, and notifications that are never modal.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor, refreshAndWait } = require('./harness');
const { window, dataTransfer, job, sid, encode, FOLDER, DEAD_PID } = require('./folders-fixture');
const { createFake, installFake, MANIFEST, REPO } = require('./fake-vscode');

const UNRESOLVABLE = 'familiar.unresolvable';
const ADD_PREVIOUS = 'familiar.move.addPreviousFolder';
const FUTURE_MS = 60000;
const SECOND_MS = 1000;
const OTHER_ROOT = path.join(FOLDER, '..', 'core');

// ---------- helpers ----------

const provider = (t, view) => t.view(view).options.treeDataProvider;
const roots = async (t, view) => provider(t, view).getChildren();

/** Every element of a tree below `nodes`, depth first, folder and group nodes included. */
async function flatten(nodes) {
  const out = [];
  for (const node of nodes) {
    out.push(node);
    if (node.children) out.push(...await flatten(await node.children()));
  }
  return out;
}

const everything = async (t, view) => flatten(await roots(t, view));
const rowOf = async (t, view, n) => (await everything(t, view)).find((x) => x.session && x.session.sessionId === sid(n));
const waitRow = (t, view, n) => waitFor(() => rowOf(t, view, n), `session ${n} in ${view}`);
const nodeLabelled = async (t, view, label) => (await everything(t, view)).find((x) => x.label === label && x.folder);
const waitNode = (t, view, label) => waitFor(() => nodeLabelled(t, view, label), `the ${label} node in ${view}`);

/** Make the Projects view visible, so the saved sessions are scanned. */
function showProjects(t) {
  const view = t.view('projects');
  view.visible = true;
  view.visibility.fire({ visible: true });
}

/** Record what the extension puts on the clipboard (the fake's clipboard is a no-op). */
function recordClipboard(t) {
  const copied = [];
  t.run.fake.vscode.env.clipboard.writeText = async (value) => { copied.push(value); };
  return copied;
}

/** Replace the process table so that each of `pids` is a child of this process: a chat open in this window's panel. */
function stubPanel(pids) {
  const { host } = require('../../src/core');
  const original = host.ProcessTable.prototype.snapshot;
  host.ProcessTable.prototype.snapshot = async () => new Map([
    [process.pid, { pid: process.pid, ppid: 1, startKey: 'own-key', command: 'node' }],
    ...pids.map((pid) => [pid, { pid, ppid: process.pid, startKey: `chat-${pid}`, command: 'claude' }]),
  ]);
  return { restore: () => { host.ProcessTable.prototype.snapshot = original; } };
}

const PANEL_PID = 5000;
const panelChat = (n, over = {}) => ({ kind: 'interactive', pid: PANEL_PID + n, sessionId: sid(n), cwd: FOLDER, name: `Panel chat ${n}`, ...over });
const running = (n, cwd, over = {}) => job(n, { cwd, pid: DEAD_PID, state: 'blocked', ...over });
const archive = (t, n) => t.run.context.globalState.update(`familiar.archived.${sid(n)}`, Date.now());
const refuse = (t, map) => t.run.context.globalState.update(UNRESOLVABLE, map);

// ---------- (a) the Chat Panel group ----------

for (const count of [1, 3]) {
  test(`Projects: ${count} chat(s) open in a panel make a group labelled "Chat Panel", described "· ${count}", with the light and dark mark`, async () => {
    const pids = Array.from({ length: count }, (_, i) => PANEL_PID + i + 1);
    const table = stubPanel(pids);
    const t = window({ rows: pids.map((_, i) => panelChat(i + 1)) });
    try {
      pids.forEach((_, i) => t.write(FOLDER, sid(i + 1)));
      const group = await waitFor(async () => (await roots(t, 'projects')).find((n) => n.contextValue === 'projects.openGroup'), 'the Chat Panel group');
      assert.equal(group.label, 'Chat Panel');
      assert.equal(group.description, `· ${count}`);
      assert.deepEqual(Object.keys(group.iconPath).sort(), ['dark', 'light'], 'a { light, dark } pair, not a codicon');
      assert.equal(group.iconPath.light.fsPath, path.join(REPO, 'media', 'chat-panel-light.svg'));
      assert.equal(group.iconPath.dark.fsPath, path.join(REPO, 'media', 'chat-panel-dark.svg'));
      for (const uri of Object.values(group.iconPath)) assert.equal(fs.existsSync(uri.fsPath), true, `${uri.fsPath} ships`);
      assert.equal((await group.children()).length, count);
      assert.equal((await roots(t, 'projects'))[0].contextValue, 'projects.openGroup', 'the group is on top');
      assert.equal((await roots(t, 'projects')).some((n) => n.label === 'Open in Chat'), false, 'the old label is gone');
      // A chat open in a panel is listed once, in the group: never again in the folder tree, at any depth. A saved chat of the
      // same folder shows the tree has loaded.
      t.write(FOLDER, sid(90));
      showProjects(t);
      const treeRows = async () => (await flatten((await roots(t, 'projects')).filter((n) => n.contextValue !== 'projects.openGroup')))
        .filter((n) => n.session);
      const rows = await waitFor(async () => { const r = await treeRows(); return r.some((n) => n.session.sessionId === sid(90)) && r; }, 'the saved chat in the tree');
      assert.deepEqual(rows.filter((n) => n.session.sessionId !== sid(90)).map((n) => n.session.sessionId), [], 'no panel chat in the folder tree');
    } finally {
      t.cleanup();
      table.restore();
    }
  });
}

test('Projects: without a chat in a panel there is no Chat Panel group (a background session does not count)', async () => {
  const t = window({ rows: [job(1, { cwd: FOLDER, pid: DEAD_PID, state: 'blocked' })] });
  try {
    await waitRow(t, 'background', 1);
    const labels = (await roots(t, 'projects')).map((n) => n.label);
    assert.equal(labels.includes('Chat Panel'), false, labels.join('|'));
    assert.equal((await roots(t, 'projects')).some((n) => n.contextValue === 'projects.openGroup'), false);
  } finally {
    t.cleanup();
  }
});

// ---------- (b) Retry in Chat Panel only after a refusal ----------

/** The context value of the Background row of session `n`. */
const contextOf = async (t, n, view = 'background') => (await rowOf(t, view, n)).contextValue;

test('a Background row gains ".retry" (after ".elsewhere") only for a session the panel refused after its last activity', async () => {
  const t = window();
  try {
    const other = t.dir('proj-a');
    for (const [n, cwd] of [[1, FOLDER], [2, FOLDER], [3, other], [4, FOLDER], [5, FOLDER]]) t.write(cwd, sid(n));
    t.rows.push(job(1, { cwd: FOLDER }), running(2, FOLDER), job(3, { cwd: other }), job(4, { cwd: FOLDER }), job(5, { cwd: FOLDER }));
    for (const n of [1, 2, 3, 4, 5]) await waitRow(t, 'background', n);
    const before = await Promise.all([1, 2, 3, 4, 5].map((n) => contextOf(t, n)));
    assert.deepEqual(before, ['background.bg.stopped.groupable', 'background.bg.running.groupable', 'background.bg.stopped.groupable.elsewhere', 'background.bg.stopped.groupable', 'background.bg.stopped.groupable'], 'no refusal, no .retry');
    const future = Date.now() + FUTURE_MS;
    await refuse(t, { [sid(1)]: future, [sid(2)]: future, [sid(3)]: future, [sid(5)]: 1 });
    assert.equal(await contextOf(t, 1), 'background.bg.stopped.groupable.retry');
    assert.equal(await contextOf(t, 2), 'background.bg.running.groupable.retry');
    assert.equal(await contextOf(t, 3), 'background.bg.stopped.groupable.elsewhere.retry', '.retry comes after .elsewhere');
    assert.equal(await contextOf(t, 4), 'background.bg.stopped.groupable', 'a session never refused has none');
    assert.equal(await contextOf(t, 5), 'background.bg.stopped.groupable', 'a refusal older than the last activity has none');
  } finally {
    t.cleanup();
  }
});

test('the refusal compares strictly with the last activity (equal: none; one ms later: retry), and new activity removes ".retry" again', async () => {
  const t = window();
  try {
    t.write(FOLDER, sid(1));
    t.rows.push(job(1, { cwd: FOLDER }));
    const { session } = await waitRow(t, 'background', 1);
    assert.ok(session.lastActivity > 0, 'the transcript gives a last activity');
    await refuse(t, { [sid(1)]: session.lastActivity });
    assert.equal(await contextOf(t, 1), 'background.bg.stopped.groupable', 'refused at the very moment of the last activity');
    await refuse(t, { [sid(1)]: session.lastActivity - 1 });
    assert.equal(await contextOf(t, 1), 'background.bg.stopped.groupable', 'refused before the last activity');
    const refusedAt = session.lastActivity + 1;
    await refuse(t, { [sid(1)]: refusedAt });
    assert.equal(await contextOf(t, 1), 'background.bg.stopped.groupable.retry');
    // The session is used again after the refusal: its transcript is written later than that.
    const later = (refusedAt + 2 * FUTURE_MS) / SECOND_MS;
    fs.utimesSync(t.transcriptIn(FOLDER, sid(1)), later, later);
    await refreshAndWait(t.run, t.stub.listings);
    assert.equal(await contextOf(t, 1), 'background.bg.stopped.groupable', 'active again: Retry in Chat Panel is gone');
    assert.deepEqual(t.run.context.globalState.get(UNRESOLVABLE), { [sid(1)]: refusedAt }, 'the refusal record itself is not edited by drawing the tree');
  } finally {
    t.cleanup();
  }
});

test('a saved session of Projects gets ".retry" the same way; an unrefused one does not', async () => {
  const t = window();
  try {
    t.write(FOLDER, sid(1));
    t.write(FOLDER, sid(2));
    showProjects(t);
    await waitRow(t, 'projects', 1);
    await waitRow(t, 'projects', 2);
    assert.equal(await contextOf(t, 1, 'projects'), 'projects.saved');
    await refuse(t, { [sid(1)]: Date.now() + FUTURE_MS });
    assert.equal(await contextOf(t, 1, 'projects'), 'projects.saved.retry');
    assert.equal(await contextOf(t, 2, 'projects'), 'projects.saved');
  } finally {
    t.cleanup();
  }
});

test('archived rows and chat-panel rows never carry ".retry", whatever the refusal says', async () => {
  const table = stubPanel([PANEL_PID + 1]);
  const t = window({ rows: [panelChat(1)] });
  try {
    t.write(FOLDER, sid(1));
    t.write(FOLDER, sid(2));
    t.rows.push(job(2, { cwd: FOLDER }));
    await archive(t, 2);
    await refuse(t, { [sid(1)]: Date.now() + FUTURE_MS, [sid(2)]: Date.now() + FUTURE_MS });
    const archived = await waitRow(t, 'archived', 2);
    assert.equal(archived.contextValue, 'archived');
    const group = await waitFor(async () => (await roots(t, 'projects')).find((n) => n.contextValue === 'projects.openGroup'), 'the Chat Panel group');
    const [panel] = await group.children();
    assert.equal(panel.contextValue, 'active.panelHere');
    assert.equal(await rowOf(t, 'background', 2), undefined, 'an archived session is not in Background');
  } finally {
    t.cleanup();
    table.restore();
  }
});

/** The `when` clauses of the view-item menu entries of `command`, without the clause of a feature switch (switches.test.js covers it). */
const menuWhens = (command) => MANIFEST.contributes.menus['view/item/context'].filter((m) => m.command === command)
  .map((m) => m.when.replace(/^\((.*)\) && config\.familiar\.\w+\.enabled$/, '$1'));

/** True when `when` (`viewItem =~ /re/` or `viewItem == value`, joined by ||) holds for the context value `context`. */
function whenHolds(when, context) {
  return when.split(' || ').some((term) => {
    const regex = /^viewItem =~ \/(.*)\/$/.exec(term);
    if (regex) return new RegExp(regex[1]).test(context);
    const equal = /^viewItem == (\S+)$/.exec(term);
    assert.ok(equal, `unsupported term in a menu condition: ${term}`);
    return equal[1] === context;
  });
}

const shows = (command, context) => menuWhens(command).some((when) => whenHolds(when, context));

test('the menu of Retry in Chat Panel matches exactly the ".retry" values of saved and background rows', () => {
  assert.equal(menuWhens('familiar.openInChatPanel').length, 1);
  for (const yes of ['projects.saved.retry', 'projects.saved.elsewhere.retry', 'background.bg.running.groupable.retry', 'background.bg.stopped.groupable.retry',
    'background.bg.stopped.groupable.elsewhere.retry', 'search.bg.running.retry', 'search.saved.retry', 'search.saved.elsewhere.retry', 'projects.bg.stopped.retry']) {
    assert.equal(shows('familiar.openInChatPanel', yes), true, `${yes} shows Retry in Chat Panel`);
  }
  for (const no of ['projects.saved', 'projects.saved.elsewhere', 'background.bg.running.groupable', 'background.bg.stopped.groupable.elsewhere', 'search.saved',
    'archived', 'archived.retry', 'active.panelHere', 'active.panelHere.retry', 'projects.panelHere.retry', 'background.panelOther.retry', 'projects.folder', 'projects.openGroup',
    'folderGroup.background.retry', 'projects.saved.retry.more', 'projects.saved.retryx', 'xprojects.saved.retry', 'search.hit', 'background.group', '']) {
    assert.equal(shows('familiar.openInChatPanel', no), false, `${no || '(empty)'} does not`);
  }
});

test('Move to This Project and Delete still match a row after ".retry" was added', () => {
  for (const yes of ['projects.saved.elsewhere', 'projects.saved.elsewhere.retry', 'background.bg.stopped.groupable.elsewhere', 'background.bg.running.groupable.elsewhere.retry', 'search.saved.elsewhere.retry']) {
    assert.equal(shows('familiar.moveHere', yes), true, `${yes} shows Move to This Project`);
  }
  for (const no of ['projects.saved', 'projects.saved.retry', 'background.bg.stopped.groupable', 'archived', 'active.panelHere', 'projects.saved.elsewhere.other', 'folderGroup.background.elsewhere']) {
    assert.equal(shows('familiar.moveHere', no), false, `${no} does not`);
  }
  for (const yes of ['projects.saved', 'projects.saved.retry', 'projects.saved.elsewhere', 'projects.saved.elsewhere.retry', 'background.bg.stopped.groupable.retry']) {
    assert.equal(shows('familiar.deletePermanently', yes), true, `${yes} shows Delete`);
  }
  for (const no of ['active.panelHere', 'projects.folder', 'projects.saved.other', 'archived.other']) {
    assert.equal(shows('familiar.deletePermanently', no), false, `${no} does not`);
  }
  for (const yes of ['archived', 'archived.running']) assert.equal(shows('familiar.deletePermanently', yes), true, `${yes} shows Delete (inline, and in the menu for the keyboard)`);
});

test('the command is titled "Retry in Chat Panel"', () => {
  assert.equal(MANIFEST.contributes.commands.find((c) => c.command === 'familiar.openInChatPanel').title, 'Retry in Chat Panel');
});

// ---------- (c) Copy Title and Copy Directory ----------

const COPY_PATTERN_ROWS = ['active.panelHere', 'active.panelOther', 'projects.saved', 'projects.saved.elsewhere.retry', 'background.bg.running.groupable', 'background.bg.stopped.groupable.elsewhere', 'search.saved', 'search.hit', 'archived'];

test('the menus of Copy Title and Copy Directory cover session rows of every view, archived included, and Copy Directory the folder rows with a real path', () => {
  for (const context of COPY_PATTERN_ROWS) {
    assert.equal(shows('familiar.copyTitle', context), true, `Copy Title on ${context}`);
    assert.equal(shows('familiar.copyPath', context), true, `Copy Directory on ${context}`);
  }
  for (const context of ['folderGroup.background', 'projects.folder', 'projects.openGroup', 'background.group', 'background.ungrouped', 'folderGroup.background.unknown', '']) {
    assert.equal(shows('familiar.copyTitle', context), false, `no Copy Title on ${context || '(empty)'}`);
  }
  for (const context of ['folderGroup.background', 'folderGroup.archived', 'folderGroup.background.elsewhere.aliased.running', 'projects.folder', 'projects.folder.aliased.running']) {
    assert.equal(shows('familiar.copyPath', context), true, `Copy Directory on ${context}`);
  }
  for (const context of ['folderGroup.background.unknown', 'folderGroup.background.unknown.running', 'projects.openGroup', 'background.group', 'background.ungrouped', '']) {
    assert.equal(shows('familiar.copyPath', context), false, `no Copy Directory on ${context || '(empty)'}: no real folder`);
  }
  const titles = Object.fromEntries(MANIFEST.contributes.commands.map((c) => [c.command, c.title]));
  assert.equal(titles['familiar.copyTitle'], 'Copy Title');
  assert.equal(titles['familiar.copyPath'], 'Copy Directory');
});

test('Copy Title and Copy Directory put the title and the folder of a session row on the clipboard: Background, Projects and Archived rows', async () => {
  const t = window();
  const copied = recordClipboard(t);
  try {
    const sub = path.join(FOLDER, 'sub-copy', 'deep');
    t.write(FOLDER, sid(1));
    t.write(sub, sid(2));
    t.write(FOLDER, sid(3));
    t.rows.push(job(1, { cwd: FOLDER, name: 'Rilis \u65e5\u672c\u8a9e \u{1F600}' }), job(2, { cwd: sub, name: 'Deep one' }), job(3, { cwd: FOLDER, name: 'Old one' }));
    await archive(t, 3);
    const rows = [await waitRow(t, 'background', 1), await waitRow(t, 'background', 2), await waitRow(t, 'archived', 3)];
    assert.equal(rows[0].label, 'Rilis \u65e5\u672c\u8a9e \u{1F600}');
    for (const [row, title, dir] of [[rows[0], 'Rilis \u65e5\u672c\u8a9e \u{1F600}', FOLDER], [rows[1], 'Deep one', sub], [rows[2], 'Old one', FOLDER]]) {
      copied.length = 0;
      await t.command('familiar.copyTitle', row);
      await t.command('familiar.copyPath', row);
      assert.deepEqual(copied, [title, dir], `${row.contextValue}`);
    }
    assert.equal(rows[2].contextValue, 'archived');
    // A saved row of Projects.
    t.write(FOLDER, sid(4));
    showProjects(t);
    const saved = await waitRow(t, 'projects', 4);
    copied.length = 0;
    await t.command('familiar.copyTitle', saved);
    await t.command('familiar.copyPath', saved);
    assert.deepEqual(copied, [saved.label, FOLDER]);
    assert.ok(saved.label.length > 0);
  } finally {
    t.cleanup();
  }
});

test('Fork Session is registered and forks the session of its row: without a saved conversation it says so, in Restricted Mode it asks for trust', async () => {
  const t = window();
  const said = () => t.run.fake.state.messages.map((m) => m.message);
  try {
    const row = { session: job(1, { cwd: FOLDER, name: 'Not saved' }) };
    await t.command('familiar.fork', row);
    assert.deepEqual(said(), ['"Not saved" was not forked: it has no saved conversation yet. Send a message first.']);
    t.run.fake.state.trusted = false;
    await t.command('familiar.fork', row);
    assert.equal(said().length, 2);
    assert.match(said()[1], /^Fork .*Restricted Mode/);
  } finally {
    t.cleanup();
  }
});

test('Fork Session from the Command Palette asks which session: one with a saved conversation, never an empty one', async () => {
  const offered = [];
  const t = window({ quickPick: (items) => { offered.push(items.map((i) => i.label)); return undefined; } });
  try {
    t.write(FOLDER, sid(1));
    t.rows.push(job(1, { cwd: FOLDER, name: 'Saved' }), job(2, { cwd: FOLDER, name: 'Empty' }));
    await waitRow(t, 'background', 1);
    // Which sessions have no conversation on disk is known a moment after the first listing.
    await waitFor(async () => {
      await t.command('familiar.fork');
      return offered.at(-1).length === 1;
    }, 'the empty session to leave the list');
    assert.deepEqual(offered.at(-1), ['Saved']);
    assert.deepEqual(t.run.fake.state.messages, []);
  } finally {
    t.cleanup();
  }
});

test('a title with a line break is copied as the one clean line the row shows', async () => {
  const t = window();
  const copied = recordClipboard(t);
  try {
    t.write(FOLDER, sid(1));
    t.rows.push(job(1, { cwd: FOLDER, name: 'First line\nsecond line' }));
    const row = await waitRow(t, 'background', 1);
    await t.command('familiar.copyTitle', row);
    assert.deepEqual(copied, [row.label]);
    assert.equal(/[\r\n]/.test(copied[0]), false);
  } finally {
    t.cleanup();
  }
});

test('Copy Directory on a Projects folder node and on a Background folder group of another folder copies the real path, also when the folder has an alias', async () => {
  const t = window();
  const copied = recordClipboard(t);
  try {
    const other = t.dir('proj-a');
    const sub = path.join(FOLDER, 'sub-copy');
    t.write(sub, sid(1));
    t.write(other, sid(2));
    t.rows.push(job(2, { cwd: other }));
    showProjects(t);
    const projectsNode = await waitFor(async () => (await roots(t, 'projects')).find((n) => n.contextValue === 'projects.folder'), 'the Projects folder node');
    await t.command('familiar.copyPath', projectsNode);
    assert.deepEqual(copied, [sub]);
    const group = await waitNode(t, 'background', 'proj-a');
    assert.equal(group.contextValue, 'folderGroup.background.elsewhere');
    await t.command('familiar.copyPath', group);
    assert.deepEqual(copied, [sub, other]);
    // An alias changes what the row says, never what is copied.
    t.run.fake.vscode.window.showInputBox = async () => 'Billing';
    await t.command('familiar.renameAlias', group);
    const aliased = await waitNode(t, 'background', 'Billing');
    assert.match(aliased.contextValue, /\.aliased/);
    await t.command('familiar.copyPath', aliased);
    assert.deepEqual(copied.at(-1), other, 'the real path, not "Billing"');
    await t.command('familiar.renameAlias', projectsNode);
    const aliasedProjects = await waitNode(t, 'projects', 'Billing');
    await t.command('familiar.copyPath', aliasedProjects);
    assert.deepEqual(copied.at(-1), sub);
    assert.equal(copied.length, 4);
  } finally {
    t.cleanup();
  }
});

test('Copy Directory on an archived folder group copies its real path', async () => {
  const t = window();
  const copied = recordClipboard(t);
  try {
    const other = t.dir('proj-z');
    t.write(other, sid(1));
    t.rows.push(job(1, { cwd: other }));
    await archive(t, 1);
    const group = await waitNode(t, 'archived', 'proj-z');
    assert.match(group.contextValue, /^folderGroup\.archived/);
    await t.command('familiar.copyPath', group);
    assert.deepEqual(copied, [other]);
  } finally {
    t.cleanup();
  }
});

test('Copy Title and Copy Directory copy nothing for an element that is neither a session nor a folder, and Copy Title nothing for a folder', async () => {
  const t = window();
  const copied = recordClipboard(t);
  try {
    const other = t.dir('proj-a');
    t.write(other, sid(1));
    t.rows.push(job(1, { cwd: other }), job(2, { cwd: undefined }));
    const group = await waitNode(t, 'background', 'proj-a');
    const unknown = await waitNode(t, 'background', 'Unknown folder');
    assert.equal(unknown.folder.path, undefined, 'the group without a folder has no real path');
    await t.command('familiar.copyPath', { label: 'not a row' });
    await t.command('familiar.copyTitle', { label: 'not a row' });
    await t.command('familiar.copyPath', unknown);
    await t.command('familiar.copyTitle', group);
    assert.deepEqual(copied, []);
  } finally {
    t.cleanup();
  }
});

// ---------- (d) `· <count>` on parent rows ----------

test('Background and Archived folder nodes are described "· <count>" with no parent path; the path stays in the tooltip', async () => {
  const t = window();
  try {
    const [a, b] = [t.dir('proj-a'), t.dir('solo')];
    t.write(a, sid(4));
    t.write(b, sid(5));
    t.rows.push(running(1, a), running(2, a), running(3, b), job(4, { cwd: a }), job(5, { cwd: b }));
    await archive(t, 4);
    await archive(t, 5);
    const a2 = await waitNode(t, 'background', 'proj-a');
    const solo = await waitNode(t, 'background', 'solo');
    assert.equal(a2.description, '· 2');
    assert.equal(solo.description, '· 1');
    assert.ok(a2.tooltip.value.split('  \n').join('').includes(new t.run.fake.vscode.MarkdownString().appendText(a).value), 'the folder is in the tooltip (wrapping undone)');
    const archivedA = await waitNode(t, 'archived', 'proj-a');
    const archivedSolo = await waitNode(t, 'archived', 'solo');
    assert.deepEqual([archivedA.description, archivedSolo.description], ['· 1', '· 1']);
  } finally {
    t.cleanup();
  }
});

test('Projects folder nodes are described "· <count>" of every session in them and below them', async () => {
  const t = window();
  try {
    const top = path.join(FOLDER, 'sub-count');
    t.write(top, sid(1));
    t.write(path.join(top, 'deep'), sid(2));
    t.write(path.join(top, 'deep', 'deeper'), sid(3));
    t.write(path.join(FOLDER, 'single'), sid(4));
    showProjects(t);
    const node = await waitNode(t, 'projects', 'sub-count');
    const single = await waitNode(t, 'projects', 'single');
    assert.equal(node.description, '· 3');
    assert.equal(single.description, '· 1');
  } finally {
    t.cleanup();
  }
});

test('custom groups of Background are described "· <count>" too', async () => {
  const t = window({ settings: { 'familiar.background.groupBy': 'custom' }, globalState: { 'familiar.groups': ['mine'] } });
  try {
    t.rows.push(running(1, FOLDER), running(2, FOLDER));
    const ungrouped = await waitFor(async () => (await roots(t, 'background')).find((n) => n.contextValue === 'background.ungrouped.running'), 'the Ungrouped group (its jobs run)');
    assert.equal(ungrouped.description, '· 2');
  } finally {
    t.cleanup();
  }
});

// ---------- (e) this project's sessions at the top level of a one-folder window ----------

test('one folder: this project\'s Background sessions are top-level rows, first, with groupRoot and sub-folder; other folders keep their nodes', async () => {
  const t = window();
  try {
    const other = t.dir('proj-a');
    const deep = path.join(FOLDER, 'sub-x', 'deep');
    t.rows.push(running(1, other), running(2, FOLDER, { name: 'At root' }), running(3, deep, { name: 'In sub' }));
    await waitNode(t, 'background', 'proj-a');
    const top = await roots(t, 'background');
    assert.deepEqual(top.map((n) => (n.session ? `row:${n.session.name}` : `node:${n.label}`)), ['row:At root', 'row:In sub', 'node:proj-a']);
    assert.equal(top.some((n) => n.label === path.basename(FOLDER) && n.folder), false, 'no node for this window\'s folder');
    assert.deepEqual(top.slice(0, 2).map((n) => n.groupRoot), [FOLDER, FOLDER]);
    assert.equal(top[1].description.startsWith(`${path.join('sub-x', 'deep')} `), true, top[1].description);
    assert.equal(top[0].description.startsWith('sub-x'), false, top[0].description);
    assert.equal(top[2].groupRoot, undefined);
    assert.equal(top[2].description, '· 1');
  } finally {
    t.cleanup();
  }
});

test('one folder: this project\'s Archived sessions are top-level rows as well', async () => {
  const t = window();
  try {
    const other = t.dir('proj-a');
    t.write(FOLDER, sid(1));
    t.write(other, sid(2));
    t.rows.push(job(1, { cwd: FOLDER, name: 'Mine' }), job(2, { cwd: other, name: 'Theirs' }));
    await archive(t, 1);
    await archive(t, 2);
    await waitNode(t, 'archived', 'proj-a');
    const top = await roots(t, 'archived');
    assert.deepEqual(top.map((n) => (n.session ? `row:${n.session.name}` : `node:${n.label}`)), ['row:Mine', 'node:proj-a']);
    assert.equal(top[0].groupRoot, FOLDER);
  } finally {
    t.cleanup();
  }
});

test('two folders in the window: every group keeps its node, and a batch command without an argument does nothing', async () => {
  const t = window({ folders: [FOLDER, OTHER_ROOT], answers: ['Stop'] });
  try {
    t.rows.push(running(1, FOLDER), running(2, OTHER_ROOT));
    const node = await waitNode(t, 'background', path.basename(FOLDER));
    await waitNode(t, 'background', path.basename(OTHER_ROOT));
    assert.equal((await roots(t, 'background')).some((n) => n.session), false, 'no top-level session rows');
    assert.equal(node.description, '· 1');
    for (const id of ['familiar.group.stop', 'familiar.group.kill', 'familiar.group.archive', 'familiar.group.remove', 'familiar.group.delete', 'familiar.group.moveToFolder', 'familiar.group.unarchive', 'familiar.group.removeArchived']) await t.command(id);
    assert.deepEqual(t.stub.jobCalls(), []);
    assert.deepEqual(t.messages('warning'), [], 'no question');
    assert.deepEqual(t.messages('info'), [], 'not even "No session of this project..."');
  } finally {
    t.cleanup();
  }
});

test('the "This Project\'s Sessions" submenus show in the view titles of a one-folder window with folder grouping, and hold the batch commands', () => {
  const titles = MANIFEST.contributes.menus['view/title'];
  for (const view of ['background', 'archived']) {
    const entry = titles.find((m) => m.submenu === `familiar.${view}.thisProject`);
    assert.equal(entry.when, `view == familiar.${view} && !familiar.grouping.custom && workspaceFolderCount == 1`);
    const submenu = MANIFEST.contributes.submenus.find((s) => s.id === `familiar.${view}.thisProject`);
    assert.equal(submenu.label, 'This Project\'s Sessions');
  }
  const commands = (id) => MANIFEST.contributes.menus[id].map((m) => m.command).sort();
  assert.deepEqual(commands('familiar.background.thisProject'), ['familiar.group.archive', 'familiar.group.delete', 'familiar.group.kill', 'familiar.group.moveToFolder', 'familiar.group.remove', 'familiar.group.stop']);
  assert.deepEqual(commands('familiar.archived.thisProject'), ['familiar.group.removeArchived', 'familiar.group.unarchive']);
});

test('Stop All with no argument stops this project\'s Background sessions only, never those of another folder', async () => {
  const t = window({ answers: ['Stop'] });
  try {
    const other = t.dir('proj-a');
    t.rows.push(running(1, FOLDER), running(2, path.join(FOLDER, 'sub-x')), running(3, other), running(4, other));
    await waitNode(t, 'background', 'proj-a');
    await t.command('familiar.group.stop');
    assert.equal(t.messages('warning').length, 1);
    assert.ok(t.messages('warning')[0].message.startsWith(`Stop 2 sessions of "${path.basename(FOLDER)}"?`), t.messages('warning')[0].message);
    assert.deepEqual(t.stub.jobCalls().map((c) => c.join(' ')).sort(), ['stop ab12cd01', 'stop ab12cd02']);
  } finally {
    t.cleanup();
  }
});

test('Archive All with no argument archives this project\'s Background sessions only', async () => {
  const t = window();
  try {
    const other = t.dir('proj-a');
    const sub = path.join(FOLDER, 'sub-x');
    for (const [n, cwd] of [[1, FOLDER], [2, sub], [3, other]]) t.write(cwd, sid(n));
    t.rows.push(job(1, { cwd: FOLDER }), job(2, { cwd: sub }), job(3, { cwd: other }));
    await waitNode(t, 'background', 'proj-a');
    await t.command('familiar.group.archive');
    const marked = (n) => t.run.context.globalState.get(`familiar.archived.${sid(n)}`);
    assert.ok(marked(1) > 0);
    assert.ok(marked(2) > 0);
    assert.equal(marked(3), undefined, 'the session of the other folder stays');
    assert.equal(t.messages('info').at(-1).message, `Archived 2 of 2 sessions of "${path.basename(FOLDER)}".`);
  } finally {
    t.cleanup();
  }
});

test('Unarchive All with no argument acts on this project\'s Archived sessions only, and leaves its live ones alone', async () => {
  const t = window();
  try {
    const other = t.dir('proj-a');
    for (const [n, cwd] of [[1, FOLDER], [2, FOLDER], [3, other]]) t.write(cwd, sid(n));
    t.rows.push(job(1, { cwd: FOLDER }), job(2, { cwd: FOLDER }), job(3, { cwd: other }));
    await archive(t, 1);
    await archive(t, 3);
    await waitNode(t, 'archived', 'proj-a');
    await t.command('familiar.group.unarchive');
    const globalState = t.run.context.globalState;
    assert.equal(globalState.get(`familiar.archived.${sid(1)}`), undefined, 'this project\'s archived session is back');
    assert.ok(globalState.get(`familiar.unarchivedAt.${sid(1)}`) > 0);
    assert.ok(globalState.get(`familiar.archived.${sid(3)}`) > 0, 'the other folder\'s archived session stays archived');
    assert.equal(globalState.get(`familiar.archived.${sid(2)}`), undefined);
    assert.equal(globalState.get(`familiar.unarchivedAt.${sid(2)}`), undefined, 'a live session is not touched');
  } finally {
    t.cleanup();
  }
});

test('with none of this project\'s sessions in Background, every batch command says so and does nothing', async () => {
  const t = window({ answers: ['Stop', 'Kill', 'Remove', 'Delete'] });
  try {
    const other = t.dir('proj-a');
    t.rows.push(running(1, other), running(2, other));
    await archive(t, 3);
    await waitNode(t, 'background', 'proj-a');
    for (const id of ['stop', 'kill', 'archive', 'moveToFolder', 'remove', 'delete']) {
      const before = t.messages('info').length;
      await t.command(`familiar.group.${id}`);
      assert.equal(t.messages('info').length, before + 1, id);
      assert.equal(t.messages('info').at(-1).message, 'No session of this project is in Background.', id);
    }
    assert.deepEqual(t.stub.jobCalls(), []);
    assert.deepEqual(t.messages('warning'), []);
    assert.deepEqual(t.stub.cdCalls(), []);
    assert.equal(t.run.context.globalState.keys().some((k) => k.startsWith('familiar.archived.')), true, 'only the mark made by the test');
    assert.equal(t.run.context.globalState.get(`familiar.archived.${sid(1)}`), undefined);
    for (const id of ['unarchive', 'removeArchived']) {
      await t.command(`familiar.group.${id}`);
      assert.equal(t.messages('info').at(-1).message, 'No session of this project is in Archived.', id);
    }
    await t.command('familiar.group.moveHere');
    assert.equal(t.messages('info').length, 8, 'moveHere with no argument says nothing');
  } finally {
    t.cleanup();
  }
});

test('a batch command given something that is not a group does nothing, with or without sessions of this project', async () => {
  const t = window({ answers: ['Stop'] });
  try {
    t.rows.push(running(1, FOLDER));
    await waitRow(t, 'background', 1);
    for (const id of ['stop', 'kill', 'archive', 'remove', 'delete', 'unarchive', 'removeArchived', 'moveToFolder', 'moveHere']) await t.command(`familiar.group.${id}`, { label: 'x' });
    assert.deepEqual(t.stub.jobCalls(), []);
    assert.deepEqual(t.messages('warning'), []);
    assert.deepEqual(t.messages('info'), []);
  } finally {
    t.cleanup();
  }
});

// ---------- (h) Projects: sub-folders first (by name), then the folder's own sessions (Explorer order) ----------

/** A saved session `n` of folder `cwd` with the first prompt `prompt` (its title in Projects), last written `agoMs` ago. */
function writeTitled(t, cwd, n, prompt, agoMs = 0) {
  const dir = path.join(t.run.configDir, 'projects', encode(cwd));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${sid(n)}.jsonl`);
  fs.writeFileSync(file, `${JSON.stringify({ type: 'user', cwd, message: { role: 'user', content: prompt } })}\n`);
  const at = (Date.now() - agoMs) / SECOND_MS;
  fs.utimesSync(file, at, at);
}

const kinds = (nodes) => nodes.map((n) => (n.session ? `row:${n.label}` : `node:${n.label}`));

/** Zulu and Alpha directly in FOLDER; sub-folders zzz-sub (Mid, with inner-b and inner-a below it) and aaa-sub (Leaf). */
function projectsTree(t) {
  writeTitled(t, FOLDER, 1, 'Zulu', 100 * SECOND_MS);
  writeTitled(t, FOLDER, 2, 'Alpha', 200 * SECOND_MS);
  writeTitled(t, path.join(FOLDER, 'zzz-sub'), 3, 'Mid', 300 * SECOND_MS);
  writeTitled(t, path.join(FOLDER, 'zzz-sub', 'inner-b'), 4, 'Deep B', 400 * SECOND_MS);
  writeTitled(t, path.join(FOLDER, 'zzz-sub', 'inner-a'), 5, 'Deep A', 500 * SECOND_MS);
  writeTitled(t, path.join(FOLDER, 'aaa-sub'), 6, 'Leaf', 600 * SECOND_MS);
  showProjects(t);
}

test('Projects: the sub-folders come first by name, then the folder\'s own sessions; the same inside a folder node', async () => {
  const t = window();
  try {
    projectsTree(t);
    await waitNode(t, 'projects', 'zzz-sub');
    assert.deepEqual(kinds(await roots(t, 'projects')), ['node:aaa-sub', 'node:zzz-sub', 'row:Alpha', 'row:Zulu']);
    const zzz = await nodeLabelled(t, 'projects', 'zzz-sub');
    assert.deepEqual(kinds(await zzz.children()), ['node:inner-a', 'node:inner-b', 'row:Mid'], 'the sub-folders by name, then the own session');
    const aaa = await nodeLabelled(t, 'projects', 'aaa-sub');
    assert.deepEqual(kinds(await aaa.children()), ['row:Leaf']);
  } finally {
    t.cleanup();
  }
});

test('Projects: the sort setting orders the session rows only; the sub-folders stay by name', async () => {
  const expected = {
    nameAsc: ['row:Alpha', 'row:Zulu'],
    nameDesc: ['row:Zulu', 'row:Alpha'],
    timeDesc: ['row:Zulu', 'row:Alpha'],
    timeAsc: ['row:Alpha', 'row:Zulu'],
  };
  for (const [sortBy, rows] of Object.entries(expected)) {
    const t = window({ settings: { 'familiar.sortBy': sortBy } });
    try {
      projectsTree(t);
      await waitNode(t, 'projects', 'zzz-sub');
      assert.deepEqual(kinds(await roots(t, 'projects')), ['node:aaa-sub', 'node:zzz-sub', ...rows], sortBy);
      const zzz = await nodeLabelled(t, 'projects', 'zzz-sub');
      assert.deepEqual(kinds(await zzz.children()), ['node:inner-a', 'node:inner-b', 'row:Mid'], sortBy);
    } finally {
      t.cleanup();
    }
  }
});

// ---------- (i) Background: folder rows keep one order, whatever the sort ----------

/**
 * This window's folder with Home A (older) and Home B (newer); proj-a with Alpha (older) and Zulu (newer); proj-b with the
 * newest session of all; proj-c with the oldest; and a session without a folder, the newest of the lot. Names and times run
 * against each other, so a group order that followed the sort would show.
 */
function backgroundSetup(options) {
  const t = window(options);
  const [a, b, c] = ['proj-a', 'proj-b', 'proj-c'].map((name) => t.dir(name));
  const ago = (s) => s * SECOND_MS;
  const plan = [
    [1, FOLDER, 'Home A', ago(900)], [2, FOLDER, 'Home B', ago(800)], [3, a, 'Alpha', ago(700)], [4, a, 'Zulu', ago(600)],
    [5, b, 'Only b', ago(10)], [6, c, 'Only c', ago(5000)],
  ];
  for (const [n, cwd, name, agoMs] of plan) {
    writeTitled(t, cwd, n, name, agoMs);
    t.rows.push(job(n, { cwd, name }));
  }
  t.rows.push(job(7, { cwd: undefined, name: 'Nowhere' }));
  return { t, a, b, c };
}

const SESSION_ORDER = {
  nameAsc: { home: ['Home A', 'Home B'], a: ['Alpha', 'Zulu'] },
  nameDesc: { home: ['Home B', 'Home A'], a: ['Zulu', 'Alpha'] },
  timeDesc: { home: ['Home B', 'Home A'], a: ['Zulu', 'Alpha'] },
  timeAsc: { home: ['Home A', 'Home B'], a: ['Alpha', 'Zulu'] },
};

for (const sortBy of Object.keys(SESSION_ORDER)) {
  test(`Background under ${sortBy}: this project's rows first, then the folders by label, "Unknown folder" last; only the session rows follow the sort`, async () => {
    const { t } = backgroundSetup({ settings: { 'familiar.sortBy': sortBy } });
    try {
      await waitNode(t, 'background', 'Unknown folder');
      const top = await roots(t, 'background');
      const names = (nodes) => nodes.map((n) => (n.session ? n.session.name : `node:${n.label}`));
      assert.deepEqual(names(top), [...SESSION_ORDER[sortBy].home, 'node:proj-a', 'node:proj-b', 'node:proj-c', 'node:Unknown folder'], sortBy);
      const a = top.find((n) => n.label === 'proj-a');
      assert.deepEqual((await a.children()).map((n) => n.session.name), SESSION_ORDER[sortBy].a, `inside proj-a under ${sortBy}`);
    } finally {
      t.cleanup();
    }
  });
}

test('Background in a window of two folders: both window folders come before every other folder, whatever the labels and the sort', async () => {
  for (const sortBy of ['timeDesc', 'nameDesc']) {
    const t = window({ folders: [FOLDER, OTHER_ROOT], settings: { 'familiar.sortBy': sortBy } });
    try {
      const aaa = t.dir('aaa-other');
      const zzz = t.dir('zzz-other');
      const plan = [[1, aaa, 'Newest elsewhere', 0], [2, zzz, 'Other', 900 * SECOND_MS], [3, FOLDER, 'Here', 5000 * SECOND_MS], [4, OTHER_ROOT, 'Also here', 700 * SECOND_MS]];
      for (const [n, cwd, name, agoMs] of plan) {
        writeTitled(t, cwd, n, name, agoMs);
        t.rows.push(job(n, { cwd, name }));
      }
      t.rows.push(job(5, { cwd: undefined, name: 'Nowhere' }));
      await waitNode(t, 'background', 'Unknown folder');
      const labels = (await roots(t, 'background')).map((n) => n.label);
      assert.equal(labels.at(-1), 'Unknown folder', sortBy);
      const position = (label) => labels.indexOf(label);
      for (const mine of [path.basename(FOLDER), path.basename(OTHER_ROOT)]) {
        for (const theirs of ['aaa-other', 'zzz-other']) assert.ok(position(mine) >= 0 && position(mine) < position(theirs), `${mine} before ${theirs} under ${sortBy}: ${labels.join('|')}`);
      }
      assert.deepEqual(labels.filter((l) => /-other$/.test(l)), ['aaa-other', 'zzz-other'], `the others by label under ${sortBy}`);
    } finally {
      t.cleanup();
    }
  }
});

// ---------- (f) familiar.move.addPreviousFolder ----------

/** A window with one stopped Background session in an existing folder `a`, and an empty scratch target `b`. */
function moveSetup(options = {}) {
  const t = window({ answers: ['Move'], ...options });
  const a = t.dir('prev-a');
  const b = t.dir('target-b');
  t.write(a, sid(1));
  t.rows.push(job(1, { cwd: a }));
  return { t, a, b, file: path.join(fs.realpathSync(b), '.claude', 'settings.local.json') };
}

/** Drag the Background rows of `numbers` onto the folder `target` and wait for the move command to end. */
async function dropOn(t, numbers, target) {
  const rows = [];
  for (const n of numbers) rows.push(await waitRow(t, 'background', n));
  const controller = t.controller('background');
  const transfer = dataTransfer();
  controller.handleDrag(rows.map((r) => ({ session: r.session })), transfer);
  await controller.handleDrop({ folder: { path: target } }, transfer);
}

const moved = (t, b) => t.stub.cdCalls().map((c) => c.args.at(-1)).includes(`/cd ${fs.realpathSync(b)}`);
const readSettings = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

test('the setting is off by default: a move writes no settings file in the target', async () => {
  const { t, b, file } = moveSetup();
  try {
    assert.equal(t.run.fake.vscode.workspace.getConfiguration('familiar').get('move.addPreviousFolder'), false);
    await dropOn(t, [1], b);
    assert.equal(moved(t, b), true, 'the session moved');
    assert.equal(fs.existsSync(file), false);
    assert.equal(fs.existsSync(path.join(b, '.claude')), false);
  } finally {
    t.cleanup();
  }
});

test('the setting set to false in user settings writes nothing either', async () => {
  const { t, b, file } = moveSetup({ settings: { [ADD_PREVIOUS]: false } });
  try {
    await dropOn(t, [1], b);
    assert.equal(moved(t, b), true);
    assert.equal(fs.existsSync(file), false);
  } finally {
    t.cleanup();
  }
});

test('on in user settings: the previous folder is added to the target\'s .claude/settings.local.json (mode 0600) and the user is told', async () => {
  const { t, a, b, file } = moveSetup({ settings: { [ADD_PREVIOUS]: true } });
  try {
    await dropOn(t, [1], b);
    assert.equal(moved(t, b), true);
    assert.deepEqual(readSettings(file), { permissions: { additionalDirectories: [a] } });
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    const told = t.messages('info').find((m) => m.message.startsWith('Added '));
    assert.ok(told && told.message.includes(a) && told.message.includes(file), JSON.stringify(t.messages('info')));
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['settings.local.json'], 'no temp file');
    assert.equal(fs.existsSync(path.join(a, '.claude')), false, 'nothing is written into the previous folder');
  } finally {
    t.cleanup();
  }
});

test('on only in workspace settings: nothing is written (the setting is read from user settings only)', async () => {
  const { t, b, file } = moveSetup();
  try {
    t.run.fake.state.workspaceSettings[ADD_PREVIOUS] = true;
    assert.equal(t.run.fake.vscode.workspace.getConfiguration('familiar').get('move.addPreviousFolder'), true, 'the workspace value is the effective one');
    await dropOn(t, [1], b);
    assert.equal(moved(t, b), true);
    assert.equal(fs.existsSync(file), false);
  } finally {
    t.cleanup();
  }
});

test('a previous folder inside the target is not added, one outside it is; the other keys of an existing file stay', async () => {
  const { t, a, b, file } = moveSetup({ settings: { [ADD_PREVIOUS]: true } });
  try {
    const inner = path.join(b, 'inner');
    fs.mkdirSync(inner);
    t.write(inner, sid(2));
    t.rows.push(job(2, { cwd: inner }));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ model: 'x', permissions: { allow: ['Bash(ls)'] } }));
    await dropOn(t, [1, 2], b);
    assert.equal(t.stub.cdCalls().length, 2, 'both sessions moved');
    assert.deepEqual(readSettings(file), { model: 'x', permissions: { allow: ['Bash(ls)'], additionalDirectories: [a] } });
  } finally {
    t.cleanup();
  }
});

test('a previous folder inside the target alone leaves no file', async () => {
  const { t, b, file } = moveSetup({ settings: { [ADD_PREVIOUS]: true } });
  try {
    const inner = path.join(b, 'inner');
    fs.mkdirSync(inner);
    t.write(inner, sid(2));
    t.rows.splice(0, t.rows.length, job(2, { cwd: inner }));
    await dropOn(t, [2], b);
    assert.equal(moved(t, b), true);
    assert.equal(fs.existsSync(file), false);
    assert.equal(fs.existsSync(path.join(b, '.claude')), false);
  } finally {
    t.cleanup();
  }
});

test('a previous folder that does not exist (recreated for the move, then removed) is not added', async () => {
  const { t, b, file } = moveSetup({ settings: { [ADD_PREVIOUS]: true } });
  try {
    const gone = path.join(t.run.scratch, 'renamed', 'prev');
    t.write(gone, sid(2));
    t.rows.splice(0, t.rows.length, job(2, { cwd: gone }));
    await dropOn(t, [2], b);
    assert.equal(moved(t, b), true, 'the session moved');
    assert.equal(fs.existsSync(gone), false, 'the stand-in folder is gone again');
    assert.equal(fs.existsSync(file), false, 'a folder that is not there is not added');
  } finally {
    t.cleanup();
  }
});

test('several sessions from several folders are added in one write, each folder once', async () => {
  const { t, a, b, file } = moveSetup({ settings: { [ADD_PREVIOUS]: true } });
  try {
    const a2 = t.dir('prev-a2');
    t.write(a, sid(2));
    t.write(a2, sid(3));
    t.rows.push(job(2, { cwd: a }), job(3, { cwd: a2 }));
    await dropOn(t, [1, 2, 3], b);
    assert.equal(t.stub.cdCalls().length, 3);
    assert.deepEqual(readSettings(file).permissions.additionalDirectories.sort(), [a, a2].sort());
  } finally {
    t.cleanup();
  }
});

test('a folder already listed is not added twice by a second move', async () => {
  const { t, a, b, file } = moveSetup({ settings: { [ADD_PREVIOUS]: true } });
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ permissions: { additionalDirectories: [`${a}${path.sep}`] } }));
    await dropOn(t, [1], b);
    assert.equal(moved(t, b), true);
    assert.deepEqual(readSettings(file).permissions.additionalDirectories, [`${a}${path.sep}`], 'unchanged');
    assert.equal(t.run.fake.state.status.some((s) => /previous folder added/.test(s)), false);
  } finally {
    t.cleanup();
  }
});

test('a settings file that cannot be used does not undo the move: the user is warned and the file is left as it is', async () => {
  const { t, b, file } = moveSetup({ settings: { [ADD_PREVIOUS]: true } });
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{ not json');
    await dropOn(t, [1], b);
    assert.equal(moved(t, b), true, 'the session still moved');
    assert.equal(fs.readFileSync(file, 'utf8'), '{ not json');
    assert.ok(t.messages('warning').some((m) => /^The previous folder was not added to the project's Claude Code settings: /.test(m.message)), JSON.stringify(t.messages('warning')));
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['settings.local.json']);
  } finally {
    t.cleanup();
  }
});

test('the manifest declares the setting: boolean, default false, application scope', () => {
  const def = MANIFEST.contributes.configuration.properties[ADD_PREVIOUS];
  assert.equal(def.type, 'boolean');
  assert.equal(def.default, false);
  assert.equal(def.scope, 'application');
});

// ---------- (g) notifications are never modal ----------

/** Run `confirm` of src/vscode/notify against a fake editor whose notification buttons are answered from `answers`. */
async function confirmWith(answers, ...args) {
  const fake = createFake({ answers });
  const hook = installFake(fake);
  try {
    const notify = require('../../src/vscode/notify');
    const result = await notify.confirm(...args);
    return { result, record: fake.state.messages.at(-1), count: fake.state.messages.length };
  } finally {
    hook.uninstall();
  }
}

test('notify.confirm shows a warning notification that is not modal and folds the detail into the message; the detail also goes along unfolded', async () => {
  const detail = 'From: /a/b\nTo: /c/d\n\nClaude Code does it.';
  const { result, record } = await confirmWith(['Go'], 'Move it?', detail, 'Go');
  assert.equal(result, true);
  assert.equal(record.level, 'warning');
  assert.equal(record.modal, false);
  assert.deepEqual(record.items, ['Go']);
  assert.equal(record.message, 'Move it? From: /a/b. To: /c/d. Claude Code does it.');
  assert.equal(record.detail, detail, 'the lines are kept');
});

test('notify.confirm is true only when its own button is chosen; unanswered or another button is no', async () => {
  assert.equal((await confirmWith([], 'Q?', 'd', 'Go')).result, false, 'closed or left unanswered');
  assert.equal((await confirmWith(['Other'], 'Q?', 'd', 'Go')).result, false, 'a different button');
  assert.equal((await confirmWith(['Go'], 'Q?', 'd', 'Go')).result, true);
});

test('a detail line becomes a sentence: a stop is added unless it ends in . ! ? … : ; or )', async () => {
  const lines = ['plain', 'dot.', 'bang!', 'what?', 'dots\u2026', 'colon:', 'semi;', 'paren)', 'comma,', 'quote"', 'number 7', 'tail\u3002'];
  const { record } = await confirmWith(['Go'], 'Q?', lines.join('\n'), 'Go');
  assert.equal(record.message, ['Q?', 'plain.', 'dot.', 'bang!', 'what?', 'dots\u2026', 'colon:', 'semi;', 'paren)', 'comma,.', 'quote".', 'number 7.', 'tail\u3002.'].join(' '));
});

test('an empty, blank or missing detail leaves the question as it is, with no trailing space', async () => {
  for (const detail of ['', '   ', '\n\n', undefined, null]) {
    const { record } = await confirmWith(['Go'], 'Q?', detail, 'Go');
    assert.equal(record.message, 'Q?', JSON.stringify(detail));
    assert.equal(record.modal, false);
  }
});

test('a confirmation that Familiar shows to the user is not modal either: Stop All on a folder group', async () => {
  const t = window({ answers: ['Stop'] });
  try {
    const other = t.dir('proj-a');
    t.rows.push(running(1, other), running(2, other));
    const node = await waitNode(t, 'background', 'proj-a');
    await t.command('familiar.group.stop', node);
    const ask = t.messages('warning')[0];
    assert.equal(ask.modal, false);
    assert.ok(ask.message.startsWith('Stop 2 sessions of "proj-a"?'), ask.message);
    assert.ok(ask.message.length > 'Stop 2 sessions of "proj-a"?'.length, 'the detail is in the message');
    assert.match(ask.detail, /· Chat 1\n· Chat 2/, 'and also kept unfolded');
    assert.deepEqual(t.stub.jobCalls().map((c) => c.join(' ')).sort(), ['stop ab12cd01', 'stop ab12cd02']);
    assert.equal(t.run.fake.state.messages.some((m) => m.modal), false, 'no message of the run was modal');
  } finally {
    t.cleanup();
  }
});

/** Every `.js` file below `dir`. */
function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sourceFiles(path.join(dir, e.name)) : (e.name.endsWith('.js') ? [path.join(dir, e.name)] : [])));
}

const MODAL_TRUE = /\bmodal\s*:\s*true\b/;

test('the guard recognises "modal: true" in its spellings and not unrelated text', () => {
  for (const yes of ['{ modal: true }', '{modal:true}', 'modal :  true', '{ detail, modal: true, x }']) assert.match(yes, MODAL_TRUE);
  for (const no of ['{ modal: false }', 'modal: trueish', 'modality: true', 'const modal = true', '// no modal at all', 'modal: !x']) assert.doesNotMatch(no, MODAL_TRUE);
});

// Decision #25 (FC-CMP-16): the chat panel's mode steps are confirmed in a modal dialog of the host. `notify.js` builds it and `panel-composer.js` asks for it; nothing else may.
const MODAL_ALLOWED = ['src/vscode/notify.js', 'src/vscode/panel-composer.js'];

test('only the mode step of the chat panel asks for a modal dialog (decision #25)', () => {
  const files = sourceFiles(path.join(REPO, 'src', 'vscode'));
  assert.ok(files.length >= 15, `${files.length} source files found`);
  const offenders = files.filter((f) => MODAL_TRUE.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(REPO, f).split(path.sep).join('/'));
  assert.deepEqual(offenders.filter((f) => !MODAL_ALLOWED.includes(f)), []);
  assert.equal(fs.readFileSync(path.join(REPO, 'src/vscode/panel-composer.js'), 'utf8').match(/modal\s*:\s*true/g).length, 1, 'one call asks for a modal');
  // A plan approval that loosens the mode is a mode step too: the cards ask through that same call.
  assert.match(fs.readFileSync(path.join(REPO, 'src/vscode/panel.js'), 'utf8'), /confirm: \(question, effect, button\) => this\.composer\.confirmModal\(question, effect, button\)/);
});


// ---------- review fixes of batch 2 ----------

test('a question nobody answers is no after its timeout, and a click after that only says it expired', async () => {
  const fake = createFake();
  const hook = installFake(fake);
  try {
    const notify = require('../../src/vscode/notify');
    let click;
    fake.vscode.window.showWarningMessage = () => new Promise((resolve) => { click = resolve; });
    const started = Date.now();
    assert.equal(await notify.confirm('Stop "x"?', 'detail', 'Stop', { timeoutMs: 30 }), false, 'no answer in time is no');
    assert.ok(Date.now() - started < 2000);
    click('Stop');
    await waitFor(() => fake.state.messages.some((m) => /That question expired/.test(m.message)), 'the expired notice');
    fake.vscode.window.showWarningMessage = async () => 'Stop';
    assert.equal(await notify.confirm('Stop "x"?', '', 'Stop', { timeoutMs: 30 }), true, 'an answer in time counts');
    assert.equal(notify.CONFIRM_TIMEOUT_MS, 60000);
  } finally {
    hook.uninstall();
  }
});

test('ask mode: a session of another folder that the panel refused before still starts nothing; it gets the question', async () => {
  const t = window({ globalState: { [UNRESOLVABLE]: { [sid(1)]: Date.now() } } });
  try {
    const other = t.dir('refused-elsewhere');
    t.write(other, sid(1));
    await t.command('familiar.openInChatPanel', { session: { sessionId: sid(1), cwd: other, title: 'Refused', lastActivity: Date.now() - FUTURE_MS } });
    await waitFor(() => t.messages('info').some((m) => /belongs to .*: open its project, move it here, or attach it to a terminal\?$/.test(m.message)), 'the question');
    assert.deepEqual(t.stub.calls.filter((a) => !['agents', '--version'].includes(a[0])), [], 'no claude call');
    assert.deepEqual(t.run.fake.state.terminals, [], 'no terminal');
  } finally {
    t.cleanup();
  }
});

test('a click on the question acts on the session as listed now: when it moved meanwhile, nothing is done and the user is told', async () => {
  const t = window({ answers: ['Move to This Project'] });
  try {
    const was = t.dir('was-here');
    const now = t.dir('is-here-now');
    t.write(now, sid(1));
    t.rows.push(job(1, { cwd: now, name: 'Moved meanwhile' }));
    await waitRow(t, 'background', 1);
    await t.command('familiar.openInChatPanel', { session: { sessionId: sid(1), cwd: was, title: 'Moved meanwhile' } });
    await waitFor(() => t.messages('info').some((m) => /is in .*is-here-now now; open it again/.test(m.message)), 'the stale-offer notice');
    assert.deepEqual(t.stub.cdCalls(), []);
    assert.deepEqual(t.run.fake.state.terminals, []);
    assert.deepEqual(t.run.fake.state.opened, []);
  } finally {
    t.cleanup();
  }
});

test('a new settings file that git would not ignore is named in the notice; an ignored one is not', async () => {
  for (const [ignored, warned] of [[false, true], [true, false]]) {
    const onCall = (args) => {
      if (!args.includes('check-ignore')) return;
      assert.deepEqual(args.slice(0, 5), ['-c', 'core.fsmonitor=false', 'check-ignore', '-q', '--no-index'], 'git runs without fsmonitor or the index');
      if (!ignored) throw Object.assign(new Error('not ignored'), { code: 1 });
    };
    const { t, b, file } = moveSetup({ settings: { [ADD_PREVIOUS]: true }, onCall });
    try {
      await dropOn(t, [1], b);
      const told = t.messages('info').find((m) => m.message.startsWith('Added '));
      assert.ok(told, 'the user is told what was added');
      assert.equal(/git does not ignore it/.test(told.message), warned, `ignored=${ignored}`);
      assert.equal(fs.existsSync(file), true);
    } finally {
      t.cleanup();
    }
  }
});

test('the folder that contains the target is never added (it would open the target\'s siblings too)', async () => {
  const t = window({ answers: ['Move'], settings: { [ADD_PREVIOUS]: true } });
  try {
    const parent = t.dir('parent-project');
    const child = path.join(parent, 'child');
    fs.mkdirSync(child);
    t.write(parent, sid(1));
    t.rows.push(job(1, { cwd: parent }));
    await dropOn(t, [1], child);
    assert.equal(moved(t, child), true);
    assert.equal(fs.existsSync(path.join(child, '.claude')), false, 'nothing written');
  } finally {
    t.cleanup();
  }
});
