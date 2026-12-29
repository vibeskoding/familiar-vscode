'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sources = require('../../src/core/sources');
const model = require('../../src/core/model');
const { conversationOf } = require('../../src/core/transcript-file');
const h = require('./helpers');

test.after(h.cleanup);

const SID = '0b3f1c52-8d4e-4a67-9c21-5e7a1d9f3b48';
const SID2 = '7c2d9e10-1a2b-4c3d-8e4f-5a6b7c8d9e0f';
const MARKER = 'PROVIDER-ENV-MARKER-sk-ant-do-not-keep';

const rowsOf = (list) => list.map((s) => ({ ...s }));
/** A runner that answers `claude agents --json --all` with `agents` and records its calls. */
const fakeRunner = (agents) => {
  const calls = [];
  const runner = async (file, args, opts) => {
    calls.push({ file, args, opts });
    return JSON.stringify(agents);
  };
  return { runner, calls };
};
/** A process table like host.ProcessTable: the requested pids and their parents. */
const tableOf = (rows) => ({
  calls: [],
  async snapshot(pids) {
    this.calls.push(pids);
    const out = new Map();
    for (const p of pids.filter((x) => rows[x])) {
      out.set(p, rows[p]);
      if (rows[rows[p].ppid]) out.set(rows[p].ppid, rows[rows[p].ppid]);
    }
    return out;
  },
});

test('transcriptOf and conversationOf: invalid ids and folders give undefined / false', async () => {
  const cfg = h.tempDir();
  const cwd = path.join(h.REPO, 'work', 'repo');
  const file = sources.transcriptOf(SID, cwd, cfg);
  assert.equal(file, path.join(cfg, 'projects', model.encodeProjectDir(cwd), `${SID}.jsonl`));
  for (const bad of ['../x', 'u', '', undefined, `${SID}/../x`, `${SID}.jsonl`]) assert.equal(sources.transcriptOf(bad, cwd, cfg), undefined, String(bad));
  for (const bad of ['relative/dir', '', undefined, null, 'a\0b']) assert.equal(sources.transcriptOf(SID, bad, cfg), undefined, String(bad));
  assert.equal((await conversationOf('../x', cwd, cfg)).conversation, false);
  assert.equal((await conversationOf(SID, 'relative', cfg)).conversation, false);
  assert.equal((await conversationOf(SID, cwd, cfg)).conversation, false, 'no transcript');
  h.writeJsonl(file, []);
  assert.equal((await conversationOf(SID, cwd, cfg)).conversation, false, '0-byte transcript');
  h.writeJsonl(file, [{ type: 'last-prompt' }, h.user('<command-name>/clear</command-name>')]);
  assert.equal((await conversationOf(SID, cwd, cfg)).conversation, false, 'only meta and command echoes');
  h.writeJsonl(file, [h.user('hello'), h.assistant('hi')]);
  assert.equal((await conversationOf(SID, cwd, cfg)).conversation, true);
});

test('AgentsSource.list: one snapshot, runs from the home folder, marks panel / other window, carries startKey', async () => {
  const cfg = h.tempDir();
  const cwd = path.join(h.REPO, 'work', 'repo');
  const agents = [
    { kind: 'interactive', pid: 100, sessionId: SID, cwd },
    { kind: 'interactive', pid: 200, sessionId: SID2, cwd },
    { kind: 'interactive', pid: 300, sessionId: '11111111-2222-4333-8444-555555555555', cwd },
    { kind: 'background', id: '99ee0aa8', pid: 400, sessionId: '22222222-2222-4333-8444-555555555555', cwd },
    { kind: 'background', id: 'bbbbbbbb', sessionId: '33333333-2222-4333-8444-555555555555', cwd },
    { kind: 'interactive', pid: 999, sessionId: '44444444-2222-4333-8444-555555555555', cwd },
  ];
  // Host pids that cannot be this process, its parent or alive (a parent equal to `process.pid` is this window's panel).
  const P = h.fakePid;
  const table = tableOf({
    100: { ppid: process.pid, command: 'claude', startKey: 'K100' },
    200: { ppid: P(77), command: 'claude', startKey: 'K200' },
    [P(77)]: { ppid: P(1), command: 'code --type=extensionHost --x', startKey: 'K77' },
    300: { ppid: P(78), command: 'claude', startKey: 'K300' },
    [P(78)]: { ppid: P(1), command: 'bash', startKey: 'K78' },
    400: { ppid: process.pid, command: 'claude --bg', startKey: 'K400' },
  });
  const { runner, calls } = fakeRunner(agents);
  const src = new sources.AgentsSource(() => '/fake/claude', { table, configDir: cfg, runner });
  const rows = await src.list();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].file, '/fake/claude');
  assert.deepEqual(calls[0].args, ['agents', '--json', '--all']);
  assert.equal(calls[0].opts.cwd, os.homedir(), 'never a workspace folder');
  assert.equal(table.calls.length, 1, 'one process-table snapshot per list');
  assert.deepEqual([...table.calls[0]].sort((a, b) => a - b), [100, 200, 300, 400, 999]);
  const by = (id) => rows.find((r) => r.sessionId === id);
  assert.equal(by(SID).inPanel, true);
  assert.equal(by(SID).startKey, 'K100');
  assert.equal(by(SID2).inOtherWindow, true);
  assert.equal(by(SID2).inPanel, undefined);
  assert.equal(by('11111111-2222-4333-8444-555555555555').inOtherWindow, undefined, 'a parent that is not an extension host');
  assert.equal(by('11111111-2222-4333-8444-555555555555').startKey, 'K300');
  // X-2: the parent pid stays on the row, so a terminal whose shell runs the chat can be found; a row with no process has none.
  assert.equal(by('11111111-2222-4333-8444-555555555555').ppid, P(78));
  assert.equal(by(SID2).ppid, P(77));
  assert.equal(by(SID2).pstartKey, 'K77');
  assert.equal(by('11111111-2222-4333-8444-555555555555').pstartKey, 'K78');
  const bg = by('22222222-2222-4333-8444-555555555555');
  assert.equal(bg.startKey, 'K400');
  assert.equal(by('44444444-2222-4333-8444-555555555555').ppid, undefined, 'pid not in the table: no parent known');
  assert.equal(bg.inPanel, undefined, 'a background session is never a panel session');
  assert.equal(by('33333333-2222-4333-8444-555555555555').startKey, undefined, 'no pid, no startKey');
  assert.equal(by('44444444-2222-4333-8444-555555555555').startKey, undefined, 'pid not in the table (gone)');
  assert.equal(rows.every((r) => r.empty === true), true, 'no transcripts in the fake tree');
});

