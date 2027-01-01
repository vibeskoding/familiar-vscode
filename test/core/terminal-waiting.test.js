'use strict';
// R4 (E5b B6d): the CLI's own session file says a session waits. The file is undocumented, so an unknown shape says nothing and never throws.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const tw = require('../../src/core/terminal-waiting');

test.after(h.cleanup);

const SID = 'd96c0dad-1111-4222-8333-444444444444';
/** The shape seen on CLI 2.1.348 (spikes/hook-in-extension.md E5). */
const FILE = { pid: 1850951, sessionId: SID, cwd: '/w/proj', kind: 'interactive', entrypoint: 'cli', status: 'waiting', waitingFor: 'permission prompt', name: 'Famspike-proj in proj.txt' };

function folder(files) {
  const config = h.tempDir('terminal-waiting-');
  fs.mkdirSync(path.join(config, 'sessions'));
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(config, 'sessions', name), typeof body === 'string' ? body : JSON.stringify(body));
  return config;
}
const files = (config, pids = [1850951]) => new tw.SessionFiles(config, { isAlive: (pid) => pids.includes(pid) });

test('parseSessionFile: the observed shape parses; the name decides the pid and a different pid inside is refused', () => {
  assert.deepEqual(tw.parseSessionFile(JSON.stringify(FILE), '1850951.json'), { pid: 1850951, sessionId: SID, status: 'waiting', waitingFor: 'permission prompt', kind: 'interactive', entrypoint: 'cli' });
  assert.equal(tw.parseSessionFile(JSON.stringify({ ...FILE, pid: 7 }), '1850951.json'), undefined);
  assert.equal(tw.parseSessionFile(JSON.stringify({ ...FILE, pid: undefined }), '1850951.json').pid, 1850951, 'a file without a pid takes it from the name');
});

test('parseSessionFile: unknown or hostile shapes give undefined, never an error', () => {
  const name = '1850951.json';
  for (const text of ['', 'not json', '[]', 'null', '12', '"x"', '{', JSON.stringify({ ...FILE, sessionId: 12 }), JSON.stringify({ ...FILE, sessionId: '../../etc/passwd' }), JSON.stringify({ ...FILE, sessionId: undefined })]) {
    assert.equal(tw.parseSessionFile(text, name), undefined, text);
  }
  for (const bad of ['abc.json', '1.txt', '-5.json', '12345678901.json', '../1.json', '1.json.bak']) assert.equal(tw.parseSessionFile(JSON.stringify(FILE), bad), undefined, bad);
  assert.equal(tw.parseSessionFile(JSON.stringify({ ...FILE, status: 5, waitingFor: {} }), name).status, '', 'a status that is not text counts as none');
});

test('situationOf: only a waiting permission prompt or question counts; sandbox, worker, dialog, unknown words and other states do not', () => {
  const of = (extra) => tw.situationOf({ pid: 1, status: 'waiting', waitingFor: 'permission prompt', ...extra });
  assert.equal(of({}), 'permission');
  assert.equal(of({ waitingFor: 'input needed' }), 'question');
  for (const waitingFor of ['sandbox request', 'worker request', 'dialog open', 'something new', '']) assert.equal(of({ waitingFor }), undefined, waitingFor);
  for (const status of ['working', 'idle', 'done', '']) assert.equal(of({ status }), undefined, status);
  assert.equal(tw.situationOf(undefined), undefined);
});

test('waitingOf: a live process whose file says waiting is found, by session id in any letter case', async () => {
  const config = folder({ '1850951.json': FILE });
  const s = files(config);
  assert.deepEqual(await s.waitingOf(SID), { pid: 1850951, situation: 'permission', kind: 'interactive', entrypoint: 'cli' });
  assert.equal((await s.waitingOf(SID.toUpperCase())).pid, 1850951);
});

test('waitingOf: not waiting, another session, a dead process (a stale file), a bad id and no folder all give undefined', async () => {
  const config = folder({ '1850951.json': { ...FILE, status: 'working', waitingFor: undefined }, '5.json': { ...FILE, pid: 5, sessionId: 'aaaaaaaa-1111-4222-8333-444444444444' } });
  assert.equal(await files(config, [1850951, 5]).waitingOf(SID), undefined);
  const stale = folder({ '1850951.json': FILE });
  assert.equal(await files(stale, []).waitingOf(SID), undefined, 'the process is gone');
  assert.equal(await files(stale).waitingOf(undefined), undefined);
  assert.equal(await files(stale).waitingOf(12), undefined);
  assert.equal(await new tw.SessionFiles(path.join(config, 'nope')).waitingOf(SID), undefined);
});

