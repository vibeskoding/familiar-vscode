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
