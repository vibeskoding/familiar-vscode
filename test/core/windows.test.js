'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const windows = require('../../src/core/windows');
const noticeOwner = require('../../src/core/notice-owner');
const h = require('./helpers');

const { plainLocalFolder, MAX_FOLDER_CHARS } = windows;

// A local folder as this platform names it (Windows wants a drive, `D:\work\app`), and one of exactly `length` characters.
const local = (dir) => path.resolve(dir);
const ofLength = (length) => `${path.resolve('/')}${'a'.repeat(length - path.resolve('/').length)}`;

test.after(h.cleanup);

const NOW = Date.UTC(2026, 11, 19, 3, 0, 0);
const entry = (extra = {}) => ({ pid: 4242, startKey: '8123456', at: NOW - 1000, ...extra });
const parse = (value, opts) => windows.parseWindow(typeof value === 'string' ? value : JSON.stringify(value), { now: NOW, ...opts });

test('parseWindow accepts a fresh heartbeat and nothing else', () => {
  assert.deepEqual(parse(entry()), { pid: 4242, startKey: '8123456', at: NOW - 1000 });
  assert.deepEqual(parse({ ...entry(), extra: 'dropped' }), { pid: 4242, startKey: '8123456', at: NOW - 1000 });
  assert.equal(parse(entry({ startKey: 'Sat Dec 19 09:30:00 2026' })).startKey, 'Sat Dec 19 09:30:00 2026');
  for (const bad of [entry({ pid: 1 }), entry({ pid: 0 }), entry({ pid: -5 }), entry({ pid: 1.5 }), entry({ pid: '4242' }), entry({ pid: undefined }),
    entry({ startKey: '' }), entry({ startKey: 5 }), entry({ startKey: 'k'.repeat(101) }), entry({ startKey: undefined }),
    entry({ at: 'now' }), entry({ at: null }), entry({ at: NaN }), entry({ at: undefined }), null, 'text', 5, [], [entry()]]) {
    assert.equal(parse(bad), undefined, JSON.stringify(bad));
  }
  for (const text of ['', 'not json', '{', undefined, null]) assert.equal(windows.parseWindow(text, { now: NOW }), undefined, String(text));
  assert.equal(parse(entry({ startKey: 'k'.repeat(100) })).startKey.length, 100, 'limit');
});

test('parseWindow: a heartbeat keeps a folder only when it is a plain local absolute path (the rule safeFolder applies before it opens one)', () => {
  for (const folder of [local('/work/app'), `${local('/work/app')}${path.sep}`, ofLength(1024)]) assert.equal(parse(entry({ folder })).folder, folder, folder.slice(0, 20));
  const dropped = ['//server/share', '\\\\server\\share', 'relative/x', '/work/a\u0085b', '/work/a\u2028b', '/work/a\u0007b', `/${'a'.repeat(1024)}`, '/work/../etc', 42, null];
  for (const folder of dropped) {
    const got = parse(entry({ folder }));
    assert.ok(got, `the heartbeat itself stays valid (${JSON.stringify(String(folder).slice(0, 20))})`);
    assert.equal('folder' in got, false, JSON.stringify(String(folder).slice(0, 20)));
  }
});

test('parseWindow: the session ids of a heartbeat are canonical UUIDs (ids.js), any case; one bad id drops the list', () => {
  const sid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  assert.deepEqual(parse(entry({ sessions: [sid, sid.toUpperCase()] })).sessions, [sid, sid.toUpperCase()]);
  for (const sessions of [[`${sid}\n`], [sid, 'x'], [sid.slice(1)], [5], 'sid']) assert.equal('sessions' in parse(entry({ sessions })), false, JSON.stringify(sessions));
});

