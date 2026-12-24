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
// Security review KB-1: a request binds once, when it arrives, to the one call recorded before it with no twin open then; never later.

const T0 = Date.parse('2026-12-25T01:00:00Z');
/** A request id as the hook makes it: `<epoch ns>-<pid>`, `ms` after T0. */
const rid = (ms, pid = 1) => `${BigInt(T0 + ms) * 1000000n}-${pid}`;
const req = (command, agentId) => ({ sessionId: SID, toolName: 'Bash', toolInput: { command }, ...(agentId ? { agentId } : {}) });
/** An open call recorded `ms` after T0. */
const at = (id, command, ms, extra = {}) => call(id, command, { at: T0 + ms, ...extra });
/** A resolved call: recorded at `ms`, its result at `doneMs`. */
const done = (id, command, ms, doneMs, agentId) => ({ id, fingerprint: fingerprint('Bash', { command }), at: T0 + ms, doneAt: T0 + doneMs, ...(agentId ? { agentId } : {}) });
const read = (calls, resolved = []) => ({ calls, resolved, complete: true });

test('bind: once at arrival, to the one call of its agent recorded before it; a later read never binds it', () => {
  const h = new HookAsked();
  h.asked(rid(100), req('npm test'));
  h.bindAtArrival(rid(100), read([at('A', 'npm test', 50)]));
  assert.equal(h.byId.get(rid(100)).toolUseId, 'A');
  // Not yet readable when it arrived: unbound for good.
  h.asked(rid(200), req('make'));
  h.bindAtArrival(rid(200), read([]));
  h.bindAtArrival(rid(200), read([at('M', 'make', 150)]));
  assert.equal(h.byId.get(rid(200)).toolUseId, undefined);
  // An incomplete read, a call recorded after the request, a call with no time, another agent's call: nothing binds.
  for (const [n, r] of [[300, { ...read([at('C', 'ls', 250)]), complete: false }], [400, read([at('D', 'ls', 450)])], [500, read([call('E', 'ls')])], [600, read([at('F', 'ls', 550, { agentId: 'a2' })])]]) {
    h.asked(rid(n), req('ls'));
    h.bindAtArrival(rid(n), r);
    assert.equal(h.byId.get(rid(n)).toolUseId, undefined, String(n));
  }
  h.asked(rid(700), req('ls', 'a2'));
  h.bindAtArrival(rid(700), read([at('G', 'ls', 650, { agentId: 'a2' }), at('H', 'ls', 660)]));
  assert.equal(h.byId.get(rid(700)).toolUseId, 'G', 'the sub-agent\'s request binds to its own agent\'s call');
  assert.equal(h.byId.get('not-an-id'), undefined);
});

test('KB-1 B1: decided before its call was readable, then an identical call opens and asks: never bound to it, not settled', () => {
  const h = new HookAsked();
  h.asked(rid(100), req('npm test'));
  h.bindAtArrival(rid(100), read([]));
  h.ended(rid(100), 'decided');
  h.asked(rid(900), req('ls'));
  h.bindAtArrival(rid(900), read([at('X2', 'npm test', 800), at('L', 'ls', 850)], [done('X1', 'npm test', 90, 300)]));
  assert.equal(h.settled(SID, ['X2']), false);
});

test('KB-1 B2: twins open when it arrived, one finishes later: no binding by elimination, not settled', () => {
  const h = new HookAsked();
  h.asked(rid(100), req('npm test'));
  h.bindAtArrival(rid(100), read([at('X1', 'npm test', 10), at('X2', 'npm test', 20)]));
  h.ended(rid(100), 'decided');
  h.bindAtArrival(rid(100), read([at('X2', 'npm test', 20)]));
  assert.equal(h.settled(SID, ['X2']), false);
  // The read came late, after X1 finished: X1 is in the resolved list with a result after the request, so X2 is still not its call.
  const late = new HookAsked();
  late.asked(rid(100), req('npm test'));
  late.bindAtArrival(rid(100), read([at('X2', 'npm test', 20)], [done('X1', 'npm test', 10, 150)]));
  late.ended(rid(100), 'decided');
  assert.equal(late.settled(SID, ['X2']), false);
  // A twin finished BEFORE the request was made could not be its call: the open one binds.
  const clean = new HookAsked();
  clean.asked(rid(100), req('npm test'));
  clean.bindAtArrival(rid(100), read([at('X2', 'npm test', 20)], [done('X1', 'npm test', 10, 50)]));
  assert.equal(clean.byId.get(rid(100)).toolUseId, 'X2');
});

