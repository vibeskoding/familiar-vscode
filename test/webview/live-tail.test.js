'use strict';
// The reading of the reply being written: what is a table, what waits for the next line, and that nothing is lost once nothing waits.
const test = require('node:test');
const assert = require('node:assert/strict');
const { splitLive } = require('../../src/webview/live-tail');

const read = (lines, release = false) => splitLive(lines.join('\n'), release);
const table = (head, ...rows) => ({ head, rows });

test('prose, pipes inside a line and an empty text are one text part and hold nothing', () => {
  for (const text of ['', 'Just words.', 'Run `ps | grep x`\nthen a | b\n--- | ---', '  code()\n\n- item', '``', 'a ```fence``` in a line']) {
    const { parts, held } = read(text.split('\n'));
    assert.equal(parts.join(''), text === '``' ? '' : text);
    assert.equal(held, text === '``');
  }
});

test('a header row, then a partial delimiter row, wait; a delimiter of as many cells makes the table', () => {
  for (const tail of [['| a | b |'], ['| a | b |', ''], ['| a | b |', '|'], ['| a | b |', '|---|'], ['| a | b |', '| :-']]) {
    assert.deepEqual(read(['Intro', '', ...tail]), { parts: ['Intro'], held: true }, tail.join('⏎'));
  }
  assert.deepEqual(read(['| a | b |', '|:--|--:|']), { parts: [table(['a', 'b'])], held: false });
  assert.deepEqual(read(['| Ünï 漢 | b \\| c |', '| - | - |', '| 1 |', '| 1 | 2 | 3 |', '', 'After']), { parts: [table(['Ünï 漢', 'b | c'], ['1', ''], ['1', '2']), 'After'], held: false });
});

test('pipe lines that are no table are shown once the next line says so', () => {
  for (const lines of [['| a lone line', 'and prose'], ['| a | b |', '| c | d |', 'e'], ['| a | b |', '|---|', 'e']]) {
    assert.deepEqual(read(lines), { parts: [lines.join('\n')], held: false });
  }
});

test('a box table is read from its borders, also while its last row is drawn', () => {
  const head = ['┌───┬───┐', '│ a │ b │', '├───┼───┤'];
  assert.deepEqual(read(head.slice(0, 2)), { parts: [], held: true });
  assert.deepEqual(read(head), { parts: [table(['a', 'b'])], held: false });
  assert.deepEqual(read([...head, '│ 1 │ 2 │', '├───┼───┤', '│ 3 │ 4']), { parts: [table(['a', 'b'], ['1', '2'])], held: true });
  assert.deepEqual(read([...head, '│ 1 │ 2 │', '└───┴───┘', '', 'After']), { parts: [table(['a', 'b'], ['1', '2']), 'After'], held: false });
});

test('a drawing of boxes and a tree are not tables', () => {
  for (const lines of [['┌─────┐', '│ box │', '└─────┘', 'next'], ['.', '├── src', '│   └── a.js', '└── test'], ['┌───┬───┐', '│ one cell │', 'x']]) {
    assert.deepEqual(read(lines), { parts: [lines.join('\n')], held: false });
  }
});

test('a last fence line waits, a fence line with words after it does not', () => {
  assert.deepEqual(read(['Code:', '', '```mermaid']), { parts: ['Code:'], held: true });
  assert.deepEqual(read(['```mermaid', 'graph TD']), { parts: ['```mermaid\ngraph TD'], held: false });
});

test('with release nothing waits and no word is lost', () => {
  for (const lines of [['| a | b |'], ['x', '| a | b |', '|-'], ['┌───┬───┐', '│ a │ b │'], ['```js']]) {
    assert.deepEqual(read(lines, true), { parts: [lines.join('\n')], held: false });
  }
  const partial = ['┌───┬───┐', '│ a │ b │', '├───┼───┤', '│ half'];
  assert.deepEqual(read(partial, true), { parts: [table(['a', 'b']), '│ half'], held: false });
});

test('a long text of many tables and box tops is read in linear time', () => {
  const block = '| a | b |\n|---|---|\n| 1 | 2 |\n\n┌───┬───┐\n┌───┬───┐\n';
  const started = process.hrtime.bigint();
  splitLive(block.repeat(20000), false);
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 2000);
});