test('AgentsSource.list: a failing process table marks nothing; concurrent calls share one run; bad JSON has no input text', async () => {
  const cfg = h.tempDir();
  const agents = [{ kind: 'interactive', pid: 100, sessionId: SID, cwd: path.join(h.REPO, 'w') }];
  const { runner, calls } = fakeRunner(agents);
  const table = { snapshot: async () => { throw new Error('ps failed'); } };
  const src = new sources.AgentsSource(() => 'claude', { table, configDir: cfg, runner });
  const [a, b] = [src.list(), src.list()];
  assert.equal(a, b, 'single flight');
  const rows = await a;
  assert.equal(calls.length, 1);
  assert.equal(rows[0].inPanel, undefined);
  assert.equal(rows[0].startKey, undefined);
  await src.list();
  assert.equal(calls.length, 2, 'a later call runs again');
  const secret = 'sk-ant-SECRET-FRAGMENT';
  const broken = new sources.AgentsSource(() => 'claude', { table, configDir: cfg, runner: async () => `{"x": "${secret}` });
  await assert.rejects(broken.list(), (e) => !e.message.includes(secret));
  const wrong = new sources.AgentsSource(() => 'claude', { table, configDir: cfg, runner: async () => '{"a":1}' });
  await assert.rejects(wrong.list(), /array/);
});

test('AgentsSource: job state keeps only the allow-listed fields, never providerEnv; bounded and validated', async () => {
  const cfg = h.tempDir();
  const cwd = path.join(h.REPO, 'work', 'repo');
  const writeState = (id, body) => {
    fs.mkdirSync(path.join(cfg, 'jobs', id), { recursive: true });
    fs.writeFileSync(path.join(cfg, 'jobs', id, 'state.json'), typeof body === 'string' ? body : JSON.stringify(body));
  };
  writeState('99ee0aa8', {
    state: 'blocked', needs: 'Which database?', detail: 'working', output: { result: 'done' }, updatedAt: '2026-12-19T01:00:00Z', lastTerminalAt: '2026-12-19T02:00:00Z',
    providerEnv: { ANTHROPIC_API_KEY: MARKER }, name: 'x', sessionId: SID,
  });
  writeState('aaaaaaaa', { state: 'done', output: { result: 'Finished it.\nMore.' }, updatedAt: '2026-12-19T01:00:00Z' });
  writeState('bbbbbbbb', `{"state":"done","pad":"${'x'.repeat(2 * 1024 * 1024)}"}`);
  writeState('cccccccc', '{not json sk-ant-LEAK');
  const agents = [
    { kind: 'background', id: '99ee0aa8', sessionId: SID, cwd },
    { kind: 'background', id: 'aaaaaaaa', sessionId: SID2, cwd },
    { kind: 'background', id: 'bbbbbbbb', cwd },
    { kind: 'background', id: 'cccccccc', cwd },
    { kind: 'background', id: '../../etc', cwd },
    { kind: 'background', id: 'dddddddd', cwd },
  ];
  const { runner } = fakeRunner(agents);
  const src = new sources.AgentsSource(() => 'claude', { table: tableOf({}), configDir: cfg, runner });
  const rows = await src.list();
  const by = (id) => rows.find((r) => r.id === id);
  assert.equal(by('99ee0aa8').summary, 'Which database?');
  assert.equal(by('99ee0aa8').updatedAt, Date.parse('2026-12-19T02:00:00Z'), 'lastTerminalAt wins over updatedAt');
  assert.equal(by('aaaaaaaa').summary, 'Finished it.');
  assert.equal(by('bbbbbbbb').summary, undefined, 'a state file over 1 MiB is skipped');
  assert.equal(by('cccccccc').summary, undefined, 'unparseable state is skipped');
  assert.equal(by('../../etc').summary, undefined, 'an id that is not hex is never joined into a path');
  assert.equal(by('dddddddd').summary, undefined, 'no state file');
  const everything = JSON.stringify(rows) + JSON.stringify([...src.jobs.entries()]);
  assert.ok(!everything.includes(MARKER), 'providerEnv is neither returned nor cached');
  assert.ok(!everything.includes('LEAK'));
  assert.deepEqual([...src.jobs.keys()].sort(), ['99ee0aa8', 'aaaaaaaa']);
});

