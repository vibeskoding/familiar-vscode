'use strict';
// Every path that ends a background process checks first whether the session is working or still has background tasks
// running (the guard of core/tasks): Move and batch Stop skip it, Kill / Stop / Restart / Delete's Stop say what would be
// lost in their confirmation, Rename refuses. One transcript read per session per action. Synthetic transcripts only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { waitFor } = require('./harness');
const { window, job, sid, FOLDER, DEAD_PID } = require('./folders-fixture');

const agentLaunch = (id) => ({ type: 'user', message: { role: 'user', content: 'x' }, toolUseResult: { isAsync: true, status: 'async_launched', agentId: id } });
const warnings = (t) => t.messages('warning');
const infos = (t) => t.messages('info');
const TWO = '2 background tasks still running';

/** A session `n` in folder `cwd` with a transcript, running (pid, idle) and with `launches` background tasks in flight. */
function running(t, n, cwd, launches = 0, over = {}) {
  t.write(cwd, sid(n));
  for (let i = 0; i < launches; i += 1) fs.appendFileSync(t.transcriptIn(cwd, sid(n)), `${JSON.stringify(agentLaunch(`a${n}x${i}`))}\n`);
  const row = job(n, { cwd, pid: DEAD_PID, state: 'blocked', ...over });
  t.rows.push(row);
  return row;
}

const ready = (t) => waitFor(async () => (await t.view('background').options.treeDataProvider.getChildren()).some((n) => n.children && n.children().length > 0), 'the listed rows');
const groupNode = (t, label) => waitFor(async () => (await t.view('background').options.treeDataProvider.getChildren()).find((n) => n.label === label), `the ${label} group`);

/** Count the opens of each transcript while `fn` runs: one pending read is one open. */
async function countingOpens(fn) {
  const original = fs.promises.open;
  const opened = new Map();
  fs.promises.open = async (file, ...rest) => {
    if (String(file).endsWith('.jsonl')) opened.set(file, (opened.get(file) || 0) + 1);
    return original.call(fs.promises, file, ...rest);
  };
  try {
    await fn();
  } finally {
    fs.promises.open = original;
  }
  return opened;
}

const killed = () => {
  const { host } = require('../../src/core');
  const original = host.killProcess;
  const calls = [];
  host.killProcess = async (pid) => { calls.push(pid); };
  return { calls, restore: () => { host.killProcess = original; } };
};

test('Move skips a session that still has background tasks, or is working, and stops nothing', async () => {
  for (const [name, over, launches, reason] of [['pending', {}, 2, TWO], ['working', { state: 'working' }, 0, 'it is working right now']]) {
    const t = window({ answers: ['Stop and Move'] });
    try {
      const a = t.dir('proj-a');
      const row = running(t, 1, a, launches, over);
      await ready(t);
      await t.command('familiar.moveHere', { session: row });
      assert.equal(warnings(t).at(-1).message, `"Chat 1" is still busy (${reason}), so it was not moved. Move it once it is idle.`, name);
      assert.deepEqual(t.stub.jobCalls(), [], name);
      assert.deepEqual(t.stub.cdCalls(), [], name);
      assert.equal(fs.existsSync(t.transcriptIn(a, sid(1))), true, name);
    } finally {
      t.cleanup();
    }
  }
});

test('Move still stops and moves an idle running session with no background tasks', async () => {
  const t = window({ answers: ['Stop and Move'] });
  try {
    const a = t.dir('proj-a');
    const row = running(t, 1, a, 0);
    t.panelAccepts();
    await ready(t);
    await t.command('familiar.moveHere', { session: row });
    assert.equal(t.stub.jobCalls()[0].join(' '), 'stop ab12cd01');
    assert.equal(t.stub.cdCalls().length, 1);
  } finally {
    t.cleanup();
  }
});

test('Move All skips the busy session and counts it; the others move; each transcript is read once', async () => {
  const t = window({ answers: ['Stop and Move'] });
  try {
    const a = t.dir('proj-a');
    running(t, 1, a, 2);
    running(t, 2, a, 0);
    t.write(a, sid(3));
    t.rows.push(job(3, { cwd: a }));
    const node = await groupNode(t, 'proj-a');
    const opened = await countingOpens(() => t.command('familiar.group.moveHere', node));
    assert.deepEqual(t.stub.jobCalls().map((c) => c.join(' ')).filter((c) => c.startsWith('stop')), ['stop ab12cd02'], 'only the idle one is stopped');
    assert.equal(t.stub.cdCalls().length, 2);
    assert.equal(infos(t).at(-1).message, 'Moved 2 of 3 sessions to "vscode". Skipped 1: 1 working or still running background tasks.');
    assert.equal(opened.get(t.transcriptIn(a, sid(1))), 1, 'one read for the busy session');
    assert.equal(opened.get(t.transcriptIn(a, sid(2))), 1, 'one read for the idle one');
  } finally {
    t.cleanup();
  }
});

