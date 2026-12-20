'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateRuns, waitForCi, dryRun } = require('../../tools/release/ci-gate');

const SHA = 'a'.repeat(40);
let nextId = 100;
/** A ci.yml run; `at` is minutes after 2026-12-28 10:00Z, used as updated_at. */
function run(over = {}) {
  const { at = 0, ...rest } = over;
  return { id: nextId++, head_sha: SHA, event: 'push', head_branch: 'main', status: 'completed', conclusion: 'success', html_url: 'https://example.invalid/run', updated_at: new Date(Date.UTC(2026, 11, 28, 10, at)).toISOString(), ...rest };
}
const state = (runs) => evaluateRuns(runs, SHA).state;

test('pass: a green push run on main', () => {
  const verdict = evaluateRuns([run()], SHA);
  assert.equal(verdict.state, 'pass');
  assert.match(verdict.reason, /is green/);
});

test('fail: the push run is red although the pull request run of the same SHA is green (0.1.4)', () => {
  const verdict = evaluateRuns([run({ event: 'pull_request', head_branch: 'feature', at: 0 }), run({ conclusion: 'failure', at: 5 })], SHA);
  assert.equal(verdict.state, 'fail');
  assert.match(verdict.reason, /no green push run/);
});

test('fail: only a pull request run exists and is green, and the push run never ran: waits for the push run', () => {
  const verdict = evaluateRuns([run({ event: 'pull_request', head_branch: 'feature' })], SHA);
  assert.deepEqual([verdict.state, verdict.none], ['wait', true]);
});

test('wait: no runs at all, or a run that is queued or in progress', () => {
  assert.deepEqual([state([]), evaluateRuns([], SHA).none], ['wait', true]);
  for (const status of ['queued', 'in_progress', 'waiting', 'pending', 'requested']) assert.equal(state([run({ status, conclusion: null })]), 'wait', status);
  assert.equal(state([run({ at: 0 }), run({ status: 'in_progress', conclusion: null, event: 'pull_request', head_branch: 'f', at: 1 })]), 'wait');
});

test('fail: a newer completed run failed after the green push run', () => {
  const verdict = evaluateRuns([run({ at: 0 }), run({ event: 'workflow_dispatch', conclusion: 'failure', at: 10 })], SHA);
  assert.equal(verdict.state, 'fail');
  assert.match(verdict.reason, /failed after its last green push run/);
  for (const conclusion of ['timed_out', 'startup_failure']) assert.equal(state([run({ at: 0 }), run({ conclusion, at: 10 })]), 'fail', conclusion);
});

test('pass: an older failure, then a newer green push run (re-run)', () => {
  assert.equal(state([run({ conclusion: 'failure', at: 0 }), run({ at: 10 })]), 'pass');
  assert.equal(state([run({ event: 'pull_request', head_branch: 'f', conclusion: 'failure', at: 0 }), run({ at: 10 })]), 'pass');
});

test('boundary: equal finish times are ordered by run id, and a failure that is the very same instant but newer id fails', () => {
  const green = run({ id: 1, at: 5 });
  assert.equal(state([green, run({ id: 2, conclusion: 'failure', at: 5 })]), 'fail');
  assert.equal(state([green, run({ id: 0, conclusion: 'failure', at: 5 })]), 'pass');
});

test('cancelled, skipped, neutral, stale and action_required runs are ignored', () => {
  for (const conclusion of ['cancelled', 'skipped', 'neutral', 'stale', 'action_required']) {
    assert.equal(state([run({ at: 0 }), run({ conclusion, at: 10 })]), 'pass', conclusion);
    assert.equal(state([run({ conclusion, at: 10 })]), 'fail', `${conclusion} alone`);
  }
});

test('a green push run on another branch or another SHA does not count', () => {
  assert.equal(state([run({ head_branch: 'release' })]), 'wait');
  assert.equal(state([run({ head_sha: 'b'.repeat(40) })]), 'wait');
  assert.equal(state([run({ event: 'workflow_dispatch' })]), 'wait');
});

/** A fake clock: sleep advances it. */
function clock() {
  const t = { ms: 0, now: () => t.ms, sleep: async (ms) => { t.ms += ms; } };
  return t;
}

