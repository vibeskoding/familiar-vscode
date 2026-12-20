'use strict';
// The batch actions of a folder group (Stop All, Kill All, Archive All, Unarchive All, Remove All, Delete All, Move All).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setTimeout: delay } = require('node:timers/promises');
const { waitFor } = require('./harness');
const { window, job, sid, FOLDER, DEAD_PID } = require('./folders-fixture');
const { MANIFEST } = require('./fake-vscode');

const infos = (t) => t.messages('info');
const warnings = (t) => t.messages('warning');

/** The group node labelled `label` of the Background (or Archived) view once the rows are loaded. */
async function groupNode(t, label, view = 'background') {
  return waitFor(async () => (await t.view(view).options.treeDataProvider.getChildren()).find((n) => n.label === label), `the ${label} group in ${view}`);
}

/** proj-a with two running sessions (1, 2) and one that is not running (3, with a transcript). */
function projectA(t, extra = {}) {
  const a = t.dir('proj-a');
  t.write(a, sid(3));
  t.rows.push(job(1, { cwd: a, pid: DEAD_PID, state: 'blocked' }), job(2, { cwd: a, pid: DEAD_PID, state: 'blocked' }), job(3, { cwd: a, ...extra }));
  return a;
}

test('Stop All Sessions stops only the running sessions after one question, skips the others with a count, refreshes once', async () => {
  const t = window({ answers: ['Stop'] });
  try {
    projectA(t);
    const node = await groupNode(t, 'proj-a');
    const before = t.stub.listings();
    await t.command('familiar.group.stop', node);
    const ask = warnings(t)[0];
    assert.equal(warnings(t).length, 1);
    assert.ok(ask.message.startsWith('Stop 2 session(s) of "proj-a"?'));
    assert.equal(ask.modal, false, 'a notification, not a modal dialog');
    assert.deepEqual(ask.items, ['Stop']);
    assert.match(ask.detail, /· Chat 1\n· Chat 2/);
    assert.deepEqual(t.stub.jobCalls().map((c) => c.join(' ')).sort(), ['stop ab12cd01', 'stop ab12cd02']);
    assert.equal(infos(t).at(-1).message, 'Stopped 2 of 3 sessions of "proj-a"; skipped 1 (not running).');
    await delay(200);
    assert.ok(t.stub.listings() - before <= 2, `one refresh, not one per session (${t.stub.listings() - before})`);
  } finally {
    t.cleanup();
  }
});

test('declining the question of a destructive batch action does nothing', async () => {
  const t = window({ answers: [] });
  try {
    projectA(t);
    const node = await groupNode(t, 'proj-a');
    for (const id of ['familiar.group.stop', 'familiar.group.kill', 'familiar.group.remove', 'familiar.group.delete']) await t.command(id, node);
    assert.equal(warnings(t).length, 4, 'one question each');
    assert.deepEqual(t.stub.jobCalls(), []);
    assert.equal(infos(t).length, 0);
  } finally {
    t.cleanup();
  }
});

test('Kill All Sessions kills each running process once, checked against its start key, after one question', async () => {
  const t = window({ answers: ['Kill'] });
  const { host } = require('../../src/core');
  const killed = [];
  const original = host.killProcess;
  host.killProcess = async (pid, startKey) => { killed.push([pid, startKey]); };
  try {
    projectA(t);
    const node = await groupNode(t, 'proj-a');
    await t.command('familiar.group.kill', node);
    assert.ok(warnings(t)[0].message.startsWith('Kill 2 session(s) of "proj-a"?'));
    assert.deepEqual(killed.map(([pid]) => pid), [DEAD_PID, DEAD_PID]);
    assert.equal(infos(t).at(-1).message, 'Killed 2 of 3 sessions of "proj-a"; skipped 1 (not running).');
  } finally {
    host.killProcess = original;
    t.cleanup();
  }
});

