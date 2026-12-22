'use strict';
// Rules of the shared conformance corpus (FORMAT.md) that deserve a named unit test of their own: the nesting limit of
// parseAgents and "a field of the wrong type is absent".
const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('../../src/core/model');

const nested = (depth, leaf = '1') => '['.repeat(depth) + leaf + ']'.repeat(depth);
const SESSION = '0b3f1c52-8d4e-4a67-9c21-5e7a1d9f3b48';

test('exceedsNesting: 256 nested arrays are allowed, 257 are not (limit +- 1)', () => {
  assert.equal(m.MAX_JSON_DEPTH, 256);
  assert.equal(m.exceedsNesting(nested(255)), false);
  assert.equal(m.exceedsNesting(nested(256)), false);
  assert.equal(m.exceedsNesting(nested(257)), true);
});

test('exceedsNesting: objects and arrays count together, and depth falls again after a close', () => {
  assert.equal(m.exceedsNesting('{"a":'.repeat(128) + nested(128) + '}'.repeat(128)), false);
  assert.equal(m.exceedsNesting('{"a":'.repeat(129) + nested(128) + '}'.repeat(129)), true);
  assert.equal(m.exceedsNesting(`[${'[],'.repeat(1000)}[]]`), false);
});

test('exceedsNesting: brackets inside strings do not count, escaped quotes do not end a string', () => {
  assert.equal(m.exceedsNesting(`["${'['.repeat(300)}"]`), false);
  assert.equal(m.exceedsNesting(`["a\\"${'['.repeat(300)}"]`), false);
  // An escaped backslash before the closing quote does end the string: the brackets after it are structure.
  assert.equal(m.exceedsNesting(`["a\\\\"${'['.repeat(300)}`), true);
  assert.equal(m.exceedsNesting(`["\\u005b${'{'.repeat(300)}"]`), false);
});

test('exceedsNesting: unbalanced closers never hide a deep value', () => {
  assert.equal(m.exceedsNesting(`]]]]${'['.repeat(257)}`), true);
});

test('parseAgents: nesting of 256 is JSON, 257 is invalid-json, whatever the value discards', () => {
  assert.equal(m.parseAgents(nested(256, '')).length, 0);
  assert.throws(() => m.parseAgents(nested(257)), /valid JSON/);
  const hidden = (depth) => `[{"a":${nested(depth)},"a":1}]`;
  // The outer array and the row object are two levels; the discarded value adds the rest.
  assert.deepEqual(m.parseAgents(hidden(254)), [{ a: 1 }]);
  assert.throws(() => m.parseAgents(hidden(255)), /valid JSON/);
});

test('parseAgents: strict JSON by RFC 8259', () => {
  for (const text of ['[01]', '[0x10]', '[NaN]', '[undefined]', '["a\nb"]', '["a\tb"]', '[1,]', '[1] // c', '[] x', '[]\u0000', '']) {
    assert.throws(() => m.parseAgents(text), /valid JSON/, JSON.stringify(text));
  }
  assert.throws(() => m.parseAgents(undefined), /valid JSON/);
});

test('stateOf: a flag counts only as JSON true', () => {
  const row = { kind: 'interactive', endState: 'done' };
  assert.equal(m.stateOf({ ...row, inPanel: 1 }), 'done');
  assert.equal(m.stateOf({ ...row, inPanel: 'true' }), 'done');
  assert.equal(m.stateOf({ ...row, inOtherWindow: {} }), 'done');
  assert.equal(m.stateOf({ ...row, inPanel: true }), 'panel');
  assert.equal(m.stateOf({ ...row, inOtherWindow: true }), 'panel');
});

test('stateOf: waitingFor and rewoundTo count only as a non-empty string', () => {
  const job = { kind: 'background', state: 'done' };
  assert.equal(m.stateOf({ ...job, state: undefined, waitingFor: true }), 'stopped');
  assert.equal(m.stateOf({ ...job, state: undefined, waitingFor: {} }), 'stopped');
  assert.equal(m.stateOf({ ...job, state: undefined, waitingFor: '' }), 'stopped');
  assert.equal(m.stateOf({ ...job, state: undefined, waitingFor: 'input' }), 'waiting');
  const saved = { kind: 'interactive', endState: 'failed' };
  for (const bad of [true, 1, {}, '']) assert.equal(m.stateOf({ ...saved, rewoundTo: bad }), 'stopped', JSON.stringify(bad));
  assert.equal(m.stateOf({ ...saved, rewoundTo: 'abc' }), 'rewound');
});

test('stateOf: pid counts only as a non-zero integer', () => {
  const job = { kind: 'background' };
  for (const bad of ['123', 1.5, true, 0, null, {}]) assert.equal(m.stateOf({ ...job, pid: bad }), 'stopped', JSON.stringify(bad));
  assert.equal(m.stateOf({ ...job, pid: 123 }), 'working');
  // The corpus has no negative or huge pid; the rule is the positive safe integer of host.js and sources.js.
  assert.equal(m.stateOf({ ...job, pid: -1 }), 'stopped');
  assert.equal(m.stateOf({ ...job, pid: 2 ** 60 }), 'stopped');
});

