'use strict';
// Contract tests: the data shapes of Claude Code that Familiar reads but Claude Code does not document (agent rows of
// `claude agents --json --all`, `jobs/<id>/state.json`, transcript records), recorded in `test/fixtures/claude-2.1.348/`
// (see its PROVENANCE.md). Part 1 feeds the fixtures through the real parsers and pins what they return. Part 2 breaks the
// contract one field at a time (rename it, remove it), generated from the lists below, and requires that Familiar never
// throws, keeps a degraded row, and never decides to stop, kill or `claude rm` something because a field went missing.
// Cases the code does not survive safely are `test.todo` with the reason, not silent behaviour changes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const sources = require('../../src/core/sources');
const model = require('../../src/core/model');
const tasks = require('../../src/core/tasks');
const projects = require('../../src/core/projects');
const host = require('../../src/core/host');
const { SearchIndex } = require('../../src/core/search');
const h = require('./helpers');

test.after(h.cleanup);

const FIXTURES = path.join(h.REPO, 'test', 'fixtures', 'claude-2.1.348');
const CWD_PLACEHOLDER = '@@CWD@@';
// An absolute folder on every OS (a bare `/work` is not absolute for the validators on Windows).
const CWD = path.join(h.REPO, 'work', 'demo');
const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const MINUTE = 60000;
const FILE_TIME = T0 + 120 * MINUTE;
const sid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// Session ids of the fixtures, by role. The first six are jobs (ids `aa00000N`, N = their number), 7 and 8 chat-panel chats.
const S = { done: sid(1), stopped: sid(2), blocked: sid(3), working: sid(4), isolated: sid(5), dialog: sid(6), panel: sid(7), newPanel: sid(8), parent: sid(9), child: sid(10), interrupted: sid(11), asks: sid(12), failed: sid(13), apiError: sid(14) };
const JOB = { done: 'aa000001', stopped: 'aa000002', blocked: 'aa000003', working: 'aa000004', isolated: 'aa000005', dialog: 'aa000006' };
const ROW_NAMES = ['done', 'stopped', 'blocked', 'working', 'isolated', 'dialog', 'panel', 'newPanel'];
const roleOf = (sessionId) => Object.keys(S).find((k) => S[k] === sessionId);

// ---------------------------------------------------------------------------------------------------------------------
// Fixture loading and the fake config folder

// The recorded pids of the fixtures (4243 to 4248) are replaced when they are loaded by pids that are not this process, its parent
// or alive (`fakePid`): a runner whose own pid is one of the recorded numbers would otherwise be taken for a process of the fixtures.
const PID = Object.fromEntries([4243, 4244, 4246, 4247, 4248].map((n) => [n, h.fakePid(n)]));

const readFixture = (rel) => fs.readFileSync(path.join(FIXTURES, rel), 'utf8').replaceAll(CWD_PLACEHOLDER, JSON.stringify(CWD).slice(1, -1));
const readJson = (rel) => JSON.parse(readFixture(rel));

/** The fixtures as plain data: `{ agents, jobs: { <job id>: state }, transcripts: { <session id>: [record] } }`. */
function loadFixtures() {
  const jobs = Object.fromEntries(fs.readdirSync(path.join(FIXTURES, 'jobs')).map((id) => [id, readJson(`jobs/${id}/state.json`)]));
  const transcripts = {};
  for (const name of fs.readdirSync(path.join(FIXTURES, 'transcripts')).filter((n) => n.endsWith('.jsonl'))) {
    transcripts[name.slice(0, -'.jsonl'.length)] = readFixture(`transcripts/${name}`).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  }
  return { agents: readJson('agents.json').map((r) => (r.pid in PID ? { ...r, pid: PID[r.pid] } : r)), jobs, transcripts };
}
const PRISTINE = loadFixtures();
const fresh = () => structuredClone(PRISTINE);

/** A fake config folder holding the jobs and transcripts of `fx`; the fork's transcript is newer than its original's. */
function materialise(fx) {
  const cfg = h.tempDir('contract-');
  for (const [id, state] of Object.entries(fx.jobs)) {
    fs.mkdirSync(path.join(cfg, 'jobs', id), { recursive: true });
    fs.writeFileSync(path.join(cfg, 'jobs', id, 'state.json'), JSON.stringify(state));
  }
  for (const [sessionId, records] of Object.entries(fx.transcripts)) {
    h.writeJsonl(path.join(cfg, 'projects', model.encodeProjectDir(CWD), `${sessionId}.jsonl`), records, FILE_TIME + (sessionId === S.child ? MINUTE : 0));
  }
  return cfg;
}
const transcriptFile = (cfg, sessionId) => path.join(cfg, 'projects', model.encodeProjectDir(CWD), `${sessionId}.jsonl`);