test('Archive All archives the sessions of the group without a question; Unarchive All brings them back from Archived', async () => {
  const t = window();
  try {
    projectA(t);
    const node = await groupNode(t, 'proj-a');
    await t.command('familiar.group.archive', node);
    assert.equal(warnings(t).length, 0);
    assert.equal(infos(t).at(-1).message, 'Archived 3 of 3 sessions of "proj-a".');
    for (const n of [1, 2, 3]) assert.ok(t.run.context.globalState.get(`familiar.archived.${sid(n)}`) > 0);
    const archived = await groupNode(t, 'proj-a', 'archived');
    assert.equal(archived.contextValue.startsWith('folderGroup.archived'), true);
    await t.command('familiar.group.unarchive', archived);
    assert.equal(infos(t).at(-1).message, 'Unarchived 3 of 3 sessions of "proj-a".');
    for (const n of [1, 2, 3]) {
      assert.equal(t.run.context.globalState.get(`familiar.archived.${sid(n)}`), undefined);
      assert.ok(t.run.context.globalState.get(`familiar.unarchivedAt.${sid(n)}`) > 0);
    }
    await t.command('familiar.group.unarchive', await groupNode(t, 'proj-a'));
    assert.match(infos(t).at(-1).message, /^Nothing to unarchive in "proj-a": 3 session\(s\) skipped \(not archived\)\.$/);
  } finally {
    t.cleanup();
  }
});

test('Remove All from Background runs claude rm for each session after one question; from Archived the same', async () => {
  const t = window({ answers: ['Remove'] });
  try {
    projectA(t);
    await t.command('familiar.group.remove', await groupNode(t, 'proj-a'));
    assert.ok(warnings(t)[0].message.startsWith('Remove 3 session(s) of "proj-a"?'));
    assert.deepEqual(t.stub.jobCalls().map((c) => c[1]).sort(), ['ab12cd01', 'ab12cd02', 'ab12cd03']);
    assert.equal(infos(t).at(-1).message, 'Removed 3 of 3 sessions of "proj-a".');
  } finally {
    t.cleanup();
  }
  const archived = window({ answers: ['Remove'] });
  try {
    projectA(archived);
    for (const n of [1, 2, 3]) await archived.run.context.globalState.update(`familiar.archived.${sid(n)}`, Date.now());
    await archived.command('familiar.group.removeArchived', await groupNode(archived, 'proj-a', 'archived'));
    assert.equal(archived.stub.jobCalls().length, 3);
  } finally {
    archived.cleanup();
  }
});

test('Delete All Sessions stops the running jobs first, asks once naming how many, and moves every conversation to the trash', async () => {
  const t = window({ answers: ['Stop and Delete'] });
  try {
    const a = projectA(t);
    t.write(a, sid(4));
    t.rows.push(job(4, { cwd: a }));
    const node = await groupNode(t, 'proj-a');
    await t.command('familiar.group.delete', node);
    assert.equal(warnings(t).length, 1);
    const [ask] = warnings(t);
    assert.ok(ask.message.startsWith('Delete 4 session(s) of "proj-a" permanently?'));
    assert.deepEqual(ask.items, ['Stop and Delete']);
    assert.match(ask.detail, /2 of them run in Background and are stopped first/);
    assert.match(ask.detail, /· Chat 1 \(stopped first\)\n· Chat 2 \(stopped first\)\n· Chat 3\n· Chat 4/);
    assert.match(ask.detail, /file\(s\) move to .*trash/);
    assert.deepEqual(t.stub.jobCalls().filter((c) => c[0] === 'stop').map((c) => c.join(' ')).sort(), ['stop ab12cd01', 'stop ab12cd02'], 'only the running ones are stopped');
    for (const n of [1, 2, 3, 4]) assert.equal(fs.existsSync(t.transcriptIn(a, sid(n))), false, `session ${n} deleted`);
    assert.equal(fs.readdirSync(path.join(t.run.configDir, 'trash')).length, 4, 'all in Familiar\'s trash, restorable');
    assert.equal(infos(t).at(-1).message, 'Deleted 4 of 4 sessions of "proj-a" (2 stopped first); skipped 0. Restore Deleted Session brings them back.');
  } finally {
    t.cleanup();
  }
});

test('Move All to This Project moves every session of another folder with /cd after one question', async () => {
  const t = window({ answers: ['Stop and Move'] });
  try {
    const a = projectA(t);
    const node = await groupNode(t, 'proj-a');
    t.write(a, sid(1));
    t.write(a, sid(2));
    await t.command('familiar.group.moveHere', node);
    assert.ok(warnings(t)[0].message.startsWith('Move 3 sessions to this project?'));
    assert.deepEqual(t.stub.cdCalls().map((c) => c.args.at(-1)), Array(3).fill(`/cd ${FOLDER}`));
    for (const n of [1, 2, 3]) assert.equal(fs.existsSync(t.transcriptIn(FOLDER, sid(n))), true);
    assert.equal(infos(t).at(-1).message, `Moved 3 of 3 sessions to "${path.basename(FOLDER)}".`);
  } finally {
    t.cleanup();
  }
});

