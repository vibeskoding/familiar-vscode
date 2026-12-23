'use strict';
// Drag and drop of session rows onto folders, and Change Directory…, through the fake editor.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setTimeout: delay } = require('node:timers/promises');
const { waitFor } = require('./harness');
const { window, dataTransfer, job, sid, FOLDER, DEAD_PID } = require('./folders-fixture');
const { parseSessionIds } = require('../../src/core/ids');

const MIME = 'application/vnd.code.tree.familiar.session';

/** Resolves once Background lists at least one session: a top-level row, or a group with rows (an empty custom group does not count). */
const ready = (t) => waitFor(async () => (await t.view('background').options.treeDataProvider.getChildren()).some((n) => n.session || (n.children && n.children().length > 0)), 'the listed rows');
const warnings = (t) => t.messages('warning');
const infos = (t) => t.messages('info');

/** A drop of the sessions `rows` (their ids go through the controller of `view`) onto `target`. */
async function drop(t, rows, target, view = 'background') {
  const controller = t.controller(view);
  const transfer = dataTransfer();
  controller.handleDrag(rows.map((session) => ({ session })), transfer);
  await controller.handleDrop(target, transfer);
}

/** Make every listing of the stand-in CLI take `ms` (the window's cleanup puts the real `host.run` back). */
function slowListings(ms) {
  const { host } = require('../../src/core');
  const real = host.run;
  host.run = async (file, args, opts) => {
    const out = await real(file, args, opts);
    if (args[0] === 'agents') await delay(ms);
    return out;
  };
}

/** Two projects with two sessions and one, plus a session of this window's folder (a top-level row: that folder has no node). */
function projects(t) {
  const a = t.dir('proj-a');
  const b = t.dir('proj-b');
  for (const [cwd, n] of [[a, 1], [a, 2], [b, 3], [FOLDER, 9]]) t.write(cwd, sid(n));
  t.rows.push(job(1, { cwd: a }), job(2, { cwd: a }), job(3, { cwd: b }), job(9, { cwd: FOLDER }));
  return { a, b };
}

test('the three session trees take drops with multi-select; Search does not', () => {
  const t = window();
  try {
    for (const name of ['projects', 'background', 'archived']) {
      assert.equal(t.view(name).options.canSelectMany, true, name);
      assert.deepEqual([t.controller(name).dragMimeTypes, t.controller(name).dropMimeTypes], [[MIME], [MIME]], name);
    }
    assert.equal(t.view('search').options.dragAndDropController, undefined);
  } finally {
    t.cleanup();
  }
});

test('dragging puts only the ids of session rows in the transfer', () => {
  const t = window();
  try {
    const transfer = dataTransfer();
    t.controller('background').handleDrag([{ session: { sessionId: sid(1) } }, { folder: { path: '/x' } }, { label: 'group' }, { session: { sessionId: 'not-an-id' } }, undefined], transfer);
    assert.deepEqual(JSON.parse(transfer.get(MIME).value), [sid(1)]);
    const none = dataTransfer();
    t.controller('background').handleDrag([{ folder: { path: '/x' } }], none);
    assert.equal(none.map.size, 0);
  } finally {
    t.cleanup();
  }
});

test('parseSessionIds keeps only distinct valid session ids of a JSON array, however many', () => {
  assert.deepEqual(parseSessionIds(JSON.stringify([sid(1), sid(1), 'x', 5, null, '../etc', sid(2)])), [sid(1), sid(2)]);
  for (const bad of ['', 'not json', '{"a":1}', '"x"', 'null', '5']) assert.deepEqual(parseSessionIds(bad), [], bad);
  const many = Array.from({ length: 600 }, (_, i) => `0d7c1f2e-3a4b-4c5d-8e6f-${String(i).padStart(12, '0')}`);
  assert.equal(parseSessionIds(JSON.stringify(many)).length, 600, 'a drop of 600 sessions keeps all 600');
  assert.equal(parseSessionIds(JSON.stringify(many), 500).length, 500, 'a caller may still ask for fewer');
});