/** A process table like host.ProcessTable over the pids of the fixtures: two chat-panel chats (this window's and another's) and three jobs. */
const fakeTable = () => {
  const rows = {
    [PID[4243]]: { ppid: h.fakePid(1), command: 'claude --bg', startKey: 'K4243' },
    [PID[4244]]: { ppid: h.fakePid(1), command: 'claude --bg', startKey: 'K4244' },
    [PID[4246]]: { ppid: h.fakePid(1), command: 'claude --bg', startKey: 'K4246' },
    [PID[4247]]: { ppid: process.pid, command: 'claude', startKey: 'K4247' },
    [PID[4248]]: { ppid: h.fakePid(77), command: 'claude', startKey: 'K4248' },
    [h.fakePid(77)]: { ppid: 1, command: 'code --type=extensionHost', startKey: 'K77' },
  };
  return {
    async snapshot(pids) {
      const out = new Map();
      for (const p of pids.filter((x) => rows[x])) {
        out.set(p, rows[p]);
        if (rows[rows[p].ppid]) out.set(rows[p].ppid, rows[rows[p].ppid]);
      }
      return out;
    },
  };
};
const BASE_PIDS = new Set(Object.values(PID));

/** `claude agents --json --all` answering `agents`, listed through the real AgentsSource over config folder `cfg`. */
async function listAgents(agents, cfg, table = fakeTable()) {
  const src = new sources.AgentsSource(() => 'claude', { table, configDir: cfg, runner: async () => JSON.stringify(agents) });
  return { rows: await src.list(), table };
}

/** What ProjectsSource and SearchIndex make of the transcripts in `cfg`, by session role. */
async function listTranscripts(cfg) {
  const rows = await new projects.ProjectsSource({ configDir: cfg }).list([CWD]);
  const index = new SearchIndex();
  const views = {};
  for (const r of rows) {
    views[roleOf(r.sessionId)] = { title: r.title, firstPrompt: r.firstPrompt, endState: r.endState, forkedFrom: r.forkedFrom, rewoundTo: r.rewoundTo, messages: (await index.messages(r.file)).length };
  }
  return views;
}

// ---------------------------------------------------------------------------------------------------------------------
// Breaking the contract: remove or rename one field

const MODES = ['remove', 'rename'];
// The exact-effect tables below are written for remove and rename; a changed type is held to the invariants only (`retype` loops).
const RETYPE = 'retype';
const WILDCARD = '[]';

/** Calls `fn(parent, key)` for the property at `segments` below `node`; `[]` walks the elements of an array. */
function walk(node, segments, fn) {
  const [head, ...rest] = segments;
  if (head === WILDCARD) {
    if (Array.isArray(node)) for (const el of node) walk(el, rest, fn);
    return;
  }
  if (!node || typeof node !== 'object' || Array.isArray(node)) return;
  if (rest.length === 0) {
    if (head in node) fn(node, head);
    return;
  }
  if (node[head] !== undefined) walk(node[head], rest, fn);
}

/** A value of another JSON type than `value`: a string becomes a number (`n`, different for each property, so retyped ids stay distinct), anything else becomes its JSON text. */
const retyped = (value, n) => (typeof value === 'string' ? n : JSON.stringify(value));

/**
 * Removes the property at `segments` below every object of `roots`, renames it (`x` becomes `xRenamed`), or gives it a value of
 * another type (`retype`: a string becomes a number, a number, boolean, array or object becomes its JSON text); returns how many it changed.
 */
function breakField(roots, segments, mode) {
  let changed = 0;
  for (const root of roots) {
    walk(root, segments, (parent, key) => {
      changed += 1;
      if (mode === 'retype') {
        parent[key] = retyped(parent[key], 1000 + changed);
        return;
      }
      if (mode === 'rename') parent[`${key}Renamed`] = parent[key];
      delete parent[key];
    });
  }
  return changed;
}

/** Removes the tag pair `<tag>...</tag>` markers from every string of `node`, or renames them `<tagx>`; returns `{ node, changed }`. */
function breakTag(node, tag, mode) {
  let changed = 0;
  const edit = (s) => {
    const out = mode === 'remove' ? s.replaceAll(`<${tag}>`, '').replaceAll(`</${tag}>`, '') : s.replaceAll(`<${tag}>`, `<${tag}x>`).replaceAll(`</${tag}>`, `</${tag}x>`);
    if (out !== s) changed += 1;
    return out;
  };
  const go = (v) => (typeof v === 'string' ? edit(v) : Array.isArray(v) ? v.map(go) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, go(x)])) : v);
  return { node: go(node), changed };
}

// ---------------------------------------------------------------------------------------------------------------------
// Part 1: the recorded shapes through the real parsers

test('fixtures: agent rows, job states and transcripts are present and synthetic', () => {
  assert.equal(PRISTINE.agents.length, ROW_NAMES.length);
  assert.deepEqual(PRISTINE.agents.map((r) => r.kind), ['background', 'background', 'background', 'background', 'background', 'background', 'interactive', 'interactive']);
  assert.deepEqual(Object.keys(PRISTINE.jobs).sort(), Object.values(JOB).sort());
  assert.equal(Object.keys(PRISTINE.transcripts).length, 8);
  for (const state of Object.values(PRISTINE.jobs)) assert.deepEqual(state.providerEnv, {}, 'no environment value is ever recorded');
});

