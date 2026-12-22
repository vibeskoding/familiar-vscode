'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Bookmarks, cleanList, STORE_KEY, MAX_BOOKMARKS } = require('../../src/core/bookmarks');

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const store = (initial) => {
  const data = new Map(initial === undefined ? [] : [[STORE_KEY, initial]]);
  return { get: (k) => data.get(k), update: async (k, v) => { data.set(k, JSON.parse(JSON.stringify(v))); }, data };
};
const clock = () => { let n = 1000; return () => { n += 1; return n; }; };

test('toggle: saves, then removes, and keeps only the three fields', async () => {
  const s = store();
  const b = new Bookmarks(s, { now: clock() });
  assert.deepEqual(await b.toggle(A, 'uuid-1'), { on: true });
  assert.deepEqual(s.data.get(STORE_KEY), [{ session: A, id: 'uuid-1', at: 1001 }]);
  assert.deepEqual(b.idsOf(A), ['uuid-1']);
  assert.equal(b.has(A, 'uuid-1'), true);
  const removed = await b.toggle(A, 'uuid-1');
  assert.deepEqual(removed, { on: false, removed: { session: A, id: 'uuid-1', at: 1001 } });
  assert.deepEqual(s.data.get(STORE_KEY), []);
});

test('toggle: a bad session or entry id is refused and nothing is stored', async () => {
  const s = store();
  const b = new Bookmarks(s);
  for (const [session, id] of [['x', 'ok'], [A, ''], [A, 'has space'], [A, 'x'.repeat(65)], [A, 5], [undefined, 'a']]) {
    assert.deepEqual(await b.toggle(session, id), { on: false, refused: true });
  }
  assert.equal(s.data.size, 0);
});

test('BMK-A2: at 500 a new bookmark drops the one with the oldest saved time, at 499 nothing is dropped', async () => {
  const seed = Array.from({ length: MAX_BOOKMARKS - 1 }, (_, i) => ({ session: A, id: `e${i}`, at: 1000 + i }));
  const b = new Bookmarks(store(seed), { now: () => 999999 });
  assert.equal(b.list.length, 499);
  await b.toggle(A, 'new1');
  assert.equal(b.list.length, 500);
  assert.equal(b.has(A, 'e0'), true);
  await b.toggle(B, 'new2');
  assert.equal(b.list.length, 500);
  assert.equal(b.has(A, 'e0'), false, 'the oldest is gone');
  assert.equal(b.has(A, 'e1'), true);
  assert.equal(b.has(B, 'new2'), true);
});

test('BMK-B: Undo puts a removed bookmark back at its original place in the order', async () => {
  const b = new Bookmarks(store(), { now: clock() });
  await b.toggle(A, 'one');
  await b.toggle(A, 'two');
  await b.toggle(A, 'three');
  const { removed } = await b.toggle(A, 'two');
  assert.deepEqual(b.idsOf(A), ['one', 'three']);
  assert.equal(await b.restore(removed), true);
  assert.deepEqual(b.idsOf(A), ['one', 'two', 'three']);
  assert.equal(await b.restore(removed), false, 'already there');
  assert.equal(await b.restore({ session: 'bad', id: 'x', at: 1 }), false);
});

test('cleanList: untrusted stored values are validated, deduplicated (newest time wins) and capped', () => {
  assert.deepEqual(cleanList('nope'), []);
  assert.deepEqual(cleanList([null, 5, {}, { session: A }, { session: A, id: 'a', at: -1 }, { session: A, id: 'a', at: 'x' }, { session: 'bad', id: 'a', at: 1 }]), []);
  assert.deepEqual(cleanList([{ session: A, id: 'a', at: 5 }, { session: A, id: 'a', at: 9 }, { session: A, id: 'a', at: 7.9 }]), [{ session: A, id: 'a', at: 9 }]);
  const many = Array.from({ length: MAX_BOOKMARKS + 5 }, (_, i) => ({ session: A, id: `e${i}`, at: i }));
  assert.equal(cleanList(many).length, MAX_BOOKMARKS);
  assert.equal(cleanList(many)[0].id, 'e5');
});

test('bookmarks of one session do not mix with another', async () => {
  const b = new Bookmarks(store(), { now: clock() });
  await b.toggle(A, 'x');
  await b.toggle(B, 'x');
  assert.deepEqual([b.idsOf(A), b.idsOf(B)], [['x'], ['x']]);
  await b.toggle(A, 'x');
  assert.deepEqual([b.idsOf(A), b.idsOf(B)], [[], ['x']]);
});