test('a drop on a row of this window\'s folder (it has no folder node) moves every dragged session there after one question that names the count, the sources and the target', async () => {
  // A listing takes a while, as the CLI's does: the moves that run together then share one, so the count of listings does not depend on
  // whether an instant one ended before the next move asked for its own.
  const t = window({ answers: ['Move'], listingMs: 100 });
  try {
    const { a, b } = projects(t);
    await ready(t);
    // A listing takes a while, as the CLI's does: the moves that run together then share one, so the count below does not depend on
    // whether an instant listing ended before the next move asked for its own.
    slowListings(100);
    const roots = await t.view('background').options.treeDataProvider.getChildren();
    assert.equal(roots.some((n) => n.folder && n.folder.path === FOLDER), false, 'no folder node for this window\'s folder');
    const group = roots.find((n) => n.session && n.session.sessionId === sid(9));
    assert.equal(group.groupRoot, FOLDER, 'the top-level row stands for its folder');
    const before = t.stub.listings();
    await drop(t, [...t.rows.slice(0, 3)], group);
    const ask = warnings(t)[0];
    assert.equal(warnings(t).length, 1, 'one question for the whole drop');
    assert.ok(ask.message.startsWith('Move 3 sessions to this project?'), ask.message);
    assert.ok(ask.message.length > 'Move 3 sessions to this project?'.length, 'the detail is folded into the notification text');
    assert.equal(ask.modal, false, 'a notification, not a modal dialog');
    assert.deepEqual(ask.items, ['Move']);
    assert.ok(ask.detail.includes(a) && ask.detail.includes(b) && ask.detail.includes(`To: ${FOLDER}`), ask.detail);
    for (const n of [1, 2, 3]) {
      assert.equal(fs.existsSync(t.transcriptIn(FOLDER, sid(n))), true, `session ${n} is in the target`);
      assert.equal(fs.existsSync(t.transcriptIn(n === 3 ? b : a, sid(n))), false, `and gone from its folder`);
    }
    assert.deepEqual(t.stub.cdCalls().map((c) => c.args.at(-1)), Array(3).fill(`/cd ${FOLDER}`), 'one /cd per session');
    assert.deepEqual(t.stub.cdCalls().map((c) => c.cwd).sort(), [a, a, b].sort(), 'each runs in its own folder');
    assert.deepEqual(t.stub.jobCalls().map((c) => c[0]), ['rm', 'rm', 'rm'], 'the stale rows go');
    assert.deepEqual(infos(t).at(-1).message, `Moved 3 of 3 sessions to "${path.basename(FOLDER)}".`);
    assert.deepEqual(t.run.fake.state.opened, [], 'a drop does not open chat panels');
    await delay(200);
    assert.ok(t.stub.listings() - before <= 3, `one refresh, not one per session (${t.stub.listings() - before} listings)`);
  } finally {
    t.cleanup();
  }
});

test('a drop on a session row moves the sessions to that row\'s folder', async () => {
  const t = window({ answers: ['Move'] });
  try {
    const { a, b } = projects(t);
    await ready(t);
    await drop(t, [t.rows[0], t.rows[1]], { session: t.rows[2] });
    assert.ok(warnings(t)[0].message.startsWith('Move 2 sessions to "proj-b"?'), warnings(t)[0].message);
    assert.equal(fs.existsSync(t.transcriptIn(b, sid(1))), true);
    assert.equal(fs.existsSync(t.transcriptIn(b, sid(2))), true);
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(1))), false);
  } finally {
    t.cleanup();
  }
});

