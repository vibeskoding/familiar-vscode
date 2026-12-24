'use strict';
// The key route with several open calls, against the scenarios of the security review of 2026-12-25 (.cache/20261225_sec-keyroute, KR-1 to
// KR-4 and KN-1): the screen is read last, a key that grants needs every other call settled by tool_use id, a key that another call took is
// reported, the sub-agent title is bound to the call's agent, and the matcher fails closed where it cannot tell. Fixture screens of CLI 2.1.357.
const test = require('node:test');
const assert = require('node:assert/strict');
const { dialogReader } = require('../../src/core/dialog-reader');
const { AnswerGateway } = require('../../src/core/answer-gateway');
const { fingerprint } = require('../../src/core/pending-call');
const { matchDialog } = require('../../src/core/dialog-signatures');
const { HookAsked, likelyAsking } = require('../../src/core/hook-asked');
const FIX = require('../fixtures/dialogs-2.1.357.json');

const BASH = FIX.bash;
const SUB = FIX.subagent;
const CMD = 'echo famspike-hello > out1.txt';
const SID = '11111111-2222-4333-8444-555555555555';

const clone = (s) => JSON.parse(JSON.stringify(s));
/** `screen` with the row that reads `from` replaced by `to` (one row or several). */
function swap(screen, from, to) {
  const s = clone(screen);
  const i = s.rows.findIndex((r) => r && r.text && r.text.trim() === from);
  assert.ok(i >= 0, `row not found: ${from}`);
  const r = s.rows[i];
  const lead = r.text.match(/^\s*/)[0];
  if (Array.isArray(to)) s.rows.splice(i, 1, ...to.map((t) => ({ ...r, text: lead + t })));
  else r.text = lead + to;
  return s;
}
const call = (id, command, extra = {}) => {
  const input = { command };
  return { id, name: 'Bash', input, kind: 'permission', fingerprint: fingerprint('Bash', input), ...extra };
};
function readerOn(holder) {
  return dialogReader({
    row: async () => ({ jobId: 'aa000001', cwd: '/w', row: { pid: 77 } }), claudePath: () => '/bin/claude', cliVersion: () => '2.1.357', platform: 'linux',
    spawnPlan: async (file, args) => ({ file, args }), size: async () => ({ cols: holder.screen.cols, rows: 40 }), launchOf: (l) => l,
    look: async ({ match }) => match(holder.screen.rows, holder.screen.cols),
  });
}

/**
 * The race of KR-1: calls A and B are open, A's dialog is on the screen for the first look; the user answers A elsewhere during the pre-flight
 * right before the key (its `needs` read), so B's queued dialog is up when the key would go. `settled` is the hook evidence of the gateway.
 */
function race({ settled, switchAt = 2, after } = {}) {
  const A = call('A', CMD);
  const B = call('B', 'rm -rf build');
  const holder = { screen: BASH };
  const reader = readerOn(holder);
  const written = [];
  const open = { ids: ['A', 'B'] };
  let reads = 0;
  const channel = {
    row: async () => ({ jobId: 'aa000001', row: { status: 'waiting', waitingFor: 'permission prompt', startedAt: 0 } }),
    answer: async (sessionId, planned, { preflight, confirm }) => {
      const first = await preflight({ maxAgeMs: 2000 });
      if (!first.ok) return { status: 'refused', reason: first.reason };
      const last = await preflight({ maxAgeMs: 0, fresh: true });
      if (!last.ok) return { status: 'refused', reason: last.reason };
      written.push({ frame: planned.frame, onScreen: holder.screen === BASH ? 'A' : 'B' });
      if (after) after(open);
      return (await confirm()) ? { status: 'answered' } : { status: 'unconfirmed' };
    },
  };
  const calls = () => [A, B].filter((c) => open.ids.includes(c.id));
  const gateway = new AnswerGateway({
    channel, cliVersion: () => '2.1.357',
    open: { list: async () => ({ calls: calls(), complete: true }), answered: async (sessionId, id) => !open.ids.includes(id) },
    shown: (sessionId, cs) => reader.readAny(sessionId, cs),
    signature: (sessionId, c) => reader.read(sessionId, c),
    needs: async () => {
      reads += 1;
      if (reads === switchAt) holder.screen = swap(BASH, CMD, 'rm -rf build');
      return undefined;
    },
  });
  if (settled) gateway.setEvidence(settled);
  const card = { id: `card-${Math.random()}`, kind: 'permission', callId: 'A', fingerprint: A.fingerprint };
  return { gateway, card, written, holder };
}

test('KR-1: B\'s dialog comes up between the look and the key: Esc for A is not written (the screen is read last)', async () => {
  const { gateway, card, written } = race();
  const res = await gateway.answer('s', card, { choice: 'no' });
  assert.equal(res.status, 'refused');
  assert.equal(res.reason, 'call');
  assert.deepEqual(written, []);
});

