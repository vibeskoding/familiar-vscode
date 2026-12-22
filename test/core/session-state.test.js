'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const s = require('../../src/core/session-state');
const session = require('../../src/core/composer-session');

test('statusLine: a resumed session is blank until 1 s, then loading, then slow from 10 s (limit minus and plus 1 ms)', () => {
  assert.deepEqual([0, 999, 1000, 9999, 10000, 600000].map((ms) => s.statusLine('loading', ms).key), [null, null, 'st.loading', 'st.loading', 'st.loading.slow', 'st.loading.slow']);
});

test('statusLine: a starting session has no blank period; other kinds never show a line', () => {
  assert.deepEqual([0, 9999, 10000].map((ms) => s.statusLine('starting', ms).key), ['st.loading.starting', 'st.loading.starting', 'st.loading.slow']);
  for (const kind of ['ready', 'empty', 'missing', undefined, '']) assert.equal(s.statusLine(kind, 5000).key, null);
});

test('nextChangeMs: the time to the next line change, nothing once slow or for other kinds', () => {
  assert.equal(s.nextChangeMs('loading', 0), 1000);
  assert.equal(s.nextChangeMs('loading', 400), 600);
  assert.equal(s.nextChangeMs('loading', 1000), 9000);
  assert.equal(s.nextChangeMs('starting', 0), 10000);
  assert.equal(s.nextChangeMs('loading', 10000), undefined);
  assert.equal(s.nextChangeMs('empty', 0), undefined);
});

const row = (extra) => ({ kind: 'interactive', sessionId: 'a', pid: 10, ...extra });

test('holderOf: an interactive process holds, the editor chat by name; Familiar\'s own background job and other sessions never do', () => {
  assert.equal(s.holderOf([row({ inPanel: true })], 'a'), 'Claude Code');
  assert.equal(s.holderOf([row({ inOtherWindow: true })], 'a'), 'Claude Code');
  assert.equal(s.holderOf([row()], 'a'), 'a terminal');
  assert.equal(s.holderOf([row(), row({ inPanel: true })], 'a'), 'Claude Code');
  assert.equal(s.holderOf([{ ...row(), kind: 'background' }], 'a'), null, 'a Familiar job is not a holder');
  assert.equal(s.holderOf([row({ sessionId: 'b' })], 'a'), null);
  assert.equal(s.holderOf([row({ pid: undefined })], 'a'), null, 'no process, no holder');
  assert.equal(s.holderOf([], 'a'), null);
  assert.equal(s.holderOf(undefined, 'a'), null);
  assert.equal(s.holderOf([null], 'a'), null);
});

test('slotState: deleted wins over the live line, which wins over read-only', () => {
  assert.equal(s.slotState({ deleted: true, readOnly: true, liveSwitch: true }), 'deleted');
  assert.equal(s.slotState({ readOnly: true, liveSwitch: true }), 'live');
  assert.equal(s.slotState({ readOnly: true }), 'readonly');
  assert.equal(s.slotState({}), 'composer');
});

test('sessionPayload: a holder makes it read-only, a takeover lifts that, no holder never does', () => {
  const base = { nowMs: Date.now(), cli: { ok: true, version: '2.1.353' }, extensionVersion: '1.0.0' };
  const held = session.sessionPayload({ ...base, holder: 'Claude Code' });
  assert.deepEqual([held.readOnly, held.holder], [true, 'Claude Code']);
  const taken = session.sessionPayload({ ...base, holder: 'Claude Code', takeover: true });
  assert.deepEqual([taken.readOnly, taken.holder], [false, 'Claude Code']);
  const free = session.sessionPayload({ ...base, takeover: true });
  assert.deepEqual([free.readOnly, free.holder], [false, null]);
});
