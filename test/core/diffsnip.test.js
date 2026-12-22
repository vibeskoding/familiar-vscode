'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { snippet, wordMarks, writePreview, linesOf, MAX_ROWS, MAX_LINE_CHARS } = require('../../src/core/diffsnip');

const hunk = (lines, oldStart = 10, newStart = 10) => [{ oldStart, newStart, lines }];

test('snippet: one unchanged line above and below the change, old number on a removed line, new number on the rest (TOC-C)', () => {
  const s = snippet({ patch: hunk([' a', ' b', ' c', '-old line', '+new line', ' d', ' e', ' f']) });
  assert.deepEqual(s.rows.map((r) => [r.t, r.n, r.text]), [
    ['ctx', 12, 'c'], ['del', 13, 'old line'], ['add', 13, 'new line'], ['ctx', 14, 'd'],
  ]);
  assert.equal(s.added, 1);
  assert.equal(s.removed, 1);
});

test('snippet: two changes far apart keep their own context, and a change at the file start has no line above', () => {
  const s = snippet({ patch: hunk([' x', '-a', '+b', ' c1', ' c2', ' c3', ' c4', '-d', '+e', ' y'], 1, 1) });
  assert.deepEqual(s.rows.map((r) => r.t), ['ctx', 'del', 'add', 'ctx', 'ctx', 'del', 'add', 'ctx']);
  const top = snippet({ patch: hunk(['-a', '+b', ' c', ' d'], 1, 1) });
  assert.deepEqual(top.rows.map((r) => r.t), ['del', 'add', 'ctx']);
});

test('snippet: without a patch the tool input gives removed then added lines, with no numbers', () => {
  const s = snippet({ edits: [{ old: 'one\ntwo\n', new: 'uno' }] });
  assert.deepEqual(s.rows.map((r) => [r.t, r.n, r.text]), [['del', null, 'one'], ['del', null, 'two'], ['add', null, 'uno']]);
  assert.equal(s.removed, 2);
  assert.equal(s.added, 1);
});

test('snippet: a pure addition and a pure removal, and nothing at all', () => {
  assert.deepEqual(snippet({ edits: [{ old: '', new: 'a\nb' }] }).rows.map((r) => r.t), ['add', 'add']);
  assert.deepEqual(snippet({ edits: [{ old: 'a', new: '' }] }).rows.map((r) => r.t), ['del']);
  assert.deepEqual(snippet({ edits: [] }), { rows: [], more: 0, added: 0, removed: 0 });
  assert.deepEqual(snippet({ patch: 'nonsense', edits: [] }).rows, []);
});

test('snippet: rows are capped and the rest counted, at the boundary MAX_ROWS and one more', () => {
  const lines = (n) => Array.from({ length: n }, (_, i) => `l${i}`).join('\n');
  assert.equal(snippet({ edits: [{ old: '', new: lines(MAX_ROWS) }] }).more, 0);
  const s = snippet({ edits: [{ old: '', new: lines(MAX_ROWS + 1) }] });
  assert.equal(s.more, 1);
  assert.equal(s.rows.length, MAX_ROWS);
  assert.equal(s.added, MAX_ROWS + 1, 'the count covers every line');
});

test('word marks: only the changed middle is marked on each side (positive), none for equal lines or a whole-line replacement of nothing', () => {
  assert.deepEqual(wordMarks('const a = 1;', 'const a = 2;'), [[[10, 11]], [[10, 11]]]);
  assert.deepEqual(wordMarks('same', 'same'), [[], []]);
  assert.deepEqual(wordMarks('foo bar', 'foo bar baz'), [[], [[7, 11]]]);
  const [old, next] = wordMarks('héllo wörld', 'héllo wörld!');
  assert.deepEqual(old, []);
  assert.deepEqual(next, [[11, 12]]);
});

test('markWords pairs the nth removed line with the nth added line of one change', () => {
  const s = snippet({ patch: hunk(['-let x = 1', '-let y = 2', '+let x = 3', '+let y = 4']) });
  assert.deepEqual(s.rows.map((r) => r.hl), [[[8, 9]], [[8, 9]], [[8, 9]], [[8, 9]]]);
});

test('a very long line is cut, and a trailing line break is not a line', () => {
  const long = 'x'.repeat(MAX_LINE_CHARS + 50);
  assert.equal(snippet({ edits: [{ old: '', new: long }] }).rows[0].text.length, MAX_LINE_CHARS);
  assert.deepEqual(linesOf('a\nb\n'), ['a', 'b']);
  assert.deepEqual(linesOf(''), []);
  assert.deepEqual(linesOf(null), []);
  assert.deepEqual(linesOf('a\r\nb'), ['a', 'b']);
});

test('writePreview: numbered added lines up to the limit', () => {
  const w = writePreview('a\nb\nc', 2);
  assert.deepEqual(w.rows, [{ t: 'add', n: 1, text: 'a' }, { t: 'add', n: 2, text: 'b' }]);
  assert.equal(w.more, 1);
  assert.equal(w.added, 3);
});
