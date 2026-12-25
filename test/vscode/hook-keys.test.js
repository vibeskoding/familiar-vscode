'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('../core/helpers');
const { waitFor } = require('./harness');
const spoolAuth = require('../../src/core/spool-auth');
const { loadKeys, loadKeysBounded, SECRET_NAME, KEYS_WAIT_MS } = require('../../src/vscode/hook-keys');

test.after(h.cleanup);

/** A secret storage like the editor's: asynchronous and shared by the windows of a profile; every call yields, so windows interleave. */
function makeSecrets(initial = {}) {
  const map = new Map(Object.entries(initial));
  const log = [];
  const yielded = () => new Promise((resolve) => setImmediate(resolve));
  return {
    map, log,
    async get(key) { await yielded(); return map.get(key); },
    async store(key, value) { await yielded(); log.push(key); map.set(key, value); },
  };
}

const lockIn = () => path.join(h.tempDir('test-keys-'), 'keys.lock');

test('first use makes a pair, stores it, and returns the stored one; the next call returns the same pair', async () => {
  const secrets = makeSecrets();
  const first = await loadKeys(secrets, { lockFile: lockIn() });
  assert.ok(spoolAuth.isPublicKey(first.publicKey));
  assert.deepEqual(JSON.parse(secrets.map.get(SECRET_NAME)), first);
  assert.deepEqual(await loadKeys(secrets, { lockFile: lockIn() }), first);
  assert.equal(secrets.log.length, 1, 'stored once');
});

test('F-5: two, five and twenty windows that start at the same moment all end with the same pair, and the pair is stored once', async () => {
  for (const windows of [2, 5, 20]) {
    const secrets = makeSecrets();
    const lockFile = lockIn();
    const pairs = await Promise.all(Array.from({ length: windows }, () => loadKeys(secrets, { lockFile })));
    assert.equal(new Set(pairs.map((p) => p.publicKey)).size, 1, `${windows} windows`);
    assert.equal(secrets.log.length, 1, `${windows} windows: one write`);
    assert.equal(pairs[0].publicKey, JSON.parse(secrets.map.get(SECRET_NAME)).publicKey, 'the pair in use is the pair in the storage');
    assert.equal(fs.existsSync(lockFile), false, 'the lock is released');
  }
});

test('a stored value that is not a usable pair is replaced; a usable pair is never replaced', async () => {
  for (const bad of ['not json', '{}', JSON.stringify({ publicKey: 'x', privateKey: 'y' }), JSON.stringify(spoolAuth.generateKeys()).replace('PRIVATE', 'PUBLIC')]) {
    const secrets = makeSecrets({ [SECRET_NAME]: bad });
    const keys = await loadKeys(secrets, { lockFile: lockIn() });
    assert.ok(spoolAuth.isPublicKey(keys.publicKey), bad.slice(0, 20));
    assert.equal(secrets.log.length, 1);
  }
  const good = spoolAuth.generateKeys();
  const secrets = makeSecrets({ [SECRET_NAME]: JSON.stringify(good) });
  assert.deepEqual(await loadKeys(secrets, { lockFile: lockIn() }), good);
  assert.equal(secrets.log.length, 0);
});

test('a lock left by a window that died is removed after it went stale, and one held by a live window is waited for', async () => {
  const lockFile = lockIn();
  fs.writeFileSync(lockFile, '');
  const old = (Date.now() - 60000) / 1000;
  fs.utimesSync(lockFile, old, old);
  const keys = await loadKeys(makeSecrets(), { lockFile });
  assert.ok(spoolAuth.isPublicKey(keys.publicKey));
  const held = lockIn();
  fs.writeFileSync(held, '');
  setTimeout(() => fs.rmSync(held, { force: true }), 120);
  const started = Date.now();
  await loadKeys(makeSecrets(), { lockFile: held });
  assert.ok(Date.now() - started >= 100, 'it waited for the holder');
});

test('no secret storage is an error, and no lock file still works (a single window)', async () => {
  await assert.rejects(loadKeys(undefined), /no secret storage/);
  await assert.rejects(loadKeys({}), /no secret storage/);
  const keys = await loadKeys(makeSecrets());
  assert.ok(spoolAuth.isPublicKey(keys.publicKey));
});

