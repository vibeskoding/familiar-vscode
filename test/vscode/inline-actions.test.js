'use strict';
// The commands behind the inline Stop, Kill and Delete buttons: on a running archived row, on a custom group of Background (a
// group has no folder, so no path), and Delete All with running background jobs (stopped first, asked once).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { window, dataTransfer, job, sid, FOLDER, DEAD_PID } = require('./folders-fixture');

const MINUTE_MS = 60000;
const warnings = (t) => t.messages('warning');
const infos = (t) => t.messages('info');
const errors = (t) => t.messages('error');
const roots = (t, view) => t.view(view).options.treeDataProvider.getChildren();
const nodeLabelled = (t, view, label) => waitFor(async () => (await roots(t, view)).find((n) => n.label === label), `the ${label} node of ${view}`);
const archivedMark = (n) => [`familiar.archived.${sid(n)}`, Date.now() + MINUTE_MS];

/** `host.killProcess` replaced by a recorder (the tests never kill a process). */
function stubKill() {
  const { host } = require('../../src/core');
  const original = host.killProcess;
  const pids = [];
  host.killProcess = async (pid) => { pids.push(pid); };
  return { pids, restore: () => { host.killProcess = original; } };
}

/** Session `n` of folder `cwd`: a transcript on disk and a listed job (running unless `over` says otherwise). */
function listed(t, n, cwd, over = {}) {
  t.write(cwd, sid(n));
  const row = job(n, { cwd, pid: DEAD_PID, state: 'blocked', ...over });
  t.rows.push(row);
  return row;
}

/** A window with custom groups: `billing` holds jobs 1 and 2 (running), Ungrouped jobs 3 (running) and 4 (stopped). */
function customWindow(options = {}) {
  const t = window({
    settings: { 'familiar.background.groupBy': 'custom' },
    globalState: { 'familiar.groups': ['billing', 'empty'], [`familiar.assign.${sid(1)}`]: 'billing', [`familiar.assign.${sid(2)}`]: 'billing', ...options.globalState },
    answers: options.answers,
    quickPick: options.quickPick,
  });
  const a = t.dir('proj-a');
  listed(t, 1, a);
  listed(t, 2, a);
  listed(t, 3, a);
  listed(t, 4, a, { pid: undefined, state: 'done' });
  return { t, a };
}

// ---------- custom groups ----------

test('a custom group node carries the batch actions\' group: its label, its background jobs, no path; running groups end in ".running"', async () => {
  const { t } = customWindow();
  try {
    const billing = await nodeLabelled(t, 'background', 'billing');
    assert.equal(billing.contextValue, 'background.group.running');
    assert.deepEqual({ ...billing.folder, sessions: billing.folder.sessions.map((s) => s.sessionId).sort() },
      { section: 'background', path: undefined, key: undefined, label: 'billing', unknown: false, sessions: [sid(1), sid(2)] });
    const ungrouped = await nodeLabelled(t, 'background', 'Ungrouped');
    assert.equal(ungrouped.contextValue, 'background.ungrouped.running');
    assert.equal(ungrouped.folder.sessions.length, 2);
    const empty = await nodeLabelled(t, 'background', 'empty');
    assert.equal(empty.contextValue, 'background.group', 'nothing runs in it');
    assert.deepEqual(empty.folder.sessions, []);
  } finally {
    t.cleanup();
  }
});

test('Stop All on a custom group asks once and stops that group\'s running jobs only', async () => {
  const { t } = customWindow({ answers: ['Stop'] });
  try {
    const billing = await nodeLabelled(t, 'background', 'billing');
    await t.command('familiar.group.stop', billing);
    assert.equal(warnings(t).length, 1);
    assert.ok(warnings(t)[0].message.startsWith('Stop 2 session(s) of "billing"?'));
    assert.deepEqual(t.stub.jobCalls().map((c) => c.join(' ')).sort(), ['stop ab12cd01', 'stop ab12cd02'], 'Ungrouped\'s job 3 is not touched');
    assert.equal(infos(t).at(-1).message, 'Stopped 2 of 2 sessions of "billing".');
  } finally {
    t.cleanup();
  }
});