test('AgentsSource: a row that waits shows the job\'s open question even when its state file says working; the cached file follows the row\'s state', async () => {
  const cfg = h.tempDir();
  const cwd = path.join(h.REPO, 'work', 'repo');
  const state = path.join(cfg, 'jobs', 'aaaaaaaa', 'state.json');
  fs.mkdirSync(path.dirname(state), { recursive: true });
  fs.writeFileSync(state, JSON.stringify({ state: 'working', detail: 'Step in progress.', needs: 'Which database?' }));
  let row = { kind: 'background', id: 'aaaaaaaa', cwd, state: 'blocked', status: 'idle' };
  const src = new sources.AgentsSource(() => 'claude', { table: tableOf({}), configDir: cfg, runner: async () => JSON.stringify([row]) });
  assert.equal((await src.list())[0].summary, 'Which database?', 'the listing says blocked');
  row = { ...row, state: 'working', status: 'busy' };
  assert.equal((await src.list())[0].summary, 'Step in progress.', 'working again: the same unchanged file gives the detail');
  row = { ...row, state: 'working', status: 'waiting' };
  assert.equal((await src.list())[0].summary, 'Which database?', 'status waiting also counts as waiting');
});

test('AgentsSource: a wait that is over by the CLI\'s own session file is not listed as waiting; any doubt leaves the row', async () => {
  const cfg = h.tempDir();
  const cwd = path.join(h.REPO, 'work', 'repo');
  const pid = h.fakePid(3);
  const sessionId = '11111111-1111-4111-8111-111111111111';
  const row = { kind: 'background', id: 'aaaaaaaa', cwd, pid, sessionId, state: 'blocked', status: 'waiting', waitingFor: 'permission prompt' };
  const file = path.join(cfg, 'sessions', `${pid}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const listed = async (body) => {
    if (body) fs.writeFileSync(file, JSON.stringify({ pid, sessionId, ...body }));
    else fs.rmSync(file, { force: true });
    const src = new sources.AgentsSource(() => 'claude', { table: tableOf({}), configDir: cfg, runner: async () => JSON.stringify([row]) });
    const [s] = await src.list();
    return [s.status, s.waitingFor, s.state];
  };
  const same = ['waiting', 'permission prompt', 'blocked'];
  assert.deepEqual(await listed({ status: 'busy' }), ['busy', undefined, 'working']);
  assert.deepEqual(await listed({ status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: 1 }), same, 'it waits');
  assert.deepEqual(await listed({ status: 'busy', sessionId: '22222222-2222-4222-8222-222222222222' }), same, 'another session');
  assert.deepEqual(await listed({}), same, 'no status');
  assert.deepEqual(await listed(undefined), same, 'no file');
  // A wait that is new holds the listing up once, never for each new wait that follows.
  fs.writeFileSync(file, JSON.stringify({ pid, sessionId, status: 'waiting', statusUpdatedAt: Date.now() + 60000 }));
  const pauses = [];
  const src = new sources.AgentsSource(() => 'claude', { table: tableOf({}), configDir: cfg, runner: async () => JSON.stringify([row]), sleep: async (ms) => { pauses.push(ms); } });
  assert.equal((await src.list())[0].status, 'waiting');
  assert.deepEqual(pauses, [800]);
});

test('AgentsSource: caches are pruned to the current listing and re-read only when the file changed', async () => {
  const cfg = h.tempDir();
  const cwd = path.join(h.REPO, 'work', 'repo');
  const state = path.join(cfg, 'jobs', 'aaaaaaaa', 'state.json');
  fs.mkdirSync(path.dirname(state), { recursive: true });
  fs.writeFileSync(state, JSON.stringify({ state: 'working', detail: 'one' }));
  fs.utimesSync(state, 1000, 1000);
  let agents = [{ kind: 'background', id: 'aaaaaaaa', cwd }];
  const src = new sources.AgentsSource(() => 'claude', { table: tableOf({}), configDir: cfg, runner: async () => JSON.stringify(agents) });
  assert.equal((await src.list())[0].summary, 'one');
  fs.writeFileSync(state, JSON.stringify({ state: 'working', detail: 'two' }));
  fs.utimesSync(state, 1000, 1000);
  assert.equal((await src.list())[0].summary, 'one', 'same mtime: cached');
  fs.utimesSync(state, 2000, 2000);
  assert.equal((await src.list())[0].summary, 'two', 'new mtime: re-read');
  agents = [];
  await src.list();
  assert.equal(src.jobs.size, 0, 'job gone from the listing, gone from the cache');
});

test('AgentsSource: lastActivity from the transcript; empty without one; invalid ids left alone', async () => {
  const cfg = h.tempDir();
  const cwd = path.join(h.REPO, 'work', 'repo');
  h.writeJsonl(sources.transcriptOf(SID, cwd, cfg), [h.user('hi')], Date.UTC(2026, 11, 19, 1, 0, 0));
  const agents = [
    { kind: 'interactive', sessionId: SID, cwd },
    { kind: 'interactive', sessionId: SID2, cwd },
    { kind: 'interactive', sessionId: '../x', cwd },
    { kind: 'interactive', sessionId: SID, cwd: 'relative' },
  ];
  const src = new sources.AgentsSource(() => 'claude', { table: tableOf({}), configDir: cfg, runner: async () => JSON.stringify(agents) });
  const rows = rowsOf(await src.list());
  assert.equal(rows[0].lastActivity, Date.UTC(2026, 11, 19, 1, 0, 0));
  assert.equal(rows.find((r) => r.sessionId === SID2).empty, true);
  assert.equal(rows.find((r) => r.sessionId === '../x').empty, undefined);
  assert.equal(rows.find((r) => r.cwd === 'relative').empty, undefined);
});

test('AgentsSource: only a missing transcript makes a row empty; any other read error leaves it as it is', async () => {
  const cfg = h.tempDir();
  const cwd = path.join(h.REPO, 'work', 'repo');
  const src = new sources.AgentsSource(() => 'claude', { table: tableOf({}), configDir: cfg, runner: async () => JSON.stringify([{ kind: 'interactive', sessionId: SID, cwd }]) });
  const original = fs.promises.stat;
  try {
    for (const [code, empty] of [['ENOENT', true], ['ENOTDIR', true], ['EACCES', undefined], ['EBUSY', undefined], ['EPERM', undefined]]) {
      fs.promises.stat = async () => { throw Object.assign(new Error(code), { code }); };
      const [row] = rowsOf(await src.list());
      assert.equal(row.empty, empty, code);
      assert.equal(row.lastActivity, undefined, code);
    }
  } finally {
    fs.promises.stat = original;
  }
});

test('AgentsSource: another window is recognised through the registry (same start key), with the command line as the fallback', async () => {
  const cfg = h.tempDir();
  const cwd = path.join(h.REPO, 'work', 'repo');
  const sid = (n) => `${String(n).repeat(8)}-2222-4333-8444-555555555555`;
  const agents = [
    { kind: 'interactive', pid: 100, sessionId: sid(1), cwd },
    { kind: 'interactive', pid: 200, sessionId: sid(2), cwd },
    { kind: 'interactive', pid: 300, sessionId: sid(3), cwd },
    { kind: 'interactive', pid: 400, sessionId: sid(4), cwd },
    { kind: 'background', id: '99ee0aa8', pid: 500, sessionId: sid(5), cwd },
  ];
  const P = h.fakePid;
  const table = tableOf({
    100: { ppid: P(70), command: 'claude', startKey: 'K100' }, [P(70)]: { ppid: P(1), command: 'Code Helper (Plugin) --type=utility', startKey: 'H70' },
    200: { ppid: P(71), command: 'claude', startKey: 'K200' }, [P(71)]: { ppid: P(1), command: 'Code Helper (Plugin) --type=utility', startKey: 'H71-NEW' },
    300: { ppid: P(72), command: 'claude', startKey: 'K300' }, [P(72)]: { ppid: P(1), command: 'node --type=extensionHost', startKey: 'H72' },
    400: { ppid: P(73), command: 'claude', startKey: 'K400' }, [P(73)]: { ppid: P(1), command: 'pty host', startKey: 'H73' },
    500: { ppid: P(70), command: 'claude --bg', startKey: 'K500' },
  });
  const windows = async () => [{ pid: P(70), startKey: 'H70' }, { pid: P(71), startKey: 'H71-OLD' }, { pid: P(73), startKey: 'WRONG' }, { pid: 'x', startKey: 1 }, null];
  const src = new sources.AgentsSource(() => 'claude', { table, configDir: cfg, runner: async () => JSON.stringify(agents), windows });
  const rows = await src.list();
  const by = (n) => rows.find((r) => r.sessionId === sid(n));
  assert.equal(by(1).inOtherWindow, true, 'parent is a registered host with the same start key');
  assert.equal(by(2).inOtherWindow, undefined, 'registered pid, but another process now (start key differs)');
  assert.equal(by(3).inOtherWindow, true, 'fallback: --type=extensionHost on the command line');
  assert.equal(by(4).inOtherWindow, undefined, 'a terminal host (not registered, start key mismatch) is not a window');
  assert.equal(by(5).inOtherWindow, undefined, 'background sessions are never marked');
  const none = new sources.AgentsSource(() => 'claude', { table, configDir: cfg, runner: async () => JSON.stringify(agents) });
  assert.equal((await none.list()).find((r) => r.sessionId === sid(1)).inOtherWindow, undefined, 'without a registry nothing changes');
  const broken = new sources.AgentsSource(() => 'claude', { table, configDir: cfg, runner: async () => JSON.stringify(agents), windows: async () => { throw new Error('unreadable'); } });
  assert.equal((await broken.list()).find((r) => r.sessionId === sid(3)).inOtherWindow, true, 'a failing registry falls back to the command line');
  const syncList = new sources.AgentsSource(() => 'claude', { table, configDir: cfg, runner: async () => JSON.stringify(agents), windows: () => [{ pid: P(70), startKey: 'H70' }] });
  assert.equal((await syncList.list()).find((r) => r.sessionId === sid(1)).inOtherWindow, true, 'a synchronous provider works too');
});

test('AgentsSource.list({ maxAgeMs }): a young result is returned as it is, an old one is listed again', async () => {
  const cfg = h.tempDir();
  const clock = { now: 1000 };
  const { runner, calls } = fakeRunner([{ kind: 'interactive', sessionId: SID, cwd: path.join(h.REPO, 'w') }]);
  const src = new sources.AgentsSource(() => 'claude', { table: tableOf({}), configDir: cfg, runner, clock: () => clock.now });
  const first = await src.list();
  assert.equal(calls.length, 1);
  clock.now += 999;
  assert.equal(await src.list({ maxAgeMs: 1000 }), first, 'younger than 1 s: the same array');
  assert.equal(calls.length, 1);
  clock.now += 1;
  const second = await src.list({ maxAgeMs: 1000 });
  assert.notEqual(second, first, 'exactly 1 s old: listed again');
  assert.equal(calls.length, 2);
  await src.list({ maxAgeMs: 0 });
  await src.list();
  assert.equal(calls.length, 4, 'no maxAgeMs: always a fresh listing');
  assert.equal(await new sources.AgentsSource(() => 'claude', { table: tableOf({}), configDir: cfg, runner }).list({ maxAgeMs: 5000 }).then((r) => r.length), 1, 'nothing cached yet: lists');
});

test('AgentsSource: a listing is as old as the CLI\'s answer, not the end of the process snapshot after it (a slow Windows query)', async () => {
  const cfg = h.tempDir();
  const clock = { now: 1000 };
  let snapshotMs = 1500;
  const { runner, calls } = fakeRunner([{ id: 'aa000001', sessionId: SID, kind: 'background', state: 'done', status: 'idle', pid: 42, cwd: '/w' }]);
  const table = { snapshot: async () => { clock.now += snapshotMs; return new Map(); } };
  const src = new sources.AgentsSource(() => 'claude', { table, configDir: cfg, runner, clock: () => clock.now });
  await src.list();
  assert.equal(calls.length, 1);
  await src.listLight({ maxAgeMs: 1000 });
  assert.equal(calls.length, 2, 'the CLI answered 1.5 s ago: too old for a 1 s light read');
  await src.list();
  assert.equal(calls.length, 3);
  await src.list({ maxAgeMs: 1000 });
  assert.equal(calls.length, 4, 'and too old for a 1 s full read');
  snapshotMs = 500;
  await src.list();
  clock.now += 499;
  await src.listLight({ maxAgeMs: 1000 });
  await src.list({ maxAgeMs: 1000 });
  assert.equal(calls.length, 5, 'answered 999 ms ago: young enough for both');
  clock.now += 1;
  await src.listLight({ maxAgeMs: 1000 });
  assert.equal(calls.length, 6, 'answered exactly 1 s ago: listed again');
});

test('readJobState: validated folder and file, size cap, unchanged-file shortcut, no input text in failures', async () => {
  const cfg = h.tempDir();
  const put = (id, body) => {
    fs.mkdirSync(path.join(cfg, 'jobs', id), { recursive: true });
    fs.writeFileSync(path.join(cfg, 'jobs', id, 'state.json'), body);
  };
  put('99ee0aa8', JSON.stringify({ state: 'done', providerEnv: { K: MARKER } }));
  const read = await sources.readJobState(cfg, '99ee0aa8');
  assert.equal(read.job.state, 'done');
  assert.equal(typeof read.mtimeMs, 'number');
  const same = await sources.readJobState(cfg, '99ee0aa8', { cachedMtimeMs: read.mtimeMs });
  assert.deepEqual(same, { mtimeMs: read.mtimeMs, job: undefined }, 'unchanged: not read again');
  assert.equal((await sources.readJobState(cfg, '99ee0aa8', { cachedMtimeMs: read.mtimeMs - 1 })).job.state, 'done');
  put('aaaaaaaa', 'x'.repeat(sources.MAX_STATE_BYTES + 1));
  put('bbbbbbbb', 'x'.repeat(sources.MAX_STATE_BYTES));
  put('cccccccc', '{"x": "sk-ant-FRAGMENT');
  put('dddddddd', '[1,2]');
  put('eeeeeeee', 'null');
  for (const id of ['aaaaaaaa', 'bbbbbbbb', 'cccccccc', 'dddddddd', 'eeeeeeee']) {
    const got = await sources.readJobState(cfg, id);
    assert.equal(got, undefined, id);
  }
  for (const bad of ['../x', '', undefined, 'zz', '99ee0aa8/..', 'ffffffff']) assert.equal(await sources.readJobState(cfg, bad), undefined, String(bad));
});

test('jobSharesFolder: true only for a readable state that says bgIsolation "none"; a worktree, an absent or empty value, a missing or broken state is false', async () => {
  const { jobSharesFolder } = require('../../src/core/sources');
  const config = h.tempDir();
  const write = (id, body) => {
    fs.mkdirSync(path.join(config, 'jobs', id), { recursive: true });
    if (body !== undefined) fs.writeFileSync(path.join(config, 'jobs', id, 'state.json'), typeof body === 'string' ? body : JSON.stringify(body));
  };
  write('a1a1a1a1', { bgIsolation: 'none' });
  write('b2b2b2b2', {});
  write('c3c3c3c3', { bgIsolation: '' });
  write('a7a7a7a7', { cliVersion: '2.1.348' });
  write('b8b8b8b8', { bgIsolation: null });
  write('d4d4d4d4', { bgIsolation: 'worktree' });
  write('e5e5e5e5', '{broken');
  write('f6f6f6f6', undefined);
  const answers = {};
  for (const id of ['a1a1a1a1', 'b2b2b2b2', 'c3c3c3c3', 'a7a7a7a7', 'b8b8b8b8', 'd4d4d4d4', 'e5e5e5e5', 'f6f6f6f6', '00000000', 'not-a-job']) answers[id] = await jobSharesFolder(config, id);
  assert.deepEqual(answers, {
    a1a1a1a1: true, b2b2b2b2: false, c3c3c3c3: false, a7a7a7a7: false, b8b8b8b8: false, d4d4d4d4: false, e5e5e5e5: false, f6f6f6f6: false, '00000000': false, 'not-a-job': false,
  });
});

test('AgentsSource.list({ startedAfter }): a run in flight that began earlier is not joined, a result from before is not reused, a run that began after is', async () => {
  const cfg = h.tempDir();
  const clock = { now: 1000 };
  const gates = [];
  const calls = [];
  // Each listing waits for the test to release it, and answers what the machine looks like when it began.
  const runner = (file, args, opts) => new Promise((resolve) => {
    const n = calls.push(clock.now);
    gates.push(() => resolve(JSON.stringify([{ kind: 'interactive', sessionId: SID, cwd: path.join(h.REPO, 'w'), name: `listing ${n}` }])));
  });
  const src = new sources.AgentsSource(() => 'claude', { table: tableOf({}), configDir: cfg, runner, clock: () => clock.now });
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const early = src.list();
  await tick();
  assert.equal(calls.length, 1);
  clock.now = 1500;
  const late = src.list({ startedAfter: 1500 });
  await tick();
  assert.equal(calls.length, 1, 'the new run waits for the one in flight');
  gates[0]();
  for (let attempts = 0; calls.length < 2 && attempts < 500; attempts += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls.length, 2, 'then a new run begins');
  gates[1]();
  assert.equal((await early)[0].name, 'listing 1');
  assert.equal((await late)[0].name, 'listing 2', 'the listing that began after 1500, not the one in flight at that time');
  // A result is reused for maxAgeMs only when it began at or after startedAfter.
  clock.now = 1600;
  const reused = src.list({ maxAgeMs: 1000, startedAfter: 1500 });
  assert.equal((await reused)[0].name, 'listing 2', 'began at 1500: fresh enough');
  assert.equal(calls.length, 2);
  const stale = src.list({ maxAgeMs: 1000, startedAfter: 1501 });
  await tick();
  assert.equal(calls.length, 3, 'began at 1500, before 1501: listed again');
  gates[2]();
  assert.equal((await stale)[0].name, 'listing 3');
  // A run in flight that began at or after startedAfter is joined.
  const first = src.list({ startedAfter: 1600 });
  const second = src.list({ startedAfter: 1600 });
  await tick();
  assert.equal(calls.length, 4, 'two callers, one run');
  gates[3]();
  assert.equal(await first, await second);
});

test('AgentsSource.list({ startedAfter }): a failing run that was waited for does not fail the caller, which lists on its own', async () => {
  const cfg = h.tempDir();
  const clock = { now: 10 };
  let n = 0;
  const runner = async () => {
    n += 1;
    if (n === 1) {
      await new Promise((resolve) => setImmediate(resolve));
      throw new Error('claude agents failed');
    }
    return JSON.stringify([{ kind: 'interactive', sessionId: SID, cwd: path.join(h.REPO, 'w') }]);
  };
  const src = new sources.AgentsSource(() => 'claude', { table: tableOf({}), configDir: cfg, runner, clock: () => clock.now });
  const early = src.list().catch((e) => e.message);
  await new Promise((resolve) => setImmediate(resolve));
  clock.now = 20;
  const rows = await src.list({ startedAfter: 20 });
  assert.equal(rows.length, 1);
  assert.equal(await early, 'claude agents failed');
  assert.equal(n, 2);
});

test('AgentsSource.list: when the process query fails every row of the listing says its panel state is unknown, and a readable table never does', async () => {
  const cfg = h.tempDir();
  const cwd = path.join(h.REPO, 'w');
  const agents = [
    { kind: 'interactive', pid: 100, sessionId: SID, cwd },
    { kind: 'background', id: 'ab12cd34', pid: 200, sessionId: '33333333-2222-4333-8444-555555555555', cwd },
  ];
  const timeout = async () => { throw Object.assign(new Error('timed out after 10000 ms'), { code: 'ETIMEDOUT' }); };
  const failing = new sources.AgentsSource(() => 'claude', { table: { snapshot: timeout }, configDir: cfg, runner: fakeRunner(agents).runner });
  const rows = await failing.list();
  assert.equal(rows.length, 2);
  assert.equal(rows.every((r) => r.panelUnknown === true), true, 'every row is flagged');
  assert.equal(rows.every((r) => r.inPanel === undefined && r.inOtherWindow === undefined), true, 'and none is marked');
  assert.equal(model.panelStateUnknown(rows), true);
  const readable = new sources.AgentsSource(() => 'claude', { table: tableOf({ 100: { ppid: 1, command: 'claude', startKey: 'K1' } }), configDir: cfg, runner: fakeRunner(agents).runner });
  const ok = await readable.list();
  assert.equal(ok.some((r) => 'panelUnknown' in r), false, 'a table that answers, even without a pid, is not a failure');
  assert.equal(model.panelStateUnknown(ok), false);
  const noPid = [{ kind: 'background', id: 'ab12cd35', sessionId: SID, cwd }];
  const asksAboutPids = async (pids) => (pids.length ? timeout() : new Map());
  const none = new sources.AgentsSource(() => 'claude', { table: { snapshot: asksAboutPids }, configDir: cfg, runner: fakeRunner(noPid).runner });
  assert.equal(model.panelStateUnknown(await none.list()), false, 'no process listed: nothing is asked, so nothing is unknown');
});

test('panelStateUnknown: only a row flagged true counts; no rows or no list is known', () => {
  assert.equal(model.panelStateUnknown([]), false);
  assert.equal(model.panelStateUnknown(undefined), false);
  assert.equal(model.panelStateUnknown([{}, { panelUnknown: false }, { panelUnknown: 'yes' }]), false);
  assert.equal(model.panelStateUnknown([{}, { panelUnknown: true }]), true);
});

test('AgentsSource.listLight (audit B6): the CLI listing alone, no process snapshot and no other-window read; one run for concurrent calls; a young listing is reused', async () => {
  const { runner, calls } = fakeRunner([{ id: 'aa000001', sessionId: SID, kind: 'background', pid: 42, cwd: '/w', state: 'blocked', status: 'idle' }]);
  const table = tableOf([]);
  let windows = 0;
  let now = 1000;
  const src = new sources.AgentsSource(() => 'claude', { table, runner, windows: () => { windows += 1; return []; }, clock: () => now });
  const [a, b] = await Promise.all([src.listLight(), src.listLight()]);
  assert.equal(calls.length, 1, 'concurrent calls share one run');
  assert.deepEqual([a.length, b.length, a[0].id], [1, 1, 'aa000001']);
  assert.deepEqual(table.calls, [], 'no process snapshot');
  assert.equal(windows, 0);
  assert.deepEqual(calls[0].args, ['agents', '--json', '--all']);
  now += 1500;
  await src.listLight({ maxAgeMs: 2000 });
  assert.equal(calls.length, 1, 'younger than maxAgeMs: reused');
  now += 600;
  await src.listLight({ maxAgeMs: 2000 });
  assert.equal(calls.length, 2, 'older: a new run');
  await src.list();
  await src.listLight({ maxAgeMs: 2000 });
  assert.equal(calls.length, 3, 'a full listing that is young enough serves the light read');
});

test('AgentsSource.listLight: the newer answer is reused, also when an older full listing ends its reads after it', async () => {
  let now = 1000;
  let state = 'working';
  let release;
  const calls = [];
  const runner = async () => { calls.push(state); return JSON.stringify([{ id: 'aa000001', sessionId: SID, kind: 'background', pid: 42, cwd: '/w', state, status: state === 'working' ? 'busy' : 'idle' }]); };
  const table = { snapshot: () => new Promise((resolve) => { release = () => resolve(new Map()); }) };
  const src = new sources.AgentsSource(() => 'claude', { table, configDir: h.tempDir(), runner, clock: () => now });
  const reading = async () => { release = undefined; const full = src.list(); while (!release) await new Promise(setImmediate); return { full }; };
  const reused = async () => (await src.listLight({ maxAgeMs: 2500 }))[0].state;

  const older = await reading();
  now += 100;
  state = 'done';
  await src.listLight();
  release();
  assert.equal((await older.full)[0].state, 'working', 'the full listing asked before the turn ended');
  now += 100;
  assert.equal(await reused(), 'done');

  state = 'working';
  const newer = await reading();
  release();
  await newer.full;
  assert.equal(await reused(), 'working', 'the full listing is the newer one now');
  assert.equal(calls.length, 3, 'no reuse asked the CLI');
});

/** An AgentsSource on a clock and one row, with its files watched: `row` is what the CLI lists, `dead` the processes that ended. */
function settledSource(row = {}) {
  const s = { now: 1000, watched: true, dead: new Set(), row: { id: 'aa000001', sessionId: SID, kind: 'background', pid: 42, cwd: '/w', state: 'done', status: 'idle', ...row }, calls: 0, fails: false };
  const runner = async () => { s.calls += 1; if (s.fails) throw new Error('boom'); return JSON.stringify([s.row]); };
  s.src = new sources.AgentsSource(() => 'claude', { table: tableOf({}), configDir: h.tempDir(), runner, clock: () => s.now, watched: () => s.watched, isAlive: (pid) => pid === 42 && !s.dead.has(pid) });
  return s;
}

test('AgentsSource: a poll of five seconds lists at most once a minute while nothing works, and each time while something does', async () => {
  for (const [row, atMost, atLeast] of [[{}, 10, 9], [{ state: 'blocked', status: 'waiting', waitingFor: 'permission prompt' }, 10, 9], [{ state: 'working', status: 'busy' }, 120, 120]]) {
    const s = settledSource(row);
    let shown;
    for (let turn = 0; turn < 120; turn += 1) {
      if (!s.src.atRest(shown)) shown = await s.src.list();
      // The chat panel's own clocks beside it, one of a read-only chat (5 s) and one of a live chat (20 s).
      await s.src.listLight({ maxAgeMs: s.src.timedAge(5000) });
      if (turn % 4 === 0) await s.src.listLight({ maxAgeMs: s.src.timedAge(60000) });
      s.now += 5000;
    }
    assert.ok(s.calls <= atMost && s.calls >= atLeast, `${row.status || 'idle'}: ${s.calls} listings in ten minutes`);
  }
});

test('AgentsSource.atRest: any sign of a change ends the rest', async () => {
  const signs = {
    'a file was written': (s) => s.src.changed(),
    'the process was killed': (s) => s.dead.add(42),
    'the files are watched no more': (s) => { s.watched = false; },
    'a newer light listing': async (s) => { await s.src.listLight(); },
    'a minute passed': (s) => { s.now += 59999; },
    'the clock was set back': (s) => { s.now -= 10; },
    'a listing failed': async (s) => { s.fails = true; await assert.rejects(s.src.list()); },
  };
  for (const [what, act] of Object.entries(signs)) {
    const s = settledSource();
    const shown = await s.src.list();
    s.now += 1;
    assert.equal(s.src.atRest(shown), true, `before: ${what}`);
    assert.equal(s.src.atRest([...shown]), false, 'the views show another listing');
    await act(s);
    assert.equal(s.src.atRest(shown), false, what);
  }
  const s = settledSource({ pid: 7 });
  const shown = await s.src.list();
  s.now += 1;
  assert.equal(s.src.atRest(shown), true, 'a process that was gone when it was listed is no news');
  assert.equal(s.src.timedAge(5000), 120000);
  s.src.changed();
  assert.equal(s.src.timedAge(5000), 5000);
});

test('AgentsSource.atRest: a write during a listing is not in it', async () => {
  const s = settledSource();
  const run = s.src.list();
  s.src.changed();
  const shown = await run;
  s.now += 1;
  assert.equal(s.src.atRest(shown), false);
});

test('AgentsSource.listLight: a failing CLI rejects (the caller bounds it) and leaves nothing cached', async () => {
  let fail = true;
  const runner = async () => { if (fail) throw new Error('cli down'); return '[]'; };
  const src = new sources.AgentsSource(() => 'claude', { table: tableOf([]), runner });
  await assert.rejects(src.listLight({ maxAgeMs: 5000 }));
  fail = false;
  assert.deepEqual(await src.listLight({ maxAgeMs: 5000 }), []);
});

test('a row of a forked conversation carries forkedFrom from the head of its transcript; others and empty chats do not', async () => {
  const configDir = h.tempDir('forks-');
  const cwd = path.join(configDir, 'work');
  const [parent, child, plain] = ['1', '2', '3'].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
  const dir = path.join(configDir, 'projects', model.encodeProjectDir(cwd));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${child}.jsonl`), `${JSON.stringify({ type: 'attachment', forkedFrom: { sessionId: parent } })}\n`);
  fs.writeFileSync(path.join(dir, `${plain}.jsonl`), `${JSON.stringify({ type: 'user', uuid: plain })}\n`);
  const source = new sources.AgentsSource(() => 'claude', { configDir });
  const row = (sessionId) => source.withForks({ sessionId, cwd });
  assert.deepEqual((await row(child)).forkedFrom, [parent]);
  assert.deepEqual((await row(child)).forkedFrom, [parent], 'kept');
  assert.equal('forkedFrom' in (await row(plain)), false);
  assert.equal('forkedFrom' in (await row(parent)), false, 'no transcript');
  source.forgetForksNotIn([{ sessionId: plain }]);
  assert.deepEqual([...source.forks.keys()], [plain]);
});

