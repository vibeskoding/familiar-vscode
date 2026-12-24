'use strict';
// DiffPoller with mock timers (setTimeout and Date): cadence, freshness, single flight, backoff, hidden panels, abort and disposal.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DiffPoller, linked, POLL_MS, MIN_INTERVAL_MS, FAILURE_DELAY_MS, DEADLINE_MS } = require('../../src/vscode/diff-poller');
const { Lifecycle } = require('../../src/vscode/lifecycle');

/** Let promise callbacks run (setImmediate is not mocked). */
const flush = () => new Promise((resolve) => setImmediate(resolve));

/** A poller on a fresh Lifecycle with mocked timers; `reader(signal, n)` decides each read (default: resolve the call number). */
function setup(t, { reader, visible = true, ...options } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const life = new Lifecycle();
  const state = { visible, calls: [], applied: [] };
  const poller = new DiffPoller({
    life,
    visible: () => state.visible,
    read: (signal) => {
      state.calls.push(signal);
      return reader ? reader(signal, state.calls.length) : Promise.resolve(state.calls.length);
    },
    apply: (result) => state.applied.push(result),
    ...options,
  });
  const advance = async (ms) => { t.mock.timers.tick(ms); await flush(); await flush(); };
  t.after(() => { poller.dispose(); life.dispose(); });
  return { life, poller, state, advance };
}