test('nothing eligible: a message, no question; commands given something that is not a group do nothing', async () => {
  const t = window();
  try {
    const a = t.dir('proj-a');
    t.write(a, sid(3));
    t.rows.push(job(3, { cwd: a }));
    const node = await groupNode(t, 'proj-a');
    await t.command('familiar.group.stop', node);
    assert.equal(infos(t).at(-1).message, 'Nothing to stop in "proj-a": 1 session(s) skipped (not running).');
    assert.equal(warnings(t).length, 0);
    for (const id of ['familiar.group.stop', 'familiar.group.delete', 'familiar.group.moveHere']) await t.command(id, { label: 'x' });
    assert.equal(infos(t).length, 1, 'something that is not a group does nothing');
    // No argument: the batch acts on this project's sessions in Background; none here, so it says so.
    await t.command('familiar.group.stop', undefined);
    assert.equal(infos(t).length, 2);
    assert.equal(infos(t).at(-1).message, 'No session of this project is in Background.');
    await t.command('familiar.group.unarchive');
    assert.equal(infos(t).at(-1).message, 'No session of this project is in Archived.');
    await t.command('familiar.group.moveHere');
    assert.equal(infos(t).length, 3, 'Move All to This Project without a group does nothing');
    assert.equal(warnings(t).length, 0);
    assert.deepEqual(t.stub.jobCalls(), []);
  } finally {
    t.cleanup();
  }
});

test('This Project\'s Sessions: a group command without an argument acts on this window\'s folder, which has no folder node', async () => {
  const t = window({ answers: ['Stop'] });
  try {
    t.rows.push(job(1, { cwd: FOLDER, pid: DEAD_PID, state: 'blocked' }), job(2, { cwd: FOLDER, pid: DEAD_PID, state: 'blocked' }));
    const top = await waitFor(async () => {
      const nodes = await t.view('background').options.treeDataProvider.getChildren();
      return nodes.some((n) => n.session) ? nodes : undefined;
    }, 'the rows of this project at the top of Background');
    assert.ok(top.every((n) => n.groupRoot === FOLDER), 'session rows, no folder node for this window\'s folder');
    await t.command('familiar.group.stop');
    const ask = warnings(t)[0];
    assert.ok(ask.message.startsWith(`Stop 2 session(s) of "${path.basename(FOLDER)}"?`), ask.message);
    assert.deepEqual(t.stub.jobCalls().map((c) => c.join(' ')).sort(), ['stop ab12cd01', 'stop ab12cd02']);
  } finally {
    t.cleanup();
  }
});

test('a batch runs at most four calls at a time', async () => {
  let running = 0;
  let peak = 0;
  const onCall = async (args) => {
    if (args[0] !== 'stop') return;
    running += 1;
    peak = Math.max(peak, running);
    await delay(40);
    running -= 1;
  };
  const t = window({ answers: ['Stop'], onCall });
  try {
    const a = t.dir('proj-a');
    for (let n = 1; n <= 12; n += 1) t.rows.push(job(n, { cwd: a, pid: DEAD_PID, state: 'blocked' }));
    await t.command('familiar.group.stop', await groupNode(t, 'proj-a'));
    assert.ok(peak > 1 && peak <= 4, `peak ${peak}`);
    assert.equal(t.stub.jobCalls().length, 12);
    assert.equal(infos(t).at(-1).message, 'Stopped 12 of 12 sessions of "proj-a".');
  } finally {
    t.cleanup();
  }
});

test('a failure in one call is counted and reported, the others still run', async () => {
  const onCall = async (args) => { if (args[0] === 'stop' && args[1] === 'ab12cd02') throw new Error('claude stop failed'); };
  const t = window({ answers: ['Stop'], onCall });
  try {
    projectA(t);
    await t.command('familiar.group.stop', await groupNode(t, 'proj-a'));
    assert.equal(warnings(t).at(-1).message, 'Stopped 1 of 3 sessions of "proj-a"; skipped 1 (not running); 1 failed: claude stop failed.');
  } finally {
    t.cleanup();
  }
});