test('a drop on the folder the sessions are already in does nothing; a mixed drop moves only the others', async () => {
  const t = window({ answers: ['Move'] });
  try {
    const { a, b } = projects(t);
    await ready(t);
    await drop(t, [t.rows[0], t.rows[1]], { folder: { path: `${a}${path.sep}` } });
    assert.deepEqual(t.run.fake.state.messages, [], 'no question, no message');
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(1))), true);
    await drop(t, [t.rows[0], t.rows[2]], { folder: { path: a } });
    assert.ok(warnings(t)[0].message.startsWith('Move "Chat 3" to "proj-a"?'), `only the one that is elsewhere: ${warnings(t)[0].message}`);
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(3))), true);
    assert.equal(fs.existsSync(t.transcriptIn(b, sid(3))), false);
  } finally {
    t.cleanup();
  }
});

test('declining the question moves nothing', async () => {
  const t = window({ answers: [] });
  try {
    const { a } = projects(t);
    await ready(t);
    await drop(t, [t.rows[2]], { folder: { path: a } });
    assert.equal(warnings(t).length, 1);
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(3))), false);
    assert.deepEqual(t.stub.jobCalls(), []);
    assert.deepEqual(t.stub.cdCalls(), []);
  } finally {
    t.cleanup();
  }
});

test('sessions open in a chat panel (this or another window) or in a terminal are skipped and counted', async () => {
  const t = window({ answers: ['Move'] });
  try {
    const { a } = projects(t);
    const c = t.dir('proj-c');
    for (const n of [4, 5, 6]) t.write(c, sid(n));
    t.rows.push(
      { kind: 'interactive', sessionId: sid(4), cwd: c, name: 'In panel', pid: DEAD_PID, inPanel: true },
      { kind: 'interactive', sessionId: sid(5), cwd: c, name: 'Other window', pid: DEAD_PID, inOtherWindow: true },
      { kind: 'interactive', sessionId: sid(6), cwd: c, name: 'Terminal', pid: DEAD_PID },
    );
    await ready(t);
    await drop(t, [t.rows[2], ...t.rows.slice(4)], { folder: { path: a } });
    assert.ok(warnings(t)[0].message.startsWith('Move "Chat 3" to "proj-a"?'), warnings(t)[0].message);
    assert.equal(infos(t).at(-1).message, 'Moved 1 of 4 sessions to "proj-a". Skipped 3: 3 open in a chat panel or a terminal.');
    for (const n of [4, 5, 6]) assert.equal(fs.existsSync(t.transcriptIn(c, sid(n))), true, `session ${n} stays`);
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(3))), true);
  } finally {
    t.cleanup();
  }
});

test('only panel or terminal sessions: one warning in the session\'s own words and no question', async () => {
  const t = window({ answers: ['Move'] });
  try {
    const { a } = projects(t);
    t.rows.push({ kind: 'interactive', sessionId: sid(4), cwd: t.dir('proj-c'), name: 'In panel', pid: DEAD_PID, inPanel: true });
    t.write(t.dir('proj-c'), sid(4));
    await ready(t);
    await drop(t, [t.rows.at(-1)], { folder: { path: a } });
    assert.equal(warnings(t).length, 1);
    assert.match(warnings(t)[0].message, /"In panel" is open in a chat panel of this window\. Close it there first/);
    assert.deepEqual(warnings(t)[0].items, ['Report'], 'a message, not the question');
  } finally {
    t.cleanup();
  }
});

test('a running background session needs the stop confirmation: stop first, then move; declining stops nothing', async () => {
  const t = window({ answers: [] });
  try {
    const { a } = projects(t);
    t.rows[2].pid = DEAD_PID;
    t.rows[2].state = 'blocked';
    await ready(t);
    await drop(t, [t.rows[2], t.rows[1]], { folder: { path: a } });
    assert.deepEqual(warnings(t)[0].items, ['Stop and Move']);
    assert.match(warnings(t)[0].detail, /Its process is stopped first/);
    assert.deepEqual(t.stub.jobCalls(), []);
    t.run.fake.state.answers.push('Stop and Move');
    await drop(t, [t.rows[2]], { folder: { path: a } });
    assert.deepEqual(t.stub.jobCalls().map((c) => c[0]), ['stop', 'rm'], 'stop, move, then the row goes');
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(3))), true);
  } finally {
    t.cleanup();
  }
});