/** A read that stays open until `release(value)` or until its signal aborts (then it rejects). */
function pending() {
  const gates = [];
  const reader = (signal) => new Promise((resolve, reject) => {
    gates.push({ resolve, reject });
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  return { reader, release: (value) => gates.shift().resolve(value), gates };
}

test('a visible panel is read when asked, and again every poll interval', async (t) => {
  const { poller, state, advance } = setup(t);
  await poller.trigger();
  assert.equal(state.calls.length, 1);
  assert.deepEqual(state.applied, [1]);
  await advance(POLL_MS - 1);
  assert.equal(state.calls.length, 1, 'not before the interval');
  await advance(1);
  assert.equal(state.calls.length, 2);
  await advance(POLL_MS);
  assert.equal(state.calls.length, 3);
  assert.deepEqual(state.applied, [1, 2, 3]);
});

test('a slow read stretches the delay to four times its duration, so the duty cycle stays at a quarter at most', async (t) => {
  const { poller, state, advance } = setup(t, { reader: () => new Promise((resolve) => setTimeout(() => resolve('slow'), 3000)) });
  const first = poller.trigger();
  await advance(3000);
  await first;
  assert.equal(state.applied.length, 1);
  await advance(12000 - 1);
  assert.equal(state.calls.length, 1, 'the next read waits 4 x 3,000 ms');
  await advance(1);
  assert.equal(state.calls.length, 2);
});

test('hiding the panel stops the poll: the timer armed while it was visible reads nothing and arms nothing', async (t) => {
  const { poller, state, life, advance } = setup(t);
  await poller.trigger();
  assert.equal(life.pending.size, 1, 'a poll is armed while visible');
  state.visible = false;
  await advance(POLL_MS);
  await advance(2 * POLL_MS);
  assert.equal(state.calls.length, 1, 'no read for a hidden panel');
  assert.equal(life.pending.size, 0, 'no timer for a hidden panel');
  await poller.trigger({ force: true });
  assert.equal(state.calls.length, 1, 'not even a forced read: there is no page to show it on');
  state.visible = true;
  await poller.trigger();
  assert.equal(state.calls.length, 2, 'showing it again reads');
  assert.equal(life.pending.size, 1);
});

test('a read newer than two seconds is reused; a forced read and an invalidated one are not', async (t) => {
  const { poller, state, advance } = setup(t);
  await poller.trigger();
  await advance(MIN_INTERVAL_MS - 1);
  await poller.trigger();
  assert.equal(state.calls.length, 1, 'limit - 1: reused');
  await advance(1);
  await poller.trigger();
  assert.equal(state.calls.length, 2, 'limit: read');
  await poller.trigger();
  assert.equal(state.calls.length, 2, 'just read: reused');
  await poller.trigger({ force: true });
  assert.equal(state.calls.length, 3, 'forced');
  poller.invalidate();
  await poller.trigger();
  assert.equal(state.calls.length, 4, 'invalidated');
});

test('one read at a time: triggers during a read join it, and a forced one queues exactly one more', async (t) => {
  const gate = pending();
  const { poller, state } = setup(t, { reader: gate.reader });
  const first = poller.trigger();
  poller.trigger();
  poller.trigger();
  assert.equal(state.calls.length, 1);
  poller.trigger({ force: true });
  poller.trigger({ force: true });
  await flush();
  assert.equal(state.calls.length, 1, 'still the first read');
  gate.release('one');
  await first;
  await flush();
  assert.equal(state.calls.length, 2, 'exactly one more, not one per trigger');
  gate.release('two');
  await flush();
  await flush();
  assert.equal(state.calls.length, 2);
  assert.deepEqual(state.applied, ['one', 'two']);
});

// A forced read is a request for figures read after the call: the read in progress may have read the transcript before the change that asked.
test('a forced trigger during a read resolves only once the read queued after it has applied; a plain one joins the read in progress', async (t) => {
  const gate = pending();
  const { poller, state } = setup(t, { reader: gate.reader });
  const first = poller.trigger();
  let joined = false;
  let forced = false;
  poller.trigger().then(() => { joined = true; });
  poller.trigger({ force: true }).then(() => { forced = true; });
  gate.release('before the change');
  await first;
  await flush();
  assert.equal(joined, true, 'a plain trigger resolves with the read it joined');
  assert.equal(forced, false, 'the forced trigger waits for the next read');
  assert.equal(state.calls.length, 2);
  gate.release('after the change');
  await flush();
  await flush();
  assert.equal(forced, true);
  assert.deepEqual(state.applied, ['before the change', 'after the change']);
});

test('a failed read keeps the last figures and waits a minute before the next, and a success goes back to the poll interval', async (t) => {
  let fail = false;
  const { poller, state, advance } = setup(t, { reader: () => (fail ? Promise.reject(new Error('read timed out')) : Promise.resolve('ok')) });
  await poller.trigger();
  fail = true;
  await advance(POLL_MS);
  assert.equal(state.calls.length, 2, 'the failing read');
  assert.deepEqual(state.applied, ['ok'], 'nothing applied: the last figures stay');
  await advance(FAILURE_DELAY_MS - 1);
  assert.equal(state.calls.length, 2, 'no retry storm');
  fail = false;
  await advance(1);
  assert.equal(state.calls.length, 3);
  assert.deepEqual(state.applied, ['ok', 'ok']);
  await advance(POLL_MS);
  assert.equal(state.calls.length, 4, 'back to the poll interval');
});

test('every read has an overall deadline: an aborted signal, a failure, then the long wait', async (t) => {
  const gate = pending();
  const { poller, state, advance } = setup(t, { reader: gate.reader });
  poller.trigger();
  await flush();
  assert.equal(state.calls[0].aborted, false);
  await advance(DEADLINE_MS - 1);
  assert.equal(state.calls[0].aborted, false, 'limit - 1');
  await advance(1);
  assert.equal(state.calls[0].aborted, true, 'limit');
  assert.match(String(state.calls[0].reason.message), /too long/);
  assert.deepEqual(state.applied, []);
  await advance(FAILURE_DELAY_MS - 1);
  assert.equal(state.calls.length, 1);
  await advance(1);
  assert.equal(state.calls.length, 2);
});

test('disposing aborts the read in progress, applies nothing and leaves no timer', async (t) => {
  const gate = pending();
  const { poller, state, life } = setup(t, { reader: gate.reader });
  const read = poller.trigger();
  await flush();
  assert.equal(life.pending.size >= 1, true, 'the deadline timer');
  poller.dispose();
  assert.equal(state.calls[0].aborted, true, 'the read behind it is ended');
  await read;
  assert.deepEqual(state.applied, []);
  assert.equal(life.pending.size, 0);
  await poller.trigger({ force: true });
  assert.equal(state.calls.length, 1, 'no read after dispose');
  assert.equal(life.pending.size, 0, 'no timer after dispose');
});

test('a result that arrives after dispose is not applied', async (t) => {
  let resolveLate;
  const { poller, state } = setup(t, { reader: () => new Promise((resolve) => { resolveLate = resolve; }) });
  const read = poller.trigger();
  await flush();
  poller.dispose();
  resolveLate('late');
  await read;
  assert.deepEqual(state.applied, []);
});

test('the signal also ends with the extension (Lifecycle.dispose)', async (t) => {
  const gate = pending();
  const { poller, state, life } = setup(t, { reader: gate.reader });
  poller.trigger();
  await flush();
  life.dispose();
  assert.equal(state.calls[0].aborted, true);
});

test('linked: aborts when any signal does, carries the reason, and release detaches the listeners', () => {
  const a = new AbortController();
  const b = new AbortController();
  const { signal, release } = linked([a.signal, b.signal]);
  assert.equal(signal.aborted, false);
  b.abort(new Error('b stopped'));
  assert.equal(signal.aborted, true);
  assert.match(String(signal.reason.message), /b stopped/);
  const done = new AbortController();
  const second = linked([done.signal]);
  second.release();
  done.abort(new Error('late'));
  assert.equal(second.signal.aborted, false, 'released: no longer followed');
  const already = new AbortController();
  already.abort(new Error('already'));
  assert.equal(linked([already.signal, a.signal]).signal.aborted, true);
  release();
});
