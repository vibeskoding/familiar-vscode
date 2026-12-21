'use strict';
// N-12 of the 0.1.1 appsec review: the hand-off works on the background row of the session it was asked about (`s.id`), not on
// the first background row of the listing. Synthetic rows only; no real claude command runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { FakeTabInputWebview } = require('./fake-vscode');
const { handoffs, SESSION_ID } = require('./handoff-fixture');

const MINE = 'ab12cd34';
const OTHER = 'ee00ff11';
const PLAIN = `vscode://anthropic.claude-code/open?session=${SESSION_ID}`;
const DEAD_PID = 2147483646;

/** A Handoff over the fixture: stops, removals and terminals are recorded, and the panel "opens" at once. */
function setup() {
  const t = handoffs();
  const calls = { stop: [], rm: [], terminals: [] };
  t.fake.state.folders = [t.session.cwd];
  t.fake.state.claudeInstalled = true;
  // The chat panel takes the session: a tab with its title appears, as Claude Code's panel does.
  t.fake.vscode.env.openExternal = async (uri) => {
    t.fake.state.opened.push(String(uri));
    t.fake.state.tabGroups.push({ viewColumn: 1, tabs: [{ label: 'Chat', input: new FakeTabInputWebview('claudeVSCodePanel') }] });
    return true;
  };
  const handoff = t.make({ deps: {
    stopJob: async (r) => { calls.stop.push({ id: r.id, pid: r.pid, startKey: r.startKey }); return true; },
    runJob: async (verb, id) => { calls[verb].push(id); },
    terminals: { open: (...args) => calls.terminals.push(args) },
    verifyTimeoutMs: 60,
  } });
  const row = (over = {}) => ({ kind: 'background', id: MINE, sessionId: SESSION_ID, cwd: t.session.cwd, name: 'Chat', ...over });
  return { t, calls, handoff, row, messages: (level) => t.fake.state.messages.filter((m) => m.level === level) };
}

test('N-12: a finished job of the same session listed first is not charged to the job being opened', async () => {
  const x = setup();
  try {
    const other = x.row({ id: OTHER, state: 'failed', endState: 'failed' });
    const mine = x.row({ state: 'done' });
    x.t.rows.push(other, mine);
    await x.handoff.handToPanel(mine);
    assert.deepEqual(x.messages('warning'), [], 'no question about work the opened job does not have');
    assert.deepEqual(x.calls.stop, [], 'nothing is stopped: this job is not running');
    assert.deepEqual(x.calls.rm, [MINE], 'only this job leaves Background');
    assert.deepEqual(x.t.fake.state.opened, [PLAIN]);
  } finally {
    x.t.cleanup();
  }
});

test('N-12: the job being opened is the one that is stopped, with its own process', async () => {
  const x = setup();
  try {
    const other = x.row({ id: OTHER, startKey: 'other-start', state: 'done' });
    const mine = x.row({ pid: DEAD_PID, startKey: 'my-start', state: 'blocked', status: 'waiting' });
    x.t.rows.push(other, mine);
    await x.handoff.handToPanel(mine);
    assert.deepEqual(x.calls.stop, [{ id: MINE, pid: DEAD_PID, startKey: 'my-start' }]);
  } finally {
    x.t.cleanup();
  }
});

for (const [name, mineRow] of [['an idle', { state: 'blocked', status: 'waiting', pid: DEAD_PID }], ['a finished', { state: 'done' }]]) {
  for (const otherFirst of [true, false]) {
    test(`L-7: ${name} job is not opened in the panel while a second job of the session runs (${otherFirst ? 'the other' : 'this'} job listed first): nothing is stopped, removed or opened`, async () => {
      const x = setup();
      try {
        const other = x.row({ id: OTHER, pid: DEAD_PID, state: 'working', status: 'busy' });
        const mine = x.row(mineRow);
        x.t.rows.push(...(otherFirst ? [other, mine] : [mine, other]));
        await x.handoff.handToPanel(mine);
        assert.deepEqual(x.calls.stop, []);
        assert.deepEqual(x.calls.rm, []);
        assert.deepEqual(x.t.fake.state.opened, []);
        assert.equal(x.messages('info').filter((m) => /also runs as another background job/.test(m.message)).length, 1, 'said once');
      } finally {
        x.t.cleanup();
      }
    });
  }
}

test('N-12: when the job being opened is no longer listed, another job of the session is neither stopped nor removed', async () => {
  const x = setup();
  try {
    x.t.rows.push(x.row({ id: OTHER, pid: DEAD_PID, state: 'blocked', status: 'waiting' }));
    await x.handoff.handToPanel(x.row({ pid: DEAD_PID, state: 'blocked', status: 'waiting' }));
    assert.deepEqual(x.calls.stop, []);
    assert.deepEqual(x.calls.rm, []);
    assert.deepEqual(x.t.fake.state.opened, []);
  } finally {
    x.t.cleanup();
  }
});

test('N-12: a listing that does not show the session at all leaves the click as before (the row the tree gave is used)', async () => {
  const x = setup();
  try {
    await x.handoff.handToPanel(x.row({ state: 'done' }));
    assert.deepEqual(x.calls.stop, []);
    assert.deepEqual(x.t.fake.state.opened, [PLAIN]);
  } finally {
    x.t.cleanup();
  }
});
