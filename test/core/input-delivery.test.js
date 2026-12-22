'use strict';
// Delivery state of a typed message (FC-TRN-21, P2-302): Sending, Queued, Sent, Not sent; 15 s timeout; Retry cannot double-send.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DeliveryTracker, STATES, SENDING_TIMEOUT_MS } = require('../../src/core/input-delivery');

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


test('no cap on the number of tracked messages and no age limit on a queued one: it stays Queued until the transcript shows it', () => {
  const { tracker, clock, changes } = setup();
  for (let i = 0; i < 500; i += 1) tracker.start(`m${i}`, { text: 'x', queued: i % 2 === 0, sessionId: 's' });
  clock.t += SENDING_TIMEOUT_MS * 1000;
  tracker.tick();
  assert.equal(tracker.pending().length, 500);
  assert.equal(changes.filter((c) => c[0] === 'm0' && c[1] === 'failed').length, 0, 'a queued message never times out');
  assert.equal(changes.filter((c) => c[0] === 'm1' && c[1] === 'failed').length, 1, 'a Sending one still does after 15 s');
});

test('queuedOf lists the Queued messages of one session oldest first; take forgets one without a state change', () => {
  const seen = [];
  let t = 1000;
  const tracker = new DeliveryTracker((id, state) => seen.push([id, state]), { now: () => (t += 10) });
  tracker.start('a', { text: 'one', queued: true, sessionId: 's1' });
  tracker.start('b', { text: 'idle', queued: false, sessionId: 's1' });
  tracker.start('c', { text: 'other', queued: true, sessionId: 's2' });
  tracker.start('d', { text: 'two', queued: true, sessionId: 's1' });
  assert.deepEqual(tracker.queuedOf('s1').map((q) => [q.clientId, q.text]), [['a', 'one'], ['d', 'two']]);
  assert.deepEqual(tracker.queuedOf('none'), []);
  const before = seen.length;
  assert.equal(tracker.take('a'), true);
  assert.equal(tracker.take('a'), false);
  assert.equal(seen.length, before, 'no state change is reported');
  assert.deepEqual(tracker.queuedOf('s1').map((q) => q.clientId), ['d']);
});
