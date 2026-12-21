'use strict';
// Second-round review fixes: a fresh listing before a background start, and one store read per render.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createFake, installFake, REPO } = require('./fake-vscode');
const { activateExtension, waitFor } = require('./harness');
const { removeTreeBestEffort } = require('../support/remove-tree');

const SESSION_ID = '0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f';
const JOB_ID = 'ab12cd34';
const FOLDER = path.join(__dirname);
const AGENTS = 'agents --json --all';
const SESSIONS = 30;

/** Replace `host.run` with a recorder that answers the agents listing with `listing()`. */
function stubRun(listing) {
  const { host } = require('../../src/core');
  const original = host.run;
  const calls = [];
  host.run = async (file, args) => {
    calls.push(args);
    return args.join(' ') === AGENTS ? JSON.stringify(listing()) : '';
  };
  return { calls, restore: () => { host.run = original; } };
}

test('toBackground lists afresh before it starts the process, so a session reopened a moment ago is not started twice', async () => {
  fs.mkdirSync(path.join(REPO, '.cache'), { recursive: true });
  const scratch = fs.mkdtempSync(path.join(REPO, '.cache', 'test-vscode-'));
  const previous = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = path.join(scratch, 'claude-config');
  const fake = createFake();
  const hook = installFake(fake);
  try {
    const core = require(path.join(REPO, 'src', 'core'));
    const { Handoff } = require(path.join(REPO, 'src', 'vscode', 'handoff.js'));
    const cwd = path.join(scratch, 'project');
    const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', core.model.encodeProjectDir(cwd));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${SESSION_ID}.jsonl`), '{"type":"user","message":{"role":"user","content":"hello"}}\n');
    const listings = [];
    let reopened = true;
    const stale = [];
    const fresh = () => (reopened ? [{ sessionId: SESSION_ID, pid: 4321, kind: 'background', id: JOB_ID }] : []);
    const started = [];
    const handoff = new Handoff({
      life: { disposed: false, sleep: async () => undefined },
      agents: { list: async (options) => { listings.push(options); return options && options.maxAgeMs ? stale : fresh(); } },
      data: { sessions: [] },
      globalState: { get: () => ({}), update: async () => undefined },
      terminals: {},
      runClaude: async (args) => { started.push(args); return ''; },
      runJob: async () => '',
      inFolderWindow: async () => undefined,
      acquireLock: async () => async () => undefined,
      tick() {},
    });
    const session = { sessionId: SESSION_ID, cwd, name: 'Chat', pid: 1234 };
    await handoff.toBackground(session, 'Chat', false);
    assert.deepEqual(started, [], 'reopened in the last second: the fresh listing shows it, so nothing starts');
    assert.ok(listings.every((o) => !o || !o.maxAgeMs), 'the listing is never the cached one');
    reopened = false;
    await handoff.toBackground(session, 'Chat', false);
    assert.equal(started.length, 1, 'control: with nothing reopened the session does start in the background');
    assert.deepEqual(started[0].slice(0, 3), ['--resume', SESSION_ID, '--bg']);
  } finally {
    hook.uninstall();
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previous;
    removeTreeBestEffort(scratch);
  }
});

test('one render reads the store once, however many sessions there are', async () => {
  const rows = Array.from({ length: SESSIONS }, (_, i) => ({
    kind: 'background',
    id: `ab12cd${String(i).padStart(2, '0')}`,
    sessionId: `0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e${String(i).padStart(2, '0')}`,
    cwd: FOLDER,
    name: `Chat ${i}`,
    pid: 4242,
    status: 'waiting',
  }));
  const stub = stubRun(() => rows);
  const run = activateExtension({ settings: { 'familiar.claudePath': process.execPath }, folders: [FOLDER] });
  try {
    await waitFor(() => stub.calls.length > 0, 'the first listing');
    const children = (view) => run.fake.state.views[`familiar.${view}`].options.treeDataProvider.getChildren();
    // The listing also takes a process snapshot, which can take seconds on Windows: wait for the rows, not a fixed delay.
    // A loading row stands in until the first listing arrives: wait for the session rows, which are what read the store. The
    // sessions of this window's only folder are top-level rows (no folder node).
    await waitFor(async () => (await children('background')).some((n) => n.session), 'the listed rows');
    const { globalState } = run.context;
    const original = globalState.keys;
    let reads = 0;
    globalState.keys = () => { reads += 1; return original(); };
    const groups = await children('background');
    assert.ok(groups.length > 0, 'the rows render');
    assert.ok(reads >= 1 && reads <= 3, `Background: a fixed number of store snapshots (the input key before and after the build, one for the render), however many of ${SESSIONS} sessions (${reads})`);
    reads = 0;
    await children('archived');
    assert.ok(reads >= 1 && reads <= 3, `Archived: a fixed number of store snapshots (the input key before and after the build, one for the render), however many of ${SESSIONS} sessions (${reads})`);
  } finally {
    stub.restore();
    run.cleanup();
  }
});
