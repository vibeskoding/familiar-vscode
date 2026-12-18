'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const pending = require('../../src/core/pending');
const h = require('./helpers');

test.after(h.cleanup);

const NOW = Date.UTC(2026, 12 - 1, 19, 3, 0, 0);
const SID = '0b3f1c52-8d4e-4a67-9c21-5e7a1d9f3b48';
const FOLDER = path.join(h.REPO, 'work', 'repo');
const entry = (extra = {}) => ({ action: 'open', folder: FOLDER, sessionId: SID, at: NOW - 1000, ...extra });
const parse = (value, opts) => pending.parsePending(typeof value === 'string' ? value : JSON.stringify(value), { now: NOW, ...opts });

test('parsePending accepts well-formed entries and keeps only known fields', () => {
  const ok = [entry(), entry({ action: 'new', sessionId: undefined, name: 'Report 日本語 😀' }), entry({ action: 'focus', sessionId: undefined }), entry({ action: 'focus' })];
  const got = parse(ok);
  assert.equal(got.length, 4);
  assert.deepEqual(got[0], { action: 'open', folder: FOLDER, sessionId: SID, at: NOW - 1000 });
  assert.equal(got[1].name, 'Report 日本語 😀');
  assert.equal('sessionId' in got[1], false);
  const withExtras = parse([{ ...entry(), evil: 'x', __proto__: { polluted: true } }]);
  assert.deepEqual(Object.keys(withExtras[0]).sort(), ['action', 'at', 'folder', 'sessionId']);
  assert.equal({}.polluted, undefined);
  assert.equal(parse('[{"__proto__":{"polluted":true},"action":"new","folder":' + JSON.stringify(FOLDER) + ',"at":' + (NOW - 1) + '}]').length, 1);
  assert.equal({}.polluted, undefined);
});

test('parsePending rejects entries one by one: action, folder, ids, name, time', () => {
  const bad = [
    entry({ action: 'delete' }), entry({ action: undefined }), entry({ action: 'OPEN' }), entry({ action: ['open'] }),
    entry({ folder: 'relative/dir' }), entry({ folder: '' }), entry({ folder: undefined }), entry({ folder: `${FOLDER}\0x` }), entry({ folder: 7 }),
    entry({ sessionId: undefined }), entry({ sessionId: '../x' }), entry({ sessionId: SID.slice(1) }), entry({ action: 'new', sessionId: 'not-a-uuid' }),
    entry({ name: 'x'.repeat(201) }), entry({ name: 'a\nb' }), entry({ name: 'a\u001bb' }), entry({ name: 5 }), entry({ name: null }),
    entry({ at: 'now' }), entry({ at: null }), entry({ at: undefined }), entry({ at: NaN }), entry({ at: Infinity }), entry({ at: `${NOW}` }),
    null, 'text', 5, [], [entry()],
  ];
  for (const b of bad) assert.deepEqual(parse([b]), [], JSON.stringify(b));
  assert.equal(parse([entry(), bad[0], entry({ action: 'new', sessionId: undefined })]).length, 2, 'valid neighbours survive');
});

test('parsePending: time window and size boundaries (limit, limit +- 1)', () => {
  const ttl = 120000;
  assert.equal(parse([entry({ at: NOW - ttl })]).length, 0, 'exactly ttl old is expired');
  assert.equal(parse([entry({ at: NOW - ttl + 1 })]).length, 1);
  assert.equal(parse([entry({ at: NOW + 5000 })]).length, 1);
  assert.equal(parse([entry({ at: NOW + 5001 })]).length, 0, 'in the future');
  assert.equal(parse([entry({ at: NOW - 1 })], { ttlMs: 1 }).length, 0);
  assert.equal(parse([entry({ name: 'x'.repeat(200) })]).length, 1);
  const many = (n) => Array.from({ length: n }, () => entry());
  assert.equal(parse(many(32)).length, 32);
  assert.deepEqual(parse(many(33)), [], 'a flood is dropped whole');
  assert.equal(pending.parsePending(JSON.stringify([entry({ at: Date.now() })])).length, 1, 'now defaults to the clock');
});

test('parsePending: anything that is not a JSON array is empty, and errors never carry the input', () => {
  for (const text of ['', ' ', 'not json', '{"a":1}', '"str"', 'null', '123', '[', '[{"x":', undefined, null, 42]) assert.deepEqual(pending.parsePending(text, { now: NOW }), [], String(text));
  assert.doesNotThrow(() => pending.parsePending('{"secret":"sk-ant-LEAK', { now: NOW }));
});

const fresh = () => {
  const dir = h.tempDir();
  const clock = { now: NOW };
  return { dir, file: path.join(dir, 'sub', 'pending.json'), clock, store: new pending.PendingStore(path.join(dir, 'sub', 'pending.json'), { clock: () => clock.now }) };
};

