'use strict';
// The waiting card and the calls that simply run (the card of 2026-12-25 that listed two long-running commands): with the approval hook covering
// the session, a call the hook decided and a tool call that opened while the hook watched and never asked are not what the dialog asks about.
// Fake gateway and transcript; the ledger is the real one (src/core/hook-asked.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { WaitingCards } = require('../../src/vscode/panel-waiting');
const card = require('../../src/core/card-model');
const { HookAsked, candidates } = require('../../src/core/hook-asked');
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

test('ledger: a decided request runs, an undecided one is asked in the CLI dialog, an open one may be; other sessions do not count', () => {
  const asked = new HookAsked();
  asked.asked('1-1', { sessionId: SID.toUpperCase(), toolName: 'Bash', toolInput: ASKED });
  asked.asked('2-2', { sessionId: SID, toolName: 'Bash', toolInput: TIMED_OUT });
  asked.asked('3-3', { sessionId: '00000000-0000-4000-8000-000000000002', toolName: 'Bash', toolInput: POLL });
  asked.ended('1-1', 'decided');
  asked.ended('2-2', 'timeout');
  asked.ended('9-9', 'decided');
  const of = asked.of(SID);
  assert.equal(of.get(fingerprint('Bash', ASKED)), 'decided');
  assert.equal(of.get(fingerprint('Bash', TIMED_OUT)), 'undecided');
  assert.equal(of.size, 2);
  // The same call asked again: the later open request wins over the decided one.
  asked.asked('4-4', { sessionId: SID, toolName: 'Bash', toolInput: ASKED });
  assert.equal(asked.of(SID).get(fingerprint('Bash', ASKED)), 'open');
  assert.equal(asked.of(undefined).size, 0);
});

test('ledger: bounded, the oldest request goes first; a malformed request is not kept', () => {
  const asked = new HookAsked({ max: 2 });
  for (const n of [1, 2, 3]) asked.asked(`${n}-1`, { sessionId: SID, toolName: 'Bash', toolInput: { command: `c${n}` } });
  asked.asked('x', { sessionId: SID });
  asked.asked('y', null);
  assert.deepEqual([...asked.byId.keys()], ['2-1', '3-1']);
});

test('candidates: decided out, a never-asked tool call out unless it was open before the window watched, questions always kept', () => {
  const call = (id, name, input, kind = 'permission') => ({ id, name, input, kind, fingerprint: fingerprint(name, input) });
  const calls = [call('a', 'Bash', ASKED), call('b', 'Bash', POLL), call('c', 'Bash', TIMED_OUT), call('d', 'Task', { prompt: 'p' }), call('e', 'AskUserQuestion', {}, 'question'), call('f', 'Bash', { command: 'old' })];
  const asked = new Map([[fingerprint('Bash', ASKED), 'decided'], [fingerprint('Bash', TIMED_OUT), 'undecided']]);
  assert.deepEqual(candidates(calls, asked, new Set(['f'])).map((c) => c.id), ['c', 'e', 'f']);
  assert.deepEqual(candidates([], asked, new Set()), []);
});

test('the incident: one call allowed through the hook, two commands running, one call whose hook ran out: the card names that call, with no key', async () => {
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
  assert.deepEqual(cards[0].keys, [], 'the key route needs one open call in the whole session');
  assert.equal(t.world.checks, 0);
});

test('every open call runs: no card claims the session waits, and a card already shown is retired once the hook decided', async () => {
  const t = setup({ records: [] });
  await t.look();
  t.world.records.push(use('poll', 'Bash', POLL), use('allowed', 'Bash', ASKED));
  t.asked.asked('1-1', { sessionId: SID, toolName: 'Bash', toolInput: ASKED });
  t.asked.ended('1-1', 'decided');
  await t.look();
  await t.look();
  assert.equal(open(t.rec).length, 0, 'no card for running calls');
  const u = setup({ records: [] });
  await u.look();
  u.world.records.push(use('poll', 'Bash', POLL), use('allowed', 'Bash', ASKED));
  u.asked.asked('1-1', { sessionId: SID, toolName: 'Bash', toolInput: ASKED });
  await u.look();
  await u.look();
  assert.equal(open(u.rec).length, 1, 'the open hook request may be the dialog: the card stays');
  u.asked.ended('1-1', 'decided');
  await u.look();
  assert.equal(open(u.rec).length, 0, 'answered through the hook: the card goes');
});

test('a session the hook does not cover keeps every call on the card (nothing is known about its dialogs)', async () => {
  const t = setup({ covered: false, records: [] });
  await t.look();
  t.world.records.push(use('poll', 'Bash', POLL), use('other', 'Bash', ASKED));
  await t.look();
  await t.look();
  const cards = open(t.rec);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].why, 'several');
  assert.equal(cards[0].callId, undefined);
});

test('calls open at the first look are kept: their requests may have come and gone before this window watched', async () => {
  const t = setup({ records: [use('poll', 'Bash', POLL), use('old', 'Bash', { command: 'make' })] });
  await t.look();
  await t.look();
  const cards = open(t.rec);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].why, 'several');
  assert.equal(cards[0].callId, undefined, 'two candidates: none is named');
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
