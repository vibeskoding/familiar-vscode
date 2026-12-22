'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { classify, agrees, parseNeeds, needsConfirms, signatureConfirms, CONFIRMABLE, SIGNED } = require('../../src/core/waiting-hint');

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

test('needs: the observed shape parses with its request, anything else is empty, none is undefined', () => {
  assert.deepEqual(parseNeeds('approve Bash: echo famspike-hello > out1.txt'), { verb: 'approve', tool: 'Bash', rest: 'echo famspike-hello > out1.txt' });
  assert.deepEqual(parseNeeds('approve mcp__a__b'), { verb: 'approve', tool: 'mcp__a__b', rest: '' });
  assert.deepEqual(parseNeeds('answer a question'), {});
  assert.deepEqual(parseNeeds('approveBash: x'), {});
  assert.equal(parseNeeds(''), undefined);
  assert.equal(parseNeeds(undefined), undefined);
  assert.equal(parseNeeds(5), undefined);
});

const bash = (command) => ({ kind: 'permission', name: 'Bash', input: { command } });

test('needsConfirms: only "approve Bash: <first line of the call\'s command>" for the call itself confirms the open prompt', () => {
  assert.equal(needsConfirms('approve Bash: echo famspike-hello > out1.txt', bash('echo famspike-hello > out1.txt')), true);
  assert.equal(needsConfirms('approve Bash: ls -la', bash('ls -la\necho second line')), true, 'the line is the first line of a multi-line command');
  assert.equal(needsConfirms('approve Bash:   ls -la  ', bash('  ls -la')), true, 'surrounding blanks do not matter');
  // the prompt on screen is another request than the call
  assert.equal(needsConfirms('approve Bash: delete build', bash('ls -la')), false);
  assert.equal(needsConfirms('approve Bash: ls -la -a', bash('ls -la')), false, 'a longer line is another command');
  assert.equal(needsConfirms('approve Bash: ls', bash('ls -la')), false, 'a shorter line is another command');
  assert.equal(needsConfirms('approve bash: ls', bash('ls')), false, 'the tool name is exact');
  assert.equal(needsConfirms('approve Write: ls', bash('ls')), false);
  // missing, malformed, other shapes
  for (const needs of [undefined, '', 'something else', 'approve Bash', 'approve Bash:', 'approve', 5]) assert.equal(needsConfirms(needs, bash('ls')), false, String(needs));
  assert.equal(needsConfirms('approve Bash: ', bash('')), false, 'an empty request is never confirmed');
  assert.equal(needsConfirms('approve Bash: ls', undefined), false);
});

test('needsConfirms: a Task or Agent call (a sub-agent holds the prompt) and any tool whose line was not observed never confirm, whatever the line says', () => {
  for (const name of ['Task', 'Agent', 'Write', 'Edit', 'Read', 'WebFetch', 'mcp__a__b', 'AskUserQuestion', 'ExitPlanMode']) {
    const call = { kind: name === 'AskUserQuestion' ? 'question' : name === 'ExitPlanMode' ? 'plan' : 'permission', name, input: { command: 'ls', prompt: 'ls', file_path: 'ls' } };
    assert.equal(needsConfirms(`approve ${name}: ls`, call), false, name);
    assert.equal(needsConfirms('approve Bash: ls', call), false, `${name}: the sub-agent's Bash prompt`);
  }
  assert.deepEqual(Object.keys(CONFIRMABLE), ['Bash']);
});

test('signatureConfirms: the signature must name the same tool and quote the same request', () => {
  const plan = { kind: 'plan', name: 'ExitPlanMode', input: { plan: '\n  1. split it\n2. test' } };
  assert.equal(signatureConfirms({ tool: 'ExitPlanMode', request: '1. split it' }, plan), true);
  assert.equal(signatureConfirms({ tool: 'ExitPlanMode', request: '2. test' }, plan), false);
  assert.equal(signatureConfirms({ tool: 'Bash', request: '1. split it' }, plan), false);
  const question = { kind: 'question', name: 'AskUserQuestion', input: { questions: [{ question: 'Pick one?' }] } };
  assert.equal(signatureConfirms({ tool: 'AskUserQuestion', request: 'Pick one?' }, question), true);
  assert.equal(signatureConfirms({ tool: 'AskUserQuestion', request: 'Pick two?' }, question), false);
  assert.equal(signatureConfirms({ tool: 'Bash', request: 'ls' }, bash('ls')), true);
  for (const call of [{ kind: 'permission', name: 'Task', input: { prompt: 'ls' } }, { kind: 'permission', name: 'Write', input: { file_path: '/a' } }]) {
    assert.equal(signatureConfirms({ tool: call.name, request: 'ls' }, call), false, call.name);
  }
  for (const signature of [undefined, null, 'x', {}, { tool: 'Bash' }, { request: 'ls' }]) assert.equal(signatureConfirms(signature, bash('ls')), false, JSON.stringify(signature));
  assert.deepEqual(Object.keys(SIGNED).sort(), ['AskUserQuestion', 'Bash', 'ExitPlanMode']);
});
