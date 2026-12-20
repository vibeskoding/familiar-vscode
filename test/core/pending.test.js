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
  const file = path.join(dir, 'sub', 'pending.json');
  return { dir, file, requests: path.join(dir, 'sub', 'pending'), clock, store: new pending.PendingStore(file, { clock: () => clock.now }) };
};

test('PendingStore: add sets `at`, read returns valid entries oldest first, one private file per request', async () => {
  const { requests, store, dir } = fresh();
  assert.deepEqual(await store.read(), [], 'no folder yet');
  await store.add({ action: 'new', folder: FOLDER, name: 'n' });
  await store.add({ action: 'open', folder: FOLDER, sessionId: SID, at: NOW - 5 });
  const got = await store.read();
  assert.deepEqual(got.map((e) => [e.action, e.at]), [['open', NOW - 5], ['new', NOW]], 'ordered by their time');
  const names = fs.readdirSync(requests);
  assert.equal(names.length, 2);
  assert.ok(names.every((n) => /^\d{13}-[0-9a-f]{12}\.json$/.test(n)), names.join());
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(requests, names[0])).mode & 0o777, 0o600);
    assert.equal(fs.statSync(requests).mode & 0o777, 0o700);
  }
  assert.ok(requests.startsWith(dir));
  for (const bad of [{ action: 'open', folder: FOLDER }, { action: 'x', folder: FOLDER }, { action: 'new', folder: 'rel' }, null, undefined, { action: 'new', folder: FOLDER, at: NOW + 99999 }]) {
    await assert.rejects(store.add(bad), /Invalid pending request/, JSON.stringify(bad));
  }
  assert.equal((await store.read()).length, 2, 'rejected entries were not written');
  assert.deepEqual(fs.readdirSync(requests).sort(), names.sort(), 'and left no temp file');
});

test('PendingStore: expired, invalid and foreign files are ignored; add cleans them up', async () => {
  const { requests, store, clock } = fresh();
  await store.add({ action: 'new', folder: FOLDER, name: 'old' });
  clock.now += 200000;
  assert.deepEqual(await store.read(), [], 'expired');
  await store.add({ action: 'new', folder: FOLDER, name: 'fresh' });
  assert.deepEqual(fs.readdirSync(requests).length, 1, 'the expired file was deleted by add');
  const put = (name, body) => {
    fs.writeFileSync(path.join(requests, name), body);
    fs.utimesSync(path.join(requests, name), clock.now / 1000, clock.now / 1000);
  };
  const valid = JSON.stringify([entry({ at: clock.now })]);
  put('0000000000001-aaaaaaaaaaaa.json', 'garbage');
  put('0000000000002-bbbbbbbbbbbb.json', JSON.stringify([entry({ at: clock.now }), entry({ at: clock.now })]));
  put('0000000000003-cccccccccccc.json', `${valid}${' '.repeat(pending.MAX_REQUEST_BYTES)}`);
  put('not-a-request.json', valid);
  put('0000000000004-dddddddddddd.json.claim-1', valid);
  put('pending.json', valid);
  fs.mkdirSync(path.join(requests, '0000000000005-eeeeeeeeeeee.json'));
  assert.deepEqual((await store.read()).map((e) => e.name), ['fresh'], 'only the valid single-entry request counts');
  put('0000000000006-ffffffffffff.json', valid);
  assert.equal((await store.read()).length, 2);
  const exact = valid + ' '.repeat(pending.MAX_REQUEST_BYTES - valid.length);
  put('0000000000007-111111111111.json', exact);
  assert.equal(fs.statSync(path.join(requests, '0000000000007-111111111111.json')).size, pending.MAX_REQUEST_BYTES);
  assert.equal((await store.read()).length, 3, 'exactly 16 KiB is still read');
  await store.add({ action: 'new', folder: FOLDER, name: 'trigger' });
  const left = fs.readdirSync(requests);
  assert.ok(!left.includes('0000000000001-aaaaaaaaaaaa.json') && !left.includes('0000000000002-bbbbbbbbbbbb.json') && !left.includes('0000000000003-cccccccccccc.json'), 'invalid request files were pruned');
  assert.ok(left.includes('not-a-request.json') && left.includes('pending.json'), 'fresh foreign files are left alone');
  const stale = path.join(requests, '0000000000008-222222222222.json.claim-33333333');
  const foreign = path.join(requests, 'crashed.claim');
  put('0000000000008-222222222222.json.claim-33333333', valid);
  put('crashed.claim', valid);
  fs.utimesSync(foreign, (clock.now - 11 * 60 * 1000) / 1000, (clock.now - 11 * 60 * 1000) / 1000);
  fs.utimesSync(stale, (clock.now - 11 * 60 * 1000) / 1000, (clock.now - 11 * 60 * 1000) / 1000);
  await store.add({ action: 'new', folder: FOLDER, name: 'again' });
  assert.equal(fs.existsSync(stale), false, 'a claim leftover of Familiar older than 10 minutes is removed');
  assert.equal(fs.existsSync(foreign), true, 'a file of another shape is never removed, however old');
});

