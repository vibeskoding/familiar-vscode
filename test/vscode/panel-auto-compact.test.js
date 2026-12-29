'use strict';
// Auto-compact on "Prompt is too long", on the host side (src/core/auto-compact.js driven by src/vscode/panel-composer.js), against a fake input
// channel and records in the shapes the spike found (docs/chat-panel/spikes/compaction.md, 2026-12-22). No CLI, no real ~/.claude.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { waitFor } = require('./harness');
const { cleanup, tempDir } = require('../core/helpers');
const { createClaims } = require('../../src/core/auto-compact-claims');
const { setup, sid, DOCS } = require('./panel-fixture');

test.after(cleanup);

const NOW = Date.now();
const SHORT_WAIT_MS = 40;
const SETTLE_MS = 150;

function makeInput(records) {
  const calls = { send: [] };
  const state = {
    records,
    row: { jobId: 'aa000001', cwd: DOCS, state: 'done', waitingFor: undefined, row: { id: 'aa000001', kind: 'background', pid: 7, state: 'done', sessionId: sid(1), cwd: DOCS } },
    sendResult: { status: 'sent' },
  };
  const input = {
    available: true, calls, state,
    get tracking() { return false; },
    agentRow: async () => state.row,
    records: async () => state.records,
    commands: async () => ({ names: new Set(['compact']), terminal: new Set() }),
    send: async (sessionId, text, options) => { calls.send.push([sessionId, text, options && options.clientId]); return state.sendResult; },
    stop: async () => 'stopped',
    retry: async () => ({ status: 'sent' }),
    pressMode: async () => 'sent',
    reveal: async () => 'shown',
    sendNow: async () => ({ status: 'sent' }),
    takeBack: async () => ({ status: 'nothing' }),
    addDir: async () => ({ status: 'sent' }),
    poll: async () => undefined,
  };
  return input;
}

const userRec = (text, uuid) => ({ type: 'user', uuid, timestamp: new Date(NOW - 30000).toISOString(), message: { role: 'user', content: text } });
const tooLongRec = (text = 'Prompt is too long', uuid = 'err1') => ({ type: 'assistant', uuid, timestamp: new Date(NOW - 20000).toISOString(), isApiErrorMessage: true, error: 'invalid_request', message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text }] } });
const boundaryRec = (uuid) => ({ type: 'system', subtype: 'compact_boundary', uuid, timestamp: new Date(NOW).toISOString(), compactMetadata: { trigger: 'auto', preTokens: 190000, postTokens: 12000 } });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function openWith(records) {
  const input = makeInput(records);
  const t = setup({ input, cli: () => ({ ok: true, version: '2.1.353' }) });
  const panel = await t.open(1);
  await waitFor(() => panel.got('composer.session').length > 0, 'the footer facts');
  const composer = t.panels.composer;
  composer.autoCompactDelayMs = SHORT_WAIT_MS;
  return { t, input, panel, entry: t.panels.entries.get(sid(1)), composer };
}

const heldItems = (panel) => (panel.got('queue.items').at(-1) || { items: [] }).items;

test('a "Prompt is too long" error the CLI did not handle gets /compact once, the failed message is a held item that goes out only after the compaction ends; the same error is never answered twice', async () => {
  const { t, panel, input, entry, composer } = await openWith([userRec('please review this huge paste', 'u1'), tooLongRec()]);
  try {
    await composer.refresh(entry);
    await waitFor(() => input.calls.send.length >= 1 && heldItems(panel).length === 1, '/compact and the held message');
    composer.autoCompactDelayMs = 60000; // the compaction takes its time
    assert.deepEqual(input.calls.send.map((c) => c[1]), ['/compact'], '/compact is typed, the message is not');
    assert.equal(heldItems(panel)[0].text, 'please review this huge paste');
    await waitFor(() => panel.got('composer.session').some((m) => m.compacting === true), 'the footer says compacting');
    await composer.queue.pump(entry);
    for (let i = 0; i < 3; i += 1) await composer.refresh(entry);
    await pause(SETTLE_MS);
    assert.equal(input.calls.send.length, 1, 'the compaction runs: nothing is released, even while the listing says idle');
    input.state.records = [userRec('please review this huge paste', 'u1'), tooLongRec(), boundaryRec('b9')];
    await composer.refresh(entry);
    await composer.queue.pump(entry);
    await waitFor(() => input.calls.send.length === 2, 'the held message');
    assert.equal(input.calls.send[1][1], 'please review this huge paste');
    assert.deepEqual(heldItems(panel), []);
    for (let i = 0; i < 3; i += 1) await composer.refresh(entry);
    await pause(SETTLE_MS);
    assert.equal(input.calls.send.length, 2);
  } finally {
    t.cleanup();
  }
});

