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

test('Kill, Stop and Restart of one session act at once, without a question, busy or not (the owner\'s decision)', async () => {
  const stub = killed();
  const t = window({ answers: [] });
  try {
    const a = t.dir('proj-a');
    const busy = running(t, 1, a, 2);
    const quiet = running(t, 2, a, 0);
    await ready(t);
    await t.command('familiar.kill', { session: busy });
    await t.command('familiar.stop', { session: quiet });
    await t.command('familiar.respawn', { session: busy });
    assert.deepEqual(warnings(t), [], 'no question at all');
    assert.deepEqual(stub.calls, [DEAD_PID], 'Kill went ahead');
    assert.deepEqual(t.stub.jobCalls().map((c) => c[0]), ['stop'], 'Stop went ahead');
    assert.ok(t.stub.calls.some((c) => c[0] === 'respawn'), 'Restart went ahead');
  } finally {
    stub.restore();
    t.cleanup();
  }
});

test('Delete on a running session: the Stop and Delete question names the work in flight, and stops nothing unless chosen', async () => {
  const t = window({ answers: [] });
  try {
    const a = t.dir('proj-a');
    const row = running(t, 1, a, 2);
    await ready(t);
    await t.command('familiar.deletePermanently', { session: row });
    const ask = warnings(t)[0];
    assert.deepEqual(ask.items, ['Stop and Delete']);
    assert.match(ask.message, /^Stop and delete "Chat 1"\?/);
    assert.match(ask.detail, new RegExp(`Still busy: ${TWO}\\.`));
    assert.deepEqual(t.stub.jobCalls(), []);
    assert.equal(fs.existsSync(t.transcriptIn(a, sid(1))), true);
  } finally {
    t.cleanup();
  }
});