test('a multi-select drop runs at most four moves and stops at a time, and moves them all', async () => {
  let running = 0;
  let peak = 0;
  const onCall = async (args) => {
    if (args[0] !== 'stop') return;
    running += 1;
    peak = Math.max(peak, running);
    await delay(40);
    running -= 1;
  };
  const t = window({ answers: ['Stop and Move'], onCall });
  try {
    const target = t.dir('proj-t');
    const rows = Array.from({ length: 10 }, (_, i) => job(i + 20, { cwd: t.dir('proj-a'), pid: DEAD_PID, state: 'blocked' }));
    for (const r of rows) t.write(r.cwd, r.sessionId);
    t.rows.push(...rows, job(1, { cwd: FOLDER }));
    t.write(FOLDER, sid(1));
    await ready(t);
    await drop(t, rows, { folder: { path: target } });
    assert.ok(peak > 1 && peak <= 4, `peak concurrency ${peak}`);
    assert.equal(rows.filter((r) => fs.existsSync(t.transcriptIn(target, r.sessionId))).length, 10);
    assert.equal(infos(t).at(-1).message, 'Moved 10 of 10 sessions to "proj-t".');
  } finally {
    t.cleanup();
  }
});

test('a session that /cd cannot move (the target project already has it) is reported as failed and left alone', async () => {
  const t = window({ answers: ['Move'] });
  try {
    const { a, b } = projects(t);
    t.write(a, sid(3));
    await ready(t);
    await drop(t, [t.rows[2], t.rows[0]], { folder: { path: a } });
    assert.equal(fs.existsSync(t.transcriptIn(b, sid(3))), true, 'the original stays');
    assert.equal(t.messages('error').at(-1).message, 'Could not move "Chat 3": /cd failed: the target already has this session');
  } finally {
    t.cleanup();
  }
});

test('a payload that is not a list of known session ids does nothing', async () => {
  const t = window({ answers: ['Move'] });
  try {
    projects(t);
    await ready(t);
    const controller = t.controller('background');
    for (const payload of ['', 'nope', '{"a":1}', JSON.stringify(['../x', 5]), JSON.stringify([sid(77)])]) {
      const transfer = dataTransfer();
      transfer.set(MIME, new (t.run.fake.vscode.DataTransferItem)(payload));
      await controller.handleDrop({ folder: { path: t.dir('proj-a') } }, transfer);
    }
    await controller.handleDrop({ folder: { path: t.dir('proj-a') } }, dataTransfer());
    assert.deepEqual(t.run.fake.state.messages, []);
    assert.deepEqual(t.stub.jobCalls(), []);
  } finally {
    t.cleanup();
  }
});

test('a drop that is not on a folder or a session row explains where to drop', async () => {
  const t = window({ answers: ['Move'] });
  try {
    projects(t);
    await ready(t);
    await drop(t, [t.rows[0]], undefined);
    await drop(t, [t.rows[0]], { folder: { path: undefined, unknown: true, sessions: [] } });
    assert.equal(infos(t).filter((m) => /Drop sessions onto a folder/.test(m.message)).length, 2);
    assert.equal(warnings(t).length, 0);
  } finally {
    t.cleanup();
  }
});

