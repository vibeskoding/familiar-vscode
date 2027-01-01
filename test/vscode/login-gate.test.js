'use strict';
// A message to a session that still has a removed login: started again first when nothing can be lost, once for messages sent at once, else a line.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('../core/helpers');
const { LoginGate } = require('../../src/vscode/login-gate');
const { createFake, installFake } = require('./fake-vscode');

test.after(cleanup);

const SID = '00000000-0000-4000-8000-000000000001';
const JOB = 'aa000001';
const REMOVED_AT = Date.parse('2027-01-01T11:00:00Z');

/** A gate on a scratch config folder with one background job of the session; `calls` is what was done to it, in order. */
function world({ state = {}, row = {}, removed = ['ANTHROPIC_AUTH_TOKEN'], pending = 0, holder = null, attached = false, fail, locked = false, trusted = true, screen = 'plan',
  records = [{ type: 'user', permissionMode: 'plan', message: { content: 'x' } }], ownSettings, ...over } = {}) {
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
    records: async () => records,
    trusted: () => trusted, screenMode: async () => screen, ownSettings,
    settingsArgs: async (key) => { if (fail === 'settings') throw new Error('no key'); return ['--settings', `/own/${key}.json`]; },
    keepName: async (sessionId, name) => { calls.push(`name ${name}`); return fail !== 'name'; },
    say: (sessionId, key, tone, action) => said.push([key, tone, action]),
    lock: async () => (locked ? undefined : async () => { calls.push('unlock'); }),
    sleep: async (ms) => { clock += ms; },
    clock: () => clock,
    ...over,
  });
  return { gate, calls, said, configDir };
}

const RESTARTED = ['release', 'name My work', 'stop', 'rm', `--resume ${SID} --bg --name=My work --model opus --permission-mode plan`, 'unlock'];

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

const resumeOf = (calls) => calls.find((call) => call.startsWith('--resume'));

test('a session that skipped permissions and is stricter now is not started skipping them; Bypass stays a choice', async () => {
  // The records still say Bypass: a Shift+Tab with no prompt after it is on the screen only.
  const w = world({ state: { respawnFlags: ['--dangerously-skip-permissions'] }, records: [{ type: 'user', permissionMode: 'bypassPermissions', message: { content: 'x' } }], screen: 'plan' });
  assert.equal(await w.gate.before(SID), true);
  assert.equal(resumeOf(w.calls), `--resume ${SID} --bg --name=My work --allow-dangerously-skip-permissions --permission-mode plan`);
});

test('a running session whose mode cannot be read is left running, whatever it started with; the records do not stand in for the screen', async () => {
  for (const flags of [[], ['--model', 'opus'], ['--permission-mode', 'auto'], ['--dangerously-skip-permissions']]) {
    const w = world({ state: { respawnFlags: flags }, screen: null, records: [{ type: 'user', permissionMode: 'auto', message: { content: 'x' } }] });
    assert.equal(await w.gate.before(SID), true);
    assert.deepEqual([w.calls, w.said], [['release', 'unlock'], [['login.old.mode', 'info', 'fork']]], flags.join(' '));
  }
  const slow = world({ screenMode: () => new Promise(() => {}), screenWaitMs: 20 });
  assert.equal(await slow.gate.before(SID), true);
  assert.deepEqual(slow.said, [['login.old.mode', 'info', 'fork']]);
});

const untouched = (calls) => !calls.some((call) => call === 'stop' || call === 'rm' || call.startsWith('--resume'));

test('an answer that is missing, old or wrong leaves the session as it is: nothing is stopped', async () => {
  let presses = 0;
  let reads = 0;
  const turn = () => { reads += 1; return Promise.resolve([{ type: 'user', uuid: reads > 2 ? 'later' : 'first', permissionMode: 'plan', message: { content: 'x' } }]); };
  const cases = [
    ['a press of the mode key after the screen was read', { presses: () => (presses += 1) }, 'login.old.changed'],
    ['a turn after the screen was read', { records: turn }, 'login.old.changed'],
    ['no records', { records: async () => [] }, 'login.old.transcript'],
    ['no folder', { isFolder: async () => false }, 'login.old.folder'],
    ['a name that cannot be kept', { fail: 'name' }, 'login.old.transcript'],
    ['a holder that cannot be asked', { holder: async () => { throw new Error('no listing'); } }, 'login.old.elsewhere'],
    ['flags that are no list', { state: { respawnFlags: 'x' } }, 'login.old.flags'],
    ['no flags at all', { state: { respawnFlags: undefined } }, 'login.old.flags'],
    ['a job without the time it was started', { state: { createdAt: undefined } }, undefined],
    ['a status that is not known', { row: { status: 'shell' } }, undefined],
  ];
  for (const [what, given, key] of cases) {
    const { records, ...rest } = given;
    const w = world(rest);
    if (records) w.gate.records = records;
    assert.equal(await w.gate.before(SID), true, what);
    assert.ok(untouched(w.calls), `${what}: ${w.calls.join(', ')}`);
    assert.deepEqual(w.said.map(([k]) => k), key ? [key] : [], what);
  }
});