test('Rename of a session with background tasks types /rename and stops nothing', async () => {
  const t = window();
  const typing = typedLines();
  try {
    const a = t.dir('proj-a');
    const busy = running(t, 1, a, 2);
    await ready(t);
    t.run.fake.state.input = 'A new name';
    await t.command('familiar.rename', { session: busy });
    assert.deepEqual(typing.lines, ['/rename A new name']);
    assert.deepEqual(warnings(t), []);
    assert.deepEqual(t.stub.jobCalls(), []);
  } finally {
    typing.restore();
    t.cleanup();
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// A session whose background work Familiar cannot read is guarded like a busy one (F2, fail closed); the explicit commands still act.

const UNKNOWN = 'Familiar cannot read its background tasks';
const UNREADABLE_LAUNCH = { type: 'user', message: { role: 'user', content: 'x' }, toolUseResult: { stdout: '', backgroundTaskId: 42 } };

/** What Familiar would type into a job, recorded at the input channel's door. Call after `window()`; a typed line is never shown by the CLI here. */
function typedLines() {
  const { PanelInput } = require('../../src/vscode/input');
  const real = PanelInput.prototype.send;
  const lines = [];
  PanelInput.prototype.send = async (sessionId, line) => {
    lines.push(line);
    return { status: 'refused', reason: 'waiting' };
  };
  return { lines, restore: () => { PanelInput.prototype.send = real; } };
}

/** An idle running session whose transcript holds a launch record with no readable id (the shape change of F2). */
function unreadable(t, n, cwd) {
  const row = running(t, n, cwd, 0);
  fs.appendFileSync(t.transcriptIn(cwd, sid(n)), `${JSON.stringify(UNREADABLE_LAUNCH)}\n`);
  return row;
}

test('an unreadable launch record: Move and Stop All skip the idle session and stop nothing, Move All counts it', async () => {
  const t = window({ answers: ['Stop and Move', 'Stop'] });
  try {
    const a = t.dir('proj-a');
    const row = unreadable(t, 1, a);
    running(t, 2, a, 0);
    await ready(t);
    await t.command('familiar.moveHere', { session: row });
    assert.equal(warnings(t).at(-1).message, `"Chat 1": ${UNKNOWN}, so it was not moved. Stop it first (Stop), then move it.`);
    assert.deepEqual(t.stub.jobCalls(), []);
    const node = await groupNode(t, 'proj-a');
    await t.command('familiar.group.stop', node);
    assert.deepEqual(t.stub.jobCalls().map((c) => c.join(' ')), ['stop ab12cd02'], 'only the session that can be read is stopped');
    assert.equal(infos(t).at(-1).message, 'Stopped 1 of 2 sessions of "proj-a"; skipped 1 (background tasks Familiar cannot read).');
  } finally {
    t.cleanup();
  }
});

for (const [command, answers, expected] of [
  ['familiar.group.moveHere', ['Stop and Move'], 'Moved 1 of 3 sessions to "vscode". Skipped 2: 1 with background tasks Familiar cannot read, 1 working or still running background tasks.'],
  ['familiar.group.stop', ['Stop'], 'Stopped 1 of 3 sessions of "proj-a"; skipped 1 (still running background tasks); skipped 1 (background tasks Familiar cannot read).'],
]) {
  test(`an unreadable launch record: ${command} counts the unreadable session apart from the busy one, and never says to wait`, async () => {
    const t = window({ answers });
    try {
      const a = t.dir('proj-a');
      unreadable(t, 1, a);
      running(t, 2, a, 2);
      running(t, 3, a, 0);
      const node = await groupNode(t, 'proj-a');
      await t.command(command, node);
      assert.equal(infos(t).at(-1).message, expected);
    } finally {
      t.cleanup();
    }
  });
}

test('an unreadable launch record: Stop All with only that session asks nothing and names it', async () => {
  const t = window({ answers: ['Stop'] });
  try {
    const a = t.dir('proj-a');
    unreadable(t, 1, a);
    const node = await groupNode(t, 'proj-a');
    await t.command('familiar.group.stop', node);
    assert.equal(warnings(t).length, 0);
    assert.deepEqual(t.stub.jobCalls(), []);
    assert.equal(infos(t).at(-1).message, 'Nothing to stop in "proj-a": 1 session(s) skipped (background tasks Familiar cannot read).');
  } finally {
    t.cleanup();
  }
});

test('an unreadable launch record: Kill All and Delete say it in their one question, and the explicit Kill, Stop and Restart still act at once', async () => {
  const stub = killed();
  const t = window({ answers: [] });
  try {
    const a = t.dir('proj-a');
    const row = unreadable(t, 1, a);
    await ready(t);
    const node = await groupNode(t, 'proj-a');
    await t.command('familiar.group.kill', node);
    assert.match(warnings(t)[0].detail, new RegExp(`\\(${UNKNOWN}\\)`));
    assert.deepEqual(stub.calls, [], 'declined: nothing killed');
    await t.command('familiar.deletePermanently', { session: row });
    const ask = warnings(t).at(-1);
    assert.deepEqual(ask.items, ['Stop and Delete']);
    assert.match(ask.detail, new RegExp(`${UNKNOWN}\\. Stopping it may end work in flight and it is not restored\\.`));
    assert.deepEqual(t.stub.jobCalls(), [], 'nothing stopped unless chosen');
    const asked = warnings(t).length;
    await t.command('familiar.kill', { session: row });
    await t.command('familiar.stop', { session: row });
    await t.command('familiar.respawn', { session: row });
    assert.equal(warnings(t).length, asked, 'no further question');
    assert.deepEqual(stub.calls, [DEAD_PID], 'Kill went ahead');
    assert.deepEqual(t.stub.jobCalls().map((c) => c[0]), ['stop'], 'Stop went ahead');
    assert.ok(t.stub.calls.some((c) => c[0] === 'respawn'), 'Restart went ahead');
  } finally {
    stub.restore();
    t.cleanup();
  }
});

test('an unreadable launch record: Rename types /rename and stops nothing', async () => {
  const t = window();
  const typing = typedLines();
  try {
    const a = t.dir('proj-a');
    const row = unreadable(t, 1, a);
    await ready(t);
    t.run.fake.state.input = 'A new name';
    await t.command('familiar.rename', { session: row });
    assert.deepEqual(typing.lines, ['/rename A new name']);
    assert.deepEqual(t.stub.jobCalls(), []);
  } finally {
    typing.restore();
    t.cleanup();
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// RC-1: two running jobs can share one conversation. Move, Move All and Rename stop every one of them, so the guard asks about every
// one of them, whatever order the listing gives: an idle job next to a working one is a busy session.

const SECOND_ID = 'ab12cd91';

/** Session 1 with an idle running job and a second job that is `working` (no background tasks), listed in the order `idleFirst` says. */
function twoJobs(t, cwd, idleFirst, over = {}) {
  const idle = running(t, 1, cwd, 0);
  const working = job(1, { id: SECOND_ID, cwd, pid: DEAD_PID, state: 'working', ...over });
  t.rows.splice(t.rows.indexOf(idle), 1, ...(idleFirst ? [idle, working] : [working, idle]));
  return { idle, working };
}

for (const idleFirst of [true, false]) {
  const order = idleFirst ? 'idle job listed first' : 'working job listed first';

  test(`two jobs on one conversation (${order}): Move refuses, and stops nothing`, async () => {
    const t = window({ answers: ['Stop and Move'] });
    try {
      const a = t.dir('proj-a');
      const { idle } = twoJobs(t, a, idleFirst);
      await ready(t);
      await t.command('familiar.moveHere', { session: idle });
      assert.equal(warnings(t).at(-1).message, '"Chat 1" is still busy (it is working right now), so it was not moved. Move it once it is idle.');
      assert.deepEqual(t.stub.jobCalls(), []);
      assert.deepEqual(t.stub.cdCalls(), []);
    } finally {
      t.cleanup();
    }
  });

  test(`two jobs on one conversation (${order}): Move All skips it and counts it`, async () => {
    const t = window({ answers: ['Stop and Move'] });
    try {
      const a = t.dir('proj-a');
      twoJobs(t, a, idleFirst);
      const node = await groupNode(t, 'proj-a');
      await t.command('familiar.group.moveHere', node);
      assert.deepEqual(t.stub.jobCalls(), []);
      assert.deepEqual(t.stub.cdCalls(), []);
      assert.match(infos(t).at(-1).message + warnings(t).map((w) => w.message).join('\n'), /still busy|working or still running background tasks/);
    } finally {
      t.cleanup();
    }
  });

  test(`two jobs on one conversation (${order}): Rename of the idle job types into a job, and stops and wakes nothing`, async () => {
    const t = window();
    const typing = typedLines();
    try {
      const a = t.dir('proj-a');
      const { idle } = twoJobs(t, a, idleFirst);
      await ready(t);
      t.run.fake.state.input = 'A new name';
      await t.command('familiar.rename', { session: idle });
      assert.deepEqual(typing.lines, ['/rename A new name']);
      assert.deepEqual(warnings(t), []);
      assert.deepEqual(t.stub.jobCalls(), []);
      assert.deepEqual(t.stub.calls.filter((c) => c[0] === '--resume'), []);
    } finally {
      typing.restore();
      t.cleanup();
    }
  });

  test(`two jobs on one conversation (${order}): an unreadable count on one job and a working second job report the known work`, async () => {
    const t = window({ answers: ['Stop and Move'] });
    try {
      const a = t.dir('proj-a');
      const { idle } = twoJobs(t, a, idleFirst);
      fs.appendFileSync(t.transcriptIn(a, sid(1)), `${JSON.stringify(UNREADABLE_LAUNCH)}\n`);
      await ready(t);
      await t.command('familiar.moveHere', { session: idle });
      assert.equal(warnings(t).at(-1).message, '"Chat 1" is still busy (it is working right now), so it was not moved. Move it once it is idle.', 'the same answer in either order');
      assert.deepEqual(t.stub.jobCalls(), []);
    } finally {
      t.cleanup();
    }
  });
}

test('two idle jobs on one conversation: Move stops both and moves; Rename types into one and stops nothing', async () => {
  const t = window({ answers: ['Stop and Move'] });
  try {
    const a = t.dir('proj-a');
    twoJobs(t, a, true, { state: 'blocked' });
    t.panelAccepts();
    await ready(t);
    await t.command('familiar.moveHere', { session: t.rows[0] });
    assert.deepEqual(t.stub.jobCalls().map((c) => c.join(' ')).filter((c) => c.startsWith('stop')).sort(), ['stop ab12cd01', `stop ${SECOND_ID}`].sort());
    assert.equal(t.stub.cdCalls().length, 1);
  } finally {
    t.cleanup();
  }
  const r = window();
  const typing = typedLines();
  try {
    const a = r.dir('proj-a');
    twoJobs(r, a, true, { state: 'blocked' });
    await ready(r);
    r.run.fake.state.input = 'A new name';
    await r.command('familiar.rename', { session: r.rows[0] });
    assert.deepEqual(typing.lines, ['/rename A new name']);
    assert.deepEqual(r.stub.jobCalls(), []);
    assert.equal(r.stub.calls.filter((c) => c[0] === '--resume').length, 0);
  } finally {
    typing.restore();
    r.cleanup();
  }
});

test('two jobs on one conversation, one working: the explicit Stop and Kill still act at once, with no question', async () => {
  const stub = killed();
  const t = window({ answers: [] });
  try {
    const a = t.dir('proj-a');
    const { idle } = twoJobs(t, a, true);
    await ready(t);
    await t.command('familiar.stop', { session: idle });
    await t.command('familiar.kill', { session: idle });
    assert.deepEqual(warnings(t), []);
    assert.deepEqual(t.stub.jobCalls().map((c) => c.join(' ')), ['stop ab12cd01']);
    assert.deepEqual(stub.calls, [DEAD_PID]);
  } finally {
    stub.restore();
    t.cleanup();
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// RC-3: the question of a batch says "busy" only for work Familiar knows of; an unreadable count only "may" be work in flight.

const BUSY_LINE = '1 of them is still busy: stopping ends that work and it is not restored.';
const MAY_LINE = '1 of them has background tasks Familiar cannot read: stopping may end work in flight and it is not restored.';

for (const [command, noun] of [['familiar.group.delete', 'Delete All'], ['familiar.group.kill', 'Kill All']]) {
  test(`${noun}: an unreadable session is not counted as busy, a session with counted tasks is`, async () => {
    const stub = killed();
    const t = window({ answers: [] });
    try {
      const a = t.dir('proj-a');
      unreadable(t, 1, a);
      running(t, 2, a, 2);
      const node = await groupNode(t, 'proj-a');
      await t.command(command, node);
      const { detail } = warnings(t)[0];
      assert.ok(detail.includes(BUSY_LINE), 'known work is busy');
      assert.ok(detail.includes(MAY_LINE), 'unreadable work only may be');
      assert.match(detail, new RegExp(`· Chat 1 \\(.*${UNKNOWN}\\)`));
      assert.doesNotMatch(detail, /2 of them are still busy/);
      assert.doesNotMatch(detail, new RegExp(`still busy: ${UNKNOWN}`));
    } finally {
      stub.restore();
      t.cleanup();
    }
  });

  test(`${noun}: only unreadable sessions give only the "may" line`, async () => {
    const stub = killed();
    const t = window({ answers: [] });
    try {
      const a = t.dir('proj-a');
      unreadable(t, 1, a);
      const node = await groupNode(t, 'proj-a');
      await t.command(command, node);
      const { detail } = warnings(t)[0];
      assert.ok(detail.includes(MAY_LINE));
      assert.doesNotMatch(detail, /is still busy/);
    } finally {
      stub.restore();
      t.cleanup();
    }
  });
}
