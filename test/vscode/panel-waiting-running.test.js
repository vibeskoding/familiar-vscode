'use strict';
// The waiting card and the calls that simply run (the card of 2026-12-25 that listed two long-running commands): with the approval hook covering
// the session, a call the hook decided and a tool call that opened while the hook watched and never asked are not what the dialog asks about.
// Fake gateway and transcript; the ledger is the real one (src/core/hook-asked.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { WaitingCards } = require('../../src/vscode/panel-waiting');
const card = require('../../src/core/card-model');
const { HookAsked, likelyAsking } = require('../../src/core/hook-asked');
const { fingerprint } = require('../../src/core/pending-call');

const SID = '00000000-0000-4000-8000-000000000001';
const WAITING = { kind: 'background', pid: 5, status: 'waiting', waitingFor: 'permission prompt', state: 'blocked' };
const POLL = { command: 'sleep 300' };
const ASKED = { command: 'cat RemoteFiles.kt' };
const TIMED_OUT = { command: 'git ls-files' };
const use = (id, name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const result = (id) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });

function setup({ covered = true, records, which }) {
  const world = { records: [...records], checks: 0, which: 0 };
  const asked = new HookAsked();
  const rec = { entry: { state: { cwd: '/w', sessionId: SID } }, store: new card.CardStore(), timers: new Map(), sessionId: SID, disposed: false };
  const waiting = new WaitingCards({
    gateway: {
      check: async () => { world.checks += 1; return { ok: true, jobId: 'aa000001', identified: Boolean(which) }; },
      answer: async () => ({ status: 'answered' }),
      which: which && (async (sessionId, calls) => { world.which += 1; return which(calls); }),
    },
    records: async () => world.records, enabled: () => true,
    life: { setTimeout: () => 1, clearTimeout: () => undefined },
    push: () => undefined, foldersOf: () => ['/w'], now: () => Date.parse('2026-12-24T17:12:00Z'),
    evidence: () => ({ covered, asked: asked.of(SID) }),
  });
  const settle = async () => { for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
  const look = async () => { waiting.consider(rec, [WAITING]); await settle(); };
  return { world, asked, rec, waiting, look };
}

const open = (rec) => rec.store.all().filter((c) => card.PENDING_STATES.includes(c.state));

test('ledger: per tool and input, an open or undecided request wins over a decided one; other sessions do not count', () => {
  const asked = new HookAsked();
  asked.asked('1-1', { sessionId: SID.toUpperCase(), toolName: 'Bash', toolInput: ASKED });
  asked.asked('2-2', { sessionId: SID, toolName: 'Bash', toolInput: TIMED_OUT });
  asked.asked('3-3', { sessionId: '00000000-0000-4000-8000-000000000002', toolName: 'Bash', toolInput: POLL });
  asked.ended('1-1', 'decided');
  asked.ended('2-2', 'timeout');
  asked.ended('9-9', 'decided');
  const { byPrint, byCall } = asked.of(SID);
  assert.equal(byPrint.get(fingerprint('Bash', ASKED)), 'decided');
  assert.equal(byPrint.get(fingerprint('Bash', TIMED_OUT)), 'undecided');
  assert.equal(byPrint.size, 2);
  assert.equal(byCall.size, 0, 'no request named its call');
  asked.asked('4-4', { sessionId: SID, toolName: 'Bash', toolInput: ASKED });
  assert.equal(asked.of(SID).byPrint.get(fingerprint('Bash', ASKED)), 'open');
  assert.equal(asked.of(undefined).byPrint.size, 0);
});

test('ledger: bounded, decided records go first, then the oldest; a malformed request is not kept', () => {
  const asked = new HookAsked({ max: 2 });
  for (const n of [1, 2, 3]) asked.asked(`${n}-1`, { sessionId: SID, toolName: 'Bash', toolInput: { command: `c${n}` } });
  asked.asked('x', { sessionId: SID });
  asked.asked('y', null);
  assert.deepEqual([...asked.byId.keys()], ['2-1', '3-1']);
  asked.ended('3-1', 'decided');
  asked.asked('4-1', { sessionId: SID, toolName: 'Bash', toolInput: { command: 'c4' } });
  assert.deepEqual([...asked.byId.keys()], ['2-1', '4-1'], 'the decided one went, not the older open one');
});

test('likelyAsking: only an open or undecided request points at a call; by tool_use id before tool and input', () => {
  const call = (id, name, input, kind = 'permission') => ({ id, name, input, kind, fingerprint: fingerprint(name, input) });
  const calls = [call('a', 'Bash', ASKED), call('b', 'Bash', POLL), call('c', 'Bash', TIMED_OUT), call('e', 'AskUserQuestion', {}, 'question')];
  const asked = new HookAsked();
  asked.asked('1', { sessionId: SID, toolName: 'Bash', toolInput: ASKED });
  asked.ended('1', 'decided');
  asked.asked('2', { sessionId: SID, toolName: 'Bash', toolInput: TIMED_OUT });
  asked.ended('2', 'timeout');
  assert.deepEqual(likelyAsking(calls, asked.of(SID)).map((c) => c.id), ['c']);
  asked.asked('3', { sessionId: SID, toolName: 'Bash', toolInput: TIMED_OUT, toolUseId: 'c' });
  asked.ended('3', 'decided');
  assert.deepEqual(likelyAsking(calls, asked.of(SID)).map((c) => c.id), [], 'the request that named c by id was decided');
  assert.deepEqual(likelyAsking([], asked.of(SID)), []);
});

test('the incident: one call allowed through the hook, two commands running, one call whose hook ran out: the card names that call, no key', async () => {
  const t = setup({ records: [] });
  await t.look();
  t.world.records.push(use('poll1', 'Bash', POLL), use('poll2', 'Bash', { command: 'sleep 560' }), use('allowed', 'Bash', ASKED), use('late', 'Bash', TIMED_OUT));
  t.asked.asked('1-1', { sessionId: SID, toolName: 'Bash', toolInput: ASKED });
  t.asked.ended('1-1', 'decided');
  t.asked.asked('2-2', { sessionId: SID, toolName: 'Bash', toolInput: TIMED_OUT });
  t.asked.ended('2-2', 'timeout');
  await t.look();
  await t.look();
  const cards = open(t.rec);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].callId, 'late');
  assert.equal(cards[0].why, 'several');
  assert.deepEqual(cards[0].keys, [], 'the key route needs the screen to tell the calls apart');
  assert.equal(t.world.checks, 0);
});

