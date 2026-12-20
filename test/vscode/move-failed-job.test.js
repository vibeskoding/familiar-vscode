'use strict';
// N-7 of the 0.1.1 appsec review: `claude --resume <id> --bg -- "/cd <folder>"` starts a background job before /cd runs. When /cd
// then fails (Unknown command on an older CLI, a refused folder) or the session never shows in the target, the job it started is
// stopped and removed, so a saved session stays saved. A session that was a background job before the move keeps its jobs.
// Moving runs over stubbed claude calls and a fake editor; nothing touches the real ~/.claude.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { handoffs, SESSION_ID } = require('./handoff-fixture');

const DEAD_PID = 2147483646;
const STARTED = 'ee000001';
const OLD = 'ab12cd01';

/**
 * A Moving whose `claude` start of /cd lists a new job of the session in its old folder (`cd`: `stalls` leaves it there, `throws`
 * fails with Unknown command, `moves` lists the session in the target as a finished job). The wait for the target ends
 * after the first poll.
 */
function setup({ cd }) {
  const t = handoffs();
  const { Moving } = require('../../src/vscode/moving');
  const calls = { stop: [], rm: [] };
  const target = path.join(path.dirname(t.session.cwd), 'target-folder');
  fs.mkdirSync(target, { recursive: true });
  const life = { disposed: false, sleep: async () => { life.disposed = true; } };
  const jobFolder = (id, bgIsolation) => {
    const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'jobs', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ sessionId: SESSION_ID, cwd: t.session.cwd, state: 'done', bgIsolation }));
  };
  const moving = new Moving({
    life,
    agents: { list: async () => t.rows },
    runClaude: async (args) => {
      if (!args.includes('--bg')) return '';
      const row = { kind: 'background', id: STARTED, sessionId: SESSION_ID, cwd: t.session.cwd, name: 'Chat', state: 'done' };
      if (cd === 'moves') row.cwd = args[args.indexOf('--') + 1].slice('/cd '.length);
      t.rows.push(row);
      if (cd === 'throws') throw Object.assign(new Error('Unknown command: /cd'), { code: 1 });
      return '';
    },
    runJob: async (verb, id) => {
      calls[verb].push(id);
      if (verb === 'rm') t.rows.splice(0, t.rows.length, ...t.rows.filter((r) => r.id !== id));
    },
    stopJob: async (r) => { calls.stop.push(r.id); return true; },
    handoff: { handing: new Set(), finish() {}, handToPanel: async () => undefined },
    globalState: { get: () => true, update: async () => undefined },
    refresh() {},
    knownFolders: () => [],
  });
  const session = { sessionId: SESSION_ID, cwd: t.session.cwd, title: 'Chat' };
  const item = (rows = []) => ({ session, rows, running: [], gone: false });
  return { t, moving, calls, target, item, jobFolder };
}

test('N-7: /cd that never shows the session in the target removes the job it started, and the session stays saved', async () => {
  const x = setup({ cd: 'stalls' });
  try {
    x.jobFolder(STARTED, 'none');
    const result = await x.moving.moveOne(x.item(), x.target);
    assert.equal(result.status, 'failed');
    assert.match(result.reason, /did not move "Chat" within \d+ s/);
    assert.deepEqual(x.calls.rm, [STARTED]);
    assert.deepEqual(x.t.rows, [], 'no Background row is left');
  } finally {
    x.t.cleanup();
  }
});

test('N-7: a started job that is still running is stopped first, and kept when it does not stop', async () => {
  const x = setup({ cd: 'stalls' });
  try {
    x.jobFolder(STARTED, 'none');
    const alive = x.moving.deps.agents.list;
    x.moving.deps.agents.list = async () => (await alive()).map((r) => (r.id === STARTED ? { ...r, pid: DEAD_PID, state: 'done', status: 'idle' } : r));
    await x.moving.moveOne(x.item(), x.target);
    assert.deepEqual(x.calls.stop, [STARTED]);
    assert.deepEqual(x.calls.rm, [STARTED]);
    x.calls.stop.length = 0;
    x.calls.rm.length = 0;
    x.t.rows.splice(0, x.t.rows.length);
    x.moving.deps.stopJob = async (r) => { x.calls.stop.push(r.id); return false; };
    x.moving.deps.life.disposed = false;
    await x.moving.moveOne(x.item(), x.target);
    assert.deepEqual(x.calls.stop, [STARTED]);
    assert.deepEqual(x.calls.rm, [], 'a job that is still alive is never removed');
  } finally {
    x.t.cleanup();
  }
});