test('waitForCi: waits through unfinished runs and returns on green', async () => {
  const t = clock();
  const answers = [[], [run({ status: 'queued', conclusion: null })], [run({ status: 'in_progress', conclusion: null })], [run()]];
  let calls = 0;
  const reason = await waitForCi({ sha: SHA, fetchRunsOf: async () => answers[calls++], now: t.now, sleep: t.sleep });
  assert.match(reason, /is green/);
  assert.equal(calls, 4);
  assert.equal(t.ms, 3 * 30000);
});

test('waitForCi: fails at once on red, without sleeping', async () => {
  const t = clock();
  await assert.rejects(waitForCi({ sha: SHA, fetchRunsOf: async () => [run({ conclusion: 'failure' })], now: t.now, sleep: t.sleep }), /no green push run/);
  assert.equal(t.ms, 0);
});

test('waitForCi: gives up after the limit while a run stays unfinished', async () => {
  const t = clock();
  const stuck = [run({ status: 'in_progress', conclusion: null })];
  await assert.rejects(waitForCi({ sha: SHA, fetchRunsOf: async () => stuck, now: t.now, sleep: t.sleep }), /still unfinished.*gave up after \d+ s \(limit 1800 s\)/);
  assert.ok(t.ms <= 1800 * 1000);
  assert.ok(t.ms >= 1770 * 1000);
});

test('waitForCi: a missing push run gets only the 5 minute grace', async () => {
  const t = clock();
  await assert.rejects(waitForCi({ sha: SHA, fetchRunsOf: async () => [], now: t.now, sleep: t.sleep }), /no ci\.yml push run on main.*limit 300 s/);
  assert.ok(t.ms <= 300 * 1000);
});

test('waitForCi: retries a 5xx or network error, fails at once on 403, fails after 5 errors in a row', async () => {
  const t = clock();
  let calls = 0;
  const flaky = async () => { if (calls++ < 2) throw Object.assign(new Error('GitHub answered 502'), { status: 502 }); return [run()]; };
  assert.match(await waitForCi({ sha: SHA, fetchRunsOf: flaky, now: t.now, sleep: t.sleep }), /is green/);
  assert.equal(calls, 3);

  await assert.rejects(waitForCi({ sha: SHA, fetchRunsOf: async () => { throw Object.assign(new Error('GitHub answered 403'), { status: 403 }); }, now: clock().now, sleep: clock().sleep }), /could not read.*403/);

  let n = 0;
  await assert.rejects(waitForCi({ sha: SHA, fetchRunsOf: async () => { n++; throw new TypeError('fetch failed'); }, now: t.now, sleep: t.sleep }), /could not read.*fetch failed/);
  assert.equal(n, 5);
});

test('waitForCi: an error streak resets after a good answer', async () => {
  const t = clock();
  const plan = ['err', 'err', 'err', 'err', 'wait', 'err', 'err', 'err', 'err', 'ok'];
  let i = 0;
  const fetchRunsOf = async () => {
    const step = plan[i++];
    if (step === 'err') throw new TypeError('fetch failed');
    return step === 'wait' ? [run({ status: 'queued', conclusion: null })] : [run()];
  };
  assert.match(await waitForCi({ sha: SHA, fetchRunsOf, now: t.now, sleep: t.sleep }), /is green/);
});

test('dryRun reports pass as a notice and red, waiting or missing runs as warnings, without throwing', async () => {
  assert.match(await dryRun(SHA, async () => [run()]), /^::notice::CI gate \(dry run, not enforced\) would PASS: .*is green/);
  assert.match(await dryRun(SHA, async () => [run({ conclusion: 'failure' })]), /^::warning::.*would FAIL: .*no green push run/);
  assert.match(await dryRun(SHA, async () => [run({ status: 'in_progress', conclusion: null })]), /^::warning::.*would WAIT: .*unfinished/);
  assert.match(await dryRun(SHA, async () => []), /^::warning::.*would WAIT: no ci\.yml push run/);
  assert.match(await dryRun(SHA, async () => [run({ at: 0 }), run({ conclusion: 'failure', event: 'pull_request', head_branch: 'f', at: 9 })]), /would FAIL: .*failed after/);
});

test('dryRun still fails when the runs cannot be read', async () => {
  await assert.rejects(dryRun(SHA, async () => { throw Object.assign(new Error('GitHub answered 403'), { status: 403 }); }), /403/);
});