test('PendingStore.take: only requests of this window leave, the rest stay; folders compare as paths', async () => {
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
  assert.deepEqual(mine.map((e) => e.name || e.action).sort(), ['focus', 'one']);
  assert.deepEqual((await store.read()).map((e) => e.name).sort(), ['child of a', 'two']);
  assert.deepEqual(await store.take([a]), [], 'taken requests do not come back');
  assert.deepEqual((await store.take([b, path.join(a, 'child')])).map((e) => e.name).sort(), ['child of a', 'two']);
  assert.deepEqual(await store.read(), []);
  assert.deepEqual(await store.take(undefined), []);
});

test('m1: two windows adding at once lose nothing, and two windows taking at once act on each request exactly once', async () => {
  const { store, file, clock } = fresh();
  const windowA = new pending.PendingStore(file, { clock: () => clock.now });
  const windowB = new pending.PendingStore(file, { clock: () => clock.now });
  await Promise.all(Array.from({ length: 30 }, (_, i) => (i % 2 ? windowA : windowB).add({ action: 'new', folder: FOLDER, name: `n${i}` })));
  const names = (await store.read()).map((e) => e.name).sort();
  assert.deepEqual(names, Array.from({ length: 30 }, (_, i) => `n${i}`).sort(), 'no lost update');
  const [x, y] = await Promise.all([windowA.take([FOLDER]), windowB.take([FOLDER])]);
  const all = [...x, ...y].map((e) => e.name).sort();
  assert.deepEqual(all, names, 'every request was taken, none twice');
  assert.ok(x.length + y.length === 30);
  assert.deepEqual(await store.read(), []);
});

/** Both windows see this listing, as when each read the folder before either claimed anything. */
const staleListing = (store, listing) => { store.requests = async () => listing; };

/**
 * Windows semantics of fs.rename for a claim: MoveFileExW opens the source and renames the handle in two steps, so a second
 * window that opened the file before the first rename finished also succeeds, with a name of its own. Here the rename of a
 * file that is already gone reports success too.
 */
function windowsRename() {
  const real = fs.promises.rename;
  const calls = [];
  fs.promises.rename = async (from, to) => {
    calls.push(from);
    await real(from, to).catch((err) => { if (err.code !== 'ENOENT') throw err; });
  };
  return { calls, restore() { fs.promises.rename = real; } };
}

test('m1b: a window with an old listing, or two windows claiming at once, never act on a request twice, also where a rename can succeed twice', async () => {
  const { store, file, clock } = fresh();
  const windowA = new pending.PendingStore(file, { clock: () => clock.now });
  const windowB = new pending.PendingStore(file, { clock: () => clock.now });
  for (let i = 0; i < 12; i += 1) await store.add({ action: 'new', folder: FOLDER, name: `n${i}` });
  const listing = await store.requests();
  assert.equal(listing.length, 12);
  const rename = windowsRename();
  try {
    staleListing(windowA, listing);
    staleListing(windowB, listing);
    const [x, y] = await Promise.all([windowA.take([FOLDER]), windowB.take([FOLDER])]);
    assert.deepEqual([...x, ...y].map((e) => e.name).sort(), listing.map((r) => r.entry.name).sort(), 'each request exactly once');
    assert.deepEqual(await windowB.take([FOLDER]), [], 'a window that comes late with the same listing finds nothing to take');
    assert.deepEqual(rename.calls, [], 'a claim never rests on a rename');
  } finally {
    rename.restore();
  }
  assert.deepEqual(fs.readdirSync(path.join(path.dirname(file), 'pending')), [], 'no request and no marker is left');
});