test('a storage that loses the write fails closed: no pair is returned that is not the stored one', async () => {
  const secrets = makeSecrets();
  secrets.store = async () => {};
  await assert.rejects(loadKeys(secrets, { lockFile: lockIn() }), /could not be stored/);
});

/** A clock for the bound: timers fire by hand, and clearing is recorded. */
function fakeClock() {
  const timers = [];
  return { timers, set: (fn, ms) => { timers.push({ fn, ms, cleared: false }); return timers.length - 1; }, clear: (id) => { if (timers[id]) timers[id].cleared = true; }, fire: () => timers.filter((t) => !t.cleared).forEach((t) => { t.cleared = true; t.fn(); }) };
}

test('bounded: a storage that answers in time delivers the keys, never reports unavailable, and clears its timer', async () => {
  const clock = fakeClock();
  const got = { keys: undefined, unavailable: [] };
  await loadKeysBounded(makeSecrets(), { lockFile: lockIn(), onKeys: (k) => { got.keys = k; }, onUnavailable: (r) => got.unavailable.push(r), setTimer: clock.set, clearTimer: clock.clear });
  assert.ok(spoolAuth.isPublicKey(got.keys.publicKey));
  assert.deepEqual(got.unavailable, []);
  assert.equal(clock.timers[0].ms, KEYS_WAIT_MS);
  assert.equal(clock.timers[0].cleared, true);
});

test('bounded: a storage that never answers is reported after the wait and nothing blocks; no key is made or stored by Familiar', async () => {
  const clock = fakeClock();
  const never = new Promise(() => {});
  const secrets = { get: () => never, store: () => never };
  const got = { keys: undefined, unavailable: [] };
  const done = loadKeysBounded(secrets, { lockFile: lockIn(), onKeys: (k) => { got.keys = k; }, onUnavailable: (r) => got.unavailable.push(r), setTimer: clock.set, clearTimer: clock.clear });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(got.unavailable, [], 'not before the wait is over');
  clock.fire();
  await done;
  assert.deepEqual(got.unavailable, ['the secret storage did not answer']);
  assert.equal(got.keys, undefined);
});

test('bounded: an answer that comes late, after the report, still delivers the keys', async () => {
  const clock = fakeClock();
  const real = makeSecrets();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const secrets = { get: async (k) => { await gate; return real.get(k); }, store: (k, v) => real.store(k, v) };
  const got = { keys: undefined, unavailable: [] };
  const done = loadKeysBounded(secrets, { lockFile: lockIn(), onKeys: (k) => { got.keys = k; }, onUnavailable: (r) => got.unavailable.push(r), setTimer: clock.set, clearTimer: clock.clear });
  clock.fire();
  await done;
  assert.equal(got.unavailable.length, 1);
  assert.equal(got.keys, undefined, 'nothing yet: the storage has not answered');
  release();
  // The late answer takes and frees the lock file (thread-pool file operations): a count of event-loop turns is no bound for that on a loaded
  // machine (CI 2026-12-25: 400 turns ran out before the keys came). Waited for by time instead, with the slowest runner's bound.
  await waitFor(() => got.keys, 'the late keys');
  assert.ok(spoolAuth.isPublicKey(got.keys.publicKey), 'the late answer turns the cards on');
});

test('bounded: a storage that fails is reported at once with its reason, and a missing storage too', async () => {
  const clock = fakeClock();
  const got = [];
  await loadKeysBounded({ get: async () => { throw new Error('keyring locked'); } }, { lockFile: lockIn(), onKeys: () => got.push('keys'), onUnavailable: (r) => got.push(r), setTimer: clock.set, clearTimer: clock.clear });
  assert.deepEqual(got, ['keyring locked']);
  assert.equal(clock.timers[0].cleared, true);
  await loadKeysBounded(undefined, { onKeys: () => got.push('keys'), onUnavailable: (r) => got.push(r), setTimer: clock.set, clearTimer: clock.clear });
  assert.equal(got[1], 'no secret storage');
});
