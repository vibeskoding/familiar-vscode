'use strict';
// The one lookup of a session's transcript by its id, and what a listed row, a stop guard and a resume make of a transcript that is not under the
// folder the session is listed with (its job worked in a worktree or another folder).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const model = require('../../src/core/model');
const sources = require('../../src/core/sources');
const tasks = require('../../src/core/tasks');
const { findTranscript, locateTranscript, conversationOf } = require('../../src/core/transcript-file');
const h = require('./helpers');

test.after(h.cleanup);

const sid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MAIN = path.resolve('/work/main');
const TREE = path.resolve('/work/main/.worktrees/one');
const NOTHING = { snapshot: async () => new Map() };

const fileIn = (cfg, cwd, n) => path.join(cfg, 'projects', model.encodeProjectDir(cwd), `${sid(n)}.jsonl`);
function transcript(cfg, cwd, n, lines = [h.user('hello', { cwd })]) {
  const file = fileIn(cfg, cwd, n);
  h.writeJsonl(file, lines, Date.UTC(2026, 11, 19));
  return file;
}
const job = (n, over = {}) => ({ kind: 'background', id: `ab12cd0${n}`, sessionId: sid(n), cwd: MAIN, name: `Chat ${n}`, state: 'done', ...over });
/** The rows a listing of `rows` gives over config folder `cfg`. */
const listed = (cfg, rows) => new sources.AgentsSource(() => 'claude', { table: NOTHING, configDir: cfg, runner: async () => JSON.stringify(rows) }).list();
/** `fs` with one method of its promises replaced. */
const fsWith = (name, fn) => ({ promises: { ...fs.promises, lstat: fs.promises.lstat, readdir: fs.promises.readdir, [name]: fn } });
const failure = (code) => Object.assign(new Error(code), { code });

test('a row whose transcript is in another project folder is not empty; one without any transcript is', async () => {
  const cfg = h.tempDir();
  const file = transcript(cfg, TREE, 1);
  transcript(cfg, MAIN, 2);
  const [moved, own, none] = await listed(cfg, [job(1), job(2), job(3)]);
  assert.deepEqual([moved.empty, moved.file, moved.lastActivity], [undefined, file, Date.UTC(2026, 11, 19)]);
  assert.deepEqual([own.empty, 'file' in own, own.lastActivity], [undefined, false, Date.UTC(2026, 11, 19)]);
  assert.deepEqual([none.empty, none.file], [true, undefined]);
});

test('fork marks and running background tasks are read from the transcript where it is', async () => {
  const cfg = h.tempDir();
  transcript(cfg, TREE, 1, [{ ...h.user('hello', { cwd: TREE }), forkedFrom: { sessionId: sid(9) } }]);
  const launch = { type: 'user', message: { role: 'user', content: 'x' }, toolUseResult: { stdout: '', stderr: '', backgroundTaskId: 'shell1' } };
  transcript(cfg, TREE, 2, [h.user('go', { cwd: TREE }), launch]);
  const [fork, working] = await listed(cfg, [job(1), job(2, { pid: h.fakePid(1), state: 'working', status: 'idle' })]);
  assert.deepEqual(fork.forkedFrom, [sid(9)]);
  assert.equal(working.pendingTasks, 1);
  assert.equal(await tasks.pendingFor(job(2), { configDir: cfg }), 1);
  assert.equal(await tasks.pendingFor(job(3), { configDir: cfg }), undefined, 'no transcript anywhere: unknown, never 0');
});

test('a folder that cannot be read leaves "empty" unknown', async () => {
  const cfg = h.tempDir();
  transcript(cfg, TREE, 1);
  const denied = async () => { throw failure('EACCES'); };
  await assert.rejects(findTranscript(sid(2), { configDir: cfg, fsApi: fsWith('readdir', denied) }), { code: 'EACCES' });
  await assert.rejects(findTranscript(sid(2), { configDir: cfg, fsApi: fsWith('lstat', denied) }), { code: 'EACCES' });
  assert.equal(await locateTranscript(sid(2), { configDir: cfg, fsApi: fsWith('lstat', denied) }), undefined);
  assert.equal(await findTranscript(sid(2), { configDir: cfg }), undefined);
  assert.equal(await findTranscript(sid(2), { configDir: path.join(cfg, 'nope') }), undefined);

  const { lstat } = fs.promises;
  try {
    fs.promises.lstat = async (file, ...rest) => (String(file).endsWith('.jsonl') ? denied() : lstat(file, ...rest));
    const [row] = await listed(cfg, [job(2)]);
    assert.deepEqual([row.empty, row.lastActivity], [undefined, undefined]);
  } finally {
    fs.promises.lstat = lstat;
  }
});

