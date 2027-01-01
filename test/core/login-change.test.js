'use strict';
// A change of login is noticed from file times and variable names, and a left-over credential is kept out of what Familiar starts. Made-up values only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('./helpers');
const loginEnv = require('../../src/core/login-env');
const { LoginState, STORE_KEY } = require('../../src/core/login-state');

test.afterEach(() => loginEnv.setStale([]));
test.after(cleanup);

const memento = (map = new Map()) => ({ map, get: (k) => map.get(k), update: async (k, v) => { map.set(k, v); } });

test('a variable the user\'s shell exports stays; one a session\'s shell passed on, or the settings removed, is left out with the rest', () => {
  const { staleNames } = loginEnv;
  const env = { ANTHROPIC_AUTH_TOKEN: 'made-up', ANTHROPIC_BASE_URL: 'http://gateway.invalid', PATH: '/bin' };
  assert.deepEqual(staleNames({ env }), []);
  assert.deepEqual(staleNames({ env, removed: ['ANTHROPIC_AUTH_TOKEN'] }), ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL']);
  assert.deepEqual(staleNames({ env: { ...env, CLAUDECODE: '1' } }), ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL']);
  assert.deepEqual(staleNames({ env: { ...env, CLAUDE_CODE_SESSION_ID: 'x' }, configured: ['ANTHROPIC_BASE_URL'] }), ['ANTHROPIC_AUTH_TOKEN'], 'what the settings set now the CLI applies itself');
  assert.deepEqual(staleNames({ env: { CLAUDECODE: '1' } }), []);
  assert.deepEqual(staleNames({ env: {}, removed: ['ANTHROPIC_API_KEY'] }), []);
});

test('the environment passed on lacks the left-over variables only, the host\'s own stays as it is, a terminal is told to remove them', () => {
  const base = { ANTHROPIC_AUTH_TOKEN: 'made-up', PATH: '/bin' };
  assert.equal(loginEnv.current(base), base);
  assert.equal(loginEnv.terminalEnv(undefined), undefined);
  loginEnv.setStale(['ANTHROPIC_AUTH_TOKEN']);
  assert.deepEqual(loginEnv.current(base), { PATH: '/bin' });
  assert.equal(base.ANTHROPIC_AUTH_TOKEN, 'made-up');
  assert.deepEqual(loginEnv.terminalEnv({ A: '1' }), { A: '1', ANTHROPIC_AUTH_TOKEN: null });
});

function world({ env = {}, who = () => ({ how: 'claude', source: 'claude.ai' }), store = memento() } = {}) {
  const dir = tempDir('test-login-');
  const clock = { t: 1000000 };
  const write = (name, value) => {
    fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
    clock.t += 60000;
    fs.utimesSync(path.join(dir, name), clock.t / 1000, clock.t / 1000);
  };
  const seen = [];
  const asked = { count: 0 };
  const state = new LoginState({ configDir: dir, memento: store, env: () => env, clock: () => clock.t, account: async () => { asked.count += 1; return who(); } });
  state.onChange((change) => seen.push(change));
  return { dir, state, write, seen, asked, clock, store };
}

test('nothing is reported while the files stay; a new stored login and a removed variable are, each once', async () => {
  let account = { how: 'token', source: 'ANTHROPIC_AUTH_TOKEN', host: 'gateway.invalid' };
  const env = { ANTHROPIC_AUTH_TOKEN: 'made-up' };
  const w = world({ env, who: () => account });
  w.write('settings.json', { env: { ANTHROPIC_AUTH_TOKEN: 'made-up', ANTHROPIC_BASE_URL: 'http://gateway.invalid' } });
  await w.state.check();
  await w.state.check();
  assert.deepEqual([w.seen.length, w.asked.count, w.state.changedAt], [0, 0, 0], 'the first look asks nothing');
  assert.equal(loginEnv.current(env), env);
  const before = w.clock.t;
  account = { how: 'claude', source: 'claude.ai', email: 'person@example.test' };
  w.write('settings.json', { env: {} });
  w.write('.credentials.json', { never: 'read' });
  await w.state.check();
  assert.deepEqual(w.seen, [{ account: true, names: true }]);
  assert.ok(w.state.changedAt > before);
  assert.deepEqual(w.state.removedSince(before).sort(), ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL']);
  assert.deepEqual(w.state.removedSince(w.clock.t), []);
  assert.deepEqual(loginEnv.current(env), {}, 'the inherited token is not passed on any more');
  assert.ok(!JSON.stringify([...w.store.map]).includes('made-up'), 'names and times only');
  assert.ok(!JSON.stringify([...w.store.map]).includes('example.test'));
});

test('a removal is still known after a restart, and forgotten when the variable is set again', async () => {
  const store = memento(new Map([[STORE_KEY, { names: ['ANTHROPIC_API_KEY'], removed: {} }]]));
  const w = world({ store });
  w.write('settings.json', {});
  await w.state.check();
  assert.deepEqual(w.state.removedSince(0), ['ANTHROPIC_API_KEY']);
  w.write('settings.json', { env: { ANTHROPIC_API_KEY: 'made-up' } });
  await w.state.check();
  assert.deepEqual(w.state.removedSince(0), []);
  assert.deepEqual(w.seen, [{ account: true, names: true }], 'nothing to compare with yet counts as changed');
  w.write('settings.json', { env: { ANTHROPIC_API_KEY: 'another' } });
  await w.state.check();
  assert.deepEqual(w.seen.at(-1), { account: false, names: false });
});

test('a CLI that gives no account, a broken settings file and no files at all are looked past', async () => {
  let fail = true;
  const w = world({ who: () => { if (fail) throw new Error('no CLI'); return { how: 'claude' }; } });
  await w.state.check();
  fs.writeFileSync(path.join(w.dir, 'settings.json'), '{ not json');
  await w.state.check();
  assert.deepEqual(w.seen, [{ account: true, names: false }], 'not askable: taken as another one');
  fail = false;
  w.write('.credentials.json', {});
  await w.state.check();
  assert.deepEqual(w.seen.at(-1), { account: true, names: false });
});
