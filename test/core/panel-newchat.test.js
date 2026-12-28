'use strict';
// Starting the session behind a New session tab: the CLI call, the id it prints, and the wait for the agent view's row. A fake CLI and
// a fake listing stand in, so no real session is started.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { startSession, waitForJob, findStarted, isJobRow, FAILURES, LIST_ATTEMPTS } = require('../../src/core/panel-newchat');

const CWD = path.resolve('/work/docs');
const SID = '68083128-8504-4a83-9b7d-db374148b8a5';
const OUT = 'backgrounded \u00b7 68083128 (idle \u2014 send a prompt to start)\n  claude agents             list sessions\n  claude attach 68083128    open in this terminal\n';
const NOW = 1797917722000;
const job = (extra = {}) => ({ id: '68083128', kind: 'background', sessionId: SID, cwd: CWD, startedAt: NOW + 700, ...extra });

/** A fake world: `listings` is what each read of the agent view returns (the last one repeats); calls are recorded. */
function world({ out = OUT, listings = [[job()]], dir = true, runError } = {}) {
  const calls = { run: [], list: 0, sleep: [] };
  return {
    calls,
    deps: {
      cwd: CWD,
      run: async (args, cwd) => {
        calls.run.push({ args, cwd });
        if (runError) throw runError;
        return out;
      },
      list: async () => {
        const next = listings[Math.min(calls.list, listings.length - 1)];
        calls.list += 1;
        if (next instanceof Error) throw next;
        return next;
      },
      isDirectory: () => dir,
      sleep: async (ms) => { calls.sleep.push(ms); },
      now: () => NOW,
    },
  };
}

test('the session starts with `claude --bg` and no prompt, in the chosen folder, and the row of the id it printed is returned', async () => {
  const w = world();
  const result = await startSession(w.deps);
  assert.deepEqual(w.calls.run, [{ args: ['--bg'], cwd: CWD }], 'no name, no prompt, no flag from outside');
  assert.equal(result.ok, true);
  assert.deepEqual([result.jobId, result.sessionId], ['68083128', SID]);
  assert.equal(w.calls.list, 1);
  assert.deepEqual(w.calls.sleep, []);
});

test('a listing that is late is read again, a failed read is tried again, and the wait is bounded', async () => {
  const late = world({ listings: [[], new Error('boom'), [job()]] });
  const result = await startSession(late.deps);
  assert.equal(result.ok, true);
  assert.equal(late.calls.list, 3);
  assert.equal(late.calls.sleep.length, 2);

  const never = world({ listings: [[]] });
  const failed = await startSession(never.deps);
  assert.deepEqual([failed.ok, failed.reason, failed.jobId], [false, FAILURES.unlisted, '68083128']);
  assert.equal(never.calls.list, LIST_ATTEMPTS, 'at most LIST_ATTEMPTS reads');
  assert.equal(never.calls.sleep.length, LIST_ATTEMPTS - 1, 'no sleep after the last read');
});

test('a folder that is not an absolute path or not a directory starts nothing', async () => {
  for (const cwd of [undefined, '', 'relative/dir', 'a\0b', 5]) {
    const w = world();
    assert.deepEqual(await startSession({ ...w.deps, cwd }), { ok: false, reason: FAILURES.folder }, String(cwd));
    assert.deepEqual(w.calls.run, [], 'the CLI is never called');
  }
  const gone = world({ dir: false });
  assert.equal((await startSession(gone.deps)).reason, FAILURES.folder);
  assert.deepEqual(gone.calls.run, []);
});

test('a CLI error is returned with the error for the caller to word, and no listing is read', async () => {
  const error = Object.assign(new Error('Workspace not trusted'), { code: 1 });
  const w = world({ runError: error });
  const result = await startSession(w.deps);
  assert.deepEqual([result.ok, result.reason, result.error], [false, FAILURES.cli, error]);
  assert.equal(w.calls.list, 0);
});

