'use strict';
// The pure logic of the Bookmarks pane page: selection after the list changes (FC-BMK-04, 07, 14), keyboard movement, merging first
// lines, the empty states (FC-BMK-16) and the text of gone rows (FC-BMK-15).
const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('../../src/webview/bookmarks-model');

const rows = (...refs) => refs.map((ref) => ({ ref, first: `first ${ref}`, state: 'ok', title: 'T', time: '1m ago' }));
const t = (key) => ({ 'bm.gone.reply': 'Response no longer available', 'bm.gone.session': 'Session no longer available' }[key] || key);

test('selectAfter: the first row when nothing was selected; the same row while it is there', () => {
  assert.equal(m.selectAfter(rows('a', 'b', 'c'), null, -1), 'a');
  assert.equal(m.selectAfter(rows('a', 'b', 'c'), 'b', 1), 'b');
  assert.equal(m.selectAfter(rows('b', 'c', 'a'), 'a', 0), 'a', 'the row moved, the selection follows it');
});

test('selectAfter: after a removal the row that took its place is selected, the last row when the last was removed, none when empty', () => {
  assert.equal(m.selectAfter(rows('a', 'c'), 'b', 1), 'c', 'the middle one removed');
  assert.equal(m.selectAfter(rows('b', 'c'), 'a', 0), 'b', 'the first removed');
  assert.equal(m.selectAfter(rows('a', 'b'), 'c', 2), 'b', 'the last removed');
  assert.equal(m.selectAfter([], 'a', 0), null);
  assert.equal(m.selectAfter(rows('a'), 'gone', 7), 'a', 'an index past the end is clamped');
  assert.equal(m.selectAfter(rows('a', 'b'), 'gone', -1), 'a', 'no previous position');
  assert.equal(m.selectAfter(rows('a', 'b'), 'gone', undefined), 'a');
});

test('moveSelection: arrows step, Home and End jump, the ends hold, other keys keep the row, an unknown ref starts at the first', () => {
  const list = rows('a', 'b', 'c');
  assert.equal(m.moveSelection(list, 'a', 'ArrowDown'), 'b');
  assert.equal(m.moveSelection(list, 'c', 'ArrowDown'), 'c');
  assert.equal(m.moveSelection(list, 'a', 'ArrowUp'), 'a');
  assert.equal(m.moveSelection(list, 'c', 'ArrowUp'), 'b');
  assert.equal(m.moveSelection(list, 'b', 'Home'), 'a');
  assert.equal(m.moveSelection(list, 'b', 'End'), 'c');
  assert.equal(m.moveSelection(list, 'b', 'Enter'), 'b');
  assert.equal(m.moveSelection(list, 'zzz', 'ArrowDown'), 'b');
  assert.equal(m.moveSelection([], 'a', 'ArrowDown'), null);
  assert.equal(m.moveSelection(rows('only'), 'only', 'ArrowDown'), 'only');
});

test('mergeFirst: applies first lines and states by ref, keeps other rows and does not change its input', () => {
  const list = [{ ref: 'a', first: null, state: 'pending', title: 'T', time: 'x' }, { ref: 'b', first: null, state: 'pending', title: 'U', time: 'y' }];
  const before = JSON.stringify(list);
  const merged = m.mergeFirst(list, [{ ref: 'b', first: 'Hello', state: 'ok' }, { ref: 'zzz', first: 'stray', state: 'ok' }]);
  assert.deepEqual(merged.map((r) => [r.ref, r.first, r.state, r.title]), [['a', null, 'pending', 'T'], ['b', 'Hello', 'ok', 'U']]);
  assert.equal(JSON.stringify(list), before);
  assert.deepEqual(m.mergeFirst([], [{ ref: 'a', first: 'x', state: 'ok' }]), []);
});

test('emptyKind: rows hide it; nothing here while others exist offers all sessions; nothing anywhere says so (BMK-16)', () => {
  assert.equal(m.emptyKind('this', 3, 3), 'none');
  assert.equal(m.emptyKind('this', 0, 4), 'scope');
  assert.equal(m.emptyKind('this', 0, 0), 'all');
  assert.equal(m.emptyKind('all', 0, 0), 'all');
  assert.equal(m.emptyKind('all', 0, 4), 'all', 'the All sessions list is empty only when nothing is saved');
  assert.equal(m.emptyKind('all', 1, 1), 'none');
});

test('rowText and canShow: a gone reply and a gone session say so (BMK-15); only a gone session cannot be opened', () => {
  assert.equal(m.rowText({ state: 'ok', first: 'Hi' }, t), 'Hi');
  assert.equal(m.rowText({ state: 'pending', first: null }, t), '');
  assert.equal(m.rowText({ state: 'ok', first: '' }, t), '');
  assert.equal(m.rowText({ state: 'gone', first: null }, t), 'Response no longer available');
  assert.equal(m.rowText({ state: 'nosession', first: null }, t), 'Session no longer available');
  assert.equal(m.canShow({ state: 'ok' }), true);
  assert.equal(m.canShow({ state: 'pending' }), true);
  assert.equal(m.canShow({ state: 'gone' }), true, 'the session still opens, without a jump');
  assert.equal(m.canShow({ state: 'nosession' }), false);
  assert.equal(m.canShow(undefined), false);
});

test('carryOver: a rebuilt list keeps the first lines it already knows; new rows and unknown rows stay pending; the input is not changed', () => {
  const previous = [{ ref: 'a', first: 'Known', state: 'ok' }, { ref: 'b', first: null, state: 'pending' }, { ref: 'c', first: null, state: 'gone' }];
  const fresh = [{ ref: 'a', first: null, state: 'pending' }, { ref: 'b', first: null, state: 'pending' }, { ref: 'c', first: null, state: 'pending' }, { ref: 'd', first: null, state: 'pending' }];
  const before = JSON.stringify([previous, fresh]);
  assert.deepEqual(m.carryOver(previous, fresh).map((r) => [r.ref, r.first, r.state]), [['a', 'Known', 'ok'], ['b', null, 'pending'], ['c', null, 'gone'], ['d', null, 'pending']]);
  assert.equal(JSON.stringify([previous, fresh]), before);
  assert.deepEqual(m.carryOver([], fresh), fresh);
  const ready = [{ ref: 'a', first: 'New', state: 'ok' }];
  assert.deepEqual(m.carryOver(previous, ready), ready, 'a row that already has its line is not overwritten');
});
