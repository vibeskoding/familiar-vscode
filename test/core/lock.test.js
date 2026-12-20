'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const { acquire, defaultDir, STALE_MS, LOCK_FOLDER } = require('../../src/core/lock');
const h = require('./helpers');

test.after(h.cleanup);

const SID = '0b3f1c52-8d4e-4a67-9c21-5e7a1d9f3b48';
const OTHER = '7c2d9e10-1a2b-4c3d-8e4f-5a6b7c8d9e0f';
const T0 = 1700000000000;
const LOCK_MODULE = path.join(h.REPO, 'src', 'core', 'lock.js');
const PROCESSES = 4;
// A child that does not answer within this is killed (a spawn always has a timeout); far above a slow runner's start-up.
const CHILD_TIMEOUT_MS = 30000;

const lockDir = () => path.join(h.tempDir(), 'locks');
const lockFile = (dir, id = SID) => path.join(dir, id);
/** Age the lock file to `T0`, so a `now` of T0 + n reads it as n ms old. */
const setAge = (file) => fs.utimesSync(file, T0 / 1000, T0 / 1000);

test('the default folder is familiar-locks in the OS temp folder, and the stale age is 60 s', () => {
  assert.match(path.basename(defaultDir()), /^familiar-locks-[A-Za-z0-9_-]+$/, 'one folder per user');
  assert.ok(path.isAbsolute(defaultDir()));
  assert.equal(LOCK_FOLDER, 'familiar-locks');
  assert.equal(STALE_MS, 60000);
});

test('acquire creates the lock file with the pid, the time and a token; release removes it', async () => {
  const dir = lockDir();
  const release = await acquire(SID, { dir, pid: 4242, now: () => T0 });
  assert.equal(typeof release, 'function');
  const held = JSON.parse(fs.readFileSync(lockFile(dir), 'utf8'));
  assert.deepEqual([held.pid, held.at, typeof held.token], [4242, T0, 'string']);
  await release();
  assert.equal(fs.existsSync(lockFile(dir)), false);
  await release();
  assert.equal(fs.existsSync(lockFile(dir)), false, 'release twice is harmless');
});

test('a second acquire of the same session is skipped while the first holds it; another session and a later acquire are not', async () => {
  const dir = lockDir();
  const first = await acquire(SID, { dir });
  assert.equal(await acquire(SID, { dir }), undefined);
  assert.equal(await acquire(SID.toUpperCase(), { dir }), undefined, 'the session id is not case sensitive');
  const other = await acquire(OTHER, { dir });
  assert.equal(typeof other, 'function');
  await first();
  const again = await acquire(SID, { dir });
  assert.equal(typeof again, 'function', 'free again once released');
  await again();
  await other();
});

test('twenty acquires at once of one session: exactly one wins', async () => {
  const dir = lockDir();
  const results = await Promise.all(Array.from({ length: 20 }, () => acquire(SID, { dir })));
  assert.equal(results.filter(Boolean).length, 1);
  await results.find(Boolean)();
});

test('a lock exactly as old as the stale age is still held; one millisecond older is replaced', async () => {
  const dir = lockDir();
  await acquire(SID, { dir });
  setAge(lockFile(dir));
  assert.equal(await acquire(SID, { dir, staleMs: 1000, now: () => T0 + 1000 }), undefined, 'age = stale age: held');
  assert.equal(await acquire(SID, { dir, staleMs: 1000, now: () => T0 + 999 }), undefined, 'younger: held');
  const replaced = await acquire(SID, { dir, staleMs: 1000, now: () => T0 + 1001 });
  assert.equal(typeof replaced, 'function', 'older: replaced');
  await replaced();
});

test('the default stale age is 60 s', async () => {
  const dir = lockDir();
  await acquire(SID, { dir });
  setAge(lockFile(dir));
  assert.equal(await acquire(SID, { dir, now: () => T0 + STALE_MS }), undefined);
  assert.equal(typeof await acquire(SID, { dir, now: () => T0 + STALE_MS + 1 }), 'function');
});

