'use strict';
// New session against the fake `claude` CLI of the end-to-end tests (test/e2e/fixtures/fake-claude.js): the real `host.run` spawns it, it
// prints what the CLI prints and lists the job in `agents --json --all`, so the whole chain runs: start, parse the id, read the listing,
// attach the tab. The fake keeps its state in a file under .cache and logs every call; no real session is ever started.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const host = require('../../src/core/host');
const model = require('../../src/core/model');
const panelNewchat = require('../../src/core/panel-newchat');
const { waitFor } = require('./harness');
const { tempDir, cleanup } = require('../core/helpers');
const { setup } = require('./panel-fixture');

test.after(cleanup);

const FAKE = path.resolve(__dirname, '..', 'e2e', 'fixtures', 'fake-claude.js');

/** A fake CLI with an empty state, a folder to start in, and `run` / `list` that go through the real `host.run`. */
function world() {
  const root = tempDir('test-newchat-');
  const folder = path.join(root, 'project');
  fs.mkdirSync(folder, { recursive: true });
  const stateFile = path.join(root, 'state.json');
  const logFile = path.join(root, 'calls.jsonl');
  fs.writeFileSync(stateFile, JSON.stringify({ sessions: [] }));
  const env = { ...process.env, FAKE_CLAUDE_STATE: stateFile, FAKE_CLAUDE_LOG: logFile };
  const run = (args, cwd) => host.run(process.execPath, [FAKE, ...args], { cwd, env, timeoutMs: 10000 });
  return {
    folder,
    run,
    list: async () => model.parseAgents(await run(['agents', '--json', '--all'], root)),
    calls: () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).args) : []),
    sessions: () => JSON.parse(fs.readFileSync(stateFile, 'utf8')).sessions,
  };
}

test('the fake CLI: `claude --bg` with no prompt starts an idle background session in the folder and the listing shows it', async () => {
  const w = world();
  const result = await panelNewchat.startSession({
    cwd: w.folder, run: w.run, list: w.list, isDirectory: host.isDirectorySync, sleep: async () => undefined,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(w.calls().slice(0, 1), [['--bg']], 'exactly the documented command: no prompt, no name, nothing else');
  const [row] = w.sessions();
  assert.deepEqual([result.jobId, result.sessionId], [row.id, row.sessionId]);
  assert.equal(row.cwd, w.folder, 'it runs in the chosen folder');
  assert.equal(row.state, 'blocked', 'idle: it waits for its first message');
  assert.deepEqual(w.calls().map((a) => a[0]).filter((verb) => verb !== 'agents' && verb !== '--bg'), [], 'no stop, rm, attach or resume');
});

test('the chat panel: New session through the fake CLI opens a draft tab and attaches it to the listed job', async () => {
  const w = world();
  const u = setup({
    fake: { folders: [w.folder] },
    start: (cwd, isCancelled) => panelNewchat.startSession({ cwd, run: w.run, list: w.list, isDirectory: host.isDirectorySync, sleep: async () => undefined, isCancelled }),
  });
  try {
    const panel = await u.open(1, { cwd: w.folder });
    u.fake.state.quickPick = (items) => items[0];
    panel.send({ v: 1, type: 'chat.new' });
    await waitFor(() => u.all.length === 2 && w.sessions().length === 1, 'the session and its tab');
    const [row] = w.sessions();
    await waitFor(() => u.panels.entries.has(row.sessionId), 'the tab attached to the listed session');
    const tab = u.all[1];
    tab.send({ v: 1, type: 'ready' });
    await waitFor(() => tab.got('init').length, 'init');
    assert.deepEqual(tab.got('init')[0].state, { v: 2, sessionId: row.sessionId, jobId: row.id, title: 'New session', bookmarksOpen: false, cwd: w.folder });
    assert.deepEqual(u.events.map((e) => e.type), ['chat.newRequested', 'chat.started']);
    assert.deepEqual(w.calls().filter((a) => a[0] === '--bg'), [['--bg']]);
  } finally {
    u.cleanup();
  }
});

test('the fake CLI: a folder that was removed after the pick starts nothing; a CLI that fails is reported with its message', async () => {
  const w = world();
  const gone = path.join(w.folder, 'gone');
  const missing = await panelNewchat.startSession({ cwd: gone, run: w.run, list: w.list, isDirectory: host.isDirectorySync, sleep: async () => undefined });
  assert.deepEqual(missing, { ok: false, reason: 'folder' });
  assert.deepEqual(w.calls(), []);
  const failing = await panelNewchat.startSession({
    cwd: w.folder, run: (args, cwd) => host.run(process.execPath, [FAKE, '--nope'], { cwd, env: { ...process.env, FAKE_CLAUDE_STATE: path.join(w.folder, 'state.json') }, timeoutMs: 10000 }),
    list: w.list, isDirectory: host.isDirectorySync, sleep: async () => undefined,
  });
  assert.equal(failing.reason, 'cli');
  assert.match(failing.error.message, /unsupported command/);
  assert.deepEqual(w.sessions(), []);
});
