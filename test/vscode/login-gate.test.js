'use strict';
// A message to a session that still has a removed login: started again first when nothing can be lost, once for messages sent at once, else a line.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('../core/helpers');
const { LoginGate } = require('../../src/vscode/login-gate');

test.after(cleanup);

const SID = '00000000-0000-4000-8000-000000000001';
const JOB = 'aa000001';
const REMOVED_AT = Date.parse('2027-01-01T11:00:00Z');

/** A gate on a scratch config folder with one background job of the session; `calls` is what was done to it, in order. */
function world({ state = {}, row = {}, removed = ['ANTHROPIC_AUTH_TOKEN'], pending = 0, holder = null, attached = false, fail, locked = false } = {}) {
  const configDir = tempDir('test-login-gate-');
  const dir = path.join(configDir, 'jobs', JOB);
  fs.mkdirSync(dir, { recursive: true });
  const record = { createdAt: '2027-01-01T10:00:00Z', providerEnv: { CLAUDE_BG_SESSION_CREDENTIAL: 'env-token' }, bgIsolation: 'none', name: 'My work', respawnFlags: ['--model', 'opus'], ...state };
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(record));
  const calls = [];
  const said = [];
  let live = { id: JOB, kind: 'background', sessionId: SID, cwd: configDir, pid: 7, status: 'idle', state: 'done', ...row };
  let clock = 0;
  const gate = new LoginGate({
    configDir, claudePath: () => '/fake/claude',
    removedSince: (since) => (REMOVED_AT > since ? removed : []),
    agents: { listLight: async () => (live ? [live] : []) },
    jobs: () => ({
      run: async (verb) => {
        calls.push(verb);
        if (fail === verb) throw new Error('refused');
        live = verb === 'rm' ? undefined : { ...live, pid: undefined };
      },
    }),
    run: async (file, args) => {
      calls.push(args.join(' '));
      if (fail === 'resume') throw new Error('no');
      fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ ...record, createdAt: '2027-01-01T11:30:00Z', providerEnv: { CLAUDE_BG_SESSION_CREDENTIAL: 'env-login' } }));
      live = { id: JOB, kind: 'background', sessionId: SID, cwd: configDir, pid: 8, status: 'idle', state: 'done' };
    },
    holder: async () => holder,
    release: () => calls.push('release'),
    attached: async () => (attached === 'unknown' ? undefined : attached),
    pending: async () => pending,
    records: async () => [{ type: 'user', permissionMode: 'plan', message: { content: 'x' } }],
    say: (sessionId, key, tone, action) => said.push([key, tone, action]),
    lock: async () => (locked ? undefined : async () => { calls.push('unlock'); }),
    sleep: async (ms) => { clock += ms; },
    clock: () => clock,
  });
  return { gate, calls, said, configDir };
}

const RESTARTED = ['release', 'stop', 'rm', `--resume ${SID} --bg --name=My work --model opus --permission-mode plan`, 'unlock'];

test('nothing was ever removed: nothing is looked at', async () => {
  const w = world({ removed: [] });
  assert.equal(await w.gate.before(SID), true);
  assert.deepEqual([w.calls, w.said], [[], []]);
});

test('an idle session is started again before the message, once for two sent at once, and not again after', async () => {
  const w = world();
  const both = [w.gate.before(SID), w.gate.before(SID)];
  const order = [];
  both.forEach((promise, n) => promise.then(() => order.push(n)));
  assert.deepEqual(await Promise.all(both), [true, true]);
  assert.deepEqual([w.calls, order, w.said], [RESTARTED, [0, 1], []]);
  assert.equal(w.gate.restarting(SID), undefined);
  assert.equal(await w.gate.before(SID), true);
  assert.deepEqual(w.calls, RESTARTED, 'the new job has the login of now');
});

test('while it is started again a look at the session can wait for it', async () => {
  const w = world();
  const going = w.gate.before(SID);
  while (!w.gate.restarting(SID)) await new Promise((resolve) => setImmediate(resolve));
  await w.gate.restarting(SID);
  assert.deepEqual(w.calls, RESTARTED);
  assert.equal(await going, true);
});

test('a session that does not run is started again without a stop', async () => {
  const w = world({ row: { pid: undefined, status: undefined, state: 'done' } });
  assert.equal(await w.gate.before(SID), true);
  assert.deepEqual(w.calls, RESTARTED.filter((c) => c !== 'stop'));
});

test('a working session goes on as it is; one that may lose something is left with a line and the way to a copy', async () => {
  const busy = world({ row: { status: 'busy', state: 'working' } });
  assert.equal(await busy.gate.before(SID), true);
  assert.deepEqual([busy.calls, busy.said], [[], []]);
  const cases = [
    [{ pending: 2 }, 'login.old.background'], [{ pending: undefined }, 'login.old.unknown'], [{ state: { bgIsolation: undefined } }, 'login.old.worktree'],
    [{ state: { bgIsolation: 'worktree' } }, 'login.old.worktree'], [{ holder: 'editor' }, 'login.old.elsewhere'],
  ];
  for (const [options, key] of cases) {
    const w = world('pending' in options && options.pending === undefined ? { pending: null } : options);
    assert.equal(await w.gate.before(SID), true, key);
    assert.deepEqual([w.calls, w.said], [[], [[key, 'info', 'fork']]], key);
  }
});

test('a terminal attached to the job keeps it: only the hidden one Familiar holds is closed', async () => {
  for (const attached of [true, undefined]) {
    const w = world({ attached: attached === undefined ? 'unknown' : attached });
    assert.equal(await w.gate.before(SID), true);
    assert.deepEqual([w.calls, w.said], [['release', 'unlock'], [[attached === true ? 'login.old.elsewhere' : 'login.old.unseen', 'info', 'fork']]]);
  }
});

test('a restart that fails keeps the message back and says so; another window holding the session too', async () => {
  for (const fail of ['stop', 'rm', 'resume']) {
    const w = world({ fail });
    assert.equal(await w.gate.before(SID), false, fail);
    assert.deepEqual(w.said, [['login.restart.failed', 'error', 'fork']], fail);
    assert.equal(w.calls.at(-1), 'unlock', fail);
  }
  const locked = world({ locked: true });
  assert.equal(await locked.gate.before(SID), false);
  assert.deepEqual(locked.calls, []);
});

test('an account of nothing readable lets the message through', async () => {
  const w = world();
  fs.writeFileSync(path.join(w.configDir, 'jobs', JOB, 'state.json'), '{ not json');
  assert.equal(await w.gate.before(SID), true);
  assert.deepEqual(w.calls, []);
});
