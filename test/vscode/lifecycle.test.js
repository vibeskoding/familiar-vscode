'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { Lifecycle, Loop } = require('../../src/vscode/lifecycle');
const { waitFor } = require('./harness');

const SHORT_MS = 5;
// An absence ('nothing more happens') can only be shown by outwaiting it; what must happen is awaited by condition (waitFor), because a
// fixed sleep is shorter than a loaded Windows runner's timers (CI run 50691581484: 3 runs of 20 ms did not fit in 240 ms).
const SETTLE_MS = 60;
const LONG_MS = 60 * 1000;

test('Lifecycle runs a timer once and forgets it', async () => {
  const life = new Lifecycle();
  let fired = 0;
  life.setTimeout(() => { fired += 1; }, SHORT_MS);
  assert.equal(life.pending.size, 1);
  await waitFor(() => fired === 1, 'the timer to fire');
  assert.equal(fired, 1);
  assert.equal(life.pending.size, 0);
});

test('dispose clears armed timers, refuses new ones and flags disposed', async () => {
  const life = new Lifecycle();
  let fired = 0;
  life.setTimeout(() => { fired += 1; }, SHORT_MS);
  life.dispose();
  assert.equal(life.pending.size, 0);
  assert.equal(life.setTimeout(() => { fired += 1; }, SHORT_MS), undefined);
  await delay(SETTLE_MS);
  assert.equal(fired, 0);
  assert.equal(life.disposed, true);
});

test('dispose aborts the signal that child processes are started with, once and for good', () => {
  const life = new Lifecycle();
  const { signal } = life;
  assert.equal(signal.aborted, false);
  assert.equal(life.signal, signal, 'one signal for the whole life');
  life.dispose();
  assert.equal(signal.aborted, true);
  assert.doesNotThrow(() => life.dispose());
});

test('dispose releases a sleeper at once, and a sleep after dispose resolves immediately', async () => {
  const life = new Lifecycle();
  const sleeper = life.sleep(LONG_MS);
  life.dispose();
  await sleeper;
  await life.sleep(LONG_MS);
  assert.equal(life.pending.size, 0);
});

test('a repeating task never overlaps itself: triggers during a run queue exactly one more run', async () => {
  const life = new Lifecycle();
  let running = 0;
  let maxRunning = 0;
  let runs = 0;
  const repeating = new Loop(life, async () => {
    running += 1;
    maxRunning = Math.max(maxRunning, running);
    runs += 1;
    await delay(SHORT_MS * 2);
    running -= 1;
  }, () => undefined);
  await Promise.all([repeating.trigger(), repeating.trigger(), repeating.trigger(), repeating.trigger()]);
  await waitFor(() => runs === 2 && running === 0, 'the one queued run to end');
  await delay(SETTLE_MS); // absence: no third run
  assert.equal(maxRunning, 1);
  assert.equal(runs, 2);
  life.dispose();
});

// The second duration is a runner whose timers are several times slower than the first: three runs then take longer than the 240 ms that the
// test once waited for (SETTLE_MS * 4), so only a wait for the condition passes.
for (const runMs of [SHORT_MS * 4, SHORT_MS * 40]) {
  test(`a repeating task arms its next run only after the current one ends (a run takes ${runMs} ms)`, async () => {
    const life = new Lifecycle();
    const events = [];
    let runs = 0;
    const repeating = new Loop(life, async () => {
      events.push('start');
      await delay(runMs);
      events.push('end');
      runs += 1;
    }, () => (runs < 3 ? SHORT_MS : undefined));
    repeating.trigger();
    await waitFor(() => runs === 3 && !repeating.running, 'the third run to end');
    assert.deepEqual(events, ['start', 'end', 'start', 'end', 'start', 'end']);
    assert.equal(life.pending.size, 0, 'idle once the delay function returned undefined');
  });
}

test('stop() cancels the armed timer', async () => {
  const life = new Lifecycle();
  let runs = 0;
  const repeating = new Loop(life, async () => { runs += 1; }, () => 30);
  await repeating.trigger();
  assert.equal(life.pending.size, 1);
  repeating.stop();
  assert.equal(life.pending.size, 0);
  await delay(SETTLE_MS);
  assert.equal(runs, 1);
});

test('disposing during a run leaves nothing armed and ignores later triggers', async () => {
  const life = new Lifecycle();
  let runs = 0;
  const repeating = new Loop(life, async () => { runs += 1; await delay(SHORT_MS * 2); }, () => SHORT_MS);
  const first = repeating.trigger();
  life.dispose();
  await first;
  await repeating.trigger();
  await delay(SETTLE_MS);
  assert.equal(runs, 1);
  assert.equal(life.pending.size, 0);
});

test('a failing task still re-arms', async () => {
  const life = new Lifecycle();
  let runs = 0;
  const repeating = new Loop(life, async () => { runs += 1; throw new Error('boom'); }, () => (runs < 2 ? SHORT_MS : undefined));
  await assert.rejects(repeating.trigger(), /boom/);
  await waitFor(() => runs === 2, 'the re-armed run');
  assert.equal(runs, 2);
});
