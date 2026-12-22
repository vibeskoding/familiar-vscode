'use strict';
// Delivery state of a typed message (FC-TRN-21, P2-302): Sending, Queued, Sent, Not sent; 15 s timeout; Retry cannot double-send.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DeliveryTracker, STATES, SENDING_TIMEOUT_MS, MAX_TRACKED, QUEUED_FORGET_MS } = require('../../src/core/input-delivery');

function setup() {
  const clock = { t: 1000 };
  const changes = [];
  const tracker = new DeliveryTracker((id, state) => changes.push([id, state]), { now: () => clock.t });
  return { clock, changes, tracker };
}

test('a message is Sending, then Sent when the transcript shows it, and is then forgotten', () => {
  const { tracker, changes } = setup();
  tracker.start('a', { text: 'hi', sessionId: 's' });
  tracker.seen('a');
  assert.deepEqual(changes, [['a', STATES.SENDING], ['a', STATES.SENT]]);
  assert.equal(tracker.get('a'), undefined);
  tracker.seen('a');
  assert.equal(changes.length, 2);
});

test('a message sent while the agent works is Queued, and Sent when it shows', () => {
  const { tracker, changes } = setup();
  tracker.start('q', { text: 'later', queued: true, sessionId: 's' });
  tracker.seen('q');
  assert.deepEqual(changes, [['q', STATES.QUEUED], ['q', STATES.SENT]]);
});

test('Sending for 14.999 s stays Sending; at 15 s it becomes Not sent (boundary)', () => {
  const { tracker, clock, changes } = setup();
  tracker.start('a', { text: 'hi', sessionId: 's' });
  clock.t += SENDING_TIMEOUT_MS - 1;
  tracker.tick();
  assert.deepEqual(changes, [['a', STATES.SENDING]]);
  clock.t += 1;
  tracker.tick();
  assert.deepEqual(changes.at(-1), ['a', STATES.FAILED]);
});

test('a Queued message never times out into Not sent', () => {
  const { tracker, clock, changes } = setup();
  tracker.start('q', { text: 'later', queued: true, sessionId: 's' });
  clock.t += SENDING_TIMEOUT_MS * 100;
  tracker.tick();
  assert.deepEqual(changes, [['q', STATES.QUEUED]]);
  clock.t += QUEUED_FORGET_MS;
  tracker.tick();
  assert.equal(tracker.get('q'), undefined);
});

test('Not sent that shows in the transcript after all becomes Sent, so Retry has nothing to resend', () => {
  const { tracker, clock, changes } = setup();
  tracker.start('a', { text: 'hi', sessionId: 's' });
  clock.t += SENDING_TIMEOUT_MS;
  tracker.tick();
  tracker.seen('a');
  assert.deepEqual(changes.map((c) => c[1]), ['sending', 'failed', 'sent']);
  assert.equal(tracker.retry('a'), undefined);
});

test('Retry returns the text only from Not sent, restarts the clock, and goes back to Sending', () => {
  const { tracker, clock, changes } = setup();
  tracker.start('a', { text: 'hello', sessionId: 's' });
  assert.equal(tracker.retry('a'), undefined);
  tracker.failed('a');
  clock.t += 5000;
  assert.equal(tracker.retry('a'), 'hello');
  assert.equal(tracker.get('a').sentAt, clock.t);
  assert.deepEqual(changes.map((c) => c[1]), ['sending', 'failed', 'sending']);
  assert.equal(tracker.retry('missing'), undefined);
});

test('failed() leaves a Sent message alone and ignores an unknown id', () => {
  const { tracker, changes } = setup();
  tracker.failed('nope');
  tracker.start('a', { text: 'x', sessionId: 's' });
  tracker.seen('a');
  tracker.failed('a');
  assert.deepEqual(changes.map((c) => c[1]), ['sending', 'sent']);
});

test('a queued message that is forgotten, and an evicted one, become Not sent (Retry) instead of staying Queued for ever', () => {
  const { tracker, clock, changes } = setup();
  tracker.start('q', { text: 'x', queued: true, sessionId: 's' });
  clock.t += QUEUED_FORGET_MS;
  tracker.tick();
  assert.deepEqual(changes.at(-1), ['q', 'failed']);
  const second = setup();
  for (let i = 0; i < MAX_TRACKED + 1; i += 1) second.tracker.start(`m${i}`, { text: 'x', sessionId: 's' });
  assert.deepEqual(second.changes.filter((c) => c[1] === 'failed'), [['m0', 'failed']]);
});

test('at most MAX_TRACKED messages are tracked: the oldest is forgotten first', () => {
  const { tracker } = setup();
  for (let i = 0; i < MAX_TRACKED + 5; i += 1) tracker.start(`m${i}`, { text: 'x', sessionId: 's' });
  assert.equal(tracker.pending().length, MAX_TRACKED);
  assert.equal(tracker.get('m0'), undefined);
  assert.ok(tracker.get(`m${MAX_TRACKED + 4}`));
});
