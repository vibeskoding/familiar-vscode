'use strict';
// The outbox of the page (media/panel/composer-outbox.js) on a fake store and lock manager: stored before it goes, in order, settled after, handed over when the page that
// sent it is gone and not before. The real browser is in test/page/local-first.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { create, STORE_MS } = require('../../media/panel/composer-outbox');

const flush = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

/** One object store that commits on the next tick, as IndexedDB does; `stuck` never commits. */
function makeDb({ rows = new Map(), stuck = false } = {}) {
  return {
    rows,
    transaction() {
      const tx = { objectStore: () => ({
        put: (row) => { if (!stuck) rows.set(row.id, row); },
        delete: (id) => { rows.delete(id); },
        getAll: () => {
          const request = { result: [...rows.values()] };
          queueMicrotask(() => request.onsuccess());
          return request;
        },
        get: (id) => {
          const request = { result: rows.get(id) };
          queueMicrotask(() => request.onsuccess());
          return request;
        },
      }) };
      if (!stuck) setImmediate(() => tx.oncomplete());
      return tx;
    },
  };
}
const makeStore = (db, sent = []) => ({ db: Promise.resolve(db), start: Promise.resolve({ copy: null, sent }) });

/** Locks held by name until released. */
function makeLocks(held = {}) {
  return {
    asked: [],
    request(name, fn) {
      this.asked.push(name);
      return Promise.resolve(held[name]).then(fn);
    },
  };
}
const row = (id, owner, at = 1) => ({ id, text: id, at, files: [], owner, chat: 'c' });

test('without a store a message goes at once and nothing is kept', () => {
  const out = create({ store: undefined, owner: 'me', chat: 'c' });
  let went = 0;
  out.keep({ id: 'a' }, () => { went += 1; });
  out.settle('a');
  out.adopt(() => assert.fail('there is nothing to hand over'));
  assert.equal(went, 1);
  assert.equal(out.active, false);
});

test('a message is on the disk before it goes, and messages keep their order; what is settled goes', async () => {
  const db = makeDb();
  const out = create({ store: makeStore(db), locks: makeLocks(), owner: 'me', chat: 'c' });
  const went = [];
  for (const id of ['a', 'b']) out.keep({ id, text: id, at: 1, files: [] }, () => went.push([id, db.rows.has(id)]));
  assert.deepEqual(went, [], 'nothing goes before it is stored');
  await flush();
  assert.deepEqual(went, [['a', true], ['b', true]]);
  assert.deepEqual(db.rows.get('a'), { id: 'a', text: 'a', at: 1, files: [], owner: 'me', chat: 'c' });
  out.settle('a');
  out.moveTo('d');
  out.keep({ id: 'e', text: 'e', at: 2, files: [] }, () => {});
  await flush();
  assert.deepEqual([...db.rows.keys()], ['b', 'e']);
  assert.equal(db.rows.get('e').chat, 'd', 'a tab whose chat got another name files under it');
});

const failed = Promise.reject(new Error('no'));
failed.catch(() => {});
test('a message that must not be stored goes in its turn and leaves nothing', async () => {
  const db = makeDb();
  const out = create({ store: makeStore(db), locks: makeLocks(), owner: 'me', chat: 'c' });
  const went = [];
  out.keep({ id: 'a', text: 'a', at: 1, files: [] }, () => went.push('a'));
  out.follow(() => went.push('secret'));
  out.keep({ id: 'b', text: 'b', at: 2, files: [] }, () => went.push('b'));
  await flush();
  assert.deepEqual(went, ['a', 'secret', 'b']);
  assert.deepEqual([...db.rows.keys()], ['a', 'b']);
  create({ store: undefined, owner: 'me', chat: 'c' }).follow(() => went.push('no store'));
  assert.equal(went.at(-1), 'no store');
});

for (const [name, store] of [['a store that never answers', makeStore(makeDb({ stuck: true }))], ['no database', makeStore(null)], ['a database that failed', { db: failed, start: Promise.resolve({ sent: [] }) }]]) {
  test(`${name} never holds a message back`, async () => {
    const waits = [];
    const out = create({ store, locks: makeLocks(), owner: 'me', chat: 'c', delay: (fn, ms) => { waits.push(ms); setImmediate(fn); } });
    let went = 0;
    out.keep({ id: 'a', text: 'a', at: 1, files: [] }, () => { went += 1; });
    await flush();
    assert.equal(went, 1);
    assert.deepEqual(waits, [STORE_MS]);
  });
}

test('what a page that is gone left is handed over, the oldest first, and is this page\'s from then on', async () => {
  const rows = [row('b', 'gone', 2), row('a', 'gone', 1)];
  const db = makeDb({ rows: new Map(rows.map((r) => [r.id, r])) });
  const taken = [];
  create({ store: makeStore(db, rows), locks: makeLocks(), owner: 'me', chat: 'c' }).adopt((entries) => taken.push(entries.map((e) => e.id)));
  await flush();
  assert.deepEqual(taken, [['a', 'b']]);
  assert.equal(db.rows.get('a').owner, 'me');
});

test('what a page still open elsewhere is sending is left to it, and handed over when that page ends', async () => {
  const rows = [row('a', 'other'), row('b', 'other')];
  const db = makeDb({ rows: new Map(rows.map((r) => [r.id, r])) });
  let end;
  const locks = makeLocks({ 'familiar.page.other': new Promise((resolve) => { end = resolve; }) });
  const taken = [];
  create({ store: makeStore(db, rows), locks, owner: 'me', chat: 'c' }).adopt((entries) => taken.push(entries.map((e) => e.id)));
  await flush();
  assert.deepEqual(taken, []);
  db.rows.delete('a');
  end();
  await flush();
  assert.deepEqual(taken, [['b']], 'what it settled itself is not handed over');
});

test('what a new session sent goes with it when it gets its id; what a session sent stays with that session', async () => {
  const db = makeDb({ rows: new Map([['x', { ...row('x', 'other'), chat: 'draft:1' }]]) });
  const out = create({ store: makeStore(db), locks: makeLocks(), owner: 'me', chat: 'draft:1' });
  out.keep({ id: 'a', text: 'a', at: 1, files: [] }, () => {});
  out.moveTo('A');
  out.keep({ id: 'b', text: 'b', at: 2, files: [] }, () => {});
  await flush();
  assert.deepEqual([...db.rows.values()].map((r) => [r.id, r.chat]), [['x', 'draft:1'], ['a', 'A'], ['b', 'A']]);
  out.moveTo('B');
  await flush();
  assert.deepEqual([...db.rows.values()].map((r) => r.chat), ['draft:1', 'A', 'A']);
});

test('rows that take the store longer than a send may wait are still handed over', async () => {
  const rows = [row('a', 'gone')];
  const db = makeDb({ rows: new Map(rows.map((r) => [r.id, r])) });
  const { transaction } = db;
  db.transaction = () => {
    const tx = transaction();
    let end;
    Object.defineProperty(tx, 'oncomplete', { set(fn) { end = fn; }, get: () => () => setTimeout(end, 30) });
    return tx;
  };
  const taken = [];
  create({ store: makeStore(db, rows), locks: makeLocks(), owner: 'me', chat: 'c', delay: (fn) => setImmediate(fn) }).adopt((entries) => taken.push(...entries.map((e) => e.id)));
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.deepEqual(taken, ['a']);
});
