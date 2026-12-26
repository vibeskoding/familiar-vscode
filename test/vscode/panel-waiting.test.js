'use strict';
// Route K of the cards (src/vscode/panel-waiting.js): a card for a prompt that is open with no hook request, drawn from the transcript and
// the agents row, answered through the gateway. The gateway is faked here (its own rules are in test/core/answer-gateway.test.js); one test at
// the end runs the whole chain on the real gateway and channel.
const test = require('node:test');
const assert = require('node:assert/strict');
const { WaitingCards, KEYS, CHECK_TRIES } = require('../../src/vscode/panel-waiting');
const card = require('../../src/core/card-model');
const { fingerprint } = require('../../src/core/pending-call');
const { InputChannel } = require('../../src/core/input-channel');
const { AnswerGateway } = require('../../src/core/answer-gateway');
const { shownDialog } = require('../support/dialog-screen');

const SID = '00000000-0000-4000-8000-000000000001';
const BASH = { command: 'echo famspike-hello > out1.txt' };
const WAITING = { kind: 'background', pid: 5, status: 'waiting', waitingFor: 'permission prompt', state: 'blocked' };
const QUESTION_ROW = { ...WAITING, waitingFor: 'input needed' };
const IDLE = { kind: 'background', pid: 5, status: 'idle', state: 'blocked' };

const use = (id, name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const result = (id) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });

