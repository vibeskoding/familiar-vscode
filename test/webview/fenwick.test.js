'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Fenwick } = require('../../src/webview/fenwick');

const naive = (heights) => ({
  prefix: (i) => heights.slice(0, i).reduce((a, b) => a + b, 0),
  indexAt(offset) {
    let sum = 0;
    for (let i = 0; i < heights.length; i += 1) {
      sum += heights[i];
      if (offset < sum) return i;
    }
    return heights.length - 1;
  },
});

test('prefix, total and indexAt agree with a naive scan on a seeded random list, at every boundary', () => {
  let seed = 7;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const heights = Array.from({ length: 300 }, () => 20 + Math.floor(rand() * 400));
  const f = new Fenwick(heights);
  const ref = naive(heights);
  for (let i = 0; i <= heights.length; i += 1) assert.equal(f.prefix(i), ref.prefix(i), `prefix ${i}`);
  assert.equal(f.total, ref.prefix(heights.length));
  for (let i = 0; i < heights.length; i += 1) {
    const start = ref.prefix(i);
    assert.equal(f.indexAt(start), i, `start of ${i}`);
    assert.equal(f.indexAt(start + heights[i] - 0.5), i, `end of ${i}`);
  }
  assert.equal(f.indexAt(-50), 0);
  assert.equal(f.indexAt(1e9), heights.length - 1, 'past the end clamps to the last item');
});

test('set changes one height in the tree; a no-op set leaves it', () => {
  const f = new Fenwick([10, 20, 30, 40]);
  f.set(1, 50);
  assert.deepEqual([f.prefix(1), f.prefix(2), f.prefix(4), f.heights[1]], [10, 60, 130, 50]);
  f.set(1, 50);
  assert.equal(f.total, 130);
  assert.equal(f.indexAt(59), 1);
  assert.equal(f.indexAt(60), 2);
});

test('replaceFrom: the same length updates in place, growth and shrink rebuild', () => {
  const f = new Fenwick([10, 20, 30]);
  f.replaceFrom(1, [5, 6]);
  assert.deepEqual([f.n, f.total], [3, 21]);
  f.replaceFrom(2, [7, 8, 9]);
  assert.deepEqual([f.n, f.total, f.prefix(3), f.prefix(5)], [5, 10 + 5 + 7 + 8 + 9, 22, 39]);
  f.replaceFrom(1, [1]);
  assert.deepEqual([f.n, f.total], [2, 11]);
  f.replaceFrom(0, []);
  assert.deepEqual([f.n, f.total, f.indexAt(5)], [0, 0, -1]);
});

test('an empty tree and a single item behave', () => {
  const empty = new Fenwick();
  assert.deepEqual([empty.n, empty.total, empty.indexAt(0), empty.prefix(3)], [0, 0, -1, 0]);
  const one = new Fenwick([42]);
  assert.deepEqual([one.indexAt(0), one.indexAt(41), one.indexAt(42), one.prefix(1)], [0, 0, 0, 42]);
});

test('10,000 items: lookups and updates are logarithmic in practice (10,000 operations in well under a second)', () => {
  const f = new Fenwick(Array.from({ length: 10000 }, () => 100));
  const start = process.hrtime.bigint();
  for (let k = 0; k < 10000; k += 1) {
    f.set(k, 100 + (k % 7));
    assert.ok(f.indexAt(f.prefix(k)) <= k);
  }
  assert.ok(Number(process.hrtime.bigint() - start) / 1e6 < 500);
});