test('PendingStore: add sets `at`, read returns valid entries, writes are atomic and private', async () => {
  const { file, store, dir } = fresh();
  assert.deepEqual(await store.read(), [], 'no file yet');
  await store.add({ action: 'new', folder: FOLDER, name: 'n' });
  await store.add({ action: 'open', folder: FOLDER, sessionId: SID, at: NOW - 5 });
  const got = await store.read();
  assert.deepEqual(got.map((e) => [e.action, e.at]), [['new', NOW], ['open', NOW - 5]]);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['pending.json'], 'no temp files are left behind');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(file.startsWith(dir));
  for (const bad of [{ action: 'open', folder: FOLDER }, { action: 'x', folder: FOLDER }, { action: 'new', folder: 'rel' }, null, undefined, { action: 'new', folder: FOLDER, at: NOW + 99999 }]) {
    await assert.rejects(store.add(bad), /Invalid pending request/, JSON.stringify(bad));
  }
  assert.equal((await store.read()).length, 2, 'rejected entries were not written');
});

test('PendingStore: expired and tampered entries are dropped on read; a file over 64 KiB counts as empty', async () => {
  const { file, store, clock } = fresh();
  await store.add({ action: 'new', folder: FOLDER });
  clock.now += 200000;
  assert.deepEqual(await store.read(), [], 'expired');
  await store.add({ action: 'new', folder: FOLDER });
  assert.equal((await store.read()).length, 1);
  fs.writeFileSync(file, `[${JSON.stringify(entry({ at: clock.now }))}]${' '.repeat(pending.MAX_FILE_BYTES)}`);
  assert.deepEqual(await store.read(), [], 'over 64 KiB');
  fs.writeFileSync(file, `[${JSON.stringify(entry({ at: clock.now }))}]${' '.repeat(pending.MAX_FILE_BYTES - 2 - JSON.stringify(entry({ at: clock.now })).length)}`);
  assert.equal(fs.statSync(file).size, pending.MAX_FILE_BYTES);
  assert.equal((await store.read()).length, 1, 'exactly 64 KiB is still read');
  fs.writeFileSync(file, 'garbage');
  assert.deepEqual(await store.read(), []);
  await store.add({ action: 'new', folder: FOLDER });
  assert.equal((await store.read()).length, 1, 'a damaged file is replaced');
  fs.rmSync(file);
  fs.mkdirSync(file);
  assert.deepEqual(await store.read(), [], 'a directory in its place is not a file');
});

test('PendingStore.take: only entries of this window leave, the rest stay; folders compare as paths', async () => {
  const { store } = fresh();
  const a = path.join(h.REPO, 'work', 'a');
  const b = path.join(h.REPO, 'work', 'b');
  await store.add({ action: 'new', folder: a, name: 'one' });
  await store.add({ action: 'new', folder: b, name: 'two' });
  await store.add({ action: 'new', folder: path.join(a, 'child'), name: 'child of a' });
  await store.add({ action: 'focus', folder: a });
  assert.deepEqual(await store.take([]), []);
  assert.deepEqual(await store.take(['relative', undefined, 5]), []);
  assert.equal((await store.read()).length, 4);
  const mine = await store.take([`${a}${path.sep}`]);
  assert.deepEqual(mine.map((e) => e.name || e.action), ['one', 'focus']);
  assert.deepEqual((await store.read()).map((e) => e.name), ['two', 'child of a']);
  assert.deepEqual(await store.take([a]), [], 'taken entries do not come back');
  assert.deepEqual((await store.take([b, path.join(a, 'child')])).map((e) => e.name), ['two', 'child of a']);
  assert.deepEqual(await store.read(), []);
  assert.deepEqual(await store.take(undefined), []);
});

test('PendingStore: at most 32 entries (oldest dropped) and always under 64 KiB', async () => {
  const { file, store } = fresh();
  for (let i = 0; i < 40; i += 1) await store.add({ action: 'new', folder: FOLDER, name: `n${i}` });
  const names = (await store.read()).map((e) => e.name);
  assert.equal(names.length, 32);
  assert.equal(names[0], 'n8');
  assert.equal(names[31], 'n39');
  const longFolder = path.join(h.REPO, 'work', 'f'.repeat(3000));
  for (let i = 0; i < 32; i += 1) await store.add({ action: 'new', folder: longFolder, name: `big${i}` });
  assert.ok(fs.statSync(file).size <= pending.MAX_FILE_BYTES, 'the file stays readable');
  const after = await store.read();
  assert.ok(after.length >= 1 && after.length < 32);
  assert.equal(after[after.length - 1].name, 'big31', 'the newest survives');
});