test('a /compact that takes long to reach the CLI is no failed compaction: the idle clock starts once it is typed', async () => {
  const tooLong = [userRec('too big', 'u1'), tooLongRec()];
  const answered = [userRec('hi', 'u1')];
  const byHand = {
    'the error': [tooLong, ({ composer, entry }) => composer.refresh(entry)],
    'the menu': [answered, ({ composer, entry }) => composer.compact(entry)],
    'the box': [answered, ({ panel }) => panel.send({ v: 1, type: 'composer.send', text: '/compact', clientId: 'c1', attachments: [] })],
  };
  for (const [from, [records, start]] of Object.entries(byHand)) {
    const world = await openWith(records);
    const { t, panel, input, entry, composer } = world;
    try {
      let typed;
      const plain = input.send;
      input.send = async (...args) => {
        await plain(...args);
        return new Promise((resolve) => { typed = () => resolve({ status: 'sent' }); });
      };
      const failed = () => panel.got('composer.notice').some((n) => n.action === 'compact');
      Promise.resolve(start(world)).catch(() => undefined);
      await waitFor(() => typed, `/compact on its way from ${from}`);
      for (let i = 0; i < 4; i += 1) {
        await composer.refresh(entry);
        await pause(SHORT_WAIT_MS);
      }
      assert.equal(failed(), false, from);
      assert.equal(panel.got('composer.session').at(-1).compacting, true, from);
      typed();
      await waitFor(failed, `${from}: typed, idle and without a boundary, it has failed`);
    } finally {
      t.cleanup();
    }
  }
});

test('the failed message can be edited or removed while the compaction runs, and stays held, never sent by itself, when the compaction fails', async () => {
  const { t, panel, input, entry, composer } = await openWith([userRec('too big', 'u1'), tooLongRec()]);
  try {
    await composer.refresh(entry);
    await waitFor(() => heldItems(panel).length === 1, 'the held message');
    const [held] = heldItems(panel);
    panel.send({ v: 1, type: 'queue.edit', id: held.id, text: 'smaller' });
    await waitFor(() => heldItems(panel)[0].text === 'smaller', 'the edit');
    await waitFor(() => panel.got('composer.notice').some((n) => n.action === 'compact'), 'the compaction failed');
    await composer.queue.pump(entry);
    await pause(SETTLE_MS);
    assert.deepEqual(input.calls.send.map((c) => c[1]), ['/compact']);
    assert.equal(heldItems(panel).length, 1);
    panel.send({ v: 1, type: 'queue.remove', id: held.id });
    await waitFor(() => heldItems(panel).length === 0, 'removed');
    assert.equal(input.calls.send.length, 1);
  } finally {
    t.cleanup();
  }
});

test('a /compact that was never typed leaves no held copy of the message', async () => {
  const { t, panel, input, entry, composer } = await openWith([userRec('x', 'u1'), tooLongRec()]);
  try {
    input.state.sendResult = { status: 'failed' };
    await composer.refresh(entry);
    await waitFor(() => panel.got('composer.notice').some((n) => n.action === 'compact'), 'the failure note');
    assert.deepEqual(heldItems(panel), []);
    assert.deepEqual(input.calls.send.map((c) => c[1]), ['/compact']);
  } finally {
    t.cleanup();
  }
});