test('parseWindow: time window and limits (ttl, ttl +- 1, future slack)', () => {
  assert.equal(parse(entry({ at: NOW - 15000 })), undefined, 'exactly ttl old is expired');
  assert.ok(parse(entry({ at: NOW - 14999 })));
  assert.ok(parse(entry({ at: NOW + 5000 })));
  assert.equal(parse(entry({ at: NOW + 5001 })), undefined);
  assert.ok(parse(entry({ at: NOW - 59999 }), { ttlMs: 60000 }));
  assert.equal(parse(entry({ at: NOW - 60000 }), { ttlMs: 60000 }), undefined);
  assert.doesNotThrow(() => windows.parseWindow('{"secret":"sk-ant-LEAK', { now: NOW }));
});

test('parseWindows: an array of at most 64 heartbeats; invalid items are dropped', () => {
  const many = (n) => Array.from({ length: n }, (_, i) => entry({ pid: 100 + i }));
  assert.equal(windows.parseWindows(JSON.stringify(many(64)), { now: NOW }).length, 64);
  assert.deepEqual(windows.parseWindows(JSON.stringify(many(65)), { now: NOW }), []);
  assert.deepEqual(windows.parseWindows(JSON.stringify([entry(), entry({ pid: 1 }), 'x']), { now: NOW }).map((e) => e.pid), [4242]);
  for (const text of ['', '{}', 'null', 'garbage', undefined]) assert.deepEqual(windows.parseWindows(text, { now: NOW }), [], String(text));
});

const fresh = (opts = {}) => {
  const dir = h.tempDir();
  const clock = { now: NOW };
  const file = path.join(dir, 'windows.json');
  return { dir, file, clock, registry: new windows.WindowRegistry(file, { clock: () => clock.now, ...opts }) };
};

test('WindowRegistry: beat, others, remove; one private file per window', async () => {
  const { registry, file } = fresh();
  assert.deepEqual(await registry.others(1), [], 'no folder yet');
  await registry.beat({ pid: 4242, startKey: 'A' });
  await registry.beat({ pid: 5151, startKey: 'B' });
  const all = await registry.others(1);
  assert.deepEqual(all.map((e) => [e.pid, e.startKey, e.at]).sort(), [[4242, 'A', NOW], [5151, 'B', NOW]]);
  assert.deepEqual((await registry.others(4242)).map((e) => e.pid), [5151], 'a window does not list itself');
  assert.deepEqual(fs.readdirSync(`${file}.d`).sort(), ['4242.json', '5151.json'], 'no temp files are left behind');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(`${file}.d`).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(`${file}.d`, '4242.json')).mode & 0o777, 0o600);
  }
  await registry.beat({ pid: 4242, startKey: 'A2' });
  assert.equal((await registry.others(5151))[0].startKey, 'A2', 'a beat replaces the previous heartbeat');
  await registry.remove(4242);
  assert.deepEqual((await registry.others(1)).map((e) => e.pid), [5151]);
  await registry.remove(4242);
  await registry.remove(-1);
  await registry.remove('x');
  assert.deepEqual((await registry.others(1)).map((e) => e.pid), [5151]);
});

test('WindowRegistry: expired heartbeats are ignored and removed; concurrent beats of different windows do not lose each other', async () => {
  const { registry, clock, file } = fresh();
  await registry.beat({ pid: 4242, startKey: 'A' });
  clock.now += 14999;
  assert.equal((await registry.others(1)).length, 1);
  clock.now += 2;
  assert.deepEqual(await registry.others(1), [], 'older than the ttl');
  assert.equal(fs.existsSync(path.join(`${file}.d`, '4242.json')), true, 'reading does not delete');
  await registry.beat({ pid: 5151, startKey: 'B' });
  assert.deepEqual(fs.readdirSync(`${file}.d`), ['5151.json'], 'a beat prunes the crashed window');
  await Promise.all(Array.from({ length: 20 }, (_, i) => registry.beat({ pid: 1000 + i, startKey: `K${i}` })));
  assert.equal((await registry.others(1)).length, 21, 'no lost update');
});

