'use strict';
// Held queue defects of the pre-release host review (2026-12-23): a compaction that failed or was lost by a reload must not block the queue,
// and two windows sharing one saved state and one claims folder must write every item once and lose none.
const test = require('node:test');
const assert = require('node:assert/strict');

const { cleanup, tempDir } = require('../core/helpers');
const { createFake, installFake } = require('./fake-vscode');
const { sid } = require('./panel-fixture');

test.after(cleanup);

const flush = () => new Promise((resolve) => setImmediate(resolve));

function sharedMemento() {
  const map = new Map();
  return { get: (k) => (map.has(k) ? structuredClone(map.get(k)) : undefined), update: async (k, v) => { map.set(k, structuredClone(v)); } };
}

/** One window: a real PanelQueue on a stub composer. `memento` and `claimsDir` are what two windows share. */
function makeWindow(PanelQueue, { memento, claimsDir }) {
  const sends = [];
  const composer = {
    claimsDir, active: true, sends,
    input: { agentRow: async () => ({ state: 'done', row: { state: 'done' } }), send: async (id, text, o) => { sends.push([text, o.clientId]); return { status: 'sent' }; } },
    panels: { post: () => undefined },
    states: new WeakMap(),
    state(entry) {
      if (!this.states.has(entry)) this.states.set(entry, { auto: { phase: 'idle' }, facts: {}, pending: new Map(), attachments: { take: () => [] } });
      return this.states.get(entry);
    },
    report: () => undefined, track: () => undefined, sendPendingPictures: async () => undefined, recordOwners: async () => undefined, removeFiles: () => undefined,
    // The job of these windows runs, so Send now has nothing to continue (panel-old-session.test.js covers the other case).
    continueIfStopped: async () => true,
    takeTurn: () => ({ before: Promise.resolve(), done: () => undefined }),
  };
  const queue = new PanelQueue({ composer, memento, timers: { set: () => ({}), clear: () => undefined } });
  const entry = { state: { sessionId: sid(1) }, disposed: false };
  return { queue, entry, composer, sends, ids: () => queue.of(entry).queue.list().map((i) => i.id), stored: () => ((memento.get('familiar.sendQueue') || {})[sid(1)] || []).map((i) => i.id) };
}

async function withQueue(run) {
  const hook = installFake(createFake());
  try {
    await run(require('../../src/vscode/panel-queue').PanelQueue);
  } finally {
    hook.uninstall();
  }
}

const item = (id, extra = {}) => ({ id, text: id, files: [], named: [], ...extra });

test('two windows sharing one saved state write a held item once, whichever pumps first', () => withQueue(async (PanelQueue) => {
  const shared = { memento: sharedMemento(), claimsDir: tempDir('test-queue-claims-') };
  await shared.memento.update('familiar.sendQueue', { [sid(1)]: [item('a')] });
  const one = makeWindow(PanelQueue, shared);
  const two = makeWindow(PanelQueue, shared);
  one.queue.onReady(one.entry);
  two.queue.onReady(two.entry);
  await Promise.all([one.queue.pump(one.entry), two.queue.pump(two.entry)]);
  assert.equal(one.sends.length + two.sends.length, 1);
  await flush();
  assert.deepEqual(one.ids().concat(two.ids()), []);
}));

test('a save in one window keeps the items the other added, and an item removed in one window does not come back', () => withQueue(async (PanelQueue) => {
  const shared = { memento: sharedMemento(), claimsDir: tempDir('test-queue-claims-') };
  const one = makeWindow(PanelQueue, shared);
  const two = makeWindow(PanelQueue, shared);
  one.queue.onReady(one.entry);
  two.queue.onReady(two.entry);
  const add = (w, id) => { w.queue.of(w.entry).queue.add(item(id, { manual: true })); w.queue.changed(w.entry); };
  add(one, 'a');
  add(two, 'b');
  add(one, 'c');
  await flush();
  assert.deepEqual(one.stored().sort(), ['a', 'b', 'c']);

  // two loads everything afresh, then removes `a`; one's next save must not put it back.
  const third = makeWindow(PanelQueue, shared);
  third.queue.onReady(third.entry);
  await flush();
  third.queue.remove(third.entry, 'a');
  add(one, 'd');
  await flush();
  assert.deepEqual(one.stored().sort(), ['b', 'c', 'd']);
  assert.ok(!one.ids().includes('a'), 'the removed item left the other window too');
}));

test('an item one window wrote and could not confirm stays as that window saved it, when the other saves its stale copy', () => withQueue(async (PanelQueue) => {
  const shared = { memento: sharedMemento(), claimsDir: tempDir('test-queue-claims-') };
  await shared.memento.update('familiar.sendQueue', { [sid(1)]: [item('a', { manual: true })] });
  const one = makeWindow(PanelQueue, shared);
  const two = makeWindow(PanelQueue, shared);
  one.queue.onReady(one.entry);
  two.queue.onReady(two.entry);
  one.composer.input.send = async () => ({ status: 'failed' });
  await one.queue.sendNow(one.entry, 'a');
  two.queue.of(two.entry).queue.add(item('b', { manual: true }));
  two.queue.changed(two.entry);
  await flush();
  const saved = shared.memento.get('familiar.sendQueue')[sid(1)];
  assert.equal(saved.find((i) => i.id === 'a').unconfirmed, true);
  assert.deepEqual(two.ids(), ['b']);
}));