test('Kill All on a custom group asks once and kills that group\'s running jobs only', async () => {
  const kill = stubKill();
  const { t } = customWindow({ answers: ['Kill'] });
  try {
    const ungrouped = await nodeLabelled(t, 'background', 'Ungrouped');
    await t.command('familiar.group.kill', ungrouped);
    assert.ok(warnings(t)[0].message.startsWith('Kill 1 session(s) of "Ungrouped"?'));
    assert.deepEqual(kill.pids, [DEAD_PID], 'job 3 only: job 4 has no process');
    assert.match(infos(t).at(-1).message, /^Killed 1 of 2 sessions of "Ungrouped"; skipped 1 \(not running\)/);
  } finally {
    kill.restore();
    t.cleanup();
  }
});

test('Delete All on a custom group stops its running jobs first and deletes every conversation of it, and only of it', async () => {
  const { t, a } = customWindow({ answers: ['Stop and Delete'] });
  try {
    const ungrouped = await nodeLabelled(t, 'background', 'Ungrouped');
    await t.command('familiar.group.delete', ungrouped);
    const [ask] = warnings(t);
    assert.ok(ask.message.startsWith('Delete 2 session(s) of "Ungrouped" permanently?'));
    assert.match(ask.detail, /1 of them run in Background and are stopped first/);
    assert.match(ask.detail, /Only the conversations are deleted: no folder or project file is touched\./, 'a group has no folder to name');
    assert.deepEqual(t.stub.jobCalls().filter((c) => c[0] === 'stop'), [['stop', 'ab12cd03']]);
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(3))), false);
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(4))), false);
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(1))), true, 'billing is untouched');
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(2))), true);
    assert.equal(infos(t).at(-1).message, 'Deleted 2 of 2 sessions of "Ungrouped" (1 stopped first); skipped 0. Restore Deleted Session brings them back.');
  } finally {
    t.cleanup();
  }
});

test('an empty custom group says there is nothing to do, for Stop All, Kill All and Delete All', async () => {
  const { t } = customWindow({ answers: ['Stop', 'Kill', 'Stop and Delete', 'Delete Permanently'] });
  try {
    const empty = await nodeLabelled(t, 'background', 'empty');
    for (const id of ['stop', 'kill', 'delete']) await t.command(`familiar.group.${id}`, empty);
    assert.deepEqual(infos(t).map((m) => m.message), Array(3).fill('Nothing to do in "empty": it has no background session this action applies to.'));
    assert.deepEqual(warnings(t), []);
    assert.deepEqual(t.stub.jobCalls(), []);
  } finally {
    t.cleanup();
  }
});

test('Move All commands given a group without a path do not fail: the folder pick lists every folder, the question counts the sessions', async () => {
  const offered = [];
  const { t } = customWindow({ quickPick: (items) => { offered.push(items.map((i) => i.label)); return undefined; } });
  try {
    const billing = await nodeLabelled(t, 'background', 'billing');
    await t.command('familiar.group.moveToFolder', billing);
    assert.equal(offered.length, 1);
    assert.ok(offered[0].some((l) => /proj-a/.test(l)), `the group's own folder is not left out: ${offered[0]}`);
    await t.command('familiar.group.moveHere', billing);
    assert.ok(warnings(t)[0].message.startsWith('Move 2 sessions to this project?'), warnings(t)[0] && warnings(t)[0].message);
    assert.deepEqual(t.stub.cdCalls(), []);
    assert.deepEqual(errors(t), []);
  } finally {
    t.cleanup();
  }
});