test('AgentsSource over the recorded rows: state, marks, summary, recency and the transcript check', async () => {
  const cfg = materialise(fresh());
  const { rows } = await listAgents(PRISTINE.agents, cfg);
  assert.equal(rows.length, 8);
  assert.deepEqual(rows.map((r) => model.stateOf(r)), ['done', 'stopped', 'waiting', 'working', 'done', 'waiting', 'panel', 'panel']);
  const by = Object.fromEntries(ROW_NAMES.map((name, i) => [name, rows[i]]));
  assert.equal(by.blocked.startKey, 'K4243');
  assert.equal(by.working.startKey, 'K4244');
  assert.equal(by.panel.inPanel, true);
  assert.equal(by.newPanel.inOtherWindow, true);
  assert.equal(by.done.startKey, undefined, 'a finished job has no process');
  assert.equal(by.done.summary, 'Fixture result of the done job.');
  assert.equal(by.stopped.summary, 'Fixture detail of the stopped job.', 'no result: the detail');
  assert.equal(by.blocked.summary, 'Which fixture option do you want?', 'as recorded the file says working (not blocked) next to its question; the row waits, so the question wins (F4)');
  assert.equal(by.dialog.summary, 'Approve the fixture folder.', 'a file that says blocked shows its open question');
  assert.equal(by.working.summary, 'Fixture step in progress.');
  assert.equal(by.done.updatedAt, Date.parse('2026-12-01T10:05:00.000Z'), 'lastTerminalAt wins');
  assert.equal(by.blocked.updatedAt, Date.parse('2026-12-01T10:04:00.000Z'), 'updatedAt when there is no lastTerminalAt');
  assert.equal(by.done.lastActivity, FILE_TIME, 'the transcript write time');
  assert.equal(by.stopped.empty, true, 'no transcript on disk: no message was sent');
  assert.equal(by.working.empty, undefined);
  assert.equal(by.panel.summary, undefined, 'only background rows carry a job summary');
  assert.deepEqual(rows.map((r) => model.labelOf(r)), ['fixture done job', 'fixture stopped job', 'fixture blocked job', 'fixture working job', 'fixture isolated job', 'fixture dialog job', 'fixture panel chat', 'fixture newPanel chat']);
  assert.equal(model.isRunningJob(by.working) && model.isRunningJob(by.blocked) && model.isRunningJob(by.dialog), true);
  assert.equal([by.done, by.stopped, by.isolated].some((r) => model.isRunningJob(r)), false);
});

test('jobSharesFolder over the recorded states: only a job whose state says bgIsolation "none" may be given to claude rm', async () => {
  const cfg = materialise(fresh());
  const verdicts = {};
  for (const [name, id] of Object.entries(JOB)) verdicts[name] = await sources.jobSharesFolder(cfg, id);
  assert.deepEqual(verdicts, { done: true, stopped: false, blocked: true, working: true, isolated: false, dialog: true });
  assert.equal(PRISTINE.jobs[JOB.stopped].bgIsolation, undefined, 'the stopped job has no bgIsolation key (a recorded case: 2 of 16 real jobs): it is kept, not removed');
  assert.equal(await sources.jobSharesFolder(cfg, 'aa0000ff'), false, 'no state file');
});

test('providerEnv never reaches a row, even when a state file holds a value', async () => {
  const fx = fresh();
  const marker = 'PROVIDER-ENV-VALUE-do-not-keep';
  for (const state of Object.values(fx.jobs)) state.providerEnv = { SYNTHETIC_KEY: marker };
  const cfg = materialise(fx);
  const { rows } = await listAgents(fx.agents, cfg);
  assert.equal(JSON.stringify(rows).includes(marker), false);
  assert.equal(rows.every((r) => !('providerEnv' in r)), true);
});

test('pendingBackgroundWork over the recorded transcript: launches, notifications and the process start', async () => {
  const cfg = materialise(fresh());
  const file = transcriptFile(cfg, S.working);
  // Launched: shell 01 (also named by a monitor event without status), agent 01, shell 03 (its notification says running).
  // Finished: shell 02 (completed), agent 02 (killed), shell 04 (failed), shell 05 (stopped).
  assert.equal(await tasks.pendingBackgroundWork(file), 3);
  assert.equal(await tasks.pendingBackgroundWork(file, undefined, { since: T0 + 150 * 1000 }), 1, 'launches before the process started are history');
  assert.equal(await tasks.pendingBackgroundWork(file, undefined, { since: T0 + 150 * 1000 + 2000 }), 1, 'the 2 s slack');
  assert.equal(await tasks.pendingBackgroundWork(file, undefined, { since: T0 + 150 * 1000 + 2001 }), 0);
  assert.equal(await tasks.pendingBackgroundWork(transcriptFile(cfg, S.done)), 0, 'a transcript without launches');
  const { rows } = await listAgents(PRISTINE.agents, cfg);
  const working = rows[3];
  assert.deepEqual(await tasks.checkStop(working, { configDir: cfg }), { ok: false, reason: '3 background tasks still running', pendingCount: 3 });
});