function setup({ records = [use('t1', 'Bash', BASH)], enabled = true, check, answer, needs, plan, offer } = {}) {
  const world = { records: [...records], enabled, checks: [], answers: [], identified: true };
  const pushed = [];
  const timers = [];
  const rec = { entry: { state: { cwd: '/w', sessionId: SID } }, store: new card.CardStore(), timers: new Map(), sessionId: SID, disposed: false };
  const gateway = {
    offer,
    check: async (sessionId, ident) => {
      world.checks.push({ sessionId, ident });
      return check ? check(world, ident) : { ok: true, jobId: 'aa000001', identified: world.identified };
    },
    answer: async (sessionId, ident, choice, options) => {
      world.answers.push({ sessionId, ident, choice, options });
      return answer ? answer(world, ident, choice, options) : { status: 'answered' };
    },
  };
  const waiting = new WaitingCards({
    gateway, needs: async () => needs, plan, records: async () => world.records, enabled: () => world.enabled,
    life: { setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: () => undefined },
    push: (r, item) => pushed.push({ id: item.id, state: item.state }),
    foldersOf: () => ['/w'], now: () => Date.parse('2026-12-22T10:00:00Z'),
  });
  const settle = async () => { for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
  return { world, rec, waiting, pushed, timers, settle };
}

const only = (rec) => rec.store.all();

test('a waiting permission prompt gets a card at once, buttons off, then on after the check (AR-4 on the fake)', async () => {
  const { rec, waiting, pushed, settle } = setup();
  const start = performance.now();
  waiting.consider(rec, [WAITING]);
  await settle();
  const states = pushed.map((p) => p.state);
  assert.deepEqual(states, ['checking', 'pending']);
  assert.ok(performance.now() - start < 16 + 300, 'the draw and the enable are far inside their budgets on a fake');
  const [item] = only(rec);
  assert.equal(item.source, 'waiting');
  assert.deepEqual(item.keys, ['once', 'no']);
  assert.equal(item.callId, 't1');
  assert.equal(item.fingerprint, fingerprint('Bash', BASH));
  assert.equal(item.dialog, 'permission');
  const page = card.present(item);
  assert.equal(page.source, 'waiting');
  assert.deepEqual(page.keys, ['once', 'no']);
  assert.match(page.srcLine, /Read from the session/);
  assert.equal(page.input, BASH.command);
});

test('no card: the session does not wait, there is no background job, or a hook card is open', async () => {
  for (const [name, rows] of [['idle', [IDLE]], ['no rows', []], ['no job row', [{ kind: 'interactive', status: 'waiting', waitingFor: 'permission prompt' }]]]) {
    const { rec, waiting, settle, world } = setup();
    waiting.consider(rec, rows);
    await settle();
    assert.equal(only(rec).length, 0, name);
    assert.equal(world.checks.length, 0, `${name}: no check`);
  }
  const hooked = setup();
  hooked.rec.store.add(card.build({ id: '1797925836528000000-77', request: { sessionId: SID, toolName: 'Bash', toolInput: BASH } }));
  hooked.waiting.consider(hooked.rec, [WAITING]);
  await hooked.settle();
  assert.equal(only(hooked.rec).length, 1, 'only the hook card');
});

test('a waiting request that cannot be answered still gets one card with no key that says why', async () => {
  const two = [use('a', 'Bash', BASH), use('b', 'Bash', { command: 'two\nthree' })];
  const cases = [
    ['setting off', { enabled: false }, WAITING, /turned|off/],
    ['several calls', { records: two }, WAITING, /more than one call/],
    ['row says question, call is a tool', {}, QUESTION_ROW, /cannot read which/],
    ['sandbox', {}, { ...WAITING, waitingFor: 'sandbox request' }, /dialog/],
    ['dialog', {}, { ...WAITING, waitingFor: 'dialog open' }, /dialog/],
    ['no call, second look', { records: [] }, WAITING, /cannot read which/],
  ];
  for (const [name, options, row, why] of cases) {
    const { rec, waiting, settle, world } = setup(options);
    waiting.consider(rec, [row]);
    await settle();
    waiting.consider(rec, [row]);
    await settle();
    assert.equal(only(rec).length, 1, name);
    const page = card.present(only(rec)[0]);
    assert.deepEqual([page.source, page.keys, page.state], ['waiting', [], 'pending'], name);
    assert.match(page.srcLine, why, name);
    assert.equal(world.checks.length, 0, `${name}: nothing to check`);
  }
  const several = setup({ records: two });
  several.waiting.consider(several.rec, [WAITING]);
  await several.settle();
  assert.equal(card.present(only(several.rec)[0]).input, `Bash: ${BASH.command}\n\nBash: two\nthree`, 'every command in full');
});

test('a first look that finds no call draws nothing: the transcript may lag the dialog', async () => {
  const { rec, waiting, settle } = setup({ records: [] });
  waiting.consider(rec, [WAITING]);
  await settle();
  assert.equal(only(rec).length, 0);
});

test('a card with keys that stops being the only request loses them; another request never takes over its id', async () => {
  const { rec, waiting, settle, world } = setup();
  waiting.consider(rec, [WAITING]);
  await settle();
  const first = only(rec)[0];
  world.records.push(use('t2', 'Bash', { command: 'two' }));
  waiting.consider(rec, [WAITING]);
  await settle();
  assert.equal(only(rec).length, 2);
  assert.equal(first.state, 'stale');
  const [, listed] = only(rec);
  assert.notEqual(listed.id, first.id);
  assert.deepEqual(listed.keys, []);
  world.records.push(result('t1'));
  waiting.consider(rec, [WAITING]);
  await settle();
  const live = only(rec).filter((c) => c.state === 'pending');
  assert.equal(live.length, 1);
  assert.equal(live[0].callId, 't2');
  assert.deepEqual(live[0].keys, ['once', 'no']);
});

test('one card per call: another row refresh while it is open builds no second card', async () => {
  const { rec, waiting, settle } = setup();
  waiting.consider(rec, [WAITING]);
  await settle();
  waiting.consider(rec, [WAITING]);
  waiting.consider(rec, [WAITING]);
  await settle();
  assert.equal(only(rec).length, 1);
});

test('the question and the plan offer Esc only; the question and plan texts are drawn read-only', async () => {
  const q = { questions: [{ question: 'Pick', header: 'H', multiSelect: false, options: [{ label: 'Alpha' }, { label: 'Beta' }] }] };
  const a = setup({ records: [use('q1', 'AskUserQuestion', q)] });
  a.waiting.consider(a.rec, [QUESTION_ROW]);
  await a.settle();
  assert.deepEqual(only(a.rec)[0].keys, ['skip']);
  assert.equal(only(a.rec)[0].state, 'pending');
  const b = setup({ records: [use('p1', 'ExitPlanMode', { plan: '1. do it' })] });
  b.waiting.consider(b.rec, [WAITING]);
  await b.settle();
  assert.deepEqual(only(b.rec)[0].keys, ['revise']);
  assert.deepEqual(KEYS, { permission: ['once', 'no'], plan: ['revise'], question: ['skip'] });
  // a malformed question still gets Esc; the gateway checks the real kind
  const c = setup({ records: [use('q2', 'AskUserQuestion', { questions: 'x' })] });
  c.waiting.consider(c.rec, [QUESTION_ROW]);
  await c.settle();
  assert.equal(only(c.rec)[0].dialog, 'question');
  assert.deepEqual(only(c.rec)[0].keys, ['skip']);
});

test('a click sends the choice and the card identity only, once, and the card ends answered', async () => {
  const { rec, waiting, pushed, settle, world } = setup();
  waiting.consider(rec, [WAITING]);
  await settle();
  const [item] = only(rec);
  const first = waiting.answer(rec, item, { id: item.id, choice: 'once', note: 'ignored text' });
  const second = waiting.answer(rec, item, { id: item.id, choice: 'once' });
  await Promise.all([first, second]);
  assert.equal(world.answers.length, 1, 'the double click reaches the gateway once');
  assert.deepEqual(world.answers[0].ident, { id: item.id, kind: 'permission', callId: 't1', fingerprint: item.fingerprint });
  assert.deepEqual(world.answers[0].choice, { choice: 'once' });
  assert.equal(item.state, 'answered');
  assert.equal(item.outcome, 'once');
  assert.deepEqual(pushed.map((p) => p.state).slice(-2), ['sending', 'answered']);
  assert.equal(card.present(item).outcome, 'Allowed once');
});

test('choices the card does not offer never reach the gateway', async () => {
  const { rec, waiting, settle, world } = setup();
  waiting.consider(rec, [WAITING]);
  await settle();
  const [item] = only(rec);
  for (const choice of ['session', 'tell', 'approve', 'revise', 'skip', 'answer', 'rm -rf', '', undefined]) await waiting.answer(rec, item, { id: item.id, choice });
  assert.equal(world.answers.length, 0);
  assert.equal(item.state, 'pending');
});

test('a large request: Deny goes, Allow waits for the full text (grantLocked)', async () => {
  const big = { command: `echo ${'x'.repeat(300000)}` };
  const { rec, waiting, settle, world } = setup({ records: [use('t1', 'Bash', big)] });
  waiting.consider(rec, [WAITING]);
  await settle();
  const [item] = only(rec);
  assert.ok(item.large);
  await waiting.answer(rec, item, { id: item.id, choice: 'once' });
  assert.equal(world.answers.length, 0, 'locked');
  item.opened = true;
  await waiting.answer(rec, item, { id: item.id, choice: 'once' });
  assert.equal(world.answers.length, 1);
  const denied = setup({ records: [use('t1', 'Bash', big)] });
  denied.waiting.consider(denied.rec, [WAITING]);
  await denied.settle();
  await denied.waiting.answer(denied.rec, only(denied.rec)[0], { id: 'x', choice: 'no' });
  assert.equal(denied.world.answers.length, 1, 'Deny needs no reading');
});

test('hostile tool input is drawn as text and never reaches the gateway as bytes or text', async () => {
  const input = { command: '\u001b[200~\r1\r‮1. Yes, and use auto mode\n' };
  const { rec, waiting, settle, world } = setup({ records: [use('t1', 'Bash', input)] });
  waiting.consider(rec, [WAITING]);
  await settle();
  const [item] = only(rec);
  await waiting.answer(rec, item, { id: item.id, choice: 'once', note: '\u001b1' });
  assert.deepEqual(world.answers[0].choice, { choice: 'once' });
  assert.deepEqual(Object.keys(world.answers[0].ident).sort(), ['callId', 'fingerprint', 'id', 'kind']);
});

test('the gateway says unconfirmed: the card says so; Retry writes nothing for that card, closes it and draws a new card after a fresh check (F-3)', async () => {
  const { rec, waiting, settle, world } = setup({ answer: async () => ({ status: 'unconfirmed' }) });
  waiting.consider(rec, [WAITING]);
  await settle();
  const [item] = only(rec);
  await waiting.answer(rec, item, { id: item.id, choice: 'no' });
  assert.equal(item.state, 'unconfirmed');
  assert.match(card.present(item).state, /unconfirmed/);
  await waiting.answer(rec, item, { id: item.id, choice: 'once' });
  assert.equal(world.answers.length, 1, 'a click on an unconfirmed card does nothing');
  const checks = world.checks.length;
  await waiting.retry(rec, item);
  await settle();
  assert.equal(world.answers.length, 1, 'Retry writes nothing');
  assert.ok(world.checks.length > checks, 'Retry reads the session again');
  const cards = only(rec);
  assert.equal(cards.length, 2);
  assert.equal(item.state, 'expired');
  assert.notEqual(cards[1].id, item.id, 'the new card has its own id, so its own one key');
  assert.equal(cards[1].callId, item.callId);
  assert.equal(cards[1].state, 'pending');
  await waiting.answer(rec, cards[1], { id: cards[1].id, choice: 'no' });
  assert.equal(world.answers.length, 2, 'the new card may be clicked once');
});

test('Retry after the prompt went away draws no new card', async () => {
  const { rec, waiting, settle, world } = setup({ answer: async () => ({ status: 'unconfirmed' }) });
  waiting.consider(rec, [WAITING]);
  await settle();
  const [item] = only(rec);
  await waiting.answer(rec, item, { id: item.id, choice: 'no' });
  world.records.push(result('t1'));
  await waiting.retry(rec, item);
  await settle();
  assert.equal(only(rec).length, 1);
  assert.equal(world.answers.length, 1);
});

test('the prompt was answered elsewhere or went away: stale, or gone when its call has a result; a click writes nothing', async () => {
  const refused = (reason) => async () => ({ status: 'refused', reason });
  const a = setup({ answer: refused('notWaiting') });
  a.waiting.consider(a.rec, [WAITING]);
  await a.settle();
  const [stale] = only(a.rec);
  await a.waiting.answer(a.rec, stale, { id: stale.id, choice: 'once' });
  assert.equal(stale.state, 'stale');
  assert.equal(card.present(stale).outcome, 'This request is no longer open');
  const b = setup({ answer: async (w) => { w.records.push(result('t1')); return { status: 'refused', reason: 'call' }; } });
  b.waiting.consider(b.rec, [WAITING]);
  await b.settle();
  const [gone] = only(b.rec);
  await b.waiting.answer(b.rec, gone, { id: gone.id, choice: 'once' });
  assert.equal(gone.state, 'gone');
  assert.equal(card.present(gone).outcome, 'Answered elsewhere');
  const calls = b.world.answers.length;
  await b.waiting.answer(b.rec, gone, { id: gone.id, choice: 'once' });
  assert.equal(b.world.answers.length, calls, 'a resolved card is not answered');
});

test('the row stops waiting: an open card becomes stale, or gone with its result in the transcript', async () => {
  const a = setup();
  a.waiting.consider(a.rec, [WAITING]);
  await a.settle();
  a.waiting.consider(a.rec, [IDLE]);
  await a.settle();
  assert.equal(only(a.rec)[0].state, 'stale');
  const b = setup();
  b.waiting.consider(b.rec, [WAITING]);
  await b.settle();
  b.world.records.push(result('t1'));
  b.waiting.consider(b.rec, [{ ...IDLE, status: 'busy', state: 'working' }]);
  await b.settle();
  assert.equal(only(b.rec)[0].state, 'gone');
  assert.equal(b.world.answers.length, 0);
});

test('changed: prompt B replaces A while the row keeps waiting; A goes stale and B gets its own card', async () => {
  const { rec, waiting, settle, world } = setup({ check: (w, ident) => (w.records.some((r) => r.message.content[0].id === ident.callId && r.type === 'assistant') && !w.records.some((r) => r.message.content[0].tool_use_id === ident.callId) && w.records.filter((r) => r.type === 'assistant').length === 1 ? { ok: true } : { ok: false, reason: 'call' }) });
  waiting.consider(rec, [WAITING]);
  await settle();
  const [a] = only(rec);
  assert.equal(a.state, 'pending');
  world.records.splice(0, world.records.length, use('t2', 'Bash', { command: 'rm -rf build' }));
  waiting.consider(rec, [WAITING]);
  await settle();
  assert.equal(a.state, 'stale');
  waiting.consider(rec, [WAITING]);
  await settle();
  const cards = only(rec);
  assert.equal(cards.length, 2);
  assert.equal(cards[1].callId, 't2');
  assert.equal(cards[1].state, 'pending');
  assert.equal(world.answers.length, 0);
});

test('a check that cannot confirm yet is tried again, then ends Not confirmed; Retry checks again', async () => {
  let n = 0;
  const { rec, waiting, settle, timers } = setup({ check: async () => { n += 1; return n < CHECK_TRIES ? { ok: false, reason: 'call' } : { ok: true }; } });
  waiting.consider(rec, [WAITING]);
  await settle();
  assert.equal(only(rec)[0].state, 'checking');
  for (let i = 0; i < CHECK_TRIES; i += 1) {
    const timer = timers.shift();
    if (timer) timer.fn();
    await settle();
  }
  assert.equal(only(rec)[0].state, 'pending');

  const unreadable = setup({ check: async () => ({ ok: false, reason: 'unreadable' }) });
  unreadable.waiting.consider(unreadable.rec, [WAITING]);
  await unreadable.settle();
  for (let i = 0; i < CHECK_TRIES; i += 1) {
    const timer = unreadable.timers.shift();
    if (timer) timer.fn();
    await unreadable.settle();
  }
  const [stuck] = only(unreadable.rec);
  assert.equal(stuck.state, 'unconfirmed');
  assert.equal(unreadable.world.answers.length, 0);
  unreadable.world.checks.length = 0;
  await unreadable.waiting.retry(unreadable.rec, stuck);
  assert.equal(unreadable.world.checks.length >= 1, true, 'Retry re-runs the check');
});

test('a tab that closed stops everything: no card is built after dispose', async () => {
  const { rec, waiting, settle } = setup();
  rec.disposed = true;
  waiting.consider(rec, [WAITING]);
  await settle();
  assert.equal(only(rec).length, 0);
});

test('the whole chain on the real gateway and channel: card, check, click, one key "1", answered', async () => {
  const log = [];
  const raw = { ...WAITING };
  const records = [use('t1', 'Bash', BASH)];
  const clock = { t: Date.parse('2026-12-22T10:00:00Z') };
  const terminal = { write(bytes) { log.push(bytes); records.push(result('t1')); Object.assign(raw, { status: 'busy', state: 'working', waitingFor: undefined }); }, show() {}, hide() {}, dispose() {}, isClosed: () => false };
  const channel = new InputChannel({
    openTerminal: async () => terminal,
    probe: async () => records,
    agentRow: async () => ({ jobId: 'aa000001', cwd: '/w', state: 'waiting', waitingFor: raw.waitingFor, row: { ...raw } }),
    now: () => clock.t, sleep: async (ms) => { clock.t += ms; }, timers: { set: () => 1, clear: () => undefined },
  });
  const gateway = new AnswerGateway({ channel, signature: shownDialog, needs: async () => 'approve Bash: echo famspike-hello > out1.txt', cliVersion: () => '2.1.348' });
  const rec = { entry: { state: { cwd: '/w', sessionId: SID } }, store: new card.CardStore(), timers: new Map(), sessionId: SID, disposed: false };
  const waiting = new WaitingCards({ gateway, records: async () => records, enabled: () => true, life: { setTimeout: () => 1, clearTimeout: () => undefined }, push: () => undefined, foldersOf: () => [], now: () => clock.t });
  waiting.consider(rec, [WAITING]);
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
  const [item] = rec.store.all();
  assert.equal(item.state, 'pending');
  assert.deepEqual(log, [], 'drawing and checking write nothing');
  await waiting.answer(rec, item, { id: item.id, choice: 'once' });
  assert.deepEqual(log, ['1']);
  assert.equal(item.state, 'answered');
  channel.dispose();
});

test('unverified: when the job file does not confirm which request is open, the card offers only Deny and says why', async () => {
  const { rec, waiting, settle, world } = setup();
  world.identified = false;
  waiting.consider(rec, [WAITING]);
  await settle();
  const [item] = only(rec);
  assert.deepEqual(item.keys, ['no']);
  assert.equal(item.state, 'pending');
  const page = card.present(item);
  assert.deepEqual(page.keys, ['no']);
  assert.match(page.srcLine, /cannot confirm which request is open/);
  await waiting.answer(rec, item, { id: item.id, choice: 'once' });
  assert.equal(world.answers.length, 0, 'Allow is not offered, so a forged choice goes nowhere');
  await waiting.answer(rec, item, { id: item.id, choice: 'no' });
  assert.deepEqual(world.answers.map((a) => a.choice), [{ choice: 'no' }]);
});

test('unverified: the job file may lag the dialog; a later read adds Allow, and a later read that disagrees takes it away', async () => {
  const { rec, waiting, settle, world, pushed } = setup();
  world.identified = false;
  waiting.consider(rec, [WAITING]);
  await settle();
  const [item] = only(rec);
  assert.deepEqual(item.keys, ['no']);
  world.identified = true;
  waiting.consider(rec, [WAITING]);
  await settle();
  assert.deepEqual(item.keys, ['once', 'no']);
  assert.match(card.present(item).srcLine, /^Read from the session/);
  const pushes = pushed.length;
  world.identified = false;
  waiting.consider(rec, [WAITING]);
  await settle();
  assert.deepEqual(item.keys, ['no']);
  assert.ok(pushed.length > pushes, 'the page is told');
});

test('identity refused at the click: the card goes back to checking and ends with Deny only; nothing was written', async () => {
  const { rec, waiting, settle, world } = setup({ answer: async () => ({ status: 'refused', reason: 'identity' }) });
  waiting.consider(rec, [WAITING]);
  await settle();
  const [item] = only(rec);
  world.identified = false;
  await waiting.answer(rec, item, { id: item.id, choice: 'once' });
  await settle();
  assert.equal(item.state, 'pending');
  assert.deepEqual(item.keys, ['no']);
});

test('a Task call with a sub-agent prompt on the real gateway: the card offers Deny only, Deny writes Esc, Allow is never written', async () => {
  const input = { description: 'look around', prompt: 'ls' };
  const log = [];
  const raw = { ...WAITING };
  const records = [use('t1', 'Task', input)];
  const clock = { t: Date.parse('2026-12-22T10:00:00Z') };
  const terminal = { write(bytes) { log.push(bytes); records.push(result('t1')); Object.assign(raw, { status: 'busy', state: 'working', waitingFor: undefined }); }, show() {}, hide() {}, dispose() {}, isClosed: () => false };
  const channel = new InputChannel({
    openTerminal: async () => terminal, probe: async () => records,
    agentRow: async () => ({ jobId: 'aa000001', cwd: '/w', state: 'waiting', waitingFor: raw.waitingFor, row: { ...raw } }),
    now: () => clock.t, sleep: async (ms) => { clock.t += ms; }, timers: { set: () => 1, clear: () => undefined },
  });
  const gateway = new AnswerGateway({ channel, signature: shownDialog, needs: async () => 'approve Bash: ls', cliVersion: () => '2.1.348' });
  const rec = { entry: { state: { cwd: '/w', sessionId: SID } }, store: new card.CardStore(), timers: new Map(), sessionId: SID, disposed: false };
  const waiting = new WaitingCards({ gateway, records: async () => records, enabled: () => true, life: { setTimeout: () => 1, clearTimeout: () => undefined }, push: () => undefined, foldersOf: () => [], now: () => clock.t });
  waiting.consider(rec, [WAITING]);
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
  const [item] = rec.store.all();
  assert.deepEqual(item.keys, ['no']);
  await waiting.answer(rec, item, { id: item.id, choice: 'once' });
  assert.deepEqual(log, []);
  assert.equal(await gateway.answer(SID, { id: item.id, kind: 'permission', callId: 't1', fingerprint: item.fingerprint }, { choice: 'once' }).then((r) => r.reason), 'identity', 'even a forged choice at the gateway writes nothing');
  assert.deepEqual(log, []);
  await waiting.answer(rec, item, { id: item.id, choice: 'no' });
  assert.deepEqual(log, ['\u001b']);
  channel.dispose();
});

test('a key refused because the screen does not show the dialog leaves the card with no button, says why, and stays that way', async () => {
  const { rec, waiting, settle } = setup({ answer: () => ({ status: 'refused', reason: 'screen' }) });
  waiting.consider(rec, [WAITING]);
  await settle();
  const [item] = only(rec);
  await waiting.answer(rec, item, { id: item.id, choice: 'once' });
  assert.equal(item.state, 'pending');
  assert.deepEqual(item.keys, []);
  assert.equal(card.present(item).srcLine, "No button: Familiar cannot match this request with the dialog on the session's screen, so it sends no key");
  waiting.consider(rec, [WAITING]);
  await settle();
  assert.deepEqual(only(rec).map((c) => [c.id, c.keys.length]), [[item.id, 0]], 'the next refresh brings no button back');
});

test('where the screen cannot be read at all, the card is drawn with no button from the start', async () => {
  const { rec, waiting, settle, world } = setup();
  waiting.gateway.readable = () => false;
  waiting.consider(rec, [WAITING]);
  await settle();
  const [item] = only(rec);
  assert.deepEqual([item.why, item.keys, world.checks.length], ['screen', [], 0]);
});

test('a plan that waits without its request in the transcript is shown from the plan file for review, and no key exists for it', async () => {
  const PLAN = '# Plan\n\n1. Create hello.txt';
  const { rec, waiting, world, settle } = setup({ records: [], needs: 'approve plan', plan: async () => PLAN });
  waiting.consider(rec, [WAITING]);
  await settle();
  waiting.consider(rec, [WAITING]);
  await settle();
  const [item] = only(rec);
  assert.equal(item.kind, 'plan');
  assert.equal(item.request.toolInput.plan, PLAN);
  assert.deepEqual([item.keys, item.why, item.callId, item.state], [[], 'planfile', undefined, 'pending']);
  assert.match(card.present(item).srcLine, /plan file/);
  for (const choice of ['revise', 'once', 'no', 'approve']) await waiting.answer(rec, item, { choice });
  assert.deepEqual([world.checks, world.answers], [[], []], 'the gateway is never asked');
});

test('the plan file is not read for any other prompt: another line, a question, an open call', async () => {
  const cases = [['approve Bash: ls', WAITING, []], [undefined, WAITING, []], ['approve plan', QUESTION_ROW, []], ['approve plan', WAITING, [use('t1', 'Bash', BASH)]]];
  for (const [needs, row, records] of cases) {
    let reads = 0;
    const { rec, waiting, settle } = setup({ records, needs, plan: async () => { reads += 1; return '# Plan'; } });
    waiting.consider(rec, [row]);
    await settle();
    assert.equal(reads, 0, `${needs} ${row.waitingFor} ${records.length}`);
  }
});

test('a finished job whose process is gone (state blocked, no status, no pid) is not a request: no card, and no row when it wakes', async () => {
  const { rec, waiting, settle } = setup({ records: [] });
  const reaped = { kind: 'background', state: 'blocked' };
  for (let turn = 0; turn < 2; turn += 1) {
    waiting.consider(rec, [reaped]);
    await settle();
    waiting.consider(rec, [reaped]);
    await settle();
    waiting.consider(rec, [{ ...IDLE, status: 'busy', state: 'working' }]);
    await settle();
  }
  assert.equal(only(rec).length, 0);
});

test('a card that names no permission request leaves no row when it closes, however often the session waits again', async () => {
  const cases = [
    ['dialog', {}, { ...WAITING, waitingFor: 'dialog open' }],
    ['unknown wait', {}, { ...WAITING, waitingFor: 'something new' }],
    ['notice without a call', { records: [] }, WAITING],
  ];
  for (const [name, options, row] of cases) {
    const { rec, waiting, settle, pushed } = setup(options);
    for (let turn = 0; turn < 3; turn += 1) {
      waiting.consider(rec, [row]);
      await settle();
      waiting.consider(rec, [row]);
      await settle();
      assert.equal(only(rec).length, 1, `${name}: the live card`);
      waiting.consider(rec, [IDLE]);
      await settle();
      assert.equal(only(rec).length, 0, `${name}: closed`);
      assert.equal(pushed.at(-1).state, 'dropped', `${name}: the page is told`);
    }
  }
});

// ---------- "don't ask again" on the key route ----------

const ROW = { n: 2, label: 'Yes, and don’t ask again for: echo *', local: true };

test('"always" is offered only when the dialog on the screen shows such a row, with its words and where they are saved', async () => {
  const none = setup({ offer: async () => undefined });
  none.waiting.consider(none.rec, [WAITING]);
  await none.settle();
  assert.deepEqual(only(none.rec)[0].keys, ['once', 'no']);

  const shown = setup({ offer: async () => ROW });
  shown.waiting.consider(shown.rec, [WAITING]);
  await shown.settle();
  assert.deepEqual(shown.pushed.map((p) => p.state), ['checking', 'pending'], 'the buttons appear together: no number moves under the pointer');
  const [item] = only(shown.rec);
  assert.deepEqual(item.keys, ['once', 'always', 'no']);
  assert.equal(card.present(item).always, `Always allow in this project, only for you (.claude/settings.local.json):\n${ROW.label}`);
  await shown.waiting.answer(shown.rec, item, { choice: 'always' });
  assert.deepEqual(shown.world.answers[0].choice, { choice: 'always', label: ROW.label, digit: 2 });
  assert.equal(card.present(item).outcome, 'Allowed, not to be asked again');
});

test('"always" is not looked for while Allow is not offered, and goes when the request is no longer identified', async () => {
  let asked = 0;
  const { rec, waiting, settle, world } = setup({ offer: async () => { asked += 1; return ROW; } });
  world.identified = false;
  waiting.consider(rec, [WAITING]);
  await settle();
  assert.deepEqual([only(rec)[0].keys, asked], [['no'], 0]);
  assert.equal(card.present(only(rec)[0]).always, undefined);
  world.identified = true;
  waiting.consider(rec, [WAITING]);
  await settle();
  assert.deepEqual([only(rec)[0].keys, asked], [['once', 'always', 'no'], 1]);
  world.identified = false;
  waiting.consider(rec, [WAITING]);
  await settle();
  assert.deepEqual(only(rec)[0].keys, ['no']);
});

test('a row that is gone at the click leaves Allow once and Deny', async () => {
  let shown = ROW;
  const { rec, waiting, settle } = setup({ offer: async () => shown, answer: () => ({ status: 'refused', reason: 'signature' }) });
  waiting.consider(rec, [WAITING]);
  await settle();
  const [item] = only(rec);
  shown = undefined;
  await waiting.answer(rec, item, { choice: 'always' });
  await settle();
  assert.deepEqual([item.state, item.keys], ['pending', ['once', 'no']]);
});

test('a call whose hook request is held is not drawn from the listing; another call, and the retiring of a card that is over, go on', async () => {
  const held = (command) => () => new Set([fingerprint('Bash', { command })]);
  const own = setup();
  own.waiting.held = held(BASH.command);
  own.waiting.consider(own.rec, [WAITING]);
  await own.settle();
  assert.equal(only(own.rec).length, 0);
  const other = setup();
  other.waiting.held = held('something else');
  other.waiting.consider(other.rec, [WAITING]);
  await other.settle();
  assert.equal(only(other.rec).length, 1);
  other.waiting.held = held(BASH.command);
  other.waiting.consider(other.rec, [IDLE]);
  await other.settle();
  assert.equal(other.rec.store.pendingCount(), 0);
});