test('security: a fresh light listing waits out a run already in flight and reads again; other callers share a run', async () => {
  const pending = [];
  const src = new sources.AgentsSource(() => 'claude', { table: tableOf([]), runner: () => new Promise((resolve) => pending.push(resolve)) });
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const row = (state) => JSON.stringify([{ id: 'aa000001', sessionId: SID, kind: 'background', pid: 42, cwd: '/w', state }]);
  const older = src.listLight();
  const fresh = [src.listLight({ fresh: true }), src.listLight({ fresh: true })];
  const shared = src.listLight();
  await tick();
  assert.equal(pending.length, 1);
  pending[0](row('working'));
  await tick();
  assert.equal(pending.length, 2, 'one new run for both fresh reads');
  pending[1](row('blocked'));
  assert.deepEqual([(await older)[0].state, (await shared)[0].state], ['working', 'working']);
  assert.deepEqual((await Promise.all(fresh)).map((rows) => rows[0].state), ['blocked', 'blocked']);
});

test('AgentsSource: an idle job listed working carries its count of running background tasks, in both listings', async () => {
  const cfg = h.tempDir();
  const cwd = path.join(h.REPO, 'work', 'repo');
  const launch = { type: 'user', timestamp: '2026-12-25T10:00:00.000Z', message: { role: 'user', content: [] }, toolUseResult: { backgroundTaskId: 'b1' } };
  h.writeJsonl(sources.transcriptOf(SID, cwd, cfg), [h.user('go'), launch]);
  h.writeJsonl(sources.transcriptOf(SID2, cwd, cfg), [h.user('<command-name>/rename</command-name>')]);
  const row = (id, sessionId, extra) => ({ id, sessionId, kind: 'background', cwd, pid: 42, state: 'working', status: 'idle', ...extra });
  const { runner } = fakeRunner([row('aa000001', SID), row('aa000002', SID2)]);
  const src = new sources.AgentsSource(() => 'claude', { table: tableOf({}), configDir: cfg, runner });
  for (const rows of [await src.listLight(), await src.list()]) {
    assert.deepEqual(rows.map((r) => [r.pendingTasks, model.stateOf(r)]), [[1, 'working'], [undefined, 'done']]);
  }
});