test('in custom mode a drop on a group assigns the group (no move); Ungrouped takes the sessions out; saved sessions are skipped', async () => {
  const t = window({ settings: { 'familiar.background.groupBy': 'custom' }, answers: ['Move'] });
  try {
    const { a } = projects(t);
    await t.run.context.globalState.update('familiar.groups', ['billing']);
    await ready(t);
    await drop(t, [t.rows[0], t.rows[2]], { contextValue: 'background.group', label: 'billing' });
    assert.equal(t.run.context.globalState.get(`familiar.assign.${sid(1)}`), 'billing');
    assert.equal(t.run.context.globalState.get(`familiar.assign.${sid(3)}`), 'billing');
    await drop(t, [t.rows[1]], { session: t.rows[0] });
    assert.equal(t.run.context.globalState.get(`familiar.assign.${sid(2)}`), 'billing', 'a drop on a row of a group joins that group');
    await drop(t, [t.rows[0]], { contextValue: 'background.ungrouped', label: 'Ungrouped' });
    assert.equal(t.run.context.globalState.get(`familiar.assign.${sid(1)}`), undefined);
    assert.equal(t.run.fake.state.messages.length, 0, 'no question, no message, no move');
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(1))), true);
    assert.deepEqual(t.stub.jobCalls(), []);
    await t.controller('background').handleDrop({ folder: { path: a } }, (() => { const x = dataTransfer(); x.set(MIME, new (t.run.fake.vscode.DataTransferItem)(JSON.stringify([sid(3)]))); return x; })());
    assert.equal(warnings(t).length, 0, 'a drop on a folder node in custom mode does not move either');
    assert.equal(fs.existsSync(t.transcriptIn(path.dirname(a) + path.sep + 'proj-b', sid(3))), true);
  } finally {
    t.cleanup();
  }
});

test('in custom mode, dropping a session that is not in Background tells so', async () => {
  const t = window({ settings: { 'familiar.background.groupBy': 'custom' } });
  try {
    projects(t);
    t.rows.push({ kind: 'interactive', sessionId: sid(4), cwd: FOLDER, name: 'In panel', pid: DEAD_PID, inPanel: true });
    await ready(t);
    await drop(t, [t.rows.at(-1)], { contextValue: 'background.group', label: 'billing' });
    assert.match(infos(t)[0].message, /Only sessions of Background can be put in a group/);
  } finally {
    t.cleanup();
  }
});

test('a session moved into a folder of this window shows under it in Projects and can open in this window\'s panel', async () => {
  const t = window({ answers: ['Move'] });
  try {
    const { a } = projects(t);
    await ready(t);
    const view = t.view('projects');
    view.visible = true;
    view.visibility.fire({ visible: true });
    await drop(t, [t.rows[0]], { folder: { path: FOLDER } });
    const row = await waitFor(async () => (await view.options.treeDataProvider.getChildren()).find((n) => n.session && n.session.sessionId === sid(1)), 'the session under its new folder');
    assert.equal(row.session.cwd, FOLDER);
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(1))), false, 'and no longer under the old one');
    t.panelAccepts('Chat 1');
    await t.command('familiar.openInChatPanel', { session: { ...row.session, title: 'Chat 1', name: 'Chat 1' } });
    assert.deepEqual(t.run.fake.state.opened, [`vscode://anthropic.claude-code/open?session=${sid(1)}`]);
  } finally {
    t.cleanup();
  }
});

// ---------- Change Directory… ----------

test('Change Directory… offers this window\'s folders, the other folders of the sessions and Browse…, never the session\'s own folder', async () => {
  let items;
  const t = window({ quickPick: (list) => { items = list; return undefined; } });
  try {
    const { a, b } = projects(t);
    await ready(t);
    await t.command('familiar.moveToFolder', { session: { ...t.rows[0] } });
    assert.deepEqual(items.map((i) => i.folder), [FOLDER, b, undefined], 'this window first, then the others; not proj-a');
    assert.deepEqual(items.map((i) => i.label), [path.basename(FOLDER), 'proj-b', '$(folder-opened) Browse…']);
    assert.equal(items[0].detail, 'Folder of this window');
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(1))), true, 'cancelled: nothing moved');
  } finally {
    t.cleanup();
  }
});

