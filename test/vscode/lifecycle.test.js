'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { Lifecycle, Loop } = require('../../src/vscode/lifecycle');

const SHORT_MS = 5;
const SETTLE_MS = 60;
const LONG_MS = 60 * 1000;

test('Lifecycle runs a timer once and forgets it', async () => {
  const life = new Lifecycle();
  let fired = 0;
  life.setTimeout(() => { fired += 1; }, SHORT_MS);
  assert.equal(life.pending.size, 1);
  await delay(SETTLE_MS);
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
  await delay(SETTLE_MS);
  assert.equal(maxRunning, 1);
  assert.equal(runs, 2);
  life.dispose();
});

test('a repeating task arms its next run only after the current one ends', async () => {
  const life = new Lifecycle();
  const events = [];
  let runs = 0;
  const repeating = new Loop(life, async () => {
    events.push('start');
    await delay(SHORT_MS * 4);
    events.push('end');
    runs += 1;
  }, () => (runs < 3 ? SHORT_MS : undefined));
  repeating.trigger();
  await delay(SETTLE_MS * 4);
  assert.deepEqual(events, ['start', 'end', 'start', 'end', 'start', 'end']);
  assert.equal(life.pending.size, 0, 'idle once the delay function returned undefined');
});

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
  await delay(SETTLE_MS);
  assert.equal(runs, 2);
});