test('the old holder cannot release a lock that was taken over; the new holder can', async () => {
  const dir = lockDir();
  const old = await acquire(SID, { dir });
  setAge(lockFile(dir));
  const taken = await acquire(SID, { dir, staleMs: 1000, now: () => T0 + 5000 });
  assert.equal(typeof taken, 'function');
  await old();
  assert.equal(fs.existsSync(lockFile(dir)), true, 'the new holder keeps its lock');
  await taken();
  assert.equal(fs.existsSync(lockFile(dir)), false);
});

test('a lock file that is empty or not JSON counts as held while young and stale when old', async () => {
  const dir = lockDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(lockFile(dir), '');
  assert.equal(await acquire(SID, { dir }), undefined, 'just created, text not written yet: held');
  setAge(lockFile(dir));
  const release = await acquire(SID, { dir, now: () => T0 + STALE_MS + 1 });
  assert.equal(typeof release, 'function');
  await release();
});

test('release never throws and never removes a file that is not its own', async () => {
  const dir = lockDir();
  const release = await acquire(SID, { dir });
  fs.writeFileSync(lockFile(dir), 'not json');
  await release();
  assert.equal(fs.readFileSync(lockFile(dir), 'utf8'), 'not json');
  fs.rmSync(lockFile(dir));
  await release();
});

test('an invalid session id is rejected; nothing is created', async () => {
  const dir = lockDir();
  for (const bad of ['', '../x', 'abc', undefined, 5, `${SID}/..`]) await assert.rejects(() => acquire(bad, { dir }), /valid session id/, String(bad));
  assert.equal(fs.existsSync(dir), false);
});

test('a folder that cannot be used lets the call go ahead without a lock', async () => {
  const blocker = path.join(h.tempDir(), 'a-file');
  fs.writeFileSync(blocker, 'x');
  const release = await acquire(SID, { dir: blocker });
  assert.equal(typeof release, 'function');
  await release();
});

test('a lock folder that is a link is not used (a shared temp folder could hold a planted one)', { skip: process.platform === 'win32' }, async () => {
  const base = h.tempDir();
  const real = path.join(base, 'real');
  const link = path.join(base, 'link');
  fs.mkdirSync(real);
  fs.symlinkSync(real, link, 'dir');
  const release = await acquire(SID, { dir: link });
  assert.equal(typeof release, 'function');
  assert.deepEqual(fs.readdirSync(real), [], 'no file was created through the link');
});

test('processes that race for one session: exactly one holds the lock at a time', async () => {
  const dir = lockDir();
  // Each child reports what it got, then keeps the lock until its stdin closes: the holder lets go only after every child has
  // answered, so no start-up delay of a slow runner can let a late child find the lock free.
  const script = `
    const { acquire } = require(${JSON.stringify(LOCK_MODULE)});
    acquire(${JSON.stringify(SID)}, { dir: ${JSON.stringify(dir)} }).then((release) => {
      process.stdout.write(release ? 'held' : 'skipped');
      process.stdin.resume();
      process.stdin.on('end', async () => { if (release) await release(); });
    });`;
  const startChild = () => {
    const child = cp.spawn(process.execPath, ['-e', script], { timeout: CHILD_TIMEOUT_MS, stdio: ['pipe', 'pipe', 'inherit'] });
    const answer = new Promise((resolve, reject) => {
      child.stdout.once('data', (chunk) => resolve(String(chunk)));
      child.once('error', reject);
      child.once('close', (code) => reject(new Error(`a child ended with ${code} before it answered`)));
    });
    const closed = new Promise((resolve) => child.once('close', (code) => resolve(code)));
    return { child, answer, closed };
  };
  const children = Array.from({ length: PROCESSES }, startChild);
  try {
    const outputs = await Promise.all(children.map((c) => c.answer));
    assert.equal(outputs.filter((o) => o === 'held').length, 1, outputs.join(','));
    assert.equal(outputs.filter((o) => o === 'skipped').length, PROCESSES - 1);
    for (const { child } of children) child.stdin.end();
    assert.deepEqual(await Promise.all(children.map((c) => c.closed)), Array(PROCESSES).fill(0), 'every child ends cleanly');
    assert.equal(fs.existsSync(lockFile(dir)), false, 'the holder released it');
  } finally {
    for (const { child } of children) child.kill();
  }
});