test('waitingOf: junk files beside the real one are ignored (not a pid name, a folder, a huge file, bad JSON)', async () => {
  const config = folder({ '1850951.json': FILE, 'notes.txt': 'x', 'bad.json': '{', '77.json': '{' });
  fs.mkdirSync(path.join(config, 'sessions', '88.json'));
  fs.writeFileSync(path.join(config, 'sessions', '99.json'), ' '.repeat(tw.MAX_FILE_BYTES + 1));
  assert.equal((await files(config, [1850951, 77, 99]).waitingOf(SID)).pid, 1850951);
});

test('waitingOf: a file that changes is read again, an unchanged one from the cache, a removed one forgotten', async () => {
  const config = folder({ '1850951.json': { ...FILE, status: 'working', waitingFor: undefined } });
  const s = files(config);
  assert.equal(await s.waitingOf(SID), undefined);
  const target = path.join(config, 'sessions', '1850951.json');
  fs.writeFileSync(target, JSON.stringify(FILE));
  fs.utimesSync(target, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
  assert.equal((await s.waitingOf(SID)).situation, 'permission');
  let reads = 0;
  const real = fs.promises.readFile;
  s.fs = { promises: { ...fs.promises, readFile: (...a) => { reads += 1; return real(...a); } } };
  await s.waitingOf(SID);
  assert.equal(reads, 0, 'unchanged: no read');
  fs.unlinkSync(target);
  assert.equal(await s.waitingOf(SID), undefined);
  assert.equal(s.cache.size, 0);
});

test('two writes close together that leave the same time and size: the second one is seen, and a settled file is not read again', async () => {
  const written = Math.floor(Date.now() / 1000) - 60;
  const config = folder({ '1850951.json': { ...FILE, status: 'idle', waitingFor: '' } });
  const target = path.join(config, 'sessions', '1850951.json');
  const write = (status) => {
    fs.writeFileSync(target, JSON.stringify({ ...FILE, status, waitingFor: '' }));
    fs.utimesSync(target, written, written);
  };
  write('idle');
  const { clock, calls, s } = counted(config, [1850951]);
  clock.now = written * 1000 + tw.RACY_MS - 1;
  assert.deepEqual((await s.filesOf(SID)).map((f) => f.status), ['idle']);
  write('busy');
  assert.deepEqual((await s.filesOf(SID)).map((f) => f.status), ['busy'], 'same time, same size, other words');
  clock.now = written * 1000 + tw.RACY_MS;
  await s.filesOf(SID);
  calls.readFile = 0;
  for (let i = 0; i < 3; i += 1) await s.filesOf(SID);
  assert.equal(calls.readFile, 0, 'old enough: from the cache');
});

test('waitingOf finds the session among many files', async () => {
  const many = {};
  for (let i = 1; i <= 12; i += 1) many[`${i}.json`] = { ...FILE, pid: i, sessionId: `00000000-1111-4222-8333-${String(i).padStart(12, '0')}` };
  const s = files(folder(many), Array.from({ length: 12 }, (_, i) => i + 1));
  assert.equal(tw.MAX_FILES, 1000);
  assert.ok((await s.waitingOf('00000000-1111-4222-8333-000000000012')).pid === 12);
});

/** A SessionFiles whose clock the test moves and whose directory listings and stats are counted. */
function counted(config, pids) {
  const clock = { now: 1_000_000 };
  const calls = { readdir: 0, stat: [], readFile: 0 };
  const fsImpl = {
    promises: {
      readdir: (...a) => { calls.readdir += 1; return fs.promises.readdir(...a); },
      stat: (f, ...a) => { calls.stat.push(path.basename(f)); return fs.promises.stat(f, ...a); },
      readFile: (...a) => { calls.readFile += 1; return fs.promises.readFile(...a); },
    },
  };
  return { clock, calls, s: new tw.SessionFiles(config, { isAlive: (pid) => pids.includes(pid), fsImpl, now: () => clock.now, scanMs: 5000 }) };
}

test('non-blocking: tabs share one listing per scan interval, and between scans a tab stats only the files of its own session', async () => {
  const many = {};
  for (let i = 1; i <= 50; i += 1) many[`${i}.json`] = { ...FILE, pid: i, sessionId: `00000000-1111-4222-8333-${String(i).padStart(12, '0')}`, status: 'working', waitingFor: '' };
  const config = folder(many);
  const { clock, calls, s } = counted(config, [7]);
  const sid7 = '00000000-1111-4222-8333-000000000007';
  await Promise.all(Array.from({ length: 6 }, () => s.waitingOf(sid7)));
  assert.equal(calls.readdir, 1, 'six tabs at once: one listing');
  assert.equal(calls.readFile, 50, 'each file read once');
  calls.stat.length = 0;
  calls.readdir = 0;
  clock.now += 1000;
  for (let i = 0; i < 4; i += 1) await s.waitingOf(sid7);
  assert.equal(calls.readdir, 0, 'no listing inside the interval');
  assert.deepEqual([...new Set(calls.stat)], ['7.json'], 'only the file of the asked session is looked at');
  assert.equal(calls.readFile, 50, 'and nothing is read again');
  clock.now += 5000;
  await s.waitingOf(sid7);
  assert.equal(calls.readdir, 1, 'after the interval the folder is listed again');
});

test('a session file that appears after a scan is found by the next scan, a file that starts waiting is seen at once', async () => {
  const config = folder({});
  const { clock, s } = counted(config, [1850951]);
  assert.equal(await s.waitingOf(SID), undefined);
  fs.writeFileSync(path.join(config, 'sessions', '1850951.json'), JSON.stringify({ ...FILE, status: 'working', waitingFor: '' }));
  clock.now += 1000;
  assert.equal(await s.waitingOf(SID), undefined, 'not listed yet: the interval has not passed');
  clock.now += 5000;
  assert.equal(await s.waitingOf(SID), undefined, 'known now, working');
  const target = path.join(config, 'sessions', '1850951.json');
  fs.writeFileSync(target, JSON.stringify(FILE));
  fs.utimesSync(target, new Date(Date.now() + 9000), new Date(Date.now() + 9000));
  clock.now += 1000;
  assert.equal((await s.waitingOf(SID)).situation, 'permission', 'a known file that changed is seen at once, between scans');
});

test('a file that changes to another session moves in the index; a removed file leaves no trace', async () => {
  const other = 'bbbbbbbb-1111-4222-8333-444444444444';
  const config = folder({ '1850951.json': FILE });
  const { s } = counted(config, [1850951]);
  assert.equal((await s.waitingOf(SID)).pid, 1850951);
  const target = path.join(config, 'sessions', '1850951.json');
  fs.writeFileSync(target, JSON.stringify({ ...FILE, sessionId: other }));
  fs.utimesSync(target, new Date(Date.now() + 3000), new Date(Date.now() + 3000));
  assert.equal(await s.waitingOf(SID), undefined);
  assert.equal((await s.waitingOf(other)).pid, 1850951);
  fs.unlinkSync(target);
  assert.equal(await s.waitingOf(other), undefined);
  assert.deepEqual([s.cache.size, s.index.size], [0, 0]);
});

test('a wait counts only once it is steady: a request that another hook answers at once needs nobody', async () => {
  const at = 1000000;
  const run = async (statuses, { since = at } = {}) => {
    const config = folder({ '1850951.json': { ...FILE, statusUpdatedAt: since } });
    const target = path.join(config, 'sessions', '1850951.json');
    let now = at + 100;
    let slept = 0;
    const s = new tw.SessionFiles(config, {
      isAlive: () => true, now: () => now,
      sleep: async (ms) => {
        now += ms;
        slept += ms;
        const next = statuses.shift();
        if (next) fs.writeFileSync(target, JSON.stringify({ ...FILE, waitingFor: undefined, statusUpdatedAt: now, ...next }));
      },
    });
    return { needs: await s.needsUser(SID), slept };
  };
  assert.deepEqual(await run([{ status: 'busy' }]), { needs: false, slept: tw.STEADY_MS - 100 });
  assert.deepEqual(await run([]), { needs: true, slept: tw.STEADY_MS - 100 }, 'still the same wait');
  assert.deepEqual(await run([], { since: at + 100 - tw.STEADY_MS }), { needs: true, slept: 0 }, 'an old wait is told at once');
  assert.deepEqual(await run([], { since: null }), { needs: true, slept: 0 }, 'a file with no time counts at once');
  const again = { status: 'waiting', waitingFor: 'permission prompt' };
  assert.equal((await run([again, { ...again, name: 'xx' }, { ...again, name: 'xxx' }])).needs, true, 'a new wait each time: in doubt it waits');
});

test('filesOf reads what the file says now, without waiting', async () => {
  const s = new tw.SessionFiles(folder({ '1850951.json': { ...FILE, statusUpdatedAt: Date.now() } }), { isAlive: () => true, sleep: () => assert.fail('no pause') });
  assert.deepEqual((await s.filesOf(SID)).map((f) => f.pid), [1850951]);
  const plain = new tw.SessionFiles(folder({ '1850951.json': { ...FILE, statusUpdatedAt: Date.now() } }), { isAlive: () => true });
  assert.equal(await plain.needsUser(SID), true, 'with no clock of a caller a wait counts at once');
});
