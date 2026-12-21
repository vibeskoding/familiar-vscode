'use strict';
// Rename wakes the conversation with `--resume --bg`, which forks it while any other process runs on it. So it needs a fresh listing
// (L-6) and refuses while any other live row of the session exists: a terminal, a chat in another window or in this window's panel
// (R2-1), in whatever order the listing gives them.
const test = require('node:test');
const assert = require('node:assert/strict');
const { waitFor } = require('./harness');
const { window, job, sid, DEAD_PID } = require('./folders-fixture');

const warnings = (t) => t.messages('warning');
const errors = (t) => t.messages('error');
const resumes = (t) => t.stub.calls.filter((c) => c.includes('--resume'));

/** An idle running job of session 1 in folder `cwd` with a transcript (the guard reads it). */
function runningJob(t, cwd) {
  t.write(cwd, sid(1));
  const row = job(1, { cwd, pid: DEAD_PID, state: 'blocked' });
  t.rows.push(row);
  return row;
}

const ready = (t) => waitFor(async () => (await t.view('background').options.treeDataProvider.getChildren()).some((n) => n.children && n.children().length > 0), 'the listed rows');

test('Rename refuses, and stops and wakes nothing, when the listing cannot be read at that moment (no fallback to the last poll)', async () => {
  const t = window();
  // The extension's listing source holds the runner it was made with, so the failure is injected in the source itself.
  const { sources } = require('../../src/core');
  const inner = sources.AgentsSource.prototype.listNow;
  let failing = false;
  try {
    const a = t.dir('proj-a');
    const row = runningJob(t, a);
    await ready(t);
    t.run.fake.state.input = 'A new name';
    sources.AgentsSource.prototype.listNow = function listNow(...args) {
      if (failing) return Promise.reject(Object.assign(new Error('claude agents timed out'), { code: 'ETIMEDOUT' }));
      return inner.apply(this, args);
    };
    failing = true;
    await t.command('familiar.rename', { session: row });
    assert.match(errors(t).at(-1).message, /^Cannot check whether "Chat 1" is running: /);
    assert.deepEqual(t.stub.jobCalls(), [], 'nothing stopped');
    assert.deepEqual(resumes(t), [], 'nothing woken');
    failing = false;
    await t.command('familiar.rename', { session: row });
    assert.equal(resumes(t).length, 1, 'with a listing, Rename goes on');
  } finally {
    sources.AgentsSource.prototype.listNow = inner;
    t.cleanup();
  }
});

const OTHERS = [
  ['a terminal', { kind: 'interactive', pid: DEAD_PID }, /is running in a terminal; close it first, then rename it\.$/],
  ['a chat in another window', { kind: 'interactive', pid: DEAD_PID, inOtherWindow: true }, /is open in a chat panel of another window; rename it there\.$/],
  ['a chat in this window\'s panel', { kind: 'interactive', pid: DEAD_PID, inPanel: true }, /is open in a chat panel of this window; rename it there\.$/],
];

for (const [name, over, message] of OTHERS) {
  for (const jobFirst of [true, false]) {
    test(`Rename of a running job refuses while ${name} runs on the same session (${jobFirst ? 'job' : name} listed first), and stops and wakes nothing`, async () => {
      const t = window();
      try {
        const a = t.dir('proj-a');
        const row = runningJob(t, a);
        const other = { sessionId: sid(1), cwd: a, name: 'Chat 1', ...over };
        if (!jobFirst) t.rows.unshift(other);
        else t.rows.push(other);
        await waitFor(() => t.stub.listings() > 0, 'a listing');
        t.run.fake.state.input = 'A new name';
        await t.command('familiar.rename', { session: row });
        assert.match(warnings(t).at(-1).message, message);
        assert.deepEqual(t.stub.jobCalls(), [], 'no stop');
        assert.deepEqual(resumes(t), [], 'no --resume');
      } finally {
        t.cleanup();
      }
    });
  }
}

test('Rename of a running job that is the only live row of its session still goes on', async () => {
  const t = window();
  try {
    const a = t.dir('proj-a');
    const row = runningJob(t, a);
    await ready(t);
    t.run.fake.state.input = 'A new name';
    await t.command('familiar.rename', { session: row });
    assert.equal(t.stub.jobCalls().filter((c) => c[0] === 'stop').length >= 1, true, 'the job is stopped first');
    assert.equal(resumes(t).length, 1);
  } finally {
    t.cleanup();
  }
});