test('stateOf: a wrong-typed pid does not keep a continued job from being superseded', () => {
  const job = { kind: 'background', state: 'done', continued: true, rewoundTo: 'next' };
  assert.equal(m.stateOf({ ...job, pid: '123' }), 'rewound');
  assert.equal(m.stateOf({ ...job, pid: 123 }), 'done');
});

test('moveToBackgroundArgs: a row name that is not a string is absent, not the text of the value', () => {
  for (const name of [5, true, {}, [], null]) {
    assert.deepEqual(m.moveToBackgroundArgs({ sessionId: SESSION, name }), ['--resume', SESSION, '--bg'], JSON.stringify(name));
  }
  assert.deepEqual(m.moveToBackgroundArgs({ sessionId: SESSION, name: 'Fix it' }), ['--resume', SESSION, '--bg', '--name=Fix it']);
  assert.deepEqual(m.moveToBackgroundArgs({ sessionId: SESSION, name: '-x' }), ['--resume', SESSION, '--bg', '--name=-x']);
});

test('cwdForProjectDir: only JSON true folds case', () => {
  const cwds = ['/W/Repo'];
  assert.equal(m.cwdForProjectDir('-w-repo', cwds, 1), undefined);
  assert.equal(m.cwdForProjectDir('-w-repo', cwds, 'true'), undefined);
  assert.equal(m.cwdForProjectDir('-w-repo', cwds, true), '/W/Repo');
  assert.equal(m.cwdForProjectDir('-W-Repo', cwds), '/W/Repo');
});

test('hasPid: only a positive safe integer is a process', () => {
  for (const bad of ['123', 1.5, true, 0, -1, 2 ** 60, null, undefined, {}, [], NaN]) assert.equal(m.hasPid({ pid: bad }), false, String(bad));
  assert.equal(m.hasPid({}), false);
  assert.equal(m.hasPid({ pid: 123 }), true);
});

test('a string pid gives state stopped, the ring icon and no running process, consistently', () => {
  const row = { kind: 'background', sessionId: SESSION, name: 'job', pid: '123' };
  assert.equal(m.stateOf(row), 'stopped');
  assert.equal(m.stateIconOf(row).icon, 'circle-outline');
  assert.equal(m.iconOf(row, []).icon, 'circle-outline');
  assert.equal(m.isRunningJob(row), false);
  assert.equal(m.runsElsewhere(row, 1), false);
  assert.deepEqual(m.tooltipRows(row).rows.find(([k]) => k === 'Process'), ['Process', 'not running']);
  assert.match(m.accessibleLabel(row), /no process/);
  const real = { ...row, pid: 123 };
  assert.equal(m.stateOf(real), 'working');
  assert.equal(m.stateIconOf(real).icon, 'loading~spin');
  assert.equal(m.stateIconOf(real).asset, 'working', 'the tree draws the own ring, the codicon is the fallback');
  assert.equal(m.isRunningJob(real), true);
  assert.deepEqual(m.tooltipRows(real).rows.find(([k]) => k === 'Process'), ['Process', 'pid 123']);
});

test('a flag of the wrong type is unset in every model predicate, as in stateOf', () => {
  const wrong = { kind: 'interactive', sessionId: SESSION, name: 'Chat', endState: 'done', pid: 4242 };
  for (const flag of [1, 'true', {}]) {
    const row = { ...wrong, inPanel: flag, inOtherWindow: flag };
    assert.equal(m.stateOf(row), 'done');
    assert.equal(m.isOpenChat(row), false);
    assert.equal(m.panelChatWithLabel([row], 'Chat', 'other'), undefined);
    assert.deepEqual(m.movedToPanel(new Set([SESSION]), [row]), []);
    assert.equal(m.runsInUnknownPlace(row), true, 'not in a panel, so a terminal process of unknown place');
    assert.match(m.tooltipRows({ ...row, kind: 'background', state: 'working' }).rows.find(([k]) => k === 'Process')[1], /^pid 4242$/);
  }
  const panel = { ...wrong, inPanel: true };
  assert.equal(m.isOpenChat(panel), true);
  assert.equal(m.panelChatWithLabel([panel], 'Chat', 'other'), panel);
  assert.deepEqual(m.movedToPanel(new Set([SESSION]), [panel]), [panel]);
  assert.equal(m.runsInUnknownPlace(panel), false);
  const old = { kind: 'background', state: 'done', rewoundTo: 'next' };
  assert.equal(m.stateWord({ ...old, continued: 1 }), m.stateWord({ ...old, continued: undefined }));
  assert.equal(m.stateWord({ ...old, continued: true, pid: undefined }), 'continued');
});