test('a drop on a custom group that runs assigns the group, and a drop on Ungrouped that runs takes the session out', async () => {
  const { t } = customWindow();
  try {
    const billing = await nodeLabelled(t, 'background', 'billing');
    const ungrouped = await nodeLabelled(t, 'background', 'Ungrouped');
    assert.match(billing.contextValue, /\.running$/);
    const drop = async (rows, target) => {
      const controller = t.controller('background');
      const transfer = dataTransfer();
      controller.handleDrag(rows.map((session) => ({ session })), transfer);
      await controller.handleDrop(target, transfer);
    };
    await drop([t.rows[2]], billing);
    assert.equal(t.run.context.globalState.get(`familiar.assign.${sid(3)}`), 'billing');
    await drop([t.rows[0]], ungrouped);
    assert.equal(t.run.context.globalState.get(`familiar.assign.${sid(1)}`), undefined);
    assert.deepEqual(errors(t), []);
    assert.equal(infos(t).length, 0, 'no "drop on a folder" hint: the group was recognised');
  } finally {
    t.cleanup();
  }
});

test('Rename Group and Delete Group still act on a group that runs', async () => {
  const { t } = customWindow({ answers: ['Delete Group'] });
  try {
    const billing = await nodeLabelled(t, 'background', 'billing');
    t.run.fake.state.input = 'invoices';
    await t.command('familiar.renameGroup', billing);
    assert.deepEqual(t.run.context.globalState.get('familiar.groups'), ['invoices', 'empty']);
    assert.equal(t.run.context.globalState.get(`familiar.assign.${sid(1)}`), 'invoices');
    const renamed = await nodeLabelled(t, 'background', 'invoices');
    await t.command('familiar.deleteGroup', renamed);
    assert.deepEqual(t.run.context.globalState.get('familiar.groups'), ['empty']);
    assert.equal(t.run.context.globalState.get(`familiar.assign.${sid(1)}`), undefined);
  } finally {
    t.cleanup();
  }
});

// ---------- archived rows that run ----------

/** A window with archived jobs: 1 running, 2 stopped, both in proj-a (a folder of another project). */
function archivedWindow(options = {}) {
  const t = window({ globalState: Object.fromEntries([archivedMark(1), archivedMark(2)]), answers: options.answers });
  const a = t.dir('proj-a');
  listed(t, 1, a);
  listed(t, 2, a, { pid: undefined, state: 'done' });
  return { t, a };
}

const archivedRows = async (t) => {
  const group = await nodeLabelled(t, 'archived', 'proj-a');
  return group.children();
};

test('a running archived row is "archived.running"; Stop, Kill and Delete work on it', async () => {
  const kill = stubKill();
  const { t, a } = archivedWindow({ answers: ['Stop and Delete'] });
  try {
    const rows = await archivedRows(t);
    assert.deepEqual(rows.map((r) => [r.session.name, r.contextValue]).sort(), [['Chat 1', 'archived.running'], ['Chat 2', 'archived']]);
    const [running] = rows.filter((r) => r.session.name === 'Chat 1');
    await t.command('familiar.stop', running);
    assert.deepEqual(t.stub.jobCalls(), [['stop', 'ab12cd01']], 'Stop acts at once, no question');
    await t.command('familiar.kill', running);
    assert.deepEqual(kill.pids, [DEAD_PID], 'Kill acts at once, no question');
    assert.deepEqual(warnings(t), []);
    await t.command('familiar.deletePermanently', running);
    assert.match(warnings(t)[0].message, /^Stop and delete "Chat 1" permanently\?/);
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(1))), false, 'deleted');
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(2))), true);
  } finally {
    kill.restore();
    t.cleanup();
  }
});

test('Delete on a stopped archived row asks the plain question and deletes', async () => {
  const { t, a } = archivedWindow({ answers: ['Delete Permanently'] });
  try {
    const stopped = (await archivedRows(t)).find((r) => r.session.name === 'Chat 2');
    await t.command('familiar.deletePermanently', stopped);
    assert.match(warnings(t)[0].message, /^Delete "Chat 2" permanently\?/);
    assert.deepEqual(t.stub.jobCalls().filter((c) => c[0] === 'stop'), [], 'nothing to stop');
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(2))), false);
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(1))), true);
  } finally {
    t.cleanup();
  }
});

