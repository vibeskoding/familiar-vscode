'use strict';
// A change of login is noticed from file times and variable names, and a left-over credential is kept out of what Familiar starts. Made-up values only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('./helpers');
const loginEnv = require('../../src/core/login-env');
const { LoginState, STORE_KEY, FOCUS_INTERVAL_MS } = require('../../src/core/login-state');

test.beforeEach(() => loginEnv.setStale([]));

test.afterEach(() => loginEnv.setStale([]));
test.after(cleanup);

const memento = (map = new Map()) => ({ map, get: (k) => map.get(k), update: async (k, v) => { map.set(k, v); } });

test('only a login the user settings hold or held is taken out of what a session\'s shell passed on; the user\'s own export stays', () => {
  const { staleNames, CREDENTIAL_VARIABLES, COMPANION_VARIABLES, SECRET_VARIABLES, ADDRESS_VARIABLES } = loginEnv;
  const env = { CLAUDECODE: '1', ANTHROPIC_AUTH_TOKEN: 'made-up', ANTHROPIC_BASE_URL: 'http://gateway.invalid', PATH: '/bin' };
  const both = ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL'];
  // The user's own gateway or provider export, in a Visual Studio Code a session's shell started: no evidence, so it stays.
  assert.deepEqual(staleNames({ env }), []);
  assert.deepEqual(staleNames({ env: { CLAUDECODE: '1', CLAUDE_CODE_USE_BEDROCK: '1', AWS_BEARER_TOKEN_BEDROCK: 'made-up' }, removed: ['ANTHROPIC_AUTH_TOKEN'] }), []);
  // The settings set a secret now: what else was passed on would be a second login beside it, whatever its names.
  assert.deepEqual(staleNames({ env: { CLAUDECODE: '1', ANTHROPIC_API_KEY: 'made-up' }, configured: ['ANTHROPIC_AUTH_TOKEN'] }), ['ANTHROPIC_API_KEY']);
  assert.deepEqual(staleNames({ env, removed: ['ANTHROPIC_AUTH_TOKEN'] }), both, 'one name of the settings takes the whole login with it');
  assert.deepEqual(staleNames({ env: { ...env, CLAUDECODE: undefined, CLAUDE_CODE_SESSION_ID: 'x' }, configured: both }), [], 'what the settings set now the CLI applies itself');
  // An address in the settings: a token of unknown origin, or its headers, never goes to it.
  assert.ok(ADDRESS_VARIABLES.length >= 6);
  for (const address of ADDRESS_VARIABLES) {
    const passedOn = { CLAUDECODE: '1', ANTHROPIC_AUTH_TOKEN: 'made-up', ANTHROPIC_CUSTOM_HEADERS: 'made-up' };
    assert.deepEqual(staleNames({ env: passedOn, configured: [address] }), ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_CUSTOM_HEADERS'], address);
    assert.deepEqual(staleNames({ env: { ...passedOn, CLAUDECODE: undefined }, configured: [address] }), [], `${address}: no session marker, the user's own token`);
  }
  // Headers in the settings can carry an authorization: it never goes to an address that was passed on.
  assert.deepEqual(staleNames({ env: { CLAUDECODE: '1', ANTHROPIC_BASE_URL: 'http://other.invalid' }, configured: ['ANTHROPIC_CUSTOM_HEADERS'] }), ['ANTHROPIC_BASE_URL']);
  // Only a provider flag or a profile in the settings: the token the user exports for it stays.
  assert.ok(ADDRESS_VARIABLES.includes('ANTHROPIC_FOUNDRY_RESOURCE'), 'a resource name is a host');
  for (const configured of [['CLAUDE_CODE_USE_BEDROCK'], ['ANTHROPIC_PROFILE', 'ANTHROPIC_ORGANIZATION_ID']]) {
    assert.deepEqual(staleNames({ env: { CLAUDECODE: '1', ANTHROPIC_AUTH_TOKEN: 'made-up', AWS_BEARER_TOKEN_BEDROCK: 'made-up' }, configured }), [], configured.join());
  }
  // A secret in the settings: an inherited address or header of another login never gets it.
  for (const secret of SECRET_VARIABLES) {
    const other = { CLAUDECODE: '1', ANTHROPIC_VERTEX_BASE_URL: 'http://other.invalid', ANTHROPIC_CUSTOM_HEADERS: 'made-up', [secret]: 'made-up' };
    assert.deepEqual(staleNames({ env: other, configured: [secret] }), ['ANTHROPIC_VERTEX_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS'], secret);
    assert.ok(CREDENTIAL_VARIABLES.includes(secret), secret);
  }
  assert.deepEqual(staleNames({ env: { ANTHROPIC_AUTH_TOKEN: 'made-up' }, removed: both, configured: both }), [], 'no session marker: the user\'s own');
  assert.deepEqual(staleNames({ env: { CLAUDECODE: '1' }, removed: both }), []);
  for (const name of CREDENTIAL_VARIABLES) {
    assert.deepEqual(staleNames({ env: { CLAUDECODE: '1', [name]: 'made-up' }, removed: [name] }), [name], name);
    assert.deepEqual(staleNames({ env: { CLAUDECODE: '1', [name]: 'made-up' } }), [], `${name} without evidence`);
  }
  // The settings now set another token and address: what belonged to the ones passed on must not go to them.
  const companions = Object.fromEntries(COMPANION_VARIABLES.map((name) => [name, 'made-up']));
  assert.deepEqual(staleNames({ env: { ...env, ...companions }, configured: both }), [...COMPANION_VARIABLES]);
  assert.deepEqual(staleNames({ env: { CLAUDECODE: '1', ...companions }, removed: COMPANION_VARIABLES }), [], 'companions alone are no login');
  assert.deepEqual(staleNames({ env: { CLAUDECODE: '1', ...companions }, configured: ['ANTHROPIC_API_KEY'] }), [...COMPANION_VARIABLES], 'and go where the settings set a secret');
  for (const name of ['ANTHROPIC_CUSTOM_HEADERS', 'ANTHROPIC_CONFIG_DIR']) assert.ok(COMPANION_VARIABLES.includes(name), name);
});

test('until the settings are read, a login a session\'s shell passed on is left out at once', () => {
  assert.deepEqual(loginEnv.startNames({ ANTHROPIC_AUTH_TOKEN: 'made-up' }), []);
  assert.deepEqual(loginEnv.startNames({ CLAUDECODE: '1', ANTHROPIC_CUSTOM_HEADERS: 'made-up' }), []);
  const file = require.resolve('../../src/core/login-env');
  const names = ['CLAUDECODE', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_CUSTOM_HEADERS'];
  const before = names.map((name) => process.env[name]);
  const kept = require.cache[file];
  try {
    for (const name of names) process.env[name] = 'made-up';
    delete require.cache[file];
    const now = require(file).current();
    assert.deepEqual(names.map((name) => now[name] !== undefined), [true, false, false], 'before any look at the settings');
  } finally {
    require.cache[file] = kept;
    names.forEach((name, i) => { if (before[i] === undefined) delete process.env[name]; else process.env[name] = before[i]; });
  }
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
  // Visual Studio Code was started from a session's shell.
  const env = { ANTHROPIC_AUTH_TOKEN: 'made-up', CLAUDECODE: '1' };
  const w = world({ env, who: () => account });
  w.write('settings.json', { env: { ANTHROPIC_AUTH_TOKEN: 'made-up', ANTHROPIC_BASE_URL: 'http://gateway.invalid' } });
  await w.state.check();
  await w.state.check();
  assert.deepEqual([w.seen.length, w.asked.count, w.state.changedAt], [0, 1, 0], 'the first look only notes who is signed in');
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
  assert.deepEqual(loginEnv.current(env), { CLAUDECODE: '1' }, 'the inherited token is not passed on any more');
  assert.ok(!JSON.stringify([...w.store.map]).includes('made-up'), 'names and times only');
  assert.ok(!JSON.stringify([...w.store.map]).includes('example.test'));
});

test('a removal is still known after a restart, and forgotten when the variable is set again; a user\'s own export of it stays', async () => {
  const store = memento(new Map([[STORE_KEY, { names: ['ANTHROPIC_API_KEY'], removed: {} }]]));
  const env = { ANTHROPIC_API_KEY: 'made-up, the user\'s own' };
  const w = world({ store, env });
  w.write('settings.json', {});
  await w.state.check();
  assert.deepEqual(w.state.removedSince(0), ['ANTHROPIC_API_KEY']);
  assert.equal(loginEnv.current(env), env);
  w.write('settings.json', { env: { ANTHROPIC_API_KEY: 'made-up' } });
  await w.state.check();
  assert.deepEqual(w.state.removedSince(0), []);
  assert.deepEqual(w.seen, [{ account: false, names: true }], 'the same login as the one noted at the first look');
  w.write('settings.json', { env: { ANTHROPIC_API_KEY: 'another' } });
  await w.state.check();
  assert.deepEqual(w.seen.at(-1), { account: false, names: false });
});

test('a CLI that gives no account and no files at all are looked past; a settings file that cannot be read names nothing', async () => {
  let fail = true;
  const w = world({ who: () => { if (fail) throw new Error('no CLI'); return { how: 'claude' }; } });
  await w.state.check();
  fs.writeFileSync(path.join(w.dir, 'settings.json'), '{ not json');
  await w.state.check();
  assert.deepEqual(w.seen, [{ account: true, names: false }], 'it was written; no account to compare counts as another');
  fail = false;
  w.write('settings.json', {});
  await w.state.check();
  assert.deepEqual(w.seen.at(-1), { account: true, names: false }, 'nothing known to compare with counts as changed');
  w.write('.credentials.json', {});
  await w.state.check();
  assert.deepEqual(w.seen.at(-1), { account: false, names: false }, 'a token refresh is no other login');
});

test('the login noted before is compared after a restart, without asking at activation', async () => {
  const store = memento();
  const first = world({ store });
  await first.state.check();
  const again = world({ store });
  await again.state.check();
  assert.equal(again.asked.count, 0);
  again.write('.credentials.json', {});
  await again.state.check();
  assert.deepEqual(again.seen, [{ account: false, names: false }]);
});

test('a storage write that fails leaves the filter on and the look undone; the next one notes it', async () => {
  const map = new Map([[STORE_KEY, { names: ['ANTHROPIC_AUTH_TOKEN'], removed: {}, mark: 'x' }]]);
  let broken = true;
  const store = { map, get: (k) => map.get(k), update: async (k, v) => { if (broken) throw new Error('storage'); map.set(k, v); } };
  const env = { CLAUDECODE: '1', ANTHROPIC_AUTH_TOKEN: 'made-up' };
  const w = world({ store, env });
  await w.state.check();
  assert.deepEqual(loginEnv.current(env), { CLAUDECODE: '1' });
  assert.deepEqual(w.state.removedSince(0), []);
  broken = false;
  await w.state.check();
  assert.deepEqual(w.state.removedSince(0), ['ANTHROPIC_AUTH_TOKEN']);
});

test('another login named by any answer, or found when the window gets the focus, is a change; focus asks at most once a minute', async () => {
  let account = { how: 'claude', email: 'one@example.test' };
  const w = world({ who: () => account });
  await w.state.check();
  await w.state.answered(account);
  await w.state.focused();
  assert.deepEqual([w.seen, w.asked.count], [[], 2]);
  account = { how: 'claude', email: 'two@example.test' };
  await w.state.focused();
  assert.deepEqual([w.seen, w.asked.count], [[], 2], 'within the minute nothing is asked');
  w.clock.t += FOCUS_INTERVAL_MS;
  await w.state.focused();
  assert.deepEqual([w.seen, w.asked.count], [[{ account: true, names: false }], 3]);
  await w.state.answered({ how: 'apiKey' });
  assert.equal(w.seen.length, 2);
});

/** A settings.json that is a link into another folder, as a dotfiles setup has it. */
function linked(w) {
  const target = path.join(tempDir('test-login-dotfiles-'), 'claude-settings.json');
  fs.symlinkSync(target, path.join(w.dir, 'settings.json'));
  return (value) => {
    fs.writeFileSync(target, JSON.stringify(value));
    w.clock.t += 60000;
    fs.utimesSync(target, w.clock.t / 1000, w.clock.t / 1000);
  };
}

test('a linked settings file is followed: its names are read, a removal is noticed and the start filter follows', async () => {
  const env = { CLAUDECODE: '1', ANTHROPIC_AUTH_TOKEN: 'made-up' };
  const w = world({ env });
  const write = linked(w);
  write({ env: { ANTHROPIC_AUTH_TOKEN: 'made-up' } });
  await w.state.check();
  assert.equal(loginEnv.current(env), env);
  write({});
  await w.state.check();
  assert.deepEqual([w.seen, w.state.removedSince(0)], [[{ account: false, names: true }], ['ANTHROPIC_AUTH_TOKEN']]);
  assert.deepEqual(loginEnv.current(env), { CLAUDECODE: '1' });
});

test('a link that leads nowhere counts as no settings file: other changes are noticed', async () => {
  const w = world();
  linked(w);
  await w.state.check();
  w.write('.credentials.json', {});
  await w.state.check();
  assert.deepEqual(w.seen, [{ account: false, names: false }]);
});

test('with a settings file that cannot be read the times are still compared, and no name counts as removed', async () => {
  const env = { CLAUDECODE: '1', ANTHROPIC_AUTH_TOKEN: 'made-up' };
  const w = world({ env });
  const file = path.join(w.dir, 'settings.json');
  w.write('settings.json', { env: { ANTHROPIC_API_KEY: 'made-up' } });
  await w.state.check();
  assert.deepEqual(loginEnv.current(env), { CLAUDECODE: '1' });
  fs.writeFileSync(file, '{ not json');
  fs.chmodSync(file, 0o000);
  try {
    w.write('.credentials.json', {});
    await w.state.check();
    assert.deepEqual([w.seen, w.state.removedSince(0)], [[{ account: false, names: false }], []]);
    assert.deepEqual(loginEnv.current(env), { CLAUDECODE: '1' }, 'what was left out stays left out');
  } finally {
    fs.chmodSync(file, 0o600);
  }
  w.write('settings.json', {});
  await w.state.check();
  assert.deepEqual([w.seen.at(-1), w.state.removedSince(0)], [{ account: false, names: true }, ['ANTHROPIC_API_KEY']]);
});

test('unreadable at the first look: the times are compared from then on, and the names once they can be read', async () => {
  const w = world({ store: memento(new Map([[STORE_KEY, { names: ['ANTHROPIC_API_KEY'], removed: {}, mark: 'x' }]])) });
  fs.writeFileSync(path.join(w.dir, 'settings.json'), '{ not json');
  await w.state.check();
  w.write('.credentials.json', {});
  await w.state.check();
  assert.equal(w.seen.length, 1);
  w.write('settings.json', {});
  await w.state.check();
  assert.deepEqual([w.seen.at(-1).names, w.state.removedSince(0)], [true, ['ANTHROPIC_API_KEY']]);
});

test('a start is given the names removed as of now, without waiting for the account and without taking the change from the next look', async () => {
  const env = { ANTHROPIC_AUTH_TOKEN: 'made-up', CLAUDECODE: '1' };
  let answer;
  let slow = false;
  const w = world({ env, who: () => (slow ? new Promise((resolve) => { answer = resolve; }) : { how: 'token', source: 'ANTHROPIC_AUTH_TOKEN' }) });
  w.write('settings.json', { env: { ANTHROPIC_AUTH_TOKEN: 'made-up', ANTHROPIC_BASE_URL: 'http://gateway.invalid' } });
  await w.state.check();
  assert.deepEqual(await w.state.removedNow(), []);
  slow = true;
  w.write('settings.json', { env: {} });
  assert.deepEqual((await w.state.removedNow()).sort(), ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL']);
  assert.deepEqual(loginEnv.current(env), { CLAUDECODE: '1' }, 'the inherited token is not passed on to that start');
  assert.deepEqual([w.seen, w.state.removedSince(0)], [[], []], 'nothing is noted or told yet');
  const look = w.state.check();
  while (!answer) await new Promise(setImmediate);
  assert.equal((await w.state.removedNow()).length, 2, 'answered while the CLI is still being asked who is signed in');
  answer({ how: 'claude', source: 'claude.ai' });
  await look;
  assert.deepEqual(w.seen, [{ account: true, names: true }]);
  fs.writeFileSync(path.join(w.dir, 'settings.json'), '{ not json');
  assert.equal((await w.state.removedNow()).length, 2, 'a file that cannot be read changes nothing');
  w.write('settings.json', { env: { ANTHROPIC_AUTH_TOKEN: 'made-up' } });
  assert.deepEqual(await w.state.removedNow(), ['ANTHROPIC_BASE_URL'], 'a name that is back is no longer removed');
});