test('Stop All skips the sessions with background tasks and counts them separately; one read each', async () => {
  const t = window({ answers: ['Stop'] });
  try {
    const a = t.dir('proj-a');
    running(t, 1, a, 2);
    running(t, 2, a, 0);
    t.write(a, sid(3));
    t.rows.push(job(3, { cwd: a }));
    const node = await groupNode(t, 'proj-a');
    const opened = await countingOpens(() => t.command('familiar.group.stop', node));
    assert.ok(warnings(t)[0].message.startsWith('Stop 1 session(s) of "proj-a"?'));
    assert.deepEqual(t.stub.jobCalls().map((c) => c.join(' ')), ['stop ab12cd02']);
    assert.equal(infos(t).at(-1).message, 'Stopped 1 of 3 sessions of "proj-a"; skipped 1 (not running); skipped 1 (still running background tasks).');
    assert.deepEqual([...opened.values()], [1, 1]);
  } finally {
    t.cleanup();
  }
});

test('Stop All with only busy sessions asks nothing and says so', async () => {
  const t = window({ answers: ['Stop'] });
  try {
    const a = t.dir('proj-a');
    running(t, 1, a, 1);
    const node = await groupNode(t, 'proj-a');
    await t.command('familiar.group.stop', node);
    assert.equal(warnings(t).length, 0);
    assert.deepEqual(t.stub.jobCalls(), []);
    assert.equal(infos(t).at(-1).message, 'Nothing to stop in "proj-a": 1 session(s) skipped (still running background tasks).');
  } finally {
    t.cleanup();
  }
});

test('Kill All names the work in flight in its one question and kills only after the confirmation', async () => {
  const stub = killed();
  const t = window({ answers: [] });
  try {
    const a = t.dir('proj-a');
    running(t, 1, a, 2);
    running(t, 2, a, 0);
    const node = await groupNode(t, 'proj-a');
    await t.command('familiar.group.kill', node);
    assert.equal(warnings(t).length, 1);
    assert.match(warnings(t)[0].detail, new RegExp(`1 of them is still busy: stopping ends that work and it is not restored\\.\\n\\n· Chat 1 \\(${TWO}\\)\\n· Chat 2$`));
    assert.deepEqual(stub.calls, [], 'declined: nothing killed');
    t.run.fake.state.answers.push('Kill');
    await t.command('familiar.group.kill', node);
    assert.deepEqual(stub.calls, [DEAD_PID, DEAD_PID], 'confirmed: both, the busy one included');
    assert.equal(infos(t).at(-1).message, 'Killed 2 of 2 sessions of "proj-a".');
  } finally {
    stub.restore();
    t.cleanup();
  }
});

test('Kill, Stop and Restart state the lost work in the confirmation; a quiet session gets no such line; nothing happens unconfirmed', async () => {
  const stub = killed();
  const t = window({ answers: [] });
  try {
    const a = t.dir('proj-a');
    const busy = running(t, 1, a, 2);
    const quiet = running(t, 2, a, 0);
    await ready(t);
    for (const command of ['familiar.kill', 'familiar.stop', 'familiar.respawn']) {
      await t.command(command, { session: busy });
      await t.command(command, { session: quiet });
    }
    const asks = warnings(t);
    assert.equal(asks.length, 6);
    for (const [i, busyAsk] of [[0, asks[0]], [2, asks[2]], [4, asks[4]]]) {
      assert.match(busyAsk.detail, new RegExp(`Still busy: ${TWO}\\. Stopping it ends that work and it is not restored\\.$`), `ask ${i}`);
      assert.doesNotMatch(asks[i + 1].detail, /Still busy/, `ask ${i + 1}`);
    }
    assert.deepEqual(stub.calls, []);
    assert.deepEqual(t.stub.jobCalls(), []);
    t.run.fake.state.answers.push('Kill');
    await t.command('familiar.kill', { session: busy });
    assert.deepEqual(stub.calls, [DEAD_PID], 'confirmed kill goes ahead');
  } finally {
    stub.restore();
    t.cleanup();
  }
});

test('Delete Permanently on a running session: the Stop it offers names the work in flight, and stops nothing unless chosen', async () => {
  const t = window({ answers: [] });
  try {
    const a = t.dir('proj-a');
    const row = running(t, 1, a, 2);
    await ready(t);
    await t.command('familiar.deletePermanently', { session: row });
    const ask = warnings(t)[0];
    assert.deepEqual(ask.items, ['Stop']);
    assert.match(ask.detail, new RegExp(`Still busy: ${TWO}\\.`));
    assert.deepEqual(t.stub.jobCalls(), []);
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(1))), true);
  } finally {
    t.cleanup();
  }
});

test('Rename refuses a session with background tasks and stops nothing', async () => {
  const t = window();
  try {
    const a = t.dir('proj-a');
    const busy = running(t, 1, a, 2);
    await ready(t);
    t.run.fake.state.input = 'A new name';
    await t.command('familiar.rename', { session: busy });
    assert.equal(warnings(t).at(-1).message, `"Chat 1" is still busy (${TWO}); rename it once it is idle.`);
    assert.deepEqual(t.stub.jobCalls(), []);
  } finally {
    t.cleanup();
  }
});