test('cancelling (the draft tab was closed) stops the wait before the next read', async () => {
  const w = world({ listings: [[]] });
  let reads = 0;
  const result = await startSession({ ...w.deps, isCancelled: () => (reads += 1) > 2 });
  assert.deepEqual([result.ok, result.reason, result.jobId], [false, FAILURES.cancelled, '68083128']);
  assert.equal(w.calls.list, 2);
});

test('the wait names the job the CLI printed each time it asks whether to go on', async () => {
  const w = world({ listings: [[], [job()]] });
  const asked = [];
  const result = await startSession({ ...w.deps, isCancelled: (jobId) => { asked.push(jobId); return false; } });
  assert.equal(result.ok, true);
  assert.deepEqual(asked, ['68083128', '68083128']);
});

test('waitForJob: finds a job that was started before, starts nothing, and gives up after the attempts or a cancel', async () => {
  const w = world({ listings: [[], [job()]] });
  const { list, sleep } = w.deps;
  const found = await waitForJob({ jobId: '68083128', list, sleep });
  assert.deepEqual([found.ok, found.jobId, found.sessionId, w.calls.run.length], [true, '68083128', SID, 0]);
  assert.deepEqual(await waitForJob({ jobId: 'bbbbbbbb', list, sleep, attempts: 2 }), { ok: false, reason: FAILURES.unlisted, jobId: 'bbbbbbbb' });
  assert.deepEqual(await waitForJob({ jobId: 'bbbbbbbb', list, sleep, isCancelled: () => true }), { ok: false, reason: FAILURES.cancelled, jobId: 'bbbbbbbb' });
});

test('findStarted: the printed job id wins; without one the newest background row of the folder that started after the launch is taken', () => {
  const other = job({ id: 'bbbbbbbb', sessionId: '00000000-0000-4000-8000-000000000002' });
  assert.equal(findStarted([other, job()], { jobId: '68083128', cwd: CWD, since: NOW }).sessionId, SID);
  assert.equal(findStarted([job({ id: '68083128'.toUpperCase() })], { jobId: '68083128', cwd: CWD, since: NOW }).sessionId, SID, 'case does not matter');
  assert.equal(findStarted([other], { jobId: '68083128', cwd: CWD, since: NOW }), undefined);
  const older = job({ id: 'cccccccc', sessionId: '00000000-0000-4000-8000-000000000003', startedAt: NOW + 100 });
  assert.equal(findStarted([older, job()], { cwd: CWD, since: NOW }).id, '68083128', 'newest first');
  assert.equal(findStarted([job({ startedAt: NOW - 5000 })], { cwd: CWD, since: NOW }), undefined, 'started long before the launch');
  assert.equal(findStarted([job({ startedAt: NOW - 2000 })], { cwd: CWD, since: NOW }).id, '68083128', 'two seconds of slack (limit)');
  assert.equal(findStarted([job({ startedAt: NOW - 2001 })], { cwd: CWD, since: NOW }), undefined, 'limit + 1');
  assert.equal(findStarted([job({ cwd: path.resolve('/work/other') })], { cwd: CWD, since: NOW }), undefined, 'another folder');
  assert.equal(findStarted([job({ startedAt: undefined })], { cwd: CWD, since: NOW }), undefined, 'no start time');
});

test('without an id in the output the row is found by folder and start time', async () => {
  const w = world({ out: 'backgrounded\n' });
  const result = await startSession(w.deps);
  assert.equal(result.ok, true);
  assert.equal(result.sessionId, SID);
});

test('isJobRow: a background row with a job id and a session id; nothing else', () => {
  assert.equal(isJobRow(job()), true);
  for (const bad of [undefined, null, {}, job({ kind: 'interactive' }), job({ id: 'xyz' }), job({ id: undefined }), job({ sessionId: 'nope' }), job({ sessionId: undefined })]) assert.equal(isJobRow(bad), false);
});
