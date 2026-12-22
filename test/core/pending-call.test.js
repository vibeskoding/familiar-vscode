'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { canonical, fingerprint, pendingCall, sameCall } = require('../../src/core/pending-call');
const probes = require('../../src/core/input-probe');

const use = (id, name, input, extra = {}) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] }, ...extra });
const result = (id, extra = {}) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }, ...extra });
const text = (t) => ({ type: 'user', message: { content: t } });

test('the unresolved call is found with its kind and fingerprint', () => {
  const records = [text('run it'), use('t1', 'Bash', { command: 'echo hi > out.txt' })];
  const call = pendingCall(records);
  assert.equal(call.id, 't1');
  assert.equal(call.name, 'Bash');
  assert.equal(call.kind, 'permission');
  assert.match(call.fingerprint, /^[0-9a-f]{64}$/);
  assert.equal(call.fingerprint, fingerprint('Bash', { command: 'echo hi > out.txt' }));
});

test('kinds: question, plan and any other tool', () => {
  assert.equal(pendingCall([use('q', 'AskUserQuestion', { questions: [] })]).kind, 'question');
  assert.equal(pendingCall([use('p', 'ExitPlanMode', { plan: 'x' })]).kind, 'plan');
  assert.equal(pendingCall([use('w', 'mcp__a__b', {})]).kind, 'permission');
});

test('a call with its result is not pending; none at all is undefined', () => {
  assert.equal(pendingCall([use('t1', 'Bash', { command: 'ls' }), result('t1')]), undefined);
  assert.equal(pendingCall([]), undefined);
  assert.equal(pendingCall(undefined), undefined);
  assert.equal(pendingCall([text('hello')]), undefined);
});

test('an auto-approved call that already ran is not pending, the next one is', () => {
  const records = [use('a', 'Read', { file_path: '/x' }), result('a'), use('b', 'Bash', { command: 'rm x' })];
  assert.equal(pendingCall(records).id, 'b');
});

test('parallel unresolved calls are ambiguous: no identity to compare', () => {
  const records = [use('a', 'Bash', { command: 'one' }), use('b', 'Bash', { command: 'two' })];
  assert.deepEqual(pendingCall(records), { ambiguous: true, count: 2 });
  assert.equal(sameCall(pendingCall(records), { callId: 'a', fingerprint: fingerprint('Bash', { command: 'one' }) }), false);
});

test('sidechain records are ignored', () => {
  assert.equal(pendingCall([use('s1', 'Bash', { command: 'x' }, { isSidechain: true })]), undefined);
  const records = [use('s1', 'Bash', { command: 'x' }, { isSidechain: true }), use('m1', 'Bash', { command: 'y' })];
  assert.equal(pendingCall(records).id, 'm1');
});

test('damaged records and blocks are skipped', () => {
  const records = [null, 5, 'x', { type: 'assistant' }, { type: 'assistant', message: { content: 'text' } },
    { type: 'assistant', message: { content: [null, { type: 'tool_use', id: 3, name: 'Bash' }, { type: 'tool_use', id: 'z', name: '' }] } },
    use('ok', 'Bash', 'not an object')];
  const call = pendingCall(records);
  assert.equal(call.id, 'ok');
  assert.deepEqual(call.input, {});
});

test('parseTail output feeds it: a cut first line is skipped, a call split over lines resolves', () => {
  const lines = ['{"type":"assistant","message":{"content":[{"type":"tool_use","id":"cut', JSON.stringify(use('t9', 'Write', { file_path: '/a', content: 'c' })), 'garbage'];
  assert.equal(pendingCall(probes.parseTail(lines.join('\n'))).id, 't9');
  assert.equal(pendingCall(probes.parseTail([...lines.slice(1, 2), JSON.stringify(result('t9'))].join('\n'))), undefined);
});

test('fingerprint ignores key order, sees every other change, and handles Unicode', () => {
  const a = fingerprint('Edit', { file_path: '/a', old_string: 'x', new_string: 'y' });
  assert.equal(a, fingerprint('Edit', { new_string: 'y', old_string: 'x', file_path: '/a' }));
  assert.notEqual(a, fingerprint('Edit', { file_path: '/a', old_string: 'x', new_string: 'z' }));
  assert.notEqual(a, fingerprint('Write', { file_path: '/a', old_string: 'x', new_string: 'y' }));
  assert.notEqual(fingerprint('Bash', { command: 'caf\u00e9' }), fingerprint('Bash', { command: 'cafe\u0301' }));
  assert.notEqual(fingerprint('Bash', { command: '' }), fingerprint('Bash', {}));
  assert.equal(canonical({ b: [2, { d: 1, c: undefined }], a: null }), '{"a":null,"b":[2,{"c":null,"d":1}]}');
});

test('the fingerprint of a 300 KB input is computed once and equals the same input again', () => {
  const big = { command: `echo ${'x'.repeat(300000)}` };
  assert.equal(fingerprint('Bash', big), fingerprint('Bash', { ...big }));
});

test('sameCall: same id and fingerprint only (a changed prompt B is not prompt A)', () => {
  const a = pendingCall([use('a', 'Bash', { command: 'one' })]);
  const card = { callId: 'a', fingerprint: a.fingerprint };
  assert.equal(sameCall(a, card), true);
  assert.equal(sameCall(pendingCall([use('b', 'Bash', { command: 'one' })]), card), false);
  assert.equal(sameCall(pendingCall([use('a', 'Bash', { command: 'two' })]), card), false);
  assert.equal(sameCall(undefined, card), false);
  assert.equal(sameCall(a, undefined), false);
});
