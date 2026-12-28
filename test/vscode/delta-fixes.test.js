'use strict';
// Delta review of e5b8343: a job working or waiting without a process id is not a dead one (hand-off, rename, Kill All), every
// row of a session counts before a stop, and a cleared archive mark is deleted.
const test = require('node:test');
const assert = require('node:assert/strict');
const { waitFor } = require('./harness');
const { handoffs } = require('./handoff-fixture');
const { window, job, sid } = require('./folders-fixture');

const STOP_AND_OPEN = 'Stop and open in panel';

/** A Handoff over the fixture whose stops, removals and terminals are recorded. */
function makeHandoff(t) {
  const calls = { stop: [], rm: [], terminals: [] };
  const handoff = t.make({ deps: {
    stopJob: async (r) => { calls.stop.push(r.id); return true; },
    runJob: async (verb, id) => { calls[verb].push(id); },
    terminals: { open: (...args) => calls.terminals.push(args) },
    verifyTimeoutMs: 60,
  } });
  return { handoff, calls };
}

const background = (t, over = {}) => ({ kind: 'background', id: 'ab12cd34', sessionId: t.session.sessionId, cwd: t.session.cwd, name: 'Chat', ...over });

test('D1: a click on a job that is working but has no process id does not stop it: the guard asks, declining keeps it running in a terminal', async () => {
  const t = handoffs();
  try {
    const row = background(t, { state: 'working' });
    t.rows.push(row);
    const { handoff, calls } = makeHandoff(t);
    await handoff.handToPanel(row);
    const ask = t.fake.state.messages.find((m) => m.level === 'warning');
    assert.deepEqual(ask.items, [STOP_AND_OPEN]);
    assert.deepEqual(calls.stop, [], 'not stopped');
    assert.equal(calls.terminals.length, 1, 'attached in a terminal');
    assert.deepEqual(t.fake.state.opened, [], 'not handed to the panel');
  } finally {
    t.cleanup();
  }
});

test('D1: an idle job that waits without a process id is stopped through stopJob before the panel opens it', async () => {
  const t = handoffs();
  try {
    const row = background(t, { status: 'waiting' });
    t.rows.push(row);
    const { handoff, calls } = makeHandoff(t);
    t.fake.vscode.env.openExternal = async () => true;
    await handoff.handToPanel(row);
    assert.deepEqual(calls.stop, ['ab12cd34'], 'a live job is stopped, never opened under a running process');
  } finally {
    t.cleanup();
  }
});

test('D3: every row of the session counts: a panel row listed after the background row means it is already open, nothing is stopped', async () => {
  const t = handoffs();
  try {
    const row = background(t, { pid: 4242, state: 'done' });
    t.rows.push(row, { kind: 'interactive', sessionId: t.session.sessionId, cwd: t.session.cwd, name: 'Chat', pid: 4243, inPanel: true });
    const { handoff, calls } = makeHandoff(t);
    await handoff.handToPanel(row);
    assert.deepEqual(calls.stop.concat(calls.rm), []);
    t.rows.reverse();
    await handoff.handToPanel(row);
    assert.deepEqual(calls.stop.concat(calls.rm), [], 'whichever row comes first');
  } finally {
    t.cleanup();
  }
});

test('D1: Rename leaves a waiting job without a process id alone: no stop, no wake, and the name is kept for later', async () => {
  const t = window({ rows: [], answers: [] });
  try {
    const a = t.dir('proj-a');
    t.write(a, sid(1));
    const row = job(1, { cwd: a, status: 'waiting', name: 'Old' });
    t.rows.push(row);
    t.run.fake.state.input = 'New name';
    await t.command('familiar.rename', { session: row });
    assert.deepEqual(t.stub.jobCalls(), []);
    assert.equal(t.stub.calls.some((c) => c.includes('--resume')), false);
    assert.equal(t.run.context.globalState.get(`familiar.rename.${sid(1)}`).name, 'New name');
  } finally {
    t.cleanup();
  }
});

test('D5: Kill All counts a job without a process id as skipped and never calls kill with an undefined pid', async () => {
  const { host } = require('../../src/core');
  const killed = [];
  const original = host.killProcess;
  host.killProcess = async (pid, key) => { killed.push([pid, key]); };
  const t = window({ answers: ['Kill'] });
  try {
    const a = t.dir('proj-a');
    t.write(a, sid(1));
    t.write(a, sid(2));
    t.rows.push(job(1, { cwd: a, pid: 2147483646, state: 'done' }), job(2, { cwd: a, state: 'working' }));
    const node = await waitFor(async () => (await t.view('background').options.treeDataProvider.getChildren()).find((n) => n.label === 'proj-a'), 'the group');
    await t.command('familiar.group.kill', node);
    assert.deepEqual(killed.map(([pid]) => pid), [2147483646]);
    assert.match(t.messages('info').at(-1).message, /^Killed 1 of 2 sessions of "proj-a"; skipped 1 \(not running\)/);
  } finally {
    host.killProcess = original;
    t.cleanup();
  }
});

test('D8: a manual archive mark that the session\'s use has cleared is deleted from the store', async () => {
  const t = window({ globalState: { [`familiar.archived.${sid(1)}`]: Date.now() - 600000, [`familiar.archived.${sid(2)}`]: Date.now() + 600000 } });
  try {
    const a = t.dir('proj-a');
    t.write(a, sid(1));
    t.write(a, sid(2));
    t.rows.push(job(1, { cwd: a }), job(2, { cwd: a }));
    await t.command('familiar.refresh');
    await waitFor(() => t.run.context.globalState.get(`familiar.archived.${sid(1)}`) === undefined, 'the cleared mark to be deleted');
    assert.ok(t.run.context.globalState.get(`familiar.archived.${sid(2)}`) > 0, 'a mark newer than the transcript stays');
  } finally {
    t.cleanup();
  }
});
