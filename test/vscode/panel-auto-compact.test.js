'use strict';
// Auto-compact on "Prompt is too long", on the host side (src/core/auto-compact.js driven by src/vscode/panel-composer.js), against a fake input
// channel and records in the shapes the spike found (docs/chat-panel/spikes/compaction.md, 2026-12-22). No CLI, no real ~/.claude.
const test = require('node:test');
const assert = require('node:assert/strict');

const { waitFor } = require('./harness');
const { cleanup } = require('../core/helpers');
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
    rewind: async () => 'shown',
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

test('a "Prompt is too long" error the CLI did not handle gets /compact once, then the failed message as a visible queued item; the same error is never answered twice', async () => {
  const { t, panel, input, entry, composer } = await openWith([userRec('please review this huge paste', 'u1'), tooLongRec()]);
  try {
    await composer.refresh(entry);
    await waitFor(() => input.calls.send.length >= 2, '/compact and the queued message');
    assert.equal(input.calls.send[0][1], '/compact');
    assert.equal(input.calls.send[1][1], 'please review this huge paste');
    const queued = panel.got('input.pending').flatMap((m) => m.items).filter((i) => i.text === 'please review this huge paste');
    assert.equal(queued.length, 1);
    assert.equal(queued[0].state, 'queued');
    assert.equal(input.calls.send[1][2], queued[0].clientId);
    await waitFor(() => panel.got('composer.session').some((m) => m.compacting === true), 'the footer says compacting');
    for (let i = 0; i < 3; i += 1) await composer.refresh(entry);
    await pause(SETTLE_MS);
    assert.equal(input.calls.send.length, 2);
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
    await waitFor(() => input.calls.send.length >= 2, 'compact sent');
    await waitFor(() => panel.got('composer.notice').some((n) => n.action === 'compact'), 'the failure after an idle session with no boundary');
    assert.match(panel.got('composer.notice').find((n) => n.action === 'compact').text, /did not finish/);
    await waitFor(() => panel.got('composer.session').at(-1).compacting === false, 'compacting ends');
  } finally {
    t.cleanup();
  }
  const ok = await openWith([userRec('y', 'u1'), tooLongRec('Prompt is too long', 'err9')]);
  try {
    await ok.composer.refresh(ok.entry);
    await waitFor(() => ok.input.calls.send.length >= 2, 'compact sent');
    ok.input.state.records = [...ok.input.state.records, boundaryRec('b9')];
    await ok.composer.refresh(ok.entry);
    await waitFor(() => ok.panel.got('composer.session').at(-1).compacting === false, 'done on the boundary');
    assert.equal(ok.panel.got('composer.notice').filter((n) => n.action === 'compact').length, 0, 'no failure note');
  } finally {
    ok.t.cleanup();
  }
});