test('the CLI compacts by itself (a boundary after the error): Familiar adds nothing', async () => {
  const { t, input, entry, composer } = await openWith([userRec('x', 'u1'), tooLongRec(), boundaryRec('b1')]);
  try {
    await composer.refresh(entry);
    await pause(SETTLE_MS);
    assert.equal(input.calls.send.length, 0);
  } finally {
    t.cleanup();
  }
});

test('the CLI already tried and failed: no /compact, one error note with a Compact now retry', async () => {
  const { t, panel, input, entry, composer } = await openWith([userRec('x', 'u1'), tooLongRec('Prompt is too long · automatic compaction failed: model unavailable')]);
  try {
    await composer.refresh(entry);
    await waitFor(() => panel.got('composer.notice').some((n) => n.action === 'compact'), 'the failure note');
    const note = panel.got('composer.notice').find((n) => n.action === 'compact');
    assert.equal(note.tone, 'error');
    assert.match(note.text, /Compaction failed/);
    assert.equal(input.calls.send.length, 0);
    for (let i = 0; i < 2; i += 1) await composer.refresh(entry);
    assert.equal(panel.got('composer.notice').filter((n) => n.action === 'compact').length, 1, 'reported once');
  } finally {
    t.cleanup();
  }
});

test('the setting off leaves the error alone; a message with an image is compacted for but never queued again', async () => {
  const off = await openWith([userRec('x', 'u1'), tooLongRec()]);
  try {
    off.composer.autoCompactOn = () => false;
    await off.composer.refresh(off.entry);
    await pause(SETTLE_MS);
    assert.equal(off.input.calls.send.length, 0);
  } finally {
    off.t.cleanup();
  }
  const withImage = { type: 'user', uuid: 'u2', message: { role: 'user', content: [{ type: 'text', text: 'see' }, { type: 'image', source: { type: 'base64', data: 'AA' } }] } };
  const img = await openWith([withImage, tooLongRec('Prompt is too long', 'err2')]);
  try {
    await img.composer.refresh(img.entry);
    await waitFor(() => img.input.calls.send.length >= 1, '/compact');
    await pause(SETTLE_MS);
    assert.deepEqual(img.input.calls.send.map((c) => c[1]), ['/compact'], 'an image message is never sent again');
  } finally {
    img.t.cleanup();
  }
});

test('a compaction that never writes a boundary ends as a failure once the session is idle; a boundary ends it as done', async () => {
  const { t, panel, input, entry, composer } = await openWith([userRec('x', 'u1'), tooLongRec()]);
  try {
    await composer.refresh(entry);
    await waitFor(() => input.calls.send.length >= 1, 'compact sent');
    await waitFor(() => panel.got('composer.notice').some((n) => n.action === 'compact'), 'the failure after an idle session with no boundary');
    assert.match(panel.got('composer.notice').find((n) => n.action === 'compact').text, /did not finish/);
    await waitFor(() => panel.got('composer.session').at(-1).compacting === false, 'compacting ends');
  } finally {
    t.cleanup();
  }
  const ok = await openWith([userRec('y', 'u1'), tooLongRec('Prompt is too long', 'err9')]);
  try {
    await ok.composer.refresh(ok.entry);
    await waitFor(() => ok.input.calls.send.length >= 1, 'compact sent');
    ok.input.state.records = [...ok.input.state.records, boundaryRec('b9')];
    await ok.composer.refresh(ok.entry);
    await waitFor(() => ok.panel.got('composer.session').at(-1).compacting === false, 'done on the boundary');
    assert.equal(ok.panel.got('composer.notice').filter((n) => n.action === 'compact').length, 0, 'no failure note');
  } finally {
    ok.t.cleanup();
  }
});

