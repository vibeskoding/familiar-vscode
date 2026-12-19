'use strict';
// The one function that stops a background job: runs claude stop, then waits for the process or for the listing.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStopJob } = require('../../src/vscode/stopjob');

const DEAD_PID = 2147483646;
const SID = '0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f';

function make({ rows = () => [], timeoutMs = 80 } = {}) {
  const calls = [];
  const life = { disposed: false, sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 10))) };
  const stopJob = createStopJob({ runJob: async (verb, id, cwd) => { calls.push([verb, id, cwd]); }, cwdFor: (r) => r.cwd, agents: { list: async () => rows() }, life, timeoutMs });
  return { stopJob, calls, done: () => undefined };
}

test('a row with a process id: claude stop, then true once the process is gone; false while it lives', async () => {
  const t = make();
  try {
    assert.equal(await t.stopJob({ id: 'ab12cd34', sessionId: SID, cwd: '/w', pid: DEAD_PID }), true);
    assert.deepEqual(t.calls, [['stop', 'ab12cd34', '/w']]);
    assert.equal(await t.stopJob({ id: 'ab12cd34', sessionId: SID, cwd: '/w', pid: process.pid }), false, 'this process stays alive: it did not stop');
  } finally {
    t.done();
  }
});

test('a row without a process id: true once the listing no longer shows the session working or blocked', async () => {
  let polls = 0;
  const t = make({ rows: () => { polls += 1; return [{ kind: 'background', sessionId: SID, state: polls < 3 ? 'working' : 'stopped' }, { kind: 'background', sessionId: 'other', state: 'working' }]; }, timeoutMs: 2000 });
  try {
    assert.equal(await t.stopJob({ id: 'ab12cd34', sessionId: SID, cwd: '/w' }), true);
    assert.equal(polls, 3);
  } finally {
    t.done();
  }
});

test('a job that keeps working past the timeout has not stopped', async () => {
  const t = make({ rows: () => [{ kind: 'background', sessionId: SID, state: 'blocked' }], timeoutMs: 60 });
  try {
    assert.equal(await t.stopJob({ id: 'ab12cd34', sessionId: SID, cwd: '/w' }), false);
  } finally {
    t.done();
  }
});