test('AgentsSource.listLight: a fresh read (before a keystroke) reads no transcript; it reuses the last count', async () => {
  const cfg = h.tempDir();
  const cwd = path.join(h.REPO, 'work', 'repo');
  const file = sources.transcriptOf(SID, cwd, cfg);
  const launch = { type: 'user', timestamp: '2026-12-25T10:00:00.000Z', message: { role: 'user', content: [] }, toolUseResult: { backgroundTaskId: 'b1' } };
  h.writeJsonl(file, [h.user('go'), launch]);
  const { runner } = fakeRunner([{ id: 'aa000001', sessionId: SID, kind: 'background', cwd, pid: 42, state: 'working', status: 'idle' }]);
  const src = new sources.AgentsSource(() => 'claude', { table: tableOf({}), configDir: cfg, runner });
  const counts = async (options) => (await src.listLight(options)).map((r) => r.pendingTasks);
  assert.deepEqual(await counts({ fresh: true }), [undefined], 'nothing counted yet, and it does not count now');
  assert.deepEqual(await counts(), [1]);
  fs.rmSync(file);
  assert.deepEqual(await counts({ fresh: true }), [1], 'the last count, with no read of the file');
  assert.deepEqual(await counts({ maxAgeMs: 60000 }), [undefined], 'any other read counts again');
  assert.deepEqual(await counts({ fresh: true }), [undefined]);
});
