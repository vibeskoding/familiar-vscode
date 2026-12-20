'use strict';
// Lifecycle matrix, core part (docs/qa/lifecycle-matrix.md): the pure decisions behind the hand-offs. Expected results come
// from docs/guide.md, docs/concepts.md and the setting descriptions in package.json, never from what the code does.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const sources = require('../../src/core/sources');
const model = require('../../src/core/model');
const h = require('./helpers');

test.after(h.cleanup);

const SID = '0b3f1c52-8d4e-4a67-9c21-5e7a1d9f3b48';
const SID_2 = '7c2d9e10-1a2b-4c3d-8e4f-5a6b7c8d9e0f';
const DAY_MS = 86400000;
const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);
const WIN = path.win32;
const POSIX = path.posix;

// ---------- W / K. Which folder a session belongs to, on every OS ----------

test('LC-K01 the chat panel resumes a session only when its folder is exactly an open folder, in POSIX and Windows forms; every other case is Move to This Folder', () => {
  const cases = [
    // [cwd, open folders, path module, canOpenInPanel, isElsewhere]
    ['/w/repo', ['/w/repo'], POSIX, true, false],
    ['/w/repo/', ['/w/repo'], POSIX, true, false],
    ['/w/repo', ['/w/other', '/w/repo'], POSIX, true, false],
    ['/w/repo/sub', ['/w/repo'], POSIX, false, true],
    ['/w', ['/w/repo'], POSIX, false, true],
    ['/w/repo2', ['/w/repo'], POSIX, false, true],
    ['/w/Repo', ['/w/repo'], POSIX, false, true],
    ['/w/repo', [], POSIX, false, false],
    ['C:\\W\\Repo', ['c:\\w\\repo'], WIN, true, false],
    ['C:/W/Repo', ['C:\\W\\Repo'], WIN, true, false],
    ['C:\\W\\Repo\\', ['C:\\W\\Repo'], WIN, true, false],
    ['\\\\SRV\\Share\\Proj', ['\\\\srv\\share\\proj'], WIN, true, false],
    ['C:\\W\\Repo\\sub', ['C:\\W\\Repo'], WIN, false, true],
    ['C:\\W\\Repo2', ['C:\\W\\Repo'], WIN, false, true],
    ['D:\\W\\Repo', ['C:\\W\\Repo'], WIN, false, true],
    ['C:\\', ['C:\\W\\Repo'], WIN, false, true],
  ];
  for (const [cwd, folders, p, can, elsewhere] of cases) {
    const session = { sessionId: SID, cwd };
    assert.equal(model.canOpenInPanel(session, folders, p), can, `canOpenInPanel ${cwd} in ${folders}`);
    assert.equal(model.isElsewhere(session, folders, p), elsewhere, `isElsewhere ${cwd} in ${folders}`);
  }
});

test('LC-W02 two windows of overlapping folders see the same session differently: inside, overlap or outside', () => {
  const windows = { parent: ['/w/repo'], child: ['/w/repo/pkg'], unrelated: ['/other'] };
  const expected = {
    '/w/repo': { parent: 'inside', child: 'overlap', unrelated: 'outside' },
    '/w/repo/pkg': { parent: 'inside', child: 'inside', unrelated: 'outside' },
    '/w/repo/pkg/deep': { parent: 'inside', child: 'inside', unrelated: 'outside' },
  };
  for (const [cwd, byWindow] of Object.entries(expected)) {
    for (const [name, folders] of Object.entries(windows)) assert.equal(model.relationOf({ cwd }, folders, POSIX), byWindow[name], `${cwd} from the ${name} window`);
  }
  assert.equal(model.canOpenInPanel({ sessionId: SID, cwd: '/w/repo' }, windows.parent, POSIX), true);
  assert.equal(model.canOpenInPanel({ sessionId: SID, cwd: '/w/repo' }, windows.child, POSIX), false, 'the child window cannot resume the parent folder\'s session');
});

test('LC-B13 a tab is matched to a background session only when exactly one running session of this folder has that title', () => {
  const folders = [path.resolve('/w/repo')];
  const row = (over = {}) => ({ kind: 'background', id: 'ab12cd34', sessionId: SID, cwd: folders[0], name: 'Fix it', pid: 10, ...over });
  const cases = [
    [[row()], 'Fix it', true, 'one running session with that title'],
    [[row(), row({ id: 'cd34ef56', sessionId: SID_2 })], 'Fix it', false, 'two running sessions with that title: ambiguous'],
    [[row({ pid: undefined })], 'Fix it', false, 'stopped session'],
    [[row({ cwd: path.resolve('/w/other') })], 'Fix it', false, 'another folder'],
    [[row({ cwd: path.join(folders[0], 'sub') })], 'Fix it', false, 'a subfolder: the panel cannot resume it'],
    [[row()], 'fix it', false, 'different case'],
    [[row()], 'Fix it ', false, 'trailing space'],
    [[row({ kind: 'interactive' })], 'Fix it', false, 'not a background session'],
  ];
  for (const [sessions, label, matches, what] of cases) assert.equal(Boolean(model.backgroundForTab(sessions, label, folders)), matches, what);
});

