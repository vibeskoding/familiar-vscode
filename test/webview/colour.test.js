'use strict';
// Where a long code block is cut for colouring: at a safe line, else inside a long line; every piece together is the block, and the work stays linear.
const test = require('node:test');
const assert = require('node:assert/strict');
const { cutAfter, CHUNK } = require('../../src/webview/colour');

const pieces = (text) => {
  const out = [];
  for (let from = 0; from < text.length;) {
    const end = cutAfter(text, from);
    assert.ok(end > from, 'it moves on');
    out.push(text.slice(from, end));
    from = end;
  }
  return out;
};

test('a short block is one piece; a long one is cut at line ends into pieces that join back to it', () => {
  assert.equal(pieces('a\n'.repeat(100)).length, 1);
  const long = 'const value = 1;\n'.repeat(2000);
  const got = pieces(long);
  assert.equal(got.join(''), long);
  assert.ok(got.length > 5 && got.every((p) => p.length <= CHUNK * 2 && p.endsWith('\n')), `${got.map((p) => p.length)}`);
});

test('a line that starts at column one after an empty line is the preferred cut', () => {
  const text = `${'  x\n'.repeat(1100)}\nfunction next() {}\n${'  y\n'.repeat(2000)}`;
  assert.ok(text.slice(cutAfter(text, 0)).startsWith('function next'));
});

test('a long line is cut after a separator, a run with no break at the size itself; no piece passes twice the size; 2 MB takes linear time', () => {
  const line = 'a=1;'.repeat(10000);
  assert.ok(pieces(line).every((p) => p.endsWith(';') && p.length <= CHUNK * 2));
  assert.ok(pieces('$'.repeat(50000)).every((p) => p.length <= CHUNK * 1.5));
  const started = Date.now();
  pieces('word\n'.repeat(400000));
  assert.ok(Date.now() - started < 2000);
});
