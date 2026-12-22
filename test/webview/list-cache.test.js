'use strict';
// The virtualised list's payload cache stays bounded whatever is on screen (webview review finding 12).
const test = require('node:test');
const assert = require('node:assert/strict');
const { VirtualList, CACHE_MAX } = require('../../src/webview/list');

const items = (from, n) => Array.from({ length: n }, (_, k) => ({ i: from + k }));

test('the cache keeps its cap when the oldest item held is drawn, and never drops a drawn item', () => {
  const list = new VirtualList({ scroller: { addEventListener() {} }, frame: () => undefined });
  list.n = CACHE_MAX * 3;
  list.setItems(0, items(0, 10), false);
  list.drawn.set(0, {});
  list.drawn.set(1, {});
  list.setItems(10, items(10, CACHE_MAX + 50), false);
  assert.equal(list.cache.size, CACHE_MAX);
  assert.ok(list.cache.has(0) && list.cache.has(1), 'drawn items stay');
  assert.ok(!list.cache.has(2), 'the oldest item that is not drawn goes first');
  assert.ok(list.cache.has(CACHE_MAX + 59), 'the newest stays');
});
