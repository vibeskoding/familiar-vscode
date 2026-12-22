'use strict';
// The remembered program lookup (audit B3): `get()` and `exists()` answer from memory, never from the disk, so a dead PATH entry cannot stall
// the extension host; the lookup runs in the background, once, and is renewed after its time to live.
const test = require('node:test');
const assert = require('node:assert/strict');
const host = require('../../src/core/host');
const { ProgramCache, TTL_MS } = require('../../src/core/program-cache');

const tick = () => new Promise((r) => setImmediate(r));
const never = () => new Promise(() => {});

function make({ resolve, exists, env = { PATH: '/usr/bin' }, ttlMs } = {}) {
  const clock = { t: 0 };
  const calls = { resolve: 0, exists: [] };
  const cache = new ProgramCache('claude', {
    resolve: async (...args) => { calls.resolve += 1; return resolve ? resolve(...args) : '/usr/bin/claude'; },
    exists: async (file) => { calls.exists.push(file); return exists ? exists(file) : true; },
    env: () => env,
    now: () => clock.t,
    home: () => '/h',
    ttlMs,
  });
  return { cache, clock, calls, env };
}

test('get never waits: the bare name until the first lookup ends, then the remembered path; one lookup serves any number of calls', async () => {
  const { cache, calls } = make();
  assert.equal(cache.get(), 'claude');
  assert.equal(cache.get(), 'claude', 'a second call during the lookup starts no second lookup');
  await tick();
  assert.equal(cache.get(), '/usr/bin/claude');
  for (let i = 0; i < 1000; i += 1) cache.get();
  assert.equal(calls.resolve, 1);
});

test('a lookup that never ends (a dead share) leaves get() answering at once, and warm() is the single flight', async () => {
  const { cache, calls } = make({ resolve: never });
  const started = Date.now();
  for (let i = 0; i < 100; i += 1) assert.equal(cache.get(), 'claude');
  assert.ok(Date.now() - started < 200);
  assert.equal(calls.resolve, 1);
  assert.equal(cache.warm(), cache.warm());
});

test('the answer is renewed in the background after the time to live and when PATH changes; the old answer stands meanwhile', async () => {
  let found = '/usr/bin/claude';
  const { cache, clock, calls, env } = make({ resolve: () => found });
  await cache.warm();
  found = '/opt/new/claude';
  clock.t += TTL_MS - 1;
  assert.equal(cache.get(), '/usr/bin/claude');
  assert.equal(calls.resolve, 1);
  clock.t += 1;
  assert.equal(cache.get(), '/usr/bin/claude', 'the old answer is returned while the renewal runs');
  await tick();
  assert.equal(cache.get(), '/opt/new/claude');
  env.PATH = '/other';
  found = '/other/claude';
  assert.equal(cache.get(), '/opt/new/claude');
  await tick();
  assert.equal(cache.get(), '/other/claude');
});

test('invalidate renews the answer at the next call, and a lookup that fails keeps the old one', async () => {
  let fail = false;
  const { cache } = make({ resolve: () => { if (fail) throw new Error('boom'); return '/usr/bin/claude'; } });
  await cache.warm();
  cache.invalidate();
  fail = true;
  assert.equal(cache.get(), '/usr/bin/claude');
  await tick();
  assert.equal(cache.get(), '/usr/bin/claude');
});

test('exists answers true from memory at first and is corrected by the background check; the check is repeated only after the time to live', async () => {
  const { cache, clock, calls } = make({ exists: (f) => f === '/there' });
  assert.equal(cache.exists('/gone'), true, 'unknown: not refused');
  await tick();
  assert.equal(cache.exists('/gone'), false);
  assert.equal(cache.exists('/gone'), false);
  assert.deepEqual(calls.exists, ['/gone'], 'one check');
  assert.equal(cache.exists('/there'), true);
  await tick();
  assert.equal(cache.exists('/there'), true);
  clock.t += TTL_MS;
  cache.exists('/gone');
  assert.deepEqual(calls.exists.filter((f) => f === '/gone').length, 2);
  cache.invalidate();
  cache.exists('/there');
  assert.equal(calls.exists.filter((f) => f === '/there').length, 2, 'a changed setting asks again');
});

test('with the real lookup and a PATH entry that never answers, get() is still instant and the lookup finds the program after the limit', async () => {
  const dead = async (f) => (f.startsWith('/dead/') ? never() : (f === '/usr/bin/claude' ? undefined : Promise.reject(new Error('ENOENT'))));
  const cache = new ProgramCache('claude', {
    resolve: (configured, name, opts) => host.resolveProgramAsync(configured, name, { ...opts, platform: 'linux', access: dead, timeoutMs: 20 }),
    env: () => ({ PATH: '/dead/share:/usr/bin' }),
    home: () => '/h',
  });
  const started = Date.now();
  assert.equal(cache.get(), 'claude');
  assert.ok(Date.now() - started < 100, 'no blocking call');
  assert.equal(await cache.warm(), '/usr/bin/claude');
});