test('the screen is read through the real panel input without waiting for the restart itself', async () => {
  const hook = installFake(createFake({ trusted: true }));
  const { PanelInput } = require('../../src/vscode/input');
  const { Lifecycle } = require('../../src/vscode/lifecycle');
  const life = new Lifecycle();
  const w = world({ screenWaitMs: 2000 });
  const listed = [{ id: JOB, kind: 'background', sessionId: SID, cwd: w.configDir, pid: 7, status: 'idle', state: 'done' }];
  const input = new PanelInput({ life, claudePath: () => process.execPath, agents: { list: async () => listed }, configDir: w.configDir, folders: () => [], onDelivery() {}, onStep() {}, platform: 'linux' });
  try {
    // The reader asks for the session's row, as the real one does; that waits for a restart under way.
    input.modes = { supported: () => true, read: async (sessionId) => ((await input.agentRow(sessionId)) ? 'plan' : undefined) };
    w.gate.screenMode = (sessionId) => input.screenMode(sessionId);
    w.gate.presses = (sessionId) => input.modePresses(sessionId);
    input.useLoginGate(w.gate);
    assert.equal(await w.gate.before(SID), true);
    assert.deepEqual(w.calls, RESTARTED);
  } finally {
    input.dispose();
    life.dispose();
    hook.uninstall();
  }
});

test('a flag that a new start would lose leaves the session running, also Familiar\'s settings file that cannot be written again', async () => {
  const cases = [{ state: { respawnFlags: ['--model', 'opus', '--disallowedTools', 'Bash'] } }, { state: { respawnFlags: ['--settings', '/someone/else.json'] } },
    { state: { respawnFlags: ['--settings', '/own/abc.json'] }, ownSettings: () => 'abc', fail: 'settings' }];
  for (const given of cases) {
    const w = world(given);
    assert.equal(await w.gate.before(SID), true);
    assert.deepEqual([w.calls.filter((call) => !['release', 'unlock'].includes(call)), w.said], [[], [['login.old.flags', 'info', 'fork']]], JSON.stringify(given.state));
  }
  const own = world({ state: { respawnFlags: ['--settings', '/own/abc.json'] }, ownSettings: () => 'abc' });
  assert.equal(await own.gate.before(SID), true);
  assert.equal(resumeOf(own.calls), `--resume ${SID} --bg --name=My work --permission-mode plan --settings /own/abc.json`);
});

test('in Restricted Mode nothing is looked at, stopped, removed or started', async () => {
  const w = world({ trusted: false });
  assert.equal(await w.gate.before(SID), true);
  await w.gate.peek(SID);
  assert.deepEqual([w.calls, w.said], [[], []]);
});

test('the name is in the conversation before the job is removed; a start that fails keeps the message back and says so', async () => {
  const lost = world({ fail: 'resume' });
  assert.equal(await lost.gate.before(SID), false);
  assert.deepEqual([lost.calls.indexOf('name My work') < lost.calls.indexOf('rm'), lost.said], [true, [['login.restart.failed', 'error', 'fork']]]);
  // Nothing to start again now: the next send takes the way of a saved conversation.
  assert.equal(await lost.gate.before(SID), true);
});

test('a process that ended or started after the screen was read leaves the session alone', async () => {
  for (const pids of [[7, undefined], [undefined, 7]]) {
    let n = 0;
    const row = { id: JOB, kind: 'background', sessionId: SID, status: 'idle', state: 'done' };
    const w = world({ records: [{ type: 'user', permissionMode: 'default', message: { content: 'x' } }] });
    w.gate.agents = { listLight: async () => [{ ...row, cwd: w.configDir, pid: pids[Math.min(n++, 1)] }] };
    assert.equal(await w.gate.before(SID), true);
    assert.ok(untouched(w.calls), w.calls.join(', '));
    assert.deepEqual(w.said.map(([key]) => key), ['login.old.changed']);
  }
});

test('a job without a process is started again only in a recorded mode that loosens nothing', async () => {
  const of = (mode) => (mode ? [{ type: 'user', permissionMode: mode, message: { content: 'x' } }] : [{ type: 'user', message: { content: 'x' } }]);
  for (const mode of ['default', 'plan']) {
    const w = world({ row: { pid: undefined }, records: of(mode) });
    assert.equal(await w.gate.before(SID), true);
    assert.equal(resumeOf(w.calls), `--resume ${SID} --bg --name=My work --model opus --permission-mode ${mode}`);
    assert.ok(!w.calls.includes('stop'));
  }
  for (const mode of ['bypassPermissions', 'auto', 'acceptEdits', undefined]) {
    const w = world({ row: { pid: undefined }, records: of(mode), screen: 'plan' });
    assert.equal(await w.gate.before(SID), true);
    assert.ok(untouched(w.calls), `${mode}: ${w.calls.join(', ')}`);
    assert.deepEqual(w.said.map(([key]) => key), ['login.old.mode'], String(mode));
  }
});
