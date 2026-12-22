'use strict';
// Compaction defects of the pre-release host review (2026-12-23): a typed /compact and Compact while working show progress and hold the queue,
// a hidden tab still sees the compaction end, and a re-keyed tab leaves no saved copy under the old session.
const test = require('node:test');
const assert = require('node:assert/strict');

const { waitFor } = require('./harness');
const { cleanup } = require('../core/helpers');
const { setup, sid, DOCS } = require('./panel-fixture');

test.after(cleanup);

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeInput(rowState = 'done') {
  const calls = [];
  const world = { rowState, records: [], result: { status: 'sent' } };
  const input = {
    available: true, calls, world, tracking: false,
    agentRow: async () => ({ jobId: 'aa000001', cwd: DOCS, state: world.rowState, row: { id: 'aa000001', kind: 'background', pid: 7, state: world.rowState, sessionId: sid(1), cwd: DOCS } }),
    records: async () => world.records,
    commands: async () => ({ names: new Set(['compact']), terminal: new Set() }),
    send: async (sessionId, text) => { calls.push(text); return world.result; },
    stop: async () => 'stopped', retry: async () => ({ status: 'sent' }), pressMode: async () => 'sent', reveal: async () => 'shown', rewind: async () => 'shown', addDir: async () => ({ status: 'sent' }), poll: async () => undefined,
  };
  return input;
}

const boundary = { type: 'system', subtype: 'compact_boundary', uuid: 'b1', timestamp: new Date().toISOString(), compactMetadata: { trigger: 'manual' } };

async function open(input) {
  const t = setup({ input, cli: () => ({ ok: true, version: '2.1.353' }) });
  const panel = await t.open(1);
  await waitFor(() => panel.got('composer.session').length > 0, 'the footer facts');
  const composer = t.panels.composer;
  composer.autoCompactDelayMs = 60000;
  return { t, panel, composer, entry: t.panels.entries.get(sid(1)) };
}

const compacting = (panel) => panel.got('composer.session').at(-1).compacting === true;
const items = (panel) => (panel.got('queue.items').at(-1) || { items: [] }).items;
const type = (panel, text, id) => panel.send({ v: 1, type: 'composer.send', text, clientId: id, attachments: [] });

test('a typed /compact shows the compaction and holds the next message until its boundary', async () => {
  const input = makeInput();
  const { t, panel, composer, entry } = await open(input);
  try {
    type(panel, '/compact keep the plan', 'c1');
    await waitFor(() => input.calls.length === 1, 'the command');
    await waitFor(() => compacting(panel), 'the compaction shows');
    type(panel, 'and then this', 'm1');
    await waitFor(() => items(panel).length === 1, 'held');
    await composer.queue.pump(entry);
    assert.deepEqual(input.calls, ['/compact keep the plan']);
    input.world.records = [boundary];
    await composer.refresh(entry);
    await composer.queue.pump(entry);
    assert.deepEqual(input.calls, ['/compact keep the plan', 'and then this']);
  } finally {
    t.cleanup();
  }
});

test('a /compact that was refused starts nothing', async () => {
  const input = makeInput();
  input.world.result = { status: 'refused', reason: 'waiting' };
  const { t, panel, composer, entry } = await open(input);
  try {
    type(panel, '/compact', 'c1');
    await waitFor(() => input.calls.length === 1, 'the command');
    await pause(50);
    await composer.refresh(entry);
    assert.equal(composer.state(entry).auto.phase, 'idle');
    assert.ok(!compacting(panel));
  } finally {
    t.cleanup();
  }
});

test('Compact while a turn runs holds the queue, shows progress once the turn ended, and releases at the boundary', async () => {
  const input = makeInput('working');
  const { t, panel, composer, entry } = await open(input);
  try {
    panel.send({ v: 1, type: 'composer.compact' });
    await waitFor(() => input.calls.length === 1, 'the queued command');
    await composer.refresh(entry, { maxAgeMs: 0 });
    assert.ok(!compacting(panel), 'the running turn is not a compaction');
    type(panel, 'after it', 'm1');
    await waitFor(() => items(panel).length === 1, 'held');
    await composer.queue.pump(entry);
    assert.equal(input.calls.length, 1);
    input.world.rowState = 'done';
    await composer.refresh(entry, { maxAgeMs: 0 });
    assert.ok(compacting(panel), 'the turn ended: the command compacts now');
    await composer.queue.pump(entry);
    assert.equal(input.calls.length, 1);
    input.world.records = [boundary];
    await composer.refresh(entry, { maxAgeMs: 0 });
    await composer.queue.pump(entry);
    assert.deepEqual(input.calls, ['/compact', 'after it']);
  } finally {
    t.cleanup();
  }
});

test('a hidden tab still sees the compaction end and releases what it holds', async () => {
  const input = makeInput();
  const { t, panel, composer, entry } = await open(input);
  try {
    composer.hiddenPollMs = 20;
    type(panel, '/compact', 'c1');
    await waitFor(() => compacting(panel), 'compacting');
    panel.hide();
    input.world.records = [boundary];
    await waitFor(() => composer.state(entry).auto.phase === 'idle', 'the boundary is seen while hidden', 2000);
  } finally {
    t.cleanup();
  }
});

test('a tab that follows /clear leaves no saved queue under the old session', async () => {
  const input = makeInput('working');
  const { t, panel, composer, entry } = await open(input);
  try {
    panel.send({ v: 1, type: 'composer.send', text: 'later', clientId: 'q1', attachments: [], queue: true });
    await waitFor(() => items(panel).length === 1, 'held');
    const saved = () => composer.memento.get('familiar.sendQueue') || {};
    assert.deepEqual(Object.keys(saved()), [sid(1)]);
    t.panels.sessions.moveTo(entry, { sessionId: sid(2), jobId: 'aa000002' });
    await waitFor(() => saved()[sid(2)] !== undefined, 'saved under the new session');
    assert.deepEqual(Object.keys(saved()), [sid(2)]);
  } finally {
    t.cleanup();
  }
});