test('a transcript found elsewhere is not searched for again, until it moves', async () => {
  const cfg = h.tempDir();
  const file = transcript(cfg, TREE, 1);
  let scans = 0;
  const fsApi = fsWith('readdir', (...args) => { scans += 1; return fs.promises.readdir(...args); });
  const find = () => findTranscript(sid(1), { configDir: cfg, hint: MAIN, fsApi });
  assert.deepEqual([await find(), await find(), scans], [file, file, 1]);
  const other = path.resolve('/work/other');
  fs.rmSync(file);
  const moved = transcript(cfg, other, 1);
  assert.deepEqual([await find(), scans], [moved, 2]);
  const own = transcript(cfg, MAIN, 1);
  assert.deepEqual([await find(), scans], [own, 2], 'the listed folder comes first');
});

test('a poll looks in all project folders for a missing transcript once, then again when the row changes or after a minute', async () => {
  const cfg = h.tempDir();
  transcript(cfg, MAIN, 9);
  const rows = [job(1), job(2, { pid: h.fakePid(1), state: 'working', status: 'idle' })];
  let now = 1000000;
  const src = new sources.AgentsSource(() => 'claude', { table: NOTHING, configDir: cfg, clock: () => now, runner: async () => JSON.stringify(rows) });
  const { readdir } = fs.promises;
  let scans = 0;
  const poll = async () => {
    scans = 0;
    const out = await src.list();
    return [scans, ...out.map((r) => Boolean(r.empty))];
  };
  try {
    fs.promises.readdir = (dir, ...rest) => { if (String(dir) === path.join(cfg, 'projects')) scans += 1; return readdir(dir, ...rest); };
    assert.deepEqual(await poll(), [2, true, true]);
    now += 5000;
    assert.deepEqual(await poll(), [0, true, true]);
    transcript(cfg, TREE, 2);
    rows[1].status = 'busy';
    assert.deepEqual(await poll(), [1, true, false], 'its first message');
    transcript(cfg, MAIN, 1);
    assert.deepEqual(await poll(), [0, false, false], 'where the listing says: at once');
    fs.rmSync(fileIn(cfg, MAIN, 1));
    now += 60000;
    transcript(cfg, TREE, 1);
    assert.deepEqual(await poll(), [1, false, false], 'after a minute');
    rows.length = 0;
    await poll();
    assert.equal(src.misses.size, 0);
  } finally {
    fs.promises.readdir = readdir;
  }
});

test('conversationOf names the folder the conversation can be resumed in', async () => {
  const cfg = h.tempDir();
  transcript(cfg, MAIN, 1);
  transcript(cfg, TREE, 2);
  transcript(cfg, TREE, 3, [h.user('hello', { cwd: path.resolve('/elsewhere') })]);
  transcript(cfg, TREE, 4, [h.user('<command-name>/rename</command-name>', { cwd: TREE })]);
  assert.deepEqual(await conversationOf(sid(1), MAIN, cfg), { conversation: true, cwd: MAIN });
  assert.deepEqual(await conversationOf(sid(2), MAIN, cfg), { conversation: true, cwd: TREE });
  assert.deepEqual(await conversationOf(sid(3), MAIN, cfg), { conversation: true, cwd: MAIN }, 'its records do not name the folder');
  assert.equal((await conversationOf(sid(4), MAIN, cfg)).conversation, false, 'no turn yet');
  assert.deepEqual(await conversationOf(sid(5), MAIN, cfg), { conversation: false, cwd: MAIN });
  assert.equal((await conversationOf('../x', MAIN, cfg)).conversation, false);
});