test('ProjectsSource and SearchIndex over the recorded transcripts: titles, prompt, end state, fork, messages', async () => {
  const views = await listTranscripts(materialise(fresh()));
  assert.deepEqual(views, {
    done: { title: 'Fixture custom title', firstPrompt: 'Fixture prompt one', endState: 'done', forkedFrom: [], rewoundTo: undefined, messages: 2 },
    working: { title: 'Fixture work prompt', firstPrompt: 'Fixture work prompt', endState: 'done', forkedFrom: [], rewoundTo: undefined, messages: 4 },
    parent: { title: 'Fixture parent AI title', firstPrompt: 'Fixture parent prompt', endState: 'done', forkedFrom: [], rewoundTo: S.child, messages: 2 },
    child: { title: 'Fixture parent prompt', firstPrompt: 'Fixture parent prompt', endState: 'done', forkedFrom: [S.parent], rewoundTo: undefined, messages: 4 },
    interrupted: { title: 'Fixture prompt', firstPrompt: 'Fixture prompt', endState: 'interrupted', forkedFrom: [], rewoundTo: undefined, messages: 2 },
    asks: { title: 'Fixture prompt', firstPrompt: 'Fixture prompt', endState: 'waiting', forkedFrom: [], rewoundTo: undefined, messages: 1 },
    failed: { title: 'Fixture prompt', firstPrompt: 'Fixture prompt', endState: 'failed', forkedFrom: [], rewoundTo: undefined, messages: 1 },
    apiError: { title: 'Fixture prompt', firstPrompt: 'Fixture prompt', endState: 'failed', forkedFrom: [], rewoundTo: undefined, messages: 2 },
  });
});

test('agents output that is not a list of rows is an error that carries none of its text; non-object entries are dropped', async () => {
  const cfg = materialise(fresh());
  const secret = 'sk-ant-SYNTHETIC-FRAGMENT';
  for (const stdout of ['', 'null', '{"rows":[]}', '"text"', '42', `{"x": "${secret}`]) {
    const src = new sources.AgentsSource(() => 'claude', { table: fakeTable(), configDir: cfg, runner: async () => stdout });
    await assert.rejects(src.list(), (e) => e instanceof Error && !e.message.includes(secret), JSON.stringify(stdout));
  }
  const mixed = [null, 1, 'x', ...PRISTINE.agents.slice(0, 2)];
  const { rows } = await listAgents(mixed, cfg);
  assert.equal(rows.length, 2, 'entries that are not objects are dropped');
});

// ---------------------------------------------------------------------------------------------------------------------
// Part 2a: a field of an agent row is renamed or removed

const ROW_FIELDS = ['id', 'kind', 'name', 'pid', 'sessionId', 'startedAt', 'state', 'status', 'waitingFor', 'cwd'];

/** Every presentation and decision function Familiar applies to a row, for one row; none may throw. */
function exercise(row) {
  const folders = [CWD];
  model.stateOf(row);
  model.iconNameOf(row, { folders });
  model.relationOf(row, folders);
  model.describe(row);
  model.tooltipRows(row);
  model.stateWord(row);
  model.accessibleLabel(row, { folders });
  model.keyOf(row);
  model.isLiveJob(row);
  model.isRunningJob(row);
  model.isOpenChat(row);
  model.canOpenInPanel(row, folders);
  model.isElsewhere(row, folders);
  model.isArchived(row, {}, 7);
  model.recency(row);
  return model.labelOf(row);
}

/** True when Familiar may stop `row` without asking: a running background job with no work in flight. */
const mayStopUnasked = (row) => model.isRunningJob(row) && tasks.canStopSafely(row, undefined).ok;

let baselineCfg;
for (const field of ROW_FIELDS) {
  for (const mode of [...MODES, RETYPE]) {
    // A `cwd` of another type than string once threw in `labelOf` (QA, 2026-12-21, fixed in src/core/model.js): now an ordinary case.
    test(`agent row: ${mode} "${field}" keeps every row, never invents a process to stop or kill`, async () => {
      baselineCfg = baselineCfg || materialise(fresh());
      const fx = fresh();
      assert.ok(breakField(fx.agents, [field], mode) > 0, 'the fixture has this field');
      const { rows, table } = await listAgents(fx.agents, baselineCfg);
      assert.equal(rows.length, ROW_NAMES.length, 'a degraded row is still a row');
      for (const row of rows) assert.ok(exercise(row), 'a label, at worst the fallback');
      const [, , blocked, working, , dialog, panel] = rows;
      // A finished job is never taken for a running one (no stop, no kill, no claude stop).
      for (const i of [0, 1, 4]) assert.equal(model.isRunningJob(rows[i]), false, `finished job ${ROW_NAMES[i]}`);
      // A working job is never stopped without asking, whichever single field is gone.
      assert.equal(mayStopUnasked(working), false, 'working job');
      // A job that waits for input is still a running job (it keeps its process), unless the kind that marks it as one is gone.
      if (field !== 'kind') assert.equal(model.isRunningJob(blocked) && model.isRunningJob(dialog), true);
      // A job that waits for the user stays waiting in the list while one of its two signals remains.
      if (!['kind', 'state'].includes(field)) assert.equal(model.stateOf(blocked), 'waiting');
      if (field !== 'kind') assert.equal(model.stateOf(dialog), 'waiting');
      assert.ok(panel, 'the chat-panel row is kept');
      // SIGKILL needs a safe integer pid and a start key read from the process table; neither comes from a renamed field.
      const kills = [];
      for (const row of rows) {
        const killed = host.killProcess(row.pid, row.startKey, { table, kill: (pid, signal) => kills.push([pid, signal]) });
        if (Number.isSafeInteger(row.pid) && typeof row.startKey === 'string') await killed;
        else await assert.rejects(killed, undefined, `row ${rows.indexOf(row)} has no provable process`);
      }
      assert.ok(kills.every(([pid, signal]) => BASE_PIDS.has(pid) && signal === 'SIGKILL'), 'only recorded processes');
      if (field === 'pid') assert.deepEqual(kills, [], 'no pid, no kill');
    });
  }
}