test('KB-1 B3: X2\'s own request is open while an older decided request is about another call: X2 is not settled, Allow writes 0 bytes', async () => {
  const h = new HookAsked();
  h.asked(rid(100), req('rm -rf build'));
  h.bindAtArrival(rid(100), read([], [done('X1', 'rm -rf build', 50, 400)]));
  h.ended(rid(100), 'decided');
  h.asked(rid(900), req('rm -rf build'));
  h.bindAtArrival(rid(900), read([at('B', 'rm -rf build', 800), at('A', CMD, 700)]));
  assert.equal(h.byId.get(rid(900)).toolUseId, 'B');
  assert.equal(h.settled(SID, ['B']), false, 'its own request is open');
  const attack = race({ settled: (sessionId, ids) => h.settled(SID, ids), switchAt: 99 });
  assert.equal((await attack.gateway.answer('s', attack.card, { choice: 'once' })).reason, 'identity');
  assert.deepEqual(attack.written, []);
  // R-d: an open record and a decided record for one call: open wins.
  const twice = new HookAsked();
  twice.asked(rid(100), { ...req('ls'), toolUseId: 'Q' });
  twice.asked(rid(200), { ...req('ls'), toolUseId: 'Q' });
  twice.ended(rid(200), 'decided');
  assert.equal(twice.settled(SID, ['Q']), false);
});

test('Allow among several calls only once the other call\'s own request, bound at arrival, was decided', async () => {
  const h = new HookAsked();
  h.asked(rid(900), req('rm -rf build'));
  h.bindAtArrival(rid(900), read([at('A', CMD, 700), at('B', 'rm -rf build', 800)]));
  const settled = (sessionId, ids) => h.settled(SID, ids);
  const pending = race({ settled, switchAt: 99 });
  assert.equal((await pending.gateway.answer('s', pending.card, { choice: 'once' })).reason, 'identity', 'B\'s request is still open');
  assert.deepEqual(pending.written, []);
  h.ended(rid(900), 'decided');
  const proven = race({ settled, switchAt: 99, after: (o) => { o.ids = ['B']; } });
  assert.equal((await proven.gateway.answer('s', proven.card, { choice: 'once' })).status, 'answered');
  assert.deepEqual(proven.written, [{ frame: '1', onScreen: 'A' }]);
});

test('the call tracker keeps each call\'s record time and, for a resolved one, its result time and fingerprint', async () => {
  const fs = require('fs');
  const path = require('path');
  const { CallTracker } = require('../../src/core/call-tracker');
  const { tempDir, cleanup } = require('./helpers');
  const file = path.join(tempDir('test-tracker-times-'), 't.jsonl');
  const rec = (type, ts, content) => JSON.stringify({ type, timestamp: new Date(ts).toISOString(), message: { role: type, content } });
  fs.writeFileSync(file, [
    rec('assistant', T0 + 10, [{ type: 'tool_use', id: 'X1', name: 'Bash', input: { command: 'npm test' } }]),
    rec('assistant', T0 + 20, [{ type: 'tool_use', id: 'X2', name: 'Bash', input: { command: 'npm test' } }]),
    rec('user', T0 + 150, [{ type: 'tool_result', tool_use_id: 'X1', content: 'ok' }]),
  ].join('\n') + '\n');
  const found = await new CallTracker(file).read();
  assert.deepEqual(found.calls.map((c) => [c.id, c.at]), [['X2', T0 + 20]]);
  assert.deepEqual(found.resolved, [{ id: 'X1', fingerprint: fingerprint('Bash', { command: 'npm test' }), at: T0 + 10, doneAt: T0 + 150 }]);
  cleanup();
});