test('KN-1: while the row says the session waits, no evidence of the hook takes the card away or a call off it', async () => {
  const t = setup({ records: [] });
  await t.look();
  t.world.records.push(use('poll', 'Bash', POLL), use('allowed', 'Bash', ASKED));
  t.asked.asked('1-1', { sessionId: SID, toolName: 'Bash', toolInput: ASKED });
  t.asked.ended('1-1', 'decided');
  await t.look();
  await t.look();
  const [item] = open(t.rec);
  assert.ok(item, 'the card stays: the hook may have failed for the call that asks');
  assert.equal(item.why, 'several');
  assert.equal(item.callId, undefined, 'nothing points at one call');
});

test('a session the hook does not cover lists every call with none named', async () => {
  const t = setup({ covered: false, records: [] });
  await t.look();
  t.world.records.push(use('poll', 'Bash', POLL), use('other', 'Bash', TIMED_OUT));
  t.asked.asked('2-2', { sessionId: SID, toolName: 'Bash', toolInput: TIMED_OUT });
  t.asked.ended('2-2', 'timeout');
  await t.look();
  await t.look();
  const cards = open(t.rec);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].why, 'several');
  assert.equal(cards[0].callId, undefined);
});

test('one call left open: it gets the usual card, checked, Deny only while not identified', async () => {
  const t = setup({ records: [] });
  await t.look();
  t.world.records.push(use('poll', 'Bash', POLL), result('poll'), use('late', 'Bash', TIMED_OUT));
  t.asked.asked('2-2', { sessionId: SID, toolName: 'Bash', toolInput: TIMED_OUT });
  t.asked.ended('2-2', 'timeout');
  await t.look();
  await t.look();
  const [item] = open(t.rec);
  assert.equal(item.callId, 'late');
  assert.deepEqual(item.keys, ['no']);
  assert.ok(t.world.checks >= 1);
});

test('several open calls and the screen shows the dialog of one: the card is that call\'s, checked, with Allow once identified', async () => {
  const t = setup({ covered: false, records: [], which: (calls) => { const call = calls.find((c) => c.id === 'late'); return call && { call, signature: { tool: 'Bash' } }; } });
  await t.look();
  t.world.records.push(use('poll', 'Bash', POLL), use('late', 'Bash', TIMED_OUT));
  await t.look();
  await t.look();
  const [item] = open(t.rec);
  assert.equal(item.callId, 'late');
  assert.equal(item.why, undefined);
  assert.deepEqual(item.keys, ['once', 'no']);
  assert.ok(t.world.which >= 1 && t.world.checks >= 1);
});

test('several open calls and the screen names none (or a question is shown for a permission row): the notice, no key', async () => {
  const none = setup({ covered: false, records: [], which: () => undefined });
  await none.look();
  none.world.records.push(use('poll', 'Bash', POLL), use('late', 'Bash', TIMED_OUT));
  await none.look();
  await none.look();
  assert.deepEqual(open(none.rec)[0].keys, []);
  assert.equal(open(none.rec)[0].why, 'several');
  const wrongKind = setup({ covered: false, records: [], which: (calls) => ({ call: { ...calls[0], kind: 'question' }, signature: {} }) });
  await wrongKind.look();
  wrongKind.world.records.push(use('poll', 'Bash', POLL), use('late', 'Bash', TIMED_OUT));
  await wrongKind.look();
  await wrongKind.look();
  assert.deepEqual(open(wrongKind.rec)[0].keys, []);
});