test('a group whose label could form a Markdown link cannot in a question or a message', async () => {
  const t = window({ answers: ['Stop'] });
  try {
    // `:` is not a legal character in a Windows folder name: `%3A` keeps the link shape without it.
    const a = t.dir('[x](command%3Aevil)');
    t.rows.push(job(1, { cwd: a, pid: DEAD_PID, state: 'blocked', name: '[open](command:evil)' }));
    await t.command('familiar.group.stop', await groupNode(t, '[x](command%3Aevil)'));
    const shown = [warnings(t)[0].message, warnings(t)[0].detail, infos(t).at(-1).message].join('\n');
    assert.doesNotMatch(shown, /\]\(/);
  } finally {
    t.cleanup();
  }
});

test('the batch menu entries have their own titles and match only groups that can use them', () => {
  const { contributes } = MANIFEST;
  const title = Object.fromEntries(contributes.commands.map((c) => [c.command, c.title]));
  assert.deepEqual(['stop', 'kill', 'archive', 'unarchive', 'remove', 'removeArchived', 'delete', 'moveHere', 'moveToFolder'].map((k) => title[`familiar.group.${k}`]), [
    'Stop All Sessions', 'Kill All Sessions…', 'Archive All Sessions', 'Unarchive All Sessions', 'Remove All from Background', 'Remove All from Archived',
    'Delete All Sessions…', 'Move All to This Project', 'Move All to Folder…',
  ]);
  assert.equal(title['familiar.moveHere'], 'Move to This Project');
  const menu = contributes.menus['view/item/context'];
  const shown = (command, value) => menu.filter((e) => e.command === command).some((e) => new RegExp(e.when.match(/viewItem =~ \/(.*)\/(?: \|\||$)/)[1]).test(value));
  assert.equal(shown('familiar.group.stop', 'folderGroup.background.elsewhere.running'), true);
  assert.equal(shown('familiar.group.stop', 'folderGroup.background.elsewhere'), false, 'nothing runs: no Stop All');
  assert.equal(shown('familiar.group.kill', 'folderGroup.background.unknown.running'), true);
  assert.equal(shown('familiar.group.kill', 'folderGroup.archived.running'), true, 'a running archived folder group has Kill All too');
  assert.equal(shown('familiar.group.kill', 'folderGroup.archived'), false);
  assert.equal(shown('familiar.group.unarchive', 'folderGroup.archived.elsewhere'), true);
  assert.equal(shown('familiar.group.archive', 'folderGroup.archived'), false);
  assert.equal(shown('familiar.group.moveHere', 'folderGroup.background'), false, 'this window\'s own folder');
  assert.equal(shown('familiar.group.moveHere', 'folderGroup.background.elsewhere.aliased.running'), true);
  // A Projects folder: the batch actions for its sessions (and those below it); never Unarchive or Move All Here.
  for (const value of ['projects.folder', 'projects.folder.aliased', 'projects.folder.running', 'projects.folder.aliased.running']) {
    for (const command of ['delete', 'remove', 'archive', 'moveToFolder']) assert.equal(shown(`familiar.group.${command}`, value), true, `${command} on ${value}`);
    for (const command of ['unarchive', 'removeArchived', 'moveHere']) assert.equal(shown(`familiar.group.${command}`, value), false, `${command} on ${value}`);
    assert.equal(shown('familiar.renameAlias', value), true, `renameAlias on ${value}`);
  }
  assert.equal(shown('familiar.group.stop', 'projects.folder.aliased.running'), true);
  assert.equal(shown('familiar.group.kill', 'projects.folder.running'), true);
  assert.equal(shown('familiar.group.stop', 'projects.folder.aliased'), false, 'nothing runs: no Stop All');
  assert.equal(shown('familiar.group.moveToFolder', 'folderGroup.archived.elsewhere.aliased'), true);
  assert.equal(shown('familiar.group.moveToFolder', 'folderGroup.background.unknown.running'), false, 'sessions without a folder cannot move');
  assert.equal(shown('familiar.group.delete', 'projects.openGroup'), false);
  for (const group of ['stop', 'kill', 'archive', 'unarchive', 'remove', 'removeArchived', 'delete', 'moveHere', 'moveToFolder']) {
    assert.ok(contributes.menus.commandPalette.some((e) => e.command === `familiar.group.${group}` && e.when === 'false'), `${group} is hidden from the palette`);
  }
  for (const single of ['familiar.stop', 'familiar.kill', 'familiar.remove', 'familiar.deletePermanently', 'familiar.archive']) {
    assert.ok(menu.filter((e) => e.command === single).every((e) => !/folderGroup/.test(e.when)), `${single} never shows on a folder row`);
  }
});