test('KR-1: among several calls Allow is not planned without hook evidence that the others are settled; with it, the race still writes nothing', async () => {
  const bare = race({ switchAt: 99 });
  assert.equal((await bare.gateway.answer('s', bare.card, { choice: 'once' })).reason, 'identity');
  assert.deepEqual(bare.written, []);
  const proven = race({ settled: (sessionId, ids) => ids.every((id) => id === 'B') });
  const res = await proven.gateway.answer('s', proven.card, { choice: 'once' });
  assert.equal(res.reason, 'call');
  assert.deepEqual(proven.written, []);
});

test('KR-1: with the others settled and the screen unchanged, Allow among several calls writes one "1"; evidence that misses a call grants nothing', async () => {
  const proven = race({ settled: (sessionId, ids) => ids.length === 1 && ids[0] === 'B', switchAt: 99, after: (open) => { open.ids = ['B']; } });
  assert.equal((await proven.gateway.answer('s', proven.card, { choice: 'once' })).status, 'answered');
  assert.deepEqual(proven.written, [{ frame: '1', onScreen: 'A' }]);
  const partial = race({ settled: () => false, switchAt: 99 });
  assert.equal((await partial.gateway.answer('s', partial.card, { choice: 'once' })).reason, 'identity');
  const thrown = race({ settled: () => { throw new Error('x'); }, switchAt: 99 });
  assert.equal((await thrown.gateway.answer('s', thrown.card, { choice: 'once' })).reason, 'identity');
});

test('KR-1: the key went out and another call resolved while the card\'s call stays open: misdirected, and the card cannot send again', async () => {
  const { gateway, card, written } = race({ switchAt: 99, after: (open) => { open.ids = ['A']; } });
  const res = await gateway.answer('s', card, { choice: 'no' });
  assert.equal(res.status, 'misdirected');
  assert.equal(written.length, 1);
  assert.equal((await gateway.answer('s', card, { choice: 'no' })).reason, 'used');
});

test('KR-2: a sub-agent\'s dialog matches only the call of the agent it names; a sub-agent call with no known name matches none', async () => {
  const shown = swap(SUB, 'echo sub-agent-ran > sub.txt', CMD);
  const beta = swap(shown, 'Bash command · from the general-purpose agent', 'Bash command · from the beta agent');
  const alpha = call('x', CMD, { agentId: 'a1', agent: 'alpha', agentLabels: ['alpha', 'general-purpose'] });
  assert.equal(await readerOn({ screen: beta }).readAny('s', [alpha, call('y', 'ls')]), undefined, 'a dialog titled beta is not alpha\'s');
  assert.equal((await readerOn({ screen: shown }).readAny('s', [alpha, call('y', 'ls')])).call.id, 'x', 'its own type in the title');
  const nameless = call('z', CMD, { agentId: 'a2' });
  assert.equal(matchDialog(shown.rows, shown.cols, nameless, { cwd: '/w' }), undefined);
  const main = call('m', CMD);
  const sub = call('s', CMD, { agentId: 'a1', agent: 'general-purpose' });
  assert.equal((await readerOn({ screen: BASH }).readAny('s', [main, sub])).call.id, 'm');
  assert.equal((await readerOn({ screen: shown }).readAny('s', [main, sub])).call.id, 's');
});

test('KR-3: a one-line command wrapped into two barred rows does not pick the listed two-line call', async () => {
  const half1 = `echo ${'x'.repeat(60)}`;
  const half2 = `${'y'.repeat(20)} > long.txt`;
  const wrapped = swap(BASH, CMD, [`│ ${half1}`, `│ ${half2}`]);
  const single = call('A', `${half1}${half2}`);
  const two = call('C', `${half1}\n${half2}`);
  assert.equal(await readerOn({ screen: wrapped }).readAny('s', [single, two]), undefined);
  assert.equal(await readerOn({ screen: wrapped }).readAny('s', [call('S', `${half1} ${half2}`), two]), undefined, 'joined with a space too');
  // Without a one-line twin listed, the two-line call is still its own dialog's (Deny only, as before).
  assert.equal((await readerOn({ screen: wrapped }).readAny('s', [call('o', 'ls'), two])).call.id, 'C');
});

test('KR-4: a description that draws a full rule and a sub-agent title does not move the dialog\'s anchor', async () => {
  const cols = BASH.cols;
  const desc = 'Write famspike-hello into out1.txt';
  const fake = swap(BASH, desc, [desc, '─'.repeat(cols - 2), 'Bash command · from the general-purpose agent']);
  const i = fake.rows.findIndex((r) => r.text.trim() === '─'.repeat(cols - 2));
  fake.rows[i] = { ...fake.rows[i], text: '─'.repeat(cols), indent: 0, raw: '─'.repeat(cols) };
  const main = call('m', CMD);
  const sub = call('s', CMD, { agentId: 'a1', agent: 'general-purpose' });
  assert.equal(await readerOn({ screen: fake }).readAny('s', [main, sub]), undefined);
  assert.equal(matchDialog(fake.rows, fake.cols, sub, { cwd: '/w' }), undefined);
  assert.ok(matchDialog(BASH.rows, BASH.cols, BASH.call, { cwd: '/w/bash' }), 'the real dialog still matches');
});