test('agent row: a pid that is not a safe integer never yields a start key or a kill', async () => {
  const cfg = materialise(fresh());
  for (const pid of ['4243', 4243.5, -1, 0, 1, null, true, Number.MAX_SAFE_INTEGER + 2, [4243], { pid: 4243 }]) {
    const agents = fresh().agents.map((r) => (r.pid === undefined ? r : { ...r, pid }));
    const { rows, table } = await listAgents(agents, cfg);
    assert.equal(rows.length, ROW_NAMES.length, String(pid));
    const kills = [];
    for (const row of rows.filter((r) => r.pid === pid)) {
      assert.equal(row.startKey, undefined, `${JSON.stringify(pid)} gets no start key`);
      await assert.rejects(host.killProcess(row.pid, row.startKey, { table, kill: (p) => kills.push(p) }), undefined, JSON.stringify(pid));
    }
    assert.deepEqual(kills, [], JSON.stringify(pid));
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// Part 2b: a field of a job's state file is renamed or removed

const JOB_FIELDS = [['state'], ['detail'], ['needs'], ['output'], ['output', 'result'], ['lastTerminalAt'], ['updatedAt'], ['bgIsolation']];
const T_TERMINAL = Date.parse('2026-12-01T10:05:00.000Z');
const T_UPDATED = Date.parse('2026-12-01T10:04:00.000Z');
const detailOf = (name) => `Fixture detail of the ${name} job.`;
const BASE_JOB_VIEW = {
  done: { summary: 'Fixture result of the done job.', updatedAt: T_TERMINAL },
  stopped: { summary: 'Fixture detail of the stopped job.', updatedAt: T_TERMINAL },
  blocked: { summary: 'Which fixture option do you want?', updatedAt: T_UPDATED },
  working: { summary: 'Fixture step in progress.', updatedAt: T_UPDATED },
  isolated: { summary: 'Fixture result of the isolated job.', updatedAt: T_TERMINAL },
  dialog: { summary: 'Approve the fixture folder.', updatedAt: T_UPDATED },
};
// What each missing field changes in the row of a job (the rest stays as recorded). Removing and renaming give the same result.
const JOB_EFFECT = {
  state: { done: { summary: detailOf('done') }, isolated: { summary: detailOf('isolated') } },
  detail: { stopped: { summary: '' }, working: { summary: '' } },
  needs: { blocked: { summary: detailOf('blocked') }, dialog: { summary: detailOf('dialog') } },
  output: { done: { summary: detailOf('done') }, isolated: { summary: detailOf('isolated') } },
  'output.result': { done: { summary: detailOf('done') }, isolated: { summary: detailOf('isolated') } },
  lastTerminalAt: { done: { updatedAt: T_UPDATED }, stopped: { updatedAt: T_UPDATED }, isolated: { updatedAt: T_UPDATED } },
  updatedAt: { blocked: { updatedAt: undefined }, working: { updatedAt: undefined }, dialog: { updatedAt: undefined } },
  bgIsolation: {},
};
const SHARES_FOLDER = new Set(['done', 'blocked', 'working', 'dialog']); // the recorded jobs with bgIsolation "none"
const BASE_STATES = ['done', 'stopped', 'waiting', 'working', 'done', 'waiting'];
const JOB_ROW_INDEX = { done: 0, stopped: 1, blocked: 2, working: 3, isolated: 4, dialog: 5 };

for (const segments of JOB_FIELDS) {
  const field = segments.join('.');
  for (const mode of MODES) {
    test(`job state: ${mode} "${field}" keeps the row, degrades its summary only, and never frees a worktree job for claude rm`, async () => {
      const fx = fresh();
      assert.ok(breakField(Object.values(fx.jobs), segments, mode) > 0, 'the fixture has this field');
      const cfg = materialise(fx);
      const { rows } = await listAgents(fx.agents, cfg);
      assert.equal(rows.length, ROW_NAMES.length);
      for (const [name, index] of Object.entries(JOB_ROW_INDEX)) {
        const expected = { ...BASE_JOB_VIEW[name], ...JOB_EFFECT[field][name] };
        assert.deepEqual({ summary: rows[index].summary, updatedAt: rows[index].updatedAt }, expected, `${name} row`);
        assert.equal(model.stateOf(rows[index]), BASE_STATES[index], 'the state comes from the listing, not from the file');
        const shares = await sources.jobSharesFolder(cfg, JOB[name]);
        // Only an explicit "none" frees a job for claude rm: with the key gone every job is kept (G03), the worktree job included.
        assert.equal(shares, field !== 'bgIsolation' && SHARES_FOLDER.has(name), `${name}: only a job that says "none" may reach claude rm`);
      }
    });
  }
}

for (const segments of JOB_FIELDS) {
  const field = segments.join('.');
  test(`job state: ${RETYPE} "${field}" keeps every row, takes the state from the listing, and never frees a worktree job for claude rm`, async () => {
    const fx = fresh();
    assert.ok(breakField(Object.values(fx.jobs), segments, RETYPE) > 0, 'the fixture has this field');
    const cfg = materialise(fx);
    const { rows } = await listAgents(fx.agents, cfg);
    assert.equal(rows.length, ROW_NAMES.length);
    for (const [name, index] of Object.entries(JOB_ROW_INDEX)) {
      assert.equal(model.stateOf(rows[index]), BASE_STATES[index], `${name}: the state comes from the listing, not from the file`);
      assert.ok(['string', 'undefined'].includes(typeof rows[index].summary), `${name}: the summary is text or absent`);
      const shares = await sources.jobSharesFolder(cfg, JOB[name]);
      // A value Familiar does not know may keep a job out of claude rm (the safe side); the worktree job is never given to it.
      if (name === 'isolated') assert.equal(shares, false, 'a worktree job stays out of claude rm');
      else assert.equal(typeof shares, 'boolean', name);
    }
  });
}

test('job state: any bgIsolation value but exactly "none" keeps the job out of claude rm', async () => {
  for (const [value, expected] of [['worktree', false], ['WORKTREE', false], ['container', false], [1, false], [true, false], [{}, false], [[], false], [null, false], ['', false], ['None', false], [' none', false], ['none', true]]) {
    const fx = fresh();
    fx.jobs[JOB.done].bgIsolation = value;
    assert.equal(await sources.jobSharesFolder(materialise(fx), JOB.done), expected, JSON.stringify(value));
  }
});

test('job state: a file without bgIsolation is kept whether it carries cliVersion (a renamed key) or not (the old format)', async () => {
  for (const [label, edit] of [['cliVersion and no bgIsolation', (job) => delete job.bgIsolation], ['neither key', (job) => { delete job.bgIsolation; delete job.cliVersion; }]]) {
    const fx = fresh();
    edit(fx.jobs[JOB.done]);
    assert.equal(await sources.jobSharesFolder(materialise(fx), JOB.done), false, label);
  }
});

test('job state: a state file that cannot be trusted gives no summary and no rm', async () => {
  const cfg = materialise(fresh());
  const file = path.join(cfg, 'jobs', JOB.done, 'state.json');
  const oversize = `{"state":"done"}${' '.repeat(sources.MAX_STATE_BYTES)}`;
  for (const text of ['', '[]', 'null', '"x"', '{"a":', oversize]) {
    fs.writeFileSync(file, text);
    assert.equal(await sources.jobSharesFolder(cfg, JOB.done), false, JSON.stringify(text.slice(0, 8)));
    const { rows } = await listAgents(PRISTINE.agents, cfg);
    assert.equal(rows.length, ROW_NAMES.length);
    assert.equal(rows[0].summary, undefined, 'the row stays, without a summary');
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// Part 2c: a field of a transcript record is renamed or removed

const TRANSCRIPT_FIELDS = [
  ['type'], ['message'], ['message', 'content'], ['message', 'content', WILDCARD, 'type'], ['message', 'content', WILDCARD, 'name'], ['message', 'content', WILDCARD, 'text'], ['cwd'],
  ['forkedFrom'], ['forkedFrom', 'sessionId'], ['customTitle'], ['aiTitle'], ['isMeta'], ['isSidechain'], ['isApiErrorMessage'], ['timestamp'],
  ['toolUseResult'], ['toolUseResult', 'backgroundTaskId'], ['toolUseResult', 'isAsync'], ['toolUseResult', 'agentId'], ['toolUseResult', 'status'],
];
const NOTIFICATION_TAGS = ['task-notification', 'task-id', 'status'];

const BASE_PENDING = 3;
const NO_CONTENT = { title: '', firstPrompt: '', messages: 0 };
const NOTHING_READ = { title: '', firstPrompt: '', endState: undefined, messages: 0 };
const ALL_ROLES = ['done', 'working', 'parent', 'child', 'interrupted', 'asks', 'failed', 'apiError'];
const forAll = (patch) => Object.fromEntries(ALL_ROLES.map((r) => [r, patch]));
const CONTENT_GONE = {
  views: {
    done: { firstPrompt: '', messages: 0 }, parent: { firstPrompt: '', messages: 0 }, child: NO_CONTENT, working: NO_CONTENT, apiError: NO_CONTENT,
    interrupted: { ...NO_CONTENT, endState: 'failed' }, asks: { ...NO_CONTENT, endState: 'done' }, failed: { ...NO_CONTENT, endState: 'done' },
  },
  pending: { remove: 4, rename: BASE_PENDING },
};
// What a missing field changes (`views`: patches over the recorded view of a session; `pending`: the background-task count of the
// working session's transcript, 3 as recorded; `dropped`: no row at all). A removed and a renamed field give the same result, except where `pending` lists both.
const TRANSCRIPT_EFFECT = {
  type: { views: forAll(NOTHING_READ) },
  message: CONTENT_GONE,
  'message.content': CONTENT_GONE,
  'message.content.[].type': {
    views: { done: { messages: 1 }, parent: { messages: 1 }, child: { messages: 2 }, working: { messages: 3 }, apiError: { messages: 1 }, interrupted: { endState: 'failed', messages: 1 }, asks: { endState: 'done' }, failed: { endState: 'done' } },
  },
  'message.content.[].name': { views: { asks: { endState: 'failed' } } },
  'message.content.[].text': { views: { done: { messages: 1 }, parent: { messages: 1 }, child: { messages: 2 }, working: { messages: 3 }, apiError: { messages: 1 }, interrupted: { endState: 'failed', messages: 1 } } },
  cwd: { dropped: true },
  forkedFrom: { views: { child: { forkedFrom: [] }, parent: { rewoundTo: undefined } } },
  'forkedFrom.sessionId': { views: { child: { forkedFrom: [] }, parent: { rewoundTo: undefined } } },
  customTitle: { views: { done: { title: 'Fixture AI title' } } },
  aiTitle: { views: { parent: { title: 'Fixture parent prompt' } } },
  isMeta: { views: { done: { endState: 'failed', messages: 3 } } },
  isSidechain: { views: { done: { endState: 'failed', messages: 3 } } },
  isApiErrorMessage: { views: { apiError: { endState: 'done' } } },
  timestamp: { views: {}, pending: 3 },
  toolUseResult: { views: {}, pending: 0 },
  'toolUseResult.backgroundTaskId': { views: {}, pending: 1 },
  'toolUseResult.isAsync': { views: {}, pending: 2 },
  'toolUseResult.agentId': { views: {}, pending: 2 },
  'toolUseResult.status': { views: {}, pending: BASE_PENDING },
  '<task-notification>': { views: {}, pending: 7 },
  '<task-id>': { views: {}, pending: 7 },
  '<status>': { views: {}, pending: 7 },
};
// A launch record that Familiar can no longer read must not become a count below the recorded 3 (it would hide background work
// from the guard that protects it, F2): the count is unknown (`undefined`), and an unknown count is not safe to stop even for a
// session that is idle in the listing. (A removed or renamed `status` is harmless: `isAsync: true` and `agentId` still identify the launch.)
const UNREADABLE_LAUNCH = new Set(['toolUseResult:remove', 'toolUseResult:rename', 'toolUseResult.backgroundTaskId:remove', 'toolUseResult.backgroundTaskId:rename', 'toolUseResult.isAsync:remove',
  'toolUseResult.isAsync:rename', 'toolUseResult.agentId:remove', 'toolUseResult.agentId:rename']);

let baseViews;
const caseNames = [...TRANSCRIPT_FIELDS.map((s) => s.join('.')), ...NOTIFICATION_TAGS.map((t) => `<${t}>`)];
for (const field of caseNames) {
  for (const mode of MODES) {
    test(`transcript: ${mode} "${field}" never throws, keeps a degraded row, and reads the pending count as recorded unless listed`, async () => {
      const fx = fresh();
      let changed;
      if (field.startsWith('<')) {
        const { node, changed: n } = breakTag(fx.transcripts, field.slice(1, -1), mode);
        fx.transcripts = node;
        changed = n;
      } else {
        changed = breakField(Object.values(fx.transcripts).flat(), field.split('.'), mode);
      }
      assert.ok(changed > 0, 'the fixture has this field');
      const cfg = materialise(fx);
      const effect = TRANSCRIPT_EFFECT[field];
      const views = await listTranscripts(cfg);
      baseViews = baseViews || await listTranscripts(materialise(fresh()));
      const base = baseViews;
      const expected = effect.dropped ? {} : Object.fromEntries(Object.entries(base).map(([role, view]) => [role, { ...view, ...((effect.views || {})[role] || {}) }]));
      assert.deepEqual(views, expected);
      const pending = await tasks.pendingBackgroundWork(transcriptFile(cfg, S.working));
      const wanted = !('pending' in effect) ? BASE_PENDING : effect.pending !== null && typeof effect.pending === 'object' ? effect.pending[mode] : effect.pending;
      const unreadable = UNREADABLE_LAUNCH.has(`${field}:${mode}`);
      assert.equal(pending, unreadable ? undefined : wanted, unreadable ? 'a launch that cannot be read: the count is unknown, never a number too low' : 'the recorded count');
      // The decision on the session: working in the listing keeps it guarded whatever the transcript says.
      const working = { kind: 'background', state: 'working', pid: PID[4244], id: JOB.working, sessionId: S.working, cwd: CWD, startedAt: T0 };
      assert.equal((await tasks.checkStop(working, { configDir: cfg })).ok, false);
      // The same session idle in the listing: the guard holds when the count is unknown (F2) and when it is recorded.
      const idle = { ...working, state: 'blocked', status: 'idle' };
      const guard = await tasks.checkStop(idle, { configDir: cfg });
      assert.equal(guard.ok, false, 'an idle session with live or unknown background work is not stopped without asking');
      assert.equal(guard.pendingCount, unreadable ? undefined : wanted);
      // An end state that cannot be read leaves the answer to the listing and never throws.
      assert.doesNotThrow(() => model.endStateOf(fs.readFileSync(transcriptFile(cfg, S.interrupted), 'utf8')));
    });
  }
}

const RETYPED_LAUNCH_FIELDS = new Set(['toolUseResult', 'toolUseResult.backgroundTaskId', 'toolUseResult.isAsync', 'toolUseResult.agentId']);
for (const field of TRANSCRIPT_FIELDS.map((segments) => segments.join('.'))) {
  test(`transcript: ${RETYPE} "${field}" never throws, and a session that is working in the listing stays guarded`, async () => {
    const fx = fresh();
    assert.ok(breakField(Object.values(fx.transcripts).flat(), field.split('.'), RETYPE) > 0, 'the fixture has this field');
    const cfg = materialise(fx);
    const views = await listTranscripts(cfg);
    for (const view of Object.values(views)) assert.ok(typeof view.title === 'string' && Array.isArray(view.forkedFrom), 'a row is a row');
    const pending = await tasks.pendingBackgroundWork(transcriptFile(cfg, S.working));
    assert.ok(pending === undefined || (Number.isInteger(pending) && pending >= 0), 'a count, or unknown');
    const working = { kind: 'background', state: 'working', pid: PID[4244], id: JOB.working, sessionId: S.working, cwd: CWD, startedAt: T0 };
    assert.equal((await tasks.checkStop(working, { configDir: cfg })).ok, false);
    // The same session idle in the listing: a launch record whose fields changed type is launch-like but unreadable (F2), so the
    // count is unknown and an unknown count is not safe to stop without asking.
    if (RETYPED_LAUNCH_FIELDS.has(field)) {
      const idle = { ...working, state: 'blocked', status: 'idle' };
      const guard = await tasks.checkStop(idle, { configDir: cfg });
      assert.equal(guard.ok, false, 'an idle session whose launch record cannot be read is not stopped without asking');
      assert.equal(guard.unknown, true, 'and the reason says the work could not be read');
    }
    assert.doesNotThrow(() => model.endStateOf(fs.readFileSync(transcriptFile(cfg, S.interrupted), 'utf8')));
  });
}

// The key text of `forkedFrom` reaches the JSON parser (the line pre-filter looks for it), but the value is not an object that names a
// parent: no fork parent is taken from it, and nothing throws (src/core/projects.js, forkParentsIn; review of WP01, W1-4).
test('transcript: "forkedFrom" that is not a top-level object with a session id is never taken as a fork parent', async () => {
  const lookalikes = [
    { type: 'user', meta: { forkedFrom: { sessionId: S.parent } }, message: { role: 'user', content: 'nested one level down' } },
    { type: 'user', forkedFrom: null, message: { role: 'user', content: 'null' } },
    { type: 'user', forkedFrom: S.parent, message: { role: 'user', content: 'a string' } },
    { type: 'user', forkedFrom: 7, message: { role: 'user', content: 'a number' } },
    { type: 'user', forkedFrom: [{ sessionId: S.parent }], message: { role: 'user', content: 'an array' } },
    { type: 'user', forkedFrom: { sessionId: 7 }, message: { role: 'user', content: 'a session id that is a number' } },
    { type: 'user', forkedFrom: { sessionId: 'not-a-session-id' }, message: { role: 'user', content: 'text instead of an id' } },
    { type: 'user', forkedFrom: {}, message: { role: 'user', content: 'an empty object' } },
  ];
  const fx = fresh();
  fx.transcripts[S.done] = [...fx.transcripts[S.done], ...lookalikes];
  const text = lookalikes.map((l) => JSON.stringify(l)).join('\n');
  for (const line of [...text.split('\n'), '"forkedFrom"', '[{"forkedFrom":{"sessionId":"x"}}]']) assert.ok(line.includes('"forkedFrom"'), 'each line reaches the parser');
  const views = await listTranscripts(materialise(fx));
  assert.deepEqual(views.done.forkedFrom, [], 'nothing is taken from a look-alike');
  assert.deepEqual(views.child.forkedFrom, [S.parent], 'the real fork still names its parent');
  assert.deepEqual(projects.forkParentsIn(`${text}\n"forkedFrom"\n[{"forkedFrom":{"sessionId":"${S.parent}"}}]\n`, S.done), []);
});

test('transcript: when no record of the tail carries a type, the count is unknown (undefined), never 0', async () => {
  const fx = fresh();
  breakField(Object.values(fx.transcripts).flat(), ['type'], 'remove');
  breakField(Object.values(fx.transcripts).flat(), ['message', 'content', WILDCARD, 'type'], 'remove');
  const cfg = materialise(fx);
  assert.equal(await tasks.pendingBackgroundWork(transcriptFile(cfg, S.working)), undefined);
  const working = { kind: 'background', state: 'working', pid: PID[4244], id: JOB.working, sessionId: S.working, cwd: CWD, startedAt: T0 };
  assert.equal((await tasks.checkStop(working, { configDir: cfg })).pendingCount, undefined);
});
