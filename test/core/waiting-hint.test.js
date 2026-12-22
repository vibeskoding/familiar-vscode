'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { classify, agrees, parseNeeds, needsAgrees } = require('../../src/core/waiting-hint');

// Row shapes captured on CLI 2.1.348 (spikes/confirmations.md E1, E2, E3, E5, E12), ids removed.
const ROWS = {
  bashPermission: { pid: 759394, kind: 'background', status: 'waiting', waitingFor: 'permission prompt', state: 'blocked' },
  question: { pid: 1, kind: 'background', status: 'waiting', waitingFor: 'input needed', state: 'blocked' },
  plan: { pid: 2, kind: 'background', status: 'waiting', waitingFor: 'permission prompt', state: 'blocked' },
  mcp: { kind: 'background', state: 'blocked' },
  idle: { pid: 3, kind: 'background', status: 'idle', state: 'blocked' },
  working: { pid: 4, kind: 'background', status: 'busy', state: 'working' },
  done: { kind: 'background', status: 'idle', state: 'done' },
};

test('the captured rows are classified', () => {
  assert.equal(classify(ROWS.bashPermission), 'permission');
  assert.equal(classify(ROWS.question), 'question');
  assert.equal(classify(ROWS.plan), 'permission');
  assert.equal(classify(ROWS.mcp), 'blocked');
});

test('a session that does not wait for an answer is none, whatever its transcript says', () => {
  for (const name of ['idle', 'working', 'done']) assert.equal(classify(ROWS[name]), 'none', name);
  assert.equal(classify({ state: 'working', status: 'busy', pid: 9 }), 'none');
});

test('the other documented waitingFor values and an unknown one', () => {
  assert.equal(classify({ status: 'waiting', waitingFor: 'sandbox request' }), 'sandbox');
  assert.equal(classify({ status: 'waiting', waitingFor: 'worker request' }), 'worker');
  assert.equal(classify({ status: 'waiting', waitingFor: 'dialog open' }), 'dialog');
  assert.equal(classify({ status: 'waiting', waitingFor: 'something new' }), 'unknown');
  assert.equal(classify({ status: 'waiting' }), 'unknown');
  assert.equal(classify({ waitingFor: 'toString' }), 'unknown');
  assert.equal(classify({ waitingFor: '__proto__' }), 'unknown');
});

test('empty and malformed rows are none', () => {
  for (const row of [undefined, null, 5, 'x', [], {}, { waitingFor: '' }, { waitingFor: 7, state: 'working' }]) assert.equal(classify(row), 'none', JSON.stringify(row));
});

test('blocked is the MCP shape only without a status or a pid', () => {
  assert.equal(classify({ state: 'blocked', pid: 5 }), 'none');
  assert.equal(classify({ state: 'blocked', status: '' }), 'blocked');
  assert.equal(classify({ state: 'blocked', status: 'idle' }), 'none');
});

test('the situation and the card kind must agree', () => {
  assert.equal(agrees('permission', 'permission'), true);
  assert.equal(agrees('permission', 'plan'), true);
  assert.equal(agrees('permission', 'question'), false);
  assert.equal(agrees('question', 'question'), true);
  assert.equal(agrees('question', 'permission'), false);
  for (const s of ['none', 'sandbox', 'worker', 'dialog', 'blocked', 'unknown']) for (const k of ['permission', 'plan', 'question']) assert.equal(agrees(s, k), false, `${s} ${k}`);
  assert.equal(agrees('permission', 'dialog'), false);
});

test('needs: the observed shape parses, anything else is empty, none is undefined', () => {
  assert.deepEqual(parseNeeds('approve Bash: echo famspike-hello > out1.txt'), { verb: 'approve', tool: 'Bash' });
  assert.deepEqual(parseNeeds('approve mcp__a__b'), { verb: 'approve', tool: 'mcp__a__b' });
  assert.deepEqual(parseNeeds('answer a question'), {});
  assert.deepEqual(parseNeeds('approveBash: x'), {});
  assert.equal(parseNeeds(''), undefined);
  assert.equal(parseNeeds(undefined), undefined);
  assert.equal(parseNeeds(5), undefined);
});

test('needsAgrees: absent passes; a permission needs "approve <tool>"; a mismatch fails', () => {
  const bash = { kind: 'permission', name: 'Bash' };
  assert.equal(needsAgrees(undefined, bash), true);
  assert.equal(needsAgrees('', bash), true);
  assert.equal(needsAgrees('approve Bash: ls', bash), true);
  assert.equal(needsAgrees('approve Write: /a', bash), false);
  assert.equal(needsAgrees('approve bash: ls', bash), false);
  assert.equal(needsAgrees('something else', bash), false);
  assert.equal(needsAgrees('approve Bash: ls', undefined), true);
  assert.equal(needsAgrees('anything', { kind: 'question', name: 'AskUserQuestion' }), true);
  assert.equal(needsAgrees('anything', { kind: 'plan', name: 'ExitPlanMode' }), true);
});
