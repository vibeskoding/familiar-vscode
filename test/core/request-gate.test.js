'use strict';
// The hold between a request and its card (src/core/request-gate.js), with a fake clock and fake evidence: only positive evidence takes a request
// away; everything else opens it after HOLD_MS at the latest.
const test = require('node:test');
const assert = require('node:assert/strict');
const { RequestGate, HOLD_MS, HOLD_STEP_MS, WATCH_MS, NUDGE_MS } = require('../../src/core/request-gate');

const SID = '11111111-1111-4111-8111-111111111111';
const settle = () => new Promise((resolve) => setImmediate(resolve));

function setup({ look = async () => ({}), knows = false, onDecided } = {}) {
  let now = 0;
  const timers = new Set();
  const life = {
    setTimeout: (fn, ms) => { const timer = { fn, at: now + ms }; timers.add(timer); return timer; },
    clearTimeout: (timer) => timers.delete(timer),
  };
  const opened = [];
  const decided = [];
  const forgotten = [];
  const looks = [];
  const evidence = { look: (id) => { looks.push(now); return look(id, now); }, knows: () => knows, forget: (id) => forgotten.push(id) };
  const gate = new RequestGate({ evidence, life, onOpen: (found) => opened.push([found.id, now]), onDecided: onDecided || ((found, seen) => { decided.push([found.id, seen.by, now]); }) });
  return {
    gate, opened, decided, forgotten, looks, timers,
    add: (id, extra) => gate.add({ id, request: { sessionId: SID, ...extra } }),
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        await settle();
        const [next] = [...timers].filter((t) => t.at <= end).sort((a, b) => a.at - b.at);
        if (!next) break;
        now = next.at;
        timers.delete(next);
        next.fn();
      }
      now = end;
    },
  };
}

test('a request decided while it is held never opens, and nothing of it is left', async () => {
  const s = setup({ look: async (id, now) => (now >= 300 ? { by: 'hook', callId: 'c' } : {}) });
  s.add('a');
  assert.deepEqual(s.gate.heldOf(SID.toUpperCase()).map((f) => f.id), ['a']);
  await s.advance(HOLD_MS * 5);
  assert.deepEqual([s.opened, s.decided, s.forgotten], [[], [['a', 'hook', 300]], ['a']]);
  assert.equal(s.timers.size, 0);
});

test('an open request becomes a card once, at the end of the hold, and is still watched', async () => {
  const s = setup({ look: async (id, now) => (now > HOLD_MS + WATCH_MS ? { by: 'person' } : {}) });
  s.add('a');
  s.add('a');
  await s.advance(HOLD_MS - 1);
  assert.deepEqual(s.opened, []);
  await s.advance(1);
  assert.deepEqual(s.opened, [['a', HOLD_MS]]);
  assert.deepEqual(s.gate.heldOf(SID), []);
  assert.ok(s.looks.length <= HOLD_MS / HOLD_STEP_MS + 1);
  await s.advance(WATCH_MS * 3);
  assert.equal(s.opened.length, 1);
  assert.equal(s.decided.length, 1);
});

test('evidence that fails, hangs or does not exist opens the request; without a file it opens at once', async () => {
  const fails = setup({ look: async () => { throw new Error('unreadable'); } });
  fails.add('a');
  await fails.advance(HOLD_MS);
  assert.deepEqual(fails.opened, [['a', HOLD_MS]]);
  const hangs = setup({ look: () => new Promise(() => {}) });
  hangs.add('a');
  await hangs.advance(HOLD_MS);
  assert.deepEqual(hangs.opened, [['a', HOLD_MS]]);
  const blind = setup({ look: async () => ({ blind: true }) });
  blind.add('a');
  await blind.advance(0);
  assert.deepEqual(blind.opened, [['a', 0]]);
  assert.equal(blind.timers.size, 0, 'nothing to watch');
});

test('a listener that says no keeps the request watched', async () => {
  let asked = 0;
  const s = setup({ look: async () => ({ by: 'hook' }), onDecided: () => { asked += 1; return asked > 2; } });
  s.add('a');
  await s.advance(HOLD_MS);
  assert.equal(asked, 3);
  assert.equal(s.gate.requests.size, 0);
});

test('a request that ended is not opened, also when a look was on its way; dispose ends every timer', async () => {
  let answer;
  const s = setup({ look: () => new Promise((resolve) => { answer = resolve; }) });
  s.add('a');
  s.gate.remove('a');
  s.gate.remove('unknown');
  answer({ by: 'hook' });
  await s.advance(HOLD_MS * 2);
  assert.deepEqual([s.opened, s.decided, s.forgotten], [[], [], ['a']]);
  const t = setup();
  t.add('a');
  t.add('b');
  await t.advance(0);
  t.gate.dispose();
  assert.deepEqual([t.timers.size, t.gate.requests.size], [0, 0]);
});

test('a nudge looks soon when the file knows the call, and says so when it does not', async () => {
  const s = setup({ knows: true });
  s.add('a');
  await s.advance(HOLD_MS);
  const before = s.looks.length;
  assert.equal(s.gate.nudge('a'), true);
  await s.advance(NUDGE_MS);
  assert.equal(s.looks.length, before + 1);
  assert.equal(s.gate.nudge('unknown'), false);
  const blind = setup();
  blind.add('a');
  await blind.advance(0);
  assert.equal(blind.gate.nudge('a'), false);
});
