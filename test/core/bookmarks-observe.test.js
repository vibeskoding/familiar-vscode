'use strict';
// The additions of the Bookmarks pane to the store: the whole list, removal by name, and the change listener (FC-BMK-07, 13, 14).
const test = require('node:test');
const assert = require('node:assert/strict');
const { Bookmarks, STORE_KEY } = require('../../src/core/bookmarks');

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const store = () => {
  const data = new Map();
  return { get: (k) => data.get(k), update: async (k, v) => { data.set(k, JSON.parse(JSON.stringify(v))); }, data };
};
const clock = () => { let n = 1000; return () => { n += 1; return n; }; };

test('all: a copy of every bookmark, oldest saved first; changing the copy changes nothing', async () => {
  const b = new Bookmarks(store(), { now: clock() });
  assert.deepEqual(b.all(), []);
  await b.toggle(B, 'y');
  await b.toggle(A, 'x');
  const copy = b.all();
  assert.deepEqual(copy.map((m) => [m.session, m.id]), [[B, 'y'], [A, 'x']]);
  copy[0].id = 'changed';
  copy.pop();
  assert.deepEqual(b.all().map((m) => m.id), ['y', 'x']);
});

test('remove: gives back what was removed (for Undo), and nothing for a bookmark that is not there', async () => {
  const s = store();
  const b = new Bookmarks(s, { now: clock() });
  await b.toggle(A, 'x');
  assert.deepEqual(await b.remove(B, 'x'), undefined, 'another session');
  assert.deepEqual(await b.remove(A, 'nope'), undefined);
  assert.deepEqual(await b.remove('bad', 'x'), undefined);
  assert.deepEqual(await b.remove(A, 'x'), { session: A, id: 'x', at: 1001 });
  assert.deepEqual(s.data.get(STORE_KEY), []);
  assert.deepEqual(await b.remove(A, 'x'), undefined, 'twice');
});

test('onDidChange: called after every save, removal and undo, with the data already stored; stop() ends it; a failing listener changes nothing', async () => {
  const s = store();
  const b = new Bookmarks(s, { now: clock() });
  const seen = [];
  const stop = b.onDidChange(() => seen.push(s.data.get(STORE_KEY).length));
  b.onDidChange(() => { throw new Error('a listener that fails'); });
  await b.toggle(A, 'x');
  const removed = await b.remove(A, 'x');
  await b.restore(removed);
  assert.deepEqual(seen, [1, 0, 1]);
  assert.equal(await b.restore(removed), false, 'already there: no change, no call');
  assert.deepEqual(seen, [1, 0, 1]);
  stop();
  await b.toggle(B, 'y');
  assert.deepEqual(seen, [1, 0, 1]);
  assert.equal(b.has(B, 'y'), true);
});

test('a refused toggle and a removal that finds nothing raise no change', async () => {
  const b = new Bookmarks(store());
  let calls = 0;
  b.onDidChange(() => { calls += 1; });
  await b.toggle('bad', 'x');
  await b.remove(A, 'x');
  assert.equal(calls, 0);
});