test('intervalMs: a window that polls slowly stays alive for 3 intervals; invalid intervals count as absent', async () => {
  assert.deepEqual(parse(entry({ intervalMs: 20000, at: NOW - 59999 })), { pid: 4242, startKey: '8123456', at: NOW - 59999, intervalMs: 20000 });
  assert.equal(parse(entry({ intervalMs: 20000, at: NOW - 60000 })), undefined, 'exactly 3 intervals old is expired');
  assert.equal(parse(entry({ intervalMs: 2000, at: NOW - 14999 })).intervalMs, 2000, 'a fast poller still gets the 15 s floor');
  assert.equal(parse(entry({ intervalMs: 2000, at: NOW - 15000 })), undefined);
  assert.equal(parse(entry({ intervalMs: 20000, at: NOW + 5001 })), undefined, 'the future slack still applies');
  for (const bad of [999, 3600001, 0, -5, NaN, Infinity, '5000', null, {}]) {
    const got = parse(entry({ intervalMs: bad, at: NOW - 20000 }));
    assert.equal(got, undefined, `${String(bad)} is ignored, so the plain 15 s lifetime applies`);
    assert.equal(parse(entry({ intervalMs: bad })).intervalMs, undefined);
  }
  assert.equal(parse(entry({ intervalMs: 1000 })).intervalMs, 1000);
  assert.equal(parse(entry({ intervalMs: 3600000 })).intervalMs, 3600000);
  const { registry, clock } = fresh();
  await registry.beat({ pid: 4242, startKey: 'A', intervalMs: 20000 });
  await registry.beat({ pid: 5151, startKey: 'B', intervalMs: 'junk' });
  clock.now += 40000;
  assert.deepEqual((await registry.others(1)).map((e) => [e.pid, e.startKey, e.intervalMs]), [[4242, 'A', 20000]], 'the slow window lives, the one without a valid interval expired');
  clock.now += 20001;
  assert.deepEqual(await registry.others(1), []);
  await registry.beat({ pid: 7000, startKey: 'C' });
  assert.deepEqual(fs.readdirSync(`${path.join(registry.dir.slice(0, -2))}.d`), ['7000.json'], 'expired files are pruned by the next beat, each by its own lifetime');
});

test('WindowRegistry: invalid beats throw; tampered files are ignored', async () => {
  const { registry, file } = fresh();
  for (const bad of [{ pid: 1, startKey: 'A' }, { pid: 0, startKey: 'A' }, { pid: 5.5, startKey: 'A' }, { pid: 4242, startKey: '' }, { pid: 4242 }, {}, undefined, null]) {
    await assert.rejects(registry.beat(bad), /Invalid window entry/, JSON.stringify(bad));
  }
  await registry.beat({ pid: 4242, startKey: 'A' });
  const dir = `${file}.d`;
  fs.writeFileSync(path.join(dir, '7777.json'), JSON.stringify(entry({ pid: 8888, at: NOW })));
  fs.writeFileSync(path.join(dir, '6666.json'), 'garbage');
  fs.writeFileSync(path.join(dir, '5555.json'), JSON.stringify({ ...entry({ pid: 5555, at: NOW }), pad: 'x'.repeat(256 * 1024) }));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
  fs.writeFileSync(path.join(dir, '..hidden.json'), JSON.stringify(entry({ at: NOW })));
  fs.mkdirSync(path.join(dir, '4444.json'));
  assert.deepEqual((await registry.others(1)).map((e) => e.pid), [4242], 'wrong pid in the file, garbage, over 256 KiB, other names and folders are skipped');
});