test('PendingStore.take: a request another window is claiming is skipped and stays; a marker without its request is released', async () => {
  const { requests, store, clock } = fresh();
  await store.add({ action: 'new', folder: FOLDER, name: 'busy' });
  clock.now += 1;
  await store.add({ action: 'new', folder: FOLDER, name: 'free' });
  const [busy, free] = fs.readdirSync(requests).filter((n) => n.endsWith('.json')).sort();
  fs.writeFileSync(path.join(requests, `${busy}.claim`), '');
  assert.deepEqual((await store.take([FOLDER])).map((e) => e.name), ['free']);
  assert.ok(fs.existsSync(path.join(requests, busy)), 'the request of the other window stays');
  assert.ok(fs.existsSync(path.join(requests, `${busy}.claim`)), 'and so does its marker');
  assert.equal(fs.existsSync(path.join(requests, free)) || fs.existsSync(path.join(requests, `${free}.claim`)), false);
  assert.equal(await store.claim('0000000000009-aaaaaaaaaaaa.json'), false, 'no request, no claim');
  assert.equal(fs.existsSync(path.join(requests, '0000000000009-aaaaaaaaaaaa.json.claim')), false, 'the marker made for it is released');
  fs.utimesSync(path.join(requests, `${busy}.claim`), (clock.now - 11 * 60 * 1000) / 1000, (clock.now - 11 * 60 * 1000) / 1000);
  await store.add({ action: 'new', folder: FOLDER, name: 'later' });
  assert.equal(fs.existsSync(path.join(requests, `${busy}.claim`)), false, 'a marker left by a crash is pruned after 10 minutes');
});

test('N-13: one request that cannot be removed does not abort the rest; it stays, unclaimed, and is taken at the next call', async () => {
  const { requests, store, clock } = fresh();
  for (const name of ['first', 'stuck', 'last']) {
    clock.now += 1;
    await store.add({ action: 'new', folder: FOLDER, name });
  }
  const stuck = fs.readdirSync(requests).filter((n) => n.endsWith('.json')).sort()[1];
  const real = fs.promises.rm;
  let failures = 0;
  fs.promises.rm = async (file, ...rest) => {
    if (path.basename(String(file)) === stuck && failures === 0) {
      failures += 1;
      throw Object.assign(new Error('resource busy'), { code: 'EBUSY' });
    }
    return real.call(fs.promises, file, ...rest);
  };
  const errors = [];
  try {
    const got = await store.take([FOLDER], { onError: (err) => errors.push(err.code) });
    assert.deepEqual(got.map((e) => e.name), ['first', 'last'], 'the other requests are returned; the stuck one is not acted on while it is still there');
    assert.deepEqual(errors, ['EBUSY'], 'the failure is reported once');
    assert.ok(fs.existsSync(path.join(requests, stuck)), 'the request stays for a retry');
    assert.equal(fs.existsSync(path.join(requests, `${stuck}.claim`)), false, 'its marker is released, so the retry can claim it');
    assert.deepEqual((await store.take([FOLDER])).map((e) => e.name), ['stuck'], 'the next call takes it, once');
    assert.deepEqual(await store.take([FOLDER]), []);
  } finally {
    fs.promises.rm = real;
  }
  assert.deepEqual(fs.readdirSync(requests), [], 'nothing is left');
});