test('N-7: /cd that fails (Unknown command on an older CLI) removes the job it started and reports the CLI\'s message', async () => {
  const x = setup({ cd: 'throws' });
  try {
    x.jobFolder(STARTED, 'none');
    const result = await x.moving.moveOne(x.item(), x.target);
    assert.equal(result.status, 'failed');
    assert.match(result.reason, /Unknown command: \/cd/);
    assert.deepEqual(x.calls.rm, [STARTED]);
    assert.deepEqual(x.t.rows, []);
  } finally {
    x.t.cleanup();
  }
});

test('N-7: a session that was a background job before the move keeps its jobs when /cd fails', async () => {
  for (const cd of ['stalls', 'throws']) {
    const x = setup({ cd });
    try {
      x.jobFolder(STARTED, 'none');
      const old = { kind: 'background', id: OLD, sessionId: SESSION_ID, cwd: x.t.session.cwd, name: 'Chat', state: 'done' };
      x.t.rows.push(old);
      const result = await x.moving.moveOne(x.item([old]), x.target);
      assert.equal(result.status, 'failed', cd);
      assert.deepEqual(x.calls.rm, [], `${cd}: nothing is removed from a session that lives in Background`);
      assert.deepEqual(x.calls.stop, [], cd);
    } finally {
      x.t.cleanup();
    }
  }
});

test('N-7: a started job with a worktree of its own, or a state that cannot be read, is left alone', async () => {
  for (const state of ['worktree', undefined]) {
    const x = setup({ cd: 'stalls' });
    try {
      if (state) x.jobFolder(STARTED, state);
      await x.moving.moveOne(x.item(), x.target);
      assert.deepEqual(x.calls.rm, [], `state ${state}: claude rm would delete the worktree`);
    } finally {
      x.t.cleanup();
    }
  }
});

test('N-7: a /cd that did move still removes the started job once, as before', async () => {
  const x = setup({ cd: 'moves' });
  try {
    x.jobFolder(STARTED, 'none');
    const result = await x.moving.moveOne(x.item(), x.target);
    assert.equal(result.status, 'moved');
    assert.deepEqual(x.calls.rm, [STARTED], 'one removal, not two');
  } finally {
    x.t.cleanup();
  }
});

test('N-7: a started job that waits for the user to approve the folder stays (the user has to approve it)', async () => {
  const x = setup({ cd: 'moves' });
  try {
    x.jobFolder(STARTED, 'none');
    const list = x.moving.deps.agents.list;
    x.moving.deps.agents.list = async () => (await list()).map((r) => (r.id === STARTED ? { ...r, state: 'blocked', waitingFor: 'dialog open' } : r));
    const result = await x.moving.moveOne(x.item(), x.target);
    assert.equal(result.status, 'failed');
    assert.match(result.reason, /waiting for you to approve the folder/);
    assert.deepEqual(x.calls.rm, []);
  } finally {
    x.t.cleanup();
  }
});

test('B-2: a session in a folder whose name has an invisible character (a left-to-right mark, a zero-width space) can still be moved out', async () => {
  for (const mark of ['\u200e', '\u200f', '\u200b', '\u00ad', '\ufeff']) {
    const x = setup({ cd: 'moves' });
    try {
      x.jobFolder(STARTED, 'none');
      const weird = path.join(path.dirname(x.t.session.cwd), `folder${mark}name`);
      fs.mkdirSync(weird);
      const item = { session: { ...x.t.session, cwd: weird, title: 'Chat' }, rows: [], running: [], gone: false };
      const result = await x.moving.moveOne(item, x.target);
      assert.equal(result.status, 'moved', `U+${mark.codePointAt(0).toString(16)}: ${result.reason}`);
    } finally {
      x.t.cleanup();
    }
  }
});

test('B-2: the invisible-character rule still refuses a move TARGET', async () => {
  const { resolveTarget } = require('../../src/core/target');
  const x = setup({ cd: 'moves' });
  try {
    const odd = path.join(path.dirname(x.t.session.cwd), 'target\u200bfolder');
    fs.mkdirSync(odd);
    const checked = await resolveTarget(odd);
    assert.equal(checked.ok, false);
    assert.match(checked.reason, /control, bidirectional or line-separator characters/);
  } finally {
    x.t.cleanup();
  }
});