test('once per error across tabs, reloads and windows: a second opening that shares the claims folder sends nothing', async () => {
  const dir = path.join(tempDir('test-auto-claims-'), 'auto-compact');
  const records = [userRec('x', 'u1'), tooLongRec()];
  const first = await openWith(records);
  first.composer.claims = createClaims(dir);
  try {
    await first.composer.refresh(first.entry);
    await waitFor(() => first.input.calls.send.length >= 1, 'the first window sends');
  } finally {
    first.t.cleanup();
  }
  const second = await openWith(records);
  second.composer.claims = createClaims(dir);
  try {
    await second.composer.refresh(second.entry);
    await pause(SETTLE_MS);
    await second.composer.refresh(second.entry);
    assert.equal(second.input.calls.send.length, 0, 'the reopened tab does not send again');
    assert.equal(second.panel.got('composer.session').at(-1).compacting, false);
  } finally {
    second.t.cleanup();
  }
});

test('claims: exactly one of many concurrent callers wins; a folder that cannot be written claims nothing', async () => {
  const root = tempDir('test-auto-claims-race-');
  const dir = path.join(root, 'auto-compact');
  const wins = await Promise.all(Array.from({ length: 20 }, () => createClaims(dir).claim('s', 'k')));
  assert.equal(wins.filter(Boolean).length, 1);
  fs.writeFileSync(path.join(root, 'file'), '');
  assert.equal(await createClaims(path.join(root, 'file', 'sub')).claim('s', 'k'), false);
});

test('a compaction Familiar started is named for the page ("Auto-compacted" though the CLI records it as manual), also after a reopen', async () => {
  const dir = path.join(tempDir('test-auto-claims-own-'), 'auto-compact');
  const records = [userRec('y', 'u1'), tooLongRec()];
  const first = await openWith(records);
  first.composer.claims = createClaims(dir);
  const manual = { ...boundaryRec('ours'), compactMetadata: { trigger: 'manual', preTokens: 190000 } };
  try {
    await first.composer.refresh(first.entry);
    await waitFor(() => first.input.calls.send.length >= 1, 'compact sent');
    assert.deepEqual(first.panel.got('composer.session').at(-1).ownCompactions, []);
    first.input.state.records = [...records, manual];
    await first.composer.refresh(first.entry);
    await waitFor(() => first.panel.got('composer.session').at(-1).ownCompactions.includes('ours'), 'the boundary is ours');
  } finally {
    first.t.cleanup();
  }
  const second = await openWith([...records, manual, userRec('later', 'u9')]);
  second.composer.claims = createClaims(dir);
  try {
    await second.composer.refresh(second.entry);
    assert.deepEqual(second.panel.got('composer.session').at(-1).ownCompactions, ['ours']);
    assert.equal(second.input.calls.send.length, 0);
  } finally {
    second.t.cleanup();
  }
});

test('the failed message is held and sent whole, however long, with nothing added', async () => {
  const long = 'z'.repeat(1000000);
  const records = [userRec(long, 'u1'), tooLongRec()];
  const { t, panel, input, entry, composer } = await openWith(records);
  try {
    await composer.refresh(entry);
    await waitFor(() => input.calls.send.length >= 1 && heldItems(panel).length === 1, 'compact and the held message');
    composer.autoCompactDelayMs = 60000;
    assert.equal(heldItems(panel)[0].text, long);
    input.state.records = [...records, boundaryRec('b1')];
    await composer.refresh(entry);
    await composer.queue.pump(entry);
    await waitFor(() => input.calls.send.length === 2, 'the message');
    assert.equal(input.calls.send[1][1], long);
  } finally {
    t.cleanup();
  }
});