test('Stop All on a running Archived folder group stops its running jobs', async () => {
  const { t } = archivedWindow({ answers: ['Stop'] });
  try {
    const group = await nodeLabelled(t, 'archived', 'proj-a');
    assert.equal(group.contextValue, 'folderGroup.archived.elsewhere.running');
    await t.command('familiar.group.stop', group);
    assert.deepEqual(t.stub.jobCalls(), [['stop', 'ab12cd01']]);
  } finally {
    t.cleanup();
  }
});

// ---------- Delete on a running job, in a real window ----------

test('Delete on a running Background row: with the answer it stops the job and deletes the session; without it nothing is stopped', async () => {
  for (const [answers, deleted] of [[['Stop and Delete'], true], [[], false]]) {
    const t = window({ answers });
    try {
      const a = t.dir('proj-a');
      const row = listed(t, 1, a);
      await nodeLabelled(t, 'background', 'proj-a');
      await t.command('familiar.deletePermanently', { session: row });
      assert.equal(warnings(t).length, 1, 'one question');
      assert.deepEqual(t.stub.jobCalls().filter((c) => c[0] === 'stop'), deleted ? [['stop', 'ab12cd01']] : []);
      assert.equal(fs.existsSync(t.transcriptIn(a, sid(1))), !deleted);
    } finally {
      t.cleanup();
    }
  }
});

// ---------- Delete All with running jobs ----------

test('Delete All names the busy jobs first and says how many are busy', async () => {
  const t = window({ answers: [] });
  try {
    const a = t.dir('proj-a');
    const sessions = [listed(t, 1, a, { state: 'blocked' }), listed(t, 2, a, { state: 'working' }), listed(t, 3, a, { pid: undefined, state: 'done' })];
    await t.command('familiar.group.delete', { folder: { section: 'background', label: 'proj-a', path: a, sessions } });
    const [ask] = warnings(t);
    assert.match(ask.detail, /2 of them run in Background and are stopped first/);
    assert.match(ask.detail, /1 of them is still busy: stopping ends that work and it is not restored\./);
    assert.match(ask.detail, /· Chat 2 \(stopped first; still busy: it is working right now\)\n· Chat 1 \(stopped first\)\n· Chat 3$/m, 'the busy one is listed first');
    assert.deepEqual(ask.items, ['Stop and Delete']);
    assert.deepEqual(t.stub.jobCalls(), [], 'no answer, nothing stopped');
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(2))), true);
  } finally {
    t.cleanup();
  }
});

test('Delete All with nothing running keeps the plain question and button', async () => {
  const t = window({ answers: ['Delete Permanently'] });
  try {
    const a = t.dir('proj-a');
    const sessions = [listed(t, 1, a, { pid: undefined, state: 'done' }), listed(t, 2, a, { pid: undefined, state: 'done' })];
    await t.command('familiar.group.delete', { folder: { section: 'background', label: 'proj-a', path: a, sessions } });
    assert.deepEqual(warnings(t)[0].items, ['Delete Permanently']);
    assert.doesNotMatch(warnings(t)[0].detail, /stopped first/);
    assert.match(infos(t).at(-1).message, /^Deleted 2 of 2 sessions of "proj-a"; skipped 0\./);
  } finally {
    t.cleanup();
  }
});

test('Delete All skips and counts sessions open in a chat panel, a terminal or another window, and deletes the rest', async () => {
  const t = window({ answers: ['Stop and Delete'] });
  try {
    const a = t.dir('proj-a');
    const saved = { sessionId: sid(1), cwd: a, title: 'Saved' };
    t.write(a, sid(1));
    const running = listed(t, 2, a);
    const inPanel = listed(t, 3, a, { kind: 'interactive', inPanel: true });
    const terminal = listed(t, 4, a, { kind: 'interactive' });
    const otherWindow = listed(t, 5, a, { kind: 'interactive', inOtherWindow: true });
    // A job and a chat panel on one conversation: the panel makes it a session Familiar must not stop.
    const both = listed(t, 6, a);
    t.rows.push({ kind: 'interactive', sessionId: sid(6), cwd: a, name: 'Chat 6', pid: DEAD_PID, inPanel: true });
    await t.command('familiar.group.delete', { folder: { section: 'projects', label: 'proj-a', path: a, sessions: [saved, running, inPanel, terminal, otherWindow, both] } });
    assert.ok(warnings(t)[0].message.startsWith('Delete 2 session(s) of "proj-a" permanently?'), warnings(t)[0].message);
    assert.deepEqual(t.stub.jobCalls().filter((c) => c[0] === 'stop'), [['stop', 'ab12cd02']]);
    for (const n of [1, 2]) assert.equal(fs.existsSync(t.transcriptIn(a, sid(n))), false, `session ${n} deleted`);
    for (const n of [3, 4, 5, 6]) assert.equal(fs.existsSync(t.transcriptIn(a, sid(n))), true, `session ${n} kept`);
    assert.equal(infos(t).at(-1).message, 'Deleted 2 of 6 sessions of "proj-a" (1 stopped first); skipped 4 (4 running in a chat panel, a terminal or another window). Restore Deleted Session brings them back.');
  } finally {
    t.cleanup();
  }
});