// ---------- F. Stopped and duplicate background jobs ----------

/** An AgentsSource whose `claude agents --json --all` lists `rows`; no process table, no other windows. */
function listing(rows) {
  const configDir = h.tempDir();
  return new sources.AgentsSource(() => 'claude', {
    runner: async () => JSON.stringify(rows), table: { async snapshot() { return new Map(); } }, configDir, windows: () => [],
  });
}
const job = (id, over = {}) => ({ kind: 'background', id, sessionId: SID, cwd: path.resolve('/w/repo'), name: 'Chat', ...over });

test('LC-F02 a job that is running hides the stopped duplicates of its conversation (after a restart the daemon respawns jobs)', async () => {
  const rows = await listing([job('aaaaaaaa', { state: 'stopped' }), job('bbbbbbbb', { pid: 111, state: 'working' }), job('cccccccc', { state: 'done' })]).list();
  assert.deepEqual(rows.map((r) => r.id), ['bbbbbbbb']);
});

test('LC-F03 two stopped jobs of one conversation are one row ("one row per conversation")', async () => {
  const rows = await listing([job('aaaaaaaa', { state: 'stopped' }), job('bbbbbbbb', { state: 'done' })]).list();
  assert.equal(rows.length, 1, `rows: ${rows.map((r) => r.id)}`);
});

test('LC-F04 two running jobs of one conversation are both kept: a running process is never hidden', async () => {
  const rows = await listing([job('aaaaaaaa', { pid: 111, state: 'working' }), job('bbbbbbbb', { pid: 222, state: 'working' })]).list();
  assert.deepEqual(rows.map((r) => r.id).sort(), ['aaaaaaaa', 'bbbbbbbb']);
});

test('LC-F05 rows of different conversations are never merged', async () => {
  const rows = await listing([job('aaaaaaaa', { state: 'stopped' }), job('bbbbbbbb', { sessionId: SID_2, state: 'stopped' })]).list();
  assert.equal(rows.length, 2);
});

// ---------- H. Archive age ----------

test('LC-H03 a session is archived by age only when idle for more than the number of days; 0 never archives, a running session never does', () => {
  const idle = (days, extra = {}) => ({ sessionId: SID, kind: 'background', lastActivity: NOW - days * DAY_MS, ...extra });
  const none = { archived: {}, unarchivedAt: {} };
  const cases = [
    [idle(13), 14, false, '13 days, limit 14'],
    [idle(14), 14, false, 'exactly 14 days is not more than 14'],
    [idle(14, { lastActivity: NOW - 14 * DAY_MS - 1 }), 14, true, '14 days and 1 ms'],
    [idle(20), 30, false, '20 days, limit 30'],
    [idle(31), 30, true, '31 days, limit 30'],
    [idle(400), 0, false, '0 = never'],
    [idle(400, { pid: 99 }), 14, false, 'a running session'],
    [{ sessionId: SID, kind: 'background' }, 14, false, 'no activity time known'],
  ];
  for (const [s, days, expected, what] of cases) assert.equal(model.isArchived(s, none, days, NOW), expected, what);
});

test('LC-H04 archived by hand stays archived whatever the setting; Unarchive keeps the session in Background for another full period', () => {
  const s = { sessionId: SID, kind: 'background', lastActivity: NOW - DAY_MS };
  assert.equal(model.isArchived(s, { archived: { [SID]: NOW } }, 0, NOW), true);
  assert.equal(model.isArchived({ ...s, pid: 5 }, { archived: { [SID]: NOW } }, 14, NOW), true, 'by hand, even while running');
  const old = { ...s, lastActivity: NOW - 40 * DAY_MS };
  assert.equal(model.isArchived(old, { archived: {}, unarchivedAt: { [SID]: NOW - DAY_MS } }, 14, NOW), false, 'unarchived yesterday');
  assert.equal(model.isArchived(old, { archived: {}, unarchivedAt: { [SID]: NOW - 15 * DAY_MS } }, 14, NOW), true, 'unarchived 15 days ago');
});

test('LC-H05 a setting value outside its range (below 0, not a number) never archives every idle session', () => {
  const old = { sessionId: SID, kind: 'background', lastActivity: NOW - 400 * DAY_MS };
  const none = { archived: {}, unarchivedAt: {} };
  for (const bad of [-1, -14, NaN, 'abc', undefined, null]) assert.equal(model.isArchived(old, none, bad, NOW), false, `archiveAfterDays = ${String(bad)}`);
  assert.equal(model.isArchived(old, none, '14', NOW), true, 'a numeric string counts as its number');
});
