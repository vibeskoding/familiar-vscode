'use strict';
// Starting a session in the background: one start across processes (a lock per session) and a working job without a
// process id counts as alive.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { handoffs, SESSION_ID } = require('./handoff-fixture');

const OTHER_ID = '1e8d2a3f-4b5c-4d6e-9f70-8b9c0d1e2f30';
const JOB_ID = 'ab12cd34';

test('a working or blocked background job without a process id counts as alive; other states and the old process do not', async () => {
  const t = handoffs();
  try {
    const handoff = t.make();
    const job = (over) => ({ kind: 'background', id: JOB_ID, sessionId: SESSION_ID, ...over });
    const cases = [
      [job({ state: 'working' }), 0, 'working, no pid'],
      [job({ state: 'blocked' }), 0, 'blocked, no pid'],
      [job({ state: 'working', pid: 4321 }), 0, 'working with another pid'],
      [job({ state: 'done', pid: 4321 }), 0, 'another live pid, whatever the state'],
      [job({ state: 'done' }), 1, 'done, no pid'],
      [job({ state: 'stopped' }), 1, 'stopped, no pid'],
      [job({ state: 'failed' }), 1, 'failed, no pid'],
      [job({}), 1, 'no state, no pid'],
      [job({ state: 'working', pid: 1234 }), 1, 'the process that just ended'],
      [job({ state: 'working', sessionId: OTHER_ID }), 1, 'another session'],
      [{ kind: 'interactive', sessionId: SESSION_ID, state: 'working' }, 1, 'not a background job'],
    ];
    for (const [row, expected, what] of cases) {
      t.rows.length = 0;
      t.rows.push(row);
      t.started.length = 0;
      await handoff.toBackground(t.session, 'Chat', false);
      assert.equal(t.started.length, expected, what);
      assert.deepEqual(t.locks(), [], `${what}: the lock is released`);
    }
  } finally {
    t.cleanup();
  }
});

test('two extension hosts that react to the same close start the session once', async () => {
  const t = handoffs();
  try {
    const [first, second] = [t.make(), t.make()];
    await Promise.all([first.toBackground(t.session, 'Chat', false), second.toBackground(t.session, 'Chat', false)]);
    assert.equal(t.started.length, 1, 'one claude --resume --bg');
    assert.deepEqual(t.started[0].slice(0, 3), ['--resume', SESSION_ID, '--bg']);
    assert.ok(t.fake.state.status.some((s) => /is already being continued in Background by another window/.test(s)), t.fake.state.status.join('|'));
    assert.deepEqual(t.locks(), [], 'released after the launch');
  } finally {
    t.cleanup();
  }
});

test('the lock is held while the launch runs and released when it fails', async () => {
  const t = handoffs();
  try {
    let open;
    const gate = new Promise((resolve) => { open = resolve; });
    const slow = t.make({ runClaude: async (args) => { t.started.push(args); await gate; } });
    const running = slow.toBackground(t.session, 'Chat', false);
    await waitFor(() => t.started.length === 1, 'the launch');
    assert.equal(t.locks().length, 1, 'held while the launch is running');
    await t.make().toBackground(t.session, 'Chat', false);
    assert.equal(t.started.length, 1, 'the second host skipped');
    open();
    await running;
    assert.deepEqual(t.locks(), []);
    const failing = t.make({ runClaude: async () => { throw new Error('boom'); } });
    await failing.toBackground(t.session, 'Chat', false);
    assert.deepEqual(t.locks(), [], 'released after a failed launch');
    assert.ok(t.fake.state.messages.some((m) => m.level === 'error' && /Could not keep "Chat" in Background: boom/.test(m.message)));
  } finally {
    t.cleanup();
  }
});

test('a lock held by another process blocks the start and stays; a stale one is replaced', async () => {
  const t = handoffs();
  try {
    const foreign = await t.core.lock.acquire(SESSION_ID, { dir: t.lockDir });
    await t.make().toBackground(t.session, 'Chat', false);
    assert.deepEqual(t.started, []);
    assert.equal(t.locks().length, 1, 'the other process\'s lock is not ours to remove');
    const file = path.join(t.lockDir, SESSION_ID);
    const old = new Date(Date.now() - 2 * t.core.lock.STALE_MS);
    fs.utimesSync(file, old, old);
    await t.make().toBackground(t.session, 'Chat', false);
    assert.equal(t.started.length, 1, 'stale: replaced, then started');
    await foreign();
    assert.deepEqual(t.locks(), []);
  } finally {
    t.cleanup();
  }
});

test('a closed chat whose folder is gone is reported as a missing folder, never as a missing CLI, and the lock is released', async () => {
  const t = handoffs();
  try {
    fs.rmdirSync(t.session.cwd);
    const handoff = t.make({ runClaude: (args, cwd) => t.core.host.run(process.execPath, ['-e', ''], { cwd }) });
    await handoff.toBackground({ ...t.session, pid: undefined }, 'Chat', true);
    const errors = t.fake.state.messages.filter((m) => m.level === 'error').map((m) => m.message);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^Could not keep "Chat" in Background: the folder .* no longer exists$/);
    assert.doesNotMatch(errors[0], /CLI not found/);
    assert.deepEqual(t.locks(), []);
  } finally {
    t.cleanup();
  }
});