test('N-1: a window folder that is a link is refused and nothing in its target is removed', async (t) => {
  const { registry, file, clock } = fresh();
  const victim = h.tempDir();
  const notes = path.join(victim, 'notes.txt');
  fs.writeFileSync(notes, 'the user\'s own file');
  fs.writeFileSync(path.join(victim, '4242.json'), JSON.stringify(entry({ at: NOW - 999999, pid: 4242 })));
  fs.writeFileSync(path.join(victim, '.0123456789ab.tmp'), 'x');
  fs.utimesSync(path.join(victim, '.0123456789ab.tmp'), 1000, 1000);
  try {
    fs.symlinkSync(victim, `${file}.d`, 'junction');
  } catch {
    t.skip('cannot create links on this system');
    return;
  }
  await assert.rejects(registry.beat({ pid: 5151, startKey: 'B' }), { code: 'EUNSAFEFOLDER' });
  assert.deepEqual(await registry.others(1), []);
  await registry.prune(clock.now + 10 * 60 * 1000 * 100);
  assert.deepEqual(fs.readdirSync(victim).sort(), ['.0123456789ab.tmp', '4242.json', 'notes.txt']);
  assert.equal(fs.readFileSync(notes, 'utf8'), 'the user\'s own file');
});

test('N-1: a real window folder is pruned by Familiar\'s own names only; a folder called <pid>.json does not break it', async () => {
  const { registry, file, clock } = fresh();
  await registry.beat({ pid: 4242, startKey: 'A' });
  const dir = `${file}.d`;
  const old = (name, body = 'x') => {
    fs.writeFileSync(path.join(dir, name), body);
    const t = (clock.now - 3 * 60 * 60 * 1000) / 1000;
    fs.utimesSync(path.join(dir, name), t, t);
  };
  old('.0123456789ab.tmp');
  for (const foreign of ['notes.txt', '.tmp', '.0123456789abcd.tmp', 'x.json', '99999999999.json']) old(foreign);
  old('3333.json', JSON.stringify(entry({ pid: 3333, at: NOW - 999999 })));
  fs.mkdirSync(path.join(dir, '4444.json'));
  await registry.beat({ pid: 5151, startKey: 'B' });
  const left = fs.readdirSync(dir).sort();
  assert.ok(!left.includes('.0123456789ab.tmp'), 'our stale temp file is gone');
  assert.ok(!left.includes('3333.json'), 'an expired heartbeat is gone');
  for (const keep of ['notes.txt', '.tmp', '.0123456789abcd.tmp', 'x.json', '99999999999.json', '4444.json', '4242.json', '5151.json']) assert.ok(left.includes(keep), `${keep} stays`);
});

test('plainLocalFolder: a plain local absolute folder passes as it is, a trailing separator included', () => {
  for (const folder of [local('/work/app'), `${local('/work/app')}${path.sep}`, local('/home/u/My Project'), local('/srv/\u00e9t\u00e9/\u6587\u4ef6'), ofLength(MAX_FOLDER_CHARS)]) {
    assert.equal(plainLocalFolder(folder), path.normalize(folder), JSON.stringify(folder.slice(0, 40)));
  }
});

test('plainLocalFolder: shares, device paths, relative or unnormal paths, controls, line separators and over-long values are refused', () => {
  const refused = [
    '//server/share/x', '\\\\server\\share', '/??/C:/x', 'relative/x', './x', '', '/work/../etc', '/work//x',
    '/work/a\u0000b', '/work/a\nb', '/work/a\u007fb', '/work/a\u0085b', '/work/a\u009fb', '/work/a\u2028b', '/work/a\u2029b', '/work/a\u202eb',
    `/${'a'.repeat(MAX_FOLDER_CHARS)}`, undefined, null, 42, ['/work'], { toString: () => '/work' },
  ];
  for (const value of refused) assert.equal(plainLocalFolder(value), undefined, JSON.stringify(String(value)));
});

test('plainLocalFolder: the limit is the folder length, 1,024 passes and 1,025 does not; notice-owner shares the same limit', () => {
  assert.equal(MAX_FOLDER_CHARS, 1024);
  assert.equal(noticeOwner.MAX_FOLDER_CHARS, MAX_FOLDER_CHARS);
  assert.equal(plainLocalFolder(ofLength(1024)).length, 1024);
  assert.equal(plainLocalFolder(ofLength(1025)), undefined);
});
