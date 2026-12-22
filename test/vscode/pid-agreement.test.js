'use strict';
// One rule for "this row has a process" (model.hasPid: a positive safe integer): the model, the stop helper, the hand-off and
// the tree context menu must agree for a pid of the wrong type, and an unreadable pid on a row the listing calls working
// must still count as running (fail closed: the stop guard is not skipped).
const test = require('node:test');
const assert = require('node:assert/strict');
const { host, model } = require('../../src/core');
const { createStopJob } = require('../../src/vscode/stopjob');
const { handoffs } = require('./handoff-fixture');
const { waitFor } = require('./harness');
const { window, job, sid, FOLDER, DEAD_PID } = require('./folders-fixture');

const BAD_PIDS = ['123', 1.5, true, 0, -1, 2 ** 60, {}];
const jobRow = (over = {}) => ({ kind: 'background', id: 'ab12cd34', sessionId: '0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f', name: 'Job', ...over });

/** A stopJob over a listing, with `host.waitForExit` replaced by a recorder. */
function stopper(listing) {
  const original = host.waitForExit;
  const waited = [];
  host.waitForExit = async (pid) => { waited.push(pid); return true; };
  const life = { disposed: false, sleep: async () => undefined };
  const stopJob = createStopJob({ runJob: async () => '', cwdFor: () => FOLDER, agents: { list: async () => listing }, life, timeoutMs: 20 });
  return { stopJob, waited, restore: () => { host.waitForExit = original; } };
}

test('hasPid: a positive safe integer only', () => {
  for (const bad of [...BAD_PIDS, null, undefined, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) assert.equal(model.hasPid({ pid: bad }), false, String(bad));
  for (const good of [1, 2, 4242, Number.MAX_SAFE_INTEGER]) assert.equal(model.hasPid({ pid: good }), true, String(good));
});

test('model: a wrong-typed pid on a job with no listed state is no process everywhere', () => {
  for (const pid of BAD_PIDS) {
    const row = jobRow({ pid });
    const why = JSON.stringify(pid);
    assert.equal(model.stateOf(row), 'stopped', why);
    assert.equal(model.isRunningJob(row), false, why);
    assert.equal(model.runsElsewhere(row, 1), false, why);
    assert.equal(model.stateIconOf(row).icon, 'circle-outline', why);
    assert.equal(model.runsInUnknownPlace({ ...row, kind: 'interactive' }), false, why);
  }
});

test('model: a wrong-typed pid on a row the listing calls working still counts as running (fail closed)', () => {
  for (const extra of [{ state: 'working' }, { status: 'busy' }, { state: 'blocked' }, { status: 'waiting' }]) {
    const row = jobRow({ pid: '123', ...extra });
    assert.equal(model.isLiveJob(row), true, JSON.stringify(extra));
    assert.equal(model.isRunningJob(row), true, JSON.stringify(extra));
    assert.equal(model.runsElsewhere(row, 1), true, JSON.stringify(extra));
  }
});

test('stopJob: waits on a real pid, polls the listing for a wrong-typed one, and never waits on a string', async () => {
  const real = stopper([]);
  try {
    assert.equal(await real.stopJob(jobRow({ pid: 4242 })), true);
    assert.deepEqual(real.waited, [4242]);
  } finally {
    real.restore();
  }
  const bad = stopper([jobRow({ pid: '123' })]);
  try {
    assert.equal(await bad.stopJob(jobRow({ pid: '123' })), true, 'a listing that no longer shows it working: ended');
    assert.deepEqual(bad.waited, [], 'host.waitForExit("123") would return true at once');
  } finally {
    bad.restore();
  }
  const live = stopper([jobRow({ pid: '123', state: 'working' })]);
  try {
    assert.equal(await live.stopJob(jobRow({ pid: '123', state: 'working' })), false, 'still listed working after the timeout: not ended');
    assert.deepEqual(live.waited, []);
  } finally {
    live.restore();
  }
});

test('hand-off: the request without a click attaches a row with a real pid and opens a wrong-typed one, as isRunningJob says', async () => {
  const f = handoffs();
  try {
    const h = f.make();
    const calls = [];
    h.openInTerminal = async (s) => { calls.push(['attach', s.pid]); };
    h.open = async (s) => { calls.push(['open', s.pid]); };
    await h.openWithoutStopping(jobRow({ pid: 4242 }));
    await h.openWithoutStopping(jobRow({ pid: '123' }));
    assert.deepEqual(calls, [['attach', 4242], ['open', '123']]);
    assert.equal(model.isRunningJob(jobRow({ pid: 4242 })), true);
    assert.equal(model.isRunningJob(jobRow({ pid: '123' })), false);
  } finally {
    f.cleanup();
  }
});

test('tree: the context menu value says running for a real pid and stopped for a wrong-typed one', async () => {
  const t = window();
  try {
    // A listed job with no transcript is hidden unless it has a process, so both rows get one.
    t.write(FOLDER, sid(1));
    t.write(FOLDER, sid(2));
    t.rows.push(job(1, { cwd: FOLDER, pid: DEAD_PID, state: undefined }), job(2, { cwd: FOLDER, pid: '123', state: undefined }));
    const contexts = async () => {
      const out = new Map();
      const walk = async (items) => {
        for (const item of items) {
          if (item.session) out.set(item.session.name, item.contextValue);
          else if (typeof item.children === 'function') await walk(await item.children());
        }
      };
      await walk(await t.view('background').options.treeDataProvider.getChildren());
      return out;
    };
    const seen = await waitFor(async () => { const c = await contexts(); return c.size >= 2 && c; }, 'both rows');
    assert.equal(seen.get('Chat 1'), 'background.bg.running.groupable');
    assert.equal(seen.get('Chat 2'), 'background.bg.stopped.groupable');
  } finally {
    t.cleanup();
  }
});