// B-1: a job the failed /cd left in the source folder that waits for the user, or is busy, is theirs: never stopped or removed.
for (const cd of ['stalls', 'throws']) {
  for (const [name, patch, words] of [
    ['blocked with a dialog open', { state: 'blocked', waitingFor: 'dialog open' }, /waiting for you/],
    ['blocked without a reason', { state: 'blocked' }, /waiting for you/],
    ['waiting (status)', { state: 'working', status: 'waiting' }, /waiting for you/],
    ['busy with a process', { pid: DEAD_PID, state: 'working', status: 'busy' }, /still working/],
  ]) {
    test(`B-1: /cd that ${cd === 'throws' ? 'fails' : 'never completes'} leaves a started job that is ${name} (no stop, no rm) and says so`, async () => {
      const x = setup({ cd });
      try {
        x.jobFolder(STARTED, 'none');
        const list = x.moving.deps.agents.list;
        x.moving.deps.agents.list = async () => (await list()).map((r) => (r.id === STARTED ? { ...r, ...patch } : r));
        const result = await x.moving.moveOne(x.item(), x.target);
        assert.equal(result.status, 'failed');
        assert.match(result.reason, /Familiar left it as it is: attach to it \(Attach to Terminal\)/);
        assert.match(result.reason, words);
        assert.deepEqual(x.calls.stop, [], 'not stopped');
        assert.deepEqual(x.calls.rm, [], 'not removed');
        assert.equal(x.t.rows.filter((r) => r.id === STARTED).length, 1, 'the job is still listed');
      } finally {
        x.t.cleanup();
      }
    });
  }
  // R-1: the job `--resume --bg -- "/cd …"` starts is listed `working` while it is idle (a local slash command never ends a model
  // turn), with status `idle` or none: that is the job N-7 cleans up, so it is stopped, then removed.
  for (const [name, patch] of [
    ['working with status idle', { pid: DEAD_PID, state: 'working', status: 'idle' }],
    ['working with no status', { pid: DEAD_PID, state: 'working' }],
    ['a bare process, no state', { pid: DEAD_PID, state: undefined, status: undefined }],
  ]) {
    test(`R-1: /cd that ${cd === 'throws' ? 'fails' : 'never completes'} stops, then removes a started job that is ${name}`, async () => {
      const x = setup({ cd });
      try {
        x.jobFolder(STARTED, 'none');
        const list = x.moving.deps.agents.list;
        x.moving.deps.agents.list = async () => (await list()).map((r) => (r.id === STARTED ? { ...r, ...patch } : r));
        const result = await x.moving.moveOne(x.item(), x.target);
        assert.equal(result.status, 'failed');
        assert.doesNotMatch(result.reason, /left it as it is/);
        assert.match(result.reason, cd === 'throws' ? /Unknown command: \/cd/ : /did not move "Chat" within \d+ s\.$/);
        assert.deepEqual(x.calls.stop, [STARTED], 'stopped first');
        assert.deepEqual(x.calls.rm, [STARTED], 'then removed');
        assert.deepEqual(x.t.rows, [], 'no Background row is left');
      } finally {
        x.t.cleanup();
      }
    });
  }
}

test('B-1: of two started jobs, the one that waits stays and the finished one is removed', async () => {
  const x = setup({ cd: 'stalls' });
  try {
    const FINISHED = 'ee000002';
    x.jobFolder(STARTED, 'none');
    x.jobFolder(FINISHED, 'none');
    x.t.rows.push({ kind: 'background', id: FINISHED, sessionId: SESSION_ID, cwd: x.t.session.cwd, name: 'Chat', state: 'done' });
    const list = x.moving.deps.agents.list;
    x.moving.deps.agents.list = async () => (await list()).map((r) => (r.id === STARTED ? { ...r, state: 'blocked' } : r));
    const result = await x.moving.moveOne(x.item(), x.target);
    assert.match(result.reason, /waiting for you/);
    assert.deepEqual(x.calls.rm, [FINISHED]);
    assert.deepEqual(x.calls.stop, []);
  } finally {
    x.t.cleanup();
  }
});

test('R-2: a job listed in the target that waits for the user by status (not state "blocked") is left too', async () => {
  for (const patch of [{ state: 'working', status: 'waiting' }, { state: 'working', waitingFor: 'permission prompt' }]) {
    const x = setup({ cd: 'moves' });
    try {
      x.jobFolder(STARTED, 'none');
      const list = x.moving.deps.agents.list;
      x.moving.deps.agents.list = async () => (await list()).map((r) => (r.id === STARTED ? { ...r, ...patch } : r));
      const result = await x.moving.moveOne(x.item(), x.target);
      assert.equal(result.status, 'failed', JSON.stringify(patch));
      assert.match(result.reason, /left it as it is/);
      assert.deepEqual(x.calls.rm, [], 'not removed');
      assert.deepEqual(x.calls.stop, [], 'not stopped');
    } finally {
      x.t.cleanup();
    }
  }
});