test('the session menu offers Compact Conversation to a live session only; choosing it types /compact, and a session that is not live says why', async () => {
  const { t, panel, input, entry, composer } = await openWith([userRec('x', 'u1')]);
  try {
    await composer.refresh(entry);
    await waitFor(() => panel.got('controls').some((m) => m.compact === 'enabled'), 'the menu item is offered');
    panel.send({ v: 1, type: 'menu.run', item: 'compact' });
    await waitFor(() => input.calls.send.length === 1, '/compact');
    assert.equal(input.calls.send[0][1], '/compact');
    input.state.row = undefined;
    await composer.refresh(entry);
    await waitFor(() => panel.got('controls').at(-1).compact === 'none', 'no live session: the item is off');
    const before = panel.got('composer.notice').length;
    panel.send({ v: 1, type: 'composer.compact' });
    await waitFor(() => panel.got('composer.notice').length > before, 'a note instead of silence');
    assert.equal(input.calls.send.length, 1);
  } finally {
    t.cleanup();
  }
});

for (const [name, change] of [
  ['fails', (input) => { input.state.sendResult = { status: 'failed' }; }],
  ['is refused because the session waits', (input) => { input.state.sendResult = { status: 'refused', reason: 'waiting' }; }],
  ['finds no live job', (input) => { input.state.sendResult = { status: 'noLive' }; }],
]) {
  test(`Compact whose send ${name} leaves no compaction behind: the next message is not held`, async () => {
    const { t, input, entry, composer } = await openWith([userRec('hello', 'u1')]);
    try {
      change(input);
      await composer.compact(entry);
      assert.deepEqual(input.calls.send.map((c) => c[1]), ['/compact']);
      assert.equal(composer.state(entry).auto.phase, 'idle');
      assert.equal(await composer.queue.shouldHold(entry, 'hello'), false);
    } finally {
      t.cleanup();
    }
  });
}

test('Compact that was typed is watched, and holds the next message', async () => {
  const { t, entry, composer } = await openWith([userRec('hello', 'u1')]);
  try {
    composer.autoCompactDelayMs = 60000;
    await composer.compact(entry);
    assert.equal(composer.state(entry).auto.phase, 'compacting');
    assert.equal(await composer.queue.shouldHold(entry, 'hello'), true);
  } finally {
    t.cleanup();
  }
});

test('the job stops while it compacts: the compaction ends as failed, is said once, and nothing is held any more', async () => {
  const { t, panel, input, entry, composer } = await openWith([userRec('hello', 'u1')]);
  try {
    composer.autoCompactDelayMs = 60000;
    await composer.compact(entry);
    const { row } = input.state;
    // A listing that fails says nothing about the job.
    input.agentRow = async () => { throw new Error('the listing failed'); };
    await composer.refresh(entry, { maxAgeMs: 0 });
    assert.equal(composer.state(entry).auto.phase, 'compacting');
    input.agentRow = async () => input.state.row;
    input.state.row = undefined;
    for (let i = 0; i < 3; i += 1) await composer.refresh(entry, { maxAgeMs: 0 });
    assert.equal(composer.state(entry).auto.phase, 'idle');
    assert.equal(panel.got('composer.session').at(-1).compacting, false);
    assert.equal(panel.got('composer.notice').filter((m) => /Compaction did not finish/.test(m.text)).length, 1);
    input.state.row = row;
    assert.equal(await composer.queue.shouldHold(entry, 'hello'), false);
  } finally {
    t.cleanup();
  }
});

test('the job ends right after its compaction: that is a compaction that worked, and a hidden tab reads both ends too', async () => {
  for (const [records, notes] of [[[userRec('hello', 'u1'), boundaryRec('b1')], 0], [[userRec('hello', 'u1')], 1]]) {
    const { t, panel, input, entry, composer } = await openWith([userRec('hello', 'u1')]);
    try {
      composer.autoCompactDelayMs = 60000;
      composer.hiddenPollMs = 10;
      await composer.compact(entry);
      await pause(SHORT_WAIT_MS);
      composer.onVisible(entry, false);
      Object.assign(input.state, { records, row: undefined });
      await waitFor(() => composer.state(entry).auto.phase === 'idle', 'the end of the compaction');
      assert.equal(panel.got('composer.notice').filter((m) => /Compaction did not finish/.test(m.text)).length, notes);
    } finally {
      t.cleanup();
    }
  }
});