test('N-13: a marker that cannot be released after the request is gone does not lose the taken request', async () => {
  const { requests, store } = fresh();
  await store.add({ action: 'new', folder: FOLDER, name: 'one' });
  const real = fs.promises.rm;
  fs.promises.rm = async (file, ...rest) => {
    if (String(file).endsWith('.claim')) throw Object.assign(new Error('resource busy'), { code: 'EBUSY' });
    return real.call(fs.promises, file, ...rest);
  };
  try {
    assert.deepEqual((await store.take([FOLDER])).map((e) => e.name), ['one']);
  } finally {
    fs.promises.rm = real;
  }
  assert.deepEqual(await store.take([FOLDER]), [], 'the request is gone, so it never runs twice');
});

test('PendingStore: at most 32 requests are kept (the newest), whatever their size', async () => {
  const { requests, store, clock } = fresh();
  for (let i = 0; i < 40; i += 1) {
    clock.now += 1;
    await store.add({ action: 'new', folder: FOLDER, name: `n${i}` });
  }
  const names = (await store.read()).map((e) => e.name);
  assert.equal(names.length, 32);
  assert.equal(names[0], 'n8');
  assert.equal(names[31], 'n39');
  assert.equal(fs.readdirSync(requests).length, 32, 'the surplus files were deleted');
  const longFolder = path.join(h.REPO, 'work', 'f'.repeat(3000));
  clock.now += 1;
  await store.add({ action: 'new', folder: longFolder, name: 'big' });
  const big = fs.readdirSync(requests).map((n) => fs.statSync(path.join(requests, n)).size);
  assert.ok(Math.max(...big) <= pending.MAX_REQUEST_BYTES, 'one request always fits the 16 KiB limit');
  assert.equal((await store.read()).at(-1).name, 'big');
});

/** A link to `target` at `link`, or false when this system does not allow links (the caller skips). */
function link(target, link) {
  try {
    fs.symlinkSync(target, link, 'junction');
    return true;
  } catch {
    return false;
  }
}

test('N-1: a pending folder that is a link is refused and nothing in its target is ever removed', async (t) => {
  const { dir, requests, store, clock } = fresh();
  const victim = h.tempDir();
  const notes = path.join(victim, 'notes.txt');
  fs.writeFileSync(notes, 'the user\'s own file');
  fs.utimesSync(notes, 1000, 1000);
  fs.writeFileSync(path.join(victim, `0000000000001-aaaaaaaaaaaa.json`), 'looks like a request but belongs to the user');
  fs.mkdirSync(path.dirname(requests), { recursive: true });
  if (!link(victim, requests)) { t.skip('cannot create links on this system'); return; }
  await assert.rejects(store.add({ action: 'new', folder: FOLDER }), { code: 'EUNSAFEFOLDER' });
  assert.deepEqual(await store.read(), []);
  assert.deepEqual(await store.take([FOLDER]), []);
  await store.prune(clock.now + 10 * 60 * 1000 * 100);
  assert.equal(fs.readFileSync(notes, 'utf8'), 'the user\'s own file');
  assert.deepEqual(fs.readdirSync(victim).sort(), ['0000000000001-aaaaaaaaaaaa.json', 'notes.txt'], 'nothing was written or removed through the link');
  assert.ok(dir);
});

test('N-1: a real pending folder is pruned by Familiar\'s own file names only', async () => {
  const { requests, store, clock } = fresh();
  await store.add({ action: 'new', folder: FOLDER, name: 'seed' });
  const old = (name) => {
    const file = path.join(requests, name);
    fs.writeFileSync(file, 'x');
    const t = (clock.now - 3 * 60 * 60 * 1000) / 1000;
    fs.utimesSync(file, t, t);
  };
  const ours = ['.tmp-0123456789ab', '0000000000009-444444444444.json.claim-55555555'];
  const foreign = ['notes.txt', '.tmp-notmine', '.tmp-0123456789abcd', 'report.json.claim-1', '0000000000009-444444444444.json.bak', '.hidden'];
  [...ours, ...foreign].forEach(old);
  await store.add({ action: 'new', folder: FOLDER, name: 'trigger' });
  const left = fs.readdirSync(requests);
  for (const name of ours) assert.equal(left.includes(name), false, `${name} is Familiar's leftover`);
  for (const name of foreign) assert.equal(left.includes(name), true, `${name} is not Familiar's and stays`);
});