test('Delete All: a job that does not stop fails alone, the others are deleted, and the failure is reported', async () => {
  const t = window({
    answers: ['Stop and Delete'],
    onCall: (args) => { if (args[0] === 'stop' && args[1] === 'ab12cd02') throw Object.assign(new Error('claude stop failed'), { code: 1 }); },
  });
  try {
    const a = t.dir('proj-a');
    const sessions = [listed(t, 1, a), listed(t, 2, a), listed(t, 3, a, { pid: undefined, state: 'done' })];
    await t.command('familiar.group.delete', { folder: { section: 'background', label: 'proj-a', path: a, sessions } });
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(2))), true, 'the one that did not stop is kept');
    for (const n of [1, 3]) assert.equal(fs.existsSync(t.transcriptIn(a, sid(n))), false, `session ${n} deleted`);
    const message = warnings(t).at(-1).message;
    assert.match(message, /^Deleted 2 of 3 sessions of "proj-a" \(1 stopped first\); skipped 0; 1 failed: could not stop "Chat 2": .*claude stop failed/);
  } finally {
    t.cleanup();
  }
});

test('Delete All: files the user was not shown, written while a job stops, keep that session; the others are deleted', async () => {
  let configDir;
  const t = window({
    answers: ['Stop and Delete'],
    onCall: (args) => {
      if (args[0] !== 'stop' || args[1] !== 'ab12cd02') return;
      fs.mkdirSync(path.join(configDir, 'file-history', sid(2)), { recursive: true });
      fs.writeFileSync(path.join(configDir, 'file-history', sid(2), 'a.txt'), 'x');
    },
  });
  configDir = t.run.configDir;
  try {
    const a = t.dir('proj-a');
    const sessions = [listed(t, 1, a), listed(t, 2, a)];
    await t.command('familiar.group.delete', { folder: { section: 'background', label: 'proj-a', path: a, sessions } });
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(2))), true, 'kept');
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(1))), false);
    assert.match(warnings(t).at(-1).message, new RegExp(`1 failed: "Chat 2" is stopped but was not deleted: its files changed while it was stopping \\(new: file-history/${sid(2)}\\)`));
  } finally {
    t.cleanup();
  }
});

test('Delete All from a Projects folder: every conversation below the folder is deleted, the folder stays', async () => {
  const t = window({ answers: ['Stop and Delete'] });
  try {
    const project = t.dir('project-to-keep');
    fs.writeFileSync(path.join(project, 'keep.txt'), 'mine');
    const deeper = path.join(project, 'deeper');
    const sessions = [listed(t, 1, project), listed(t, 2, deeper)];
    await t.command('familiar.group.delete', { folder: { section: 'projects', label: 'project-to-keep', path: project, sessions } });
    assert.ok(warnings(t)[0].detail.includes(`the folder ${project} and its files stay`));
    for (const [cwd, n] of [[project, 1], [deeper, 2]]) assert.equal(fs.existsSync(t.transcriptIn(cwd, sid(n))), false);
    assert.equal(fs.readFileSync(path.join(project, 'keep.txt'), 'utf8'), 'mine');
  } finally {
    t.cleanup();
  }
});