test('a refused send gives the item back to be sent again, by this window or another', () => withQueue(async (PanelQueue) => {
  const shared = { memento: sharedMemento(), claimsDir: tempDir('test-queue-claims-') };
  const one = makeWindow(PanelQueue, shared);
  one.queue.of(one.entry).queue.add(item('a'));
  const results = [{ status: 'refused', reason: 'waiting' }, { status: 'sent' }];
  one.composer.input.send = async (id, text, o) => { one.sends.push([text, o.clientId]); return results.shift(); };
  await one.queue.sendNow(one.entry, 'a');
  assert.deepEqual(one.ids(), ['a']);
  await one.queue.sendNow(one.entry, 'a');
  assert.equal(one.sends.length, 2);
  assert.deepEqual(one.ids(), []);
}));

test('a saved item that waited for a compaction comes back not confirmed, and the message behind it goes out', () => withQueue(async (PanelQueue) => {
  const shared = { memento: sharedMemento(), claimsDir: tempDir('test-queue-claims-') };
  await shared.memento.update('familiar.sendQueue', { [sid(1)]: [item('h1', { afterCompaction: true }), item('b')] });
  const one = makeWindow(PanelQueue, shared);
  one.queue.onReady(one.entry);
  await flush();
  await one.queue.pump(one.entry);
  assert.deepEqual(one.sends.map((s) => s[0]), ['b']);
  assert.deepEqual(one.ids(), ['h1']);
  assert.equal(one.queue.of(one.entry).queue.list()[0].unconfirmed, true);
}));

test('a compaction that failed releases the queue behind the held message', () => withQueue(async (PanelQueue) => {
  const one = makeWindow(PanelQueue, { memento: sharedMemento(), claimsDir: tempDir('test-queue-claims-') });
  one.queue.holdForCompaction(one.entry, 'too long');
  one.queue.of(one.entry).queue.add(item('b'));
  one.queue.compactionFailed(one.entry);
  await one.queue.pump(one.entry);
  assert.deepEqual(one.sends.map((s) => s[0]), ['b']);
}));

// VS Code sends a window its own global state writes back, later: `get` can answer with an older value than the last `update` (CI 2026-12-23:
// held messages vanished, unsent). Absence from what is stored is never proof that a message was removed or written.
test('a held or written message stays when the saved state reads back older than the last write', () => withQueue(async (PanelQueue) => {
  const memento = sharedMemento();
  const one = makeWindow(PanelQueue, { memento, claimsDir: tempDir('test-queue-claims-') });
  one.queue.onReady(one.entry);
  const add = (id) => { one.queue.of(one.entry).queue.add(item(id, { manual: true })); one.queue.changed(one.entry); };
  const stale = async () => { await memento.update('familiar.sendQueue', {}); await memento.update('familiar.sendQueue.removed', {}); };
  add('a');
  one.queue.sending(one.entry, item('w'));
  await stale();
  add('b');
  await stale();
  add('c');
  await flush();
  assert.deepEqual(one.ids(), ['a', 'b', 'c']);
  assert.deepEqual(one.stored().sort(), ['a', 'b', 'c', 'w']);
  assert.equal(one.queue.unconfirmed(one.entry, 'w'), true, 'the written message can still come back');
}));

test('a message removed and put back is not removed again by an older record of the removal', () => withQueue(async (PanelQueue) => {
  const memento = sharedMemento();
  let now = 1000;
  const one = makeWindow(PanelQueue, { memento, claimsDir: tempDir('test-queue-claims-') });
  one.queue.clock = () => now;
  one.queue.of(one.entry).queue.add(item('a', { manual: true }));
  one.queue.changed(one.entry);
  one.queue.remove(one.entry, 'a');
  const removal = memento.get('familiar.sendQueue.removed');
  now += 10;
  one.queue.undo(one.entry, 'a');
  await memento.update('familiar.sendQueue.removed', removal);
  one.queue.changed(one.entry);
  await flush();
  assert.deepEqual(one.ids(), ['a']);
}));

test('a removed message does not come back, and no other session loses its items, when the saved state reads back older', () => withQueue(async (PanelQueue) => {
  const memento = sharedMemento();
  const one = makeWindow(PanelQueue, { memento, claimsDir: tempDir('test-queue-claims-') });
  const other = { state: { sessionId: sid(2) }, disposed: false };
  const add = (entry, id) => { one.queue.of(entry).queue.add(item(id, { manual: true })); one.queue.changed(entry); };
  add(other, 'z');
  add(one.entry, 'a');
  add(one.entry, 'b');
  const before = memento.get('familiar.sendQueue');
  one.queue.remove(one.entry, 'a');
  // The older value comes back: it still has `a`, has no record of the removal, and lacks the other session.
  await memento.update('familiar.sendQueue', { [sid(1)]: before[sid(1)] });
  await memento.update('familiar.sendQueue.removed', {});
  add(one.entry, 'c');
  await flush();
  assert.deepEqual(one.stored(), ['b', 'c']);
  assert.deepEqual(memento.get('familiar.sendQueue')[sid(2)].map((i) => i.id), ['z']);
  await memento.update('familiar.sendQueue', { [sid(1)]: before[sid(1)] });
  one.queue.entries = new WeakMap();
  one.queue.onReady(one.entry);
  assert.deepEqual(one.ids().sort(), ['b', 'c'], 'a reload neither brings `a` back nor loses `c`');
}));
