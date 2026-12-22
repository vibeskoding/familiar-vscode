'use strict';
// Lifecycle matrix, drag-and-drop and batch actions (docs/qa/lifecycle-matrix.md, rows J1 to J9): the acceptance proposed for
// question Q6, checked from the outside. Expected results come from docs/guide.md, docs/concepts.md and that proposal, not from the code.
// The implementer's own tests (drag-drop.test.js, group-actions.test.js) cover the mechanics; these cover the risky combinations.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const { setTimeout: delay } = require('node:timers/promises');
const { waitFor } = require('./harness');
const { window, dataTransfer, job, sid, FOLDER, DEAD_PID } = require('./folders-fixture');

const running = (n, cwd, over = {}) => job(n, { cwd, pid: DEAD_PID, state: 'working', ...over });
const warnings = (t) => t.messages('warning');
const infos = (t) => t.messages('info');
const background = (t) => t.view('background').options.treeDataProvider;

/** Resolves once Background lists at least one session. */
const ready = (t) => waitFor(async () => (await background(t).getChildren()).some((n) => n.children && n.children().length > 0), 'the listed rows');
const groupNode = (t, label, view = 'background') => waitFor(async () => (await t.view(view).options.treeDataProvider.getChildren()).find((n) => n.label === label), `the ${label} group`);

/** A drop of the sessions `rows` onto `target` through the controller of `view`. */
async function drop(t, rows, target, view = 'background') {
  const controller = t.controller(view);
  const transfer = dataTransfer();
  controller.handleDrag(rows.map((session) => ({ session })), transfer);
  await controller.handleDrop(target, transfer);
}

test('LC-J02 one drop of running and stopped sessions asks once, stops each idle running process once, moves them, skips a working one and reports once', async () => {
  const t = window({ answers: ['Stop and Move'] });
  try {
    const a = t.dir('proj-a');
    const b = t.dir('proj-b');
    const target = t.dir('proj-t');
    // A working session is never stopped by a drop (item F): it is skipped and counted; the idle running ones are stopped.
    const rows = [running(1, a, { state: 'done' }), running(2, a, { state: 'done' }), job(3, { cwd: b }), running(4, a)];
    for (const r of rows) t.write(r.cwd, r.sessionId);
    t.rows.push(...rows);
    await ready(t);
    await drop(t, rows, { folder: { path: target } });
    assert.equal(warnings(t).length, 1, 'one confirmation for the whole drop');
    assert.deepEqual(warnings(t)[0].items, ['Stop and Move']);
    assert.deepEqual(t.stub.jobCalls().filter((c) => c[0] === 'stop').map((c) => c.join(' ')).sort(), ['stop ab12cd01', 'stop ab12cd02'], 'each running process once, the stopped one never');
    assert.equal(t.stub.cdCalls().length, 3);
    assert.equal(infos(t).filter((m) => /Moved/.test(m.message)).length, 1, 'one summary');
    assert.match(infos(t).at(-1).message, /^Moved 3 of 4 sessions.* Skipped 1: 1 working or still running background tasks/);
  } finally {
    t.cleanup();
  }
});

test('LC-J03 a session that is being opened at this moment is skipped by a drop, not stopped twice or moved under the hand-off', async () => {
  let stopping = false;
  const onCall = async (args) => {
    if (args[0] !== 'stop') return;
    stopping = true;
    await delay(250);
  };
  const t = window({ answers: [], onCall });
  try {
    const a = t.dir('proj-a');
    t.write(FOLDER, sid(1));
    t.write(a, sid(9));
    const row = job(1, { cwd: FOLDER, pid: DEAD_PID, state: 'done' });
    t.rows.push(row, job(9, { cwd: a }));
    t.panelAccepts('Chat 1');
    await ready(t);
    const opening = t.command('familiar.openInChatPanel', { session: row });
    await waitFor(() => stopping, 'the stop of the hand-off');
    await drop(t, [row], { folder: { path: a } });
    await opening;
    assert.match(warnings(t)[0].message, /is being opened or moved already/);
    assert.deepEqual(t.stub.cdCalls(), [], 'not moved');
    assert.equal(t.stub.jobCalls().filter((c) => c[0] === 'stop').length, 1, 'stopped once, by the hand-off');
  } finally {
    t.cleanup();
  }
});

test('LC-J04 moving an archived session does not unarchive it: it stays in Archived, under its new folder', async () => {
  const t = window({ answers: ['Move'] });
  try {
    const a = t.dir('proj-a');
    const target = t.dir('proj-t');
    t.write(a, sid(1));
    t.rows.push(job(1, { cwd: a }));
    await t.run.context.globalState.update(`familiar.archived.${sid(1)}`, Date.now());
    const archived = t.view('archived').options.treeDataProvider;
    const listed = async () => (await Promise.all((await archived.getChildren()).map((n) => (n.children ? n.children() : [])))).flat();
    await waitFor(async () => (await listed()).length === 1, 'the archived row');
    await drop(t, [(await listed())[0].session], { folder: { path: target } }, 'archived');
    await waitFor(async () => (await listed()).some((i) => i.session.cwd === target), 'the session under its new folder in Archived');
    assert.equal(t.run.context.globalState.get(`familiar.archived.${sid(1)}`) > 0, true, 'the archive mark is kept');
    assert.deepEqual(await background(t).getChildren(), [], 'and it did not come back to Background');
  } finally {
    t.cleanup();
  }
});

test('LC-J05 Restricted Mode: a drop moves nothing and says why; Stop All still works, from the home folder, never the workspace folder', async () => {
  const cwds = [];
  const t = window({ trusted: false, answers: ['Stop'], onCall: async (args, opts) => { if (args[0] === 'stop') cwds.push(opts.cwd); } });
  try {
    const a = t.dir('proj-a');
    const target = t.dir('proj-t');
    const rows = [running(1, a, { state: 'done' }), running(2, a, { state: 'done' })];
    for (const r of rows) t.write(a, r.sessionId);
    t.rows.push(...rows);
    await ready(t);
    await drop(t, rows, { folder: { path: target } });
    assert.deepEqual(t.stub.cdCalls().concat(t.stub.jobCalls()), [], 'nothing runs');
    assert.ok(t.run.fake.state.messages.some((m) => /trust|Restricted/i.test(m.message)), 'the refusal explains itself');
    await t.command('familiar.group.stop', await groupNode(t, 'proj-a'));
    assert.deepEqual(cwds, [os.homedir(), os.homedir()]);
  } finally {
    t.cleanup();
  }
});

test('LC-J06 Archive All never stops or touches a running session and asks nothing; it archives the whole group at once', async () => {
  const t = window();
  try {
    const a = t.dir('proj-a');
    const rows = [running(1, a), job(2, { cwd: a }), job(3, { cwd: a })];
    for (const r of rows) t.write(a, r.sessionId);
    t.rows.push(...rows);
    await ready(t);
    await t.command('familiar.group.archive', await groupNode(t, 'proj-a'));
    assert.deepEqual(t.stub.jobCalls(), [], 'no stop, no rm');
    assert.deepEqual(warnings(t), [], 'no question');
    for (const n of [1, 2, 3]) assert.equal(t.run.context.globalState.get(`familiar.archived.${sid(n)}`) > 0, true, `session ${n}`);
    assert.match(infos(t).at(-1).message, /^Archived 3 of 3 sessions of "proj-a"/);
  } finally {
    t.cleanup();
  }
});