test('Change Directory… never opens the session: not for another folder, not for a folder of this window', async () => {
  const t = window({ quickPick: (list) => list.find((i) => i.folder === t.target) });
  try {
    const { a, b } = projects(t);
    t.panelAccepts('Chat 2');
    await ready(t);
    const [first, second] = t.rows.slice(0, 2);
    t.target = b;
    await t.command('familiar.moveToFolder', { session: { ...first } });
    assert.equal(fs.existsSync(t.transcriptIn(b, sid(1))), true);
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(1))), false);
    assert.deepEqual(t.run.fake.state.opened, [], 'not a folder of this window: no panel');
    assert.deepEqual(warnings(t), [], 'an idle session needs no question');
    t.target = FOLDER;
    await t.command('familiar.moveToFolder', { session: { ...second } });
    assert.equal(fs.existsSync(t.transcriptIn(FOLDER, sid(2))), true);
    assert.deepEqual(t.run.fake.state.opened, [], 'a folder of this window: moved, still not opened');
    assert.equal(t.run.fake.state.terminals.length, 0);
  } finally {
    t.cleanup();
  }
});

test('Change Directory… > Browse… takes the folder from the folder dialog; cancelling the dialog changes nothing', async () => {
  let asked;
  const t = window({ quickPick: (list) => list.find((i) => i.browse), openDialog: (options) => { asked = options; return t.picked; } });
  try {
    const { a } = projects(t);
    await ready(t);
    t.picked = undefined;
    await t.command('familiar.moveToFolder', { session: { ...t.rows[0] } });
    assert.deepEqual([asked.canSelectFolders, asked.canSelectFiles, asked.canSelectMany], [true, false, false], 'folders only');
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(1))), true);
    const chosen = t.dir('browsed');
    t.picked = [{ fsPath: chosen }];
    await t.command('familiar.moveToFolder', { session: { ...t.rows[0] } });
    assert.equal(fs.existsSync(t.transcriptIn(chosen, sid(1))), true);
  } finally {
    t.cleanup();
  }
});

test('Change Directory… refuses a session open in a chat panel', async () => {
  const t = window();
  try {
    const { a } = projects(t);
    t.rows.push({ kind: 'interactive', sessionId: sid(4), cwd: a, name: 'In panel', pid: DEAD_PID, inPanel: true });
    t.write(a, sid(4));
    await ready(t);
    t.run.fake.state.quickPick = (list) => list[0];
    await t.command('familiar.moveToFolder', { session: t.rows.at(-1) });
    assert.match(warnings(t)[0].message, /is open in a chat panel of this window/);
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(4))), true);
  } finally {
    t.cleanup();
  }
});

test('a drop on a row of Background or Archived means the group the user sees, not the row\'s sub-folder; in Projects the row\'s own folder', async () => {
  const t = window({ answers: ['Move'] });
  try {
    const { a, b } = projects(t);
    const sub = path.join(a, 'src', 'api');
    t.write(sub, sid(5));
    t.rows.push(job(5, { cwd: sub }));
    await t.command('familiar.refresh');
    const group = await waitFor(async () => (await t.view('background').options.treeDataProvider.getChildren()).find((n) => n.label === 'proj-a' && n.children().length === 3), 'proj-a with its three rows');
    const row = group.children().find((r) => r.session.sessionId === sid(5));
    assert.match(row.description, /^src[\\/]api/, 'the row shows its sub-folder');
    assert.equal(row.groupRoot, a);
    await drop(t, [t.rows[2]], row);
    assert.equal(t.stub.cdCalls()[0].args.at(-1), `/cd ${a}`, 'the group root, not src/api');
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(3))), true);
    assert.equal(fs.existsSync(t.transcriptIn(sub, sid(3))), false);
    assert.equal(fs.existsSync(t.transcriptIn(b, sid(3))), false);
    const controller = t.controller('projects');
    assert.equal(controller.folderOf({ session: { cwd: sub } }), sub, 'a Projects row has no group root: its own folder');
  } finally {
    t.cleanup();
  }
});