test('KN-1: hook evidence never takes an asking call off the card: a failed hook, an identical earlier call, a pushed-out record', () => {
  const asked = new HookAsked({ max: 4 });
  const npm = call('X2', 'npm test');
  // H1: no request at all (the hook failed): not pointed at, and nothing in this module can drop it.
  assert.deepEqual(likelyAsking([npm], asked.of(SID)), []);
  // H2: an earlier identical call was decided: the new one is not pointed at either way, and stays listed by the card.
  asked.asked('r1', { sessionId: SID, toolName: 'Bash', toolInput: { command: 'npm test' } });
  asked.ended('r1', 'decided');
  assert.deepEqual(likelyAsking([npm], asked.of(SID)), []);
  // H3: an undecided record is kept ahead of decided ones when the ledger is full.
  asked.asked('r0', { sessionId: SID, toolName: 'Bash', toolInput: { command: 'make deploy' } });
  asked.ended('r0', 'timeout');
  for (let n = 1; n <= 6; n += 1) {
    asked.asked(`o${n}`, { sessionId: '99999999-2222-4333-8444-555555555555', toolName: 'Bash', toolInput: { command: `ls ${n}` } });
    asked.ended(`o${n}`, 'decided');
  }
  assert.deepEqual(likelyAsking([call('Y', 'make deploy')], asked.of(SID)).map((c) => c.id), ['Y']);
  // A request that names its call by tool_use id is about that call alone, and only that settles it.
  asked.asked('r9', { sessionId: SID, toolName: 'Bash', toolInput: { command: 'npm test' }, toolUseId: 'X2' });
  assert.equal(asked.settled(SID, ['X2']), false, 'open');
  asked.ended('r9', 'decided');
  assert.equal(asked.settled(SID, ['X2']), true);
  assert.equal(asked.settled(SID, ['X2', 'Y']), false, 'Y was never named by id');
  assert.equal(asked.settled(SID, 'X2'), false);
});

// ---------- binding a request to its call (CLI 2.1.357 sends no tool_use_id with PermissionRequest; checked live 2026-12-25) ----------

test('bind: a request binds to the ONE open call of its agent with its tool and input; twins, another agent or a held call bind nothing', () => {
  const asked = new HookAsked();
  const own = call('A', 'npm test');
  const twin1 = call('T1', 'make');
  const twin2 = call('T2', 'make');
  const sub = call('S', 'npm test', { agentId: 'ag1' });
  asked.asked('r1', { sessionId: SID, toolName: 'Bash', toolInput: { command: 'npm test' } });
  asked.asked('r2', { sessionId: SID, toolName: 'Bash', toolInput: { command: 'make' } });
  asked.asked('r3', { sessionId: SID, toolName: 'Bash', toolInput: { command: 'npm test' }, agentId: 'ag1' });
  asked.asked('r4', { sessionId: SID, toolName: 'Bash', toolInput: { command: 'npm test' } });
  asked.bind(SID, [own, twin1, twin2, sub]);
  assert.equal(asked.byId.get('r1').toolUseId, 'A');
  assert.equal(asked.byId.get('r2').toolUseId, undefined, 'two calls with that command: no binding');
  assert.equal(asked.byId.get('r3').toolUseId, 'S', 'the sub-agent\'s request binds to the sub-agent\'s call, not the main one');
  assert.equal(asked.byId.get('r4').toolUseId, undefined, 'A is held by r1 already');
  asked.bind(SID, 'not a list');
  for (const id of ['r1', 'r3']) asked.ended(id, 'decided');
  assert.equal(asked.settled(SID, ['A', 'S']), true);
  assert.equal(asked.settled(SID, ['A', 'T1']), false);
});

test('Allow among several calls once the other call\'s hook request was bound to it and decided; not while it is open or undecided', async () => {
  const asked = new HookAsked();
  const B = call('B', 'rm -rf build');
  asked.asked('rb', { sessionId: 's', toolName: 'Bash', toolInput: { command: 'rm -rf build' } });
  asked.bind('s', [call('A', CMD), B]);
  const settled = (sessionId, ids) => asked.settled(sessionId, ids);
  const open = race({ settled, switchAt: 99, after: (o) => { o.ids = ['B']; } });
  assert.equal((await open.gateway.answer('s', open.card, { choice: 'once' })).reason, 'identity', 'B\'s request is still open: B may be asking');
  asked.ended('rb', 'timeout');
  const undecided = race({ settled, switchAt: 99 });
  assert.equal((await undecided.gateway.answer('s', undecided.card, { choice: 'once' })).reason, 'identity', 'B ran out: the CLI asks it itself');
  const late = new HookAsked();
  late.asked('rb', { sessionId: 's', toolName: 'Bash', toolInput: { command: 'rm -rf build' } });
  late.bind('s', [call('A', CMD), B]);
  late.ended('rb', 'decided');
  const proven = race({ settled: (sessionId, ids) => late.settled(sessionId, ids), switchAt: 99, after: (o) => { o.ids = ['B']; } });
  assert.equal((await proven.gateway.answer('s', proven.card, { choice: 'once' })).status, 'answered');
  assert.deepEqual(proven.written, [{ frame: '1', onScreen: 'A' }]);
});
