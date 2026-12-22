'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { activateExtension, ensureJobStates, waitFor } = require('./harness');

const SESSION_ID = '0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f';
const JOB_ID = 'ab12cd34';
const FOLDER = path.join(__dirname);
const AGENTS_ARGS = ['agents', '--json', '--all'];
const DIRTY_STDOUT = `ok\u001b[31m‮${'x'.repeat(500)}`;
const STATUS_PREFIX = 'Familiar: ';
const MAX_STATUS_CHARS = 200;

/** A background row as the agents listing returns it. */
const row = (over = {}) => ({
  kind: 'background', id: JOB_ID, sessionId: SESSION_ID, cwd: FOLDER, name: 'Fix the login bug', pid: 4242, startKey: 'start-1', ...over,
});
const warnings = (run) => run.fake.state.messages.filter((m) => m.level === 'warning');
const errors = (run) => run.fake.state.messages.filter((m) => m.level === 'error');

/** Replace `host.run` with a recorder: `agents --json --all` answers with `listing()`, everything else with `stdout`. */
function stubRun({ listing = () => [], stdout = '' } = {}) {
  const { host } = require('../../src/core');
  const original = host.run;
  const calls = [];
  host.run = async (file, args) => {
    calls.push({ file, args });
    if (args.join(' ') === AGENTS_ARGS.join(' ')) ensureJobStates(listing());
    return args.join(' ') === AGENTS_ARGS.join(' ') ? JSON.stringify(listing()) : stdout;
  };
  const jobCalls = () => calls.map((c) => c.args).filter((a) => ['stop', 'rm', 'respawn'].includes(a[0]));
  return { calls, jobCalls, restore: () => { host.run = original; } };
}

const withClaude = (over = {}) => ({ settings: { 'familiar.claudePath': process.execPath }, folders: [FOLDER], claudeInstalled: true, ...over });

test('opening a background row whose id is "--all" never runs claude stop or rm', async () => {
  const stub = stubRun();
  const run = activateExtension(withClaude());
  try {
    // The session's conversation is on disk, so the question is only about the id (an unreadable transcript asks first).
    ensureJobStates([row({ id: '--all', status: 'waiting' })], { configDir: run.configDir });
    await run.fake.vscode.commands.executeCommand('familiar.openInChatPanel', { session: row({ id: '--all', status: 'waiting' }) });
    assert.deepEqual(stub.jobCalls(), []);
    assert.ok(errors(run).some((m) => /Could not open .* in the chat panel: the background session has no valid id/.test(m.message)));
  } finally {
    stub.restore();
    run.cleanup();
  }
});

test('renaming a background row whose id is "--all" never runs claude stop, rm or resume', async () => {
  const stub = stubRun();
  const run = activateExtension(withClaude({ input: 'A new name' }));
  try {
    ensureJobStates([row({ id: '--all', status: 'waiting' })], { configDir: run.configDir });
    await run.fake.vscode.commands.executeCommand('familiar.rename', { session: row({ id: '--all', status: 'waiting' }) });
    assert.deepEqual(stub.jobCalls(), []);
    assert.equal(stub.calls.some((c) => c.args[0] !== 'agents' && (c.args.includes('--resume') || c.args.includes('--all'))), false);
    assert.ok(errors(run).some((m) => /Rename failed: the background session has no valid id/.test(m.message)));
  } finally {
    stub.restore();
    run.cleanup();
  }
});

test('removing the empty row "--all" from the notice never runs claude rm', async () => {
  const stub = stubRun();
  const run = activateExtension(withClaude({ answers: ['Remove'] }));
  try {
    await run.fake.vscode.commands.executeCommand('familiar.openInChatPanel', { session: row({ id: '--all', pid: undefined, empty: true }) });
    assert.deepEqual(stub.jobCalls(), []);
  } finally {
    stub.restore();
    run.cleanup();
  }
});

test('Stop acts at once (no question) and the status text is cleaned and capped', async () => {
  const stub = stubRun({ stdout: DIRTY_STDOUT });
  const run = activateExtension(withClaude({ answers: [] }));
  try {
    await run.fake.vscode.commands.executeCommand('familiar.stop', { session: row() });
    assert.deepEqual(warnings(run), [], 'no question');
    assert.deepEqual(stub.jobCalls(), [['stop', JOB_ID]]);
    const text = run.fake.state.status.find((t) => /stopped/.test(t));
    assert.ok(text, 'a status text');
    assert.doesNotMatch(text, /[\u0000-\u001f‮]/);
    assert.ok(text.length <= STATUS_PREFIX.length + MAX_STATUS_CHARS, `status is ${text.length} characters`);
  } finally {
    stub.restore();
    run.cleanup();
  }
});

test('Restart without a question is still refused in Restricted Mode: no respawn reaches the CLI', async () => {
  const stub = stubRun();
  const run = activateExtension(withClaude({ trusted: false, answers: [] }));
  try {
    await run.fake.vscode.commands.executeCommand('familiar.respawn', { session: row() });
    assert.deepEqual(stub.jobCalls(), [], 'nothing restarted');
    assert.ok(run.fake.state.messages.some((m) => /Restricted Mode/.test(m.message)), 'the refusal explains itself');
  } finally {
    stub.restore();
    run.cleanup();
  }
});

test('Restart in a trusted workspace acts at once: one respawn of the job, no question', async () => {
  const stub = stubRun();
  const run = activateExtension(withClaude({ answers: [] }));
  try {
    await run.fake.vscode.commands.executeCommand('familiar.respawn', { session: row() });
    assert.deepEqual(stub.jobCalls(), [['respawn', JOB_ID]]);
    assert.deepEqual(warnings(run), [], 'no question');
  } finally {
    stub.restore();
    run.cleanup();
  }
});

test('a pending open for a running background session opens the Familiar panel and never stops, attaches or hands it to the Claude Code panel', async () => {
  const core = require('../../src/core');
  const stub = stubRun({ listing: () => [row({ status: 'waiting' })] });
  const run = activateExtension(withClaude());
  try {
    const store = new core.pending.PendingStore(path.join(run.scratch, 'global-storage', 'pending.json'));
    await store.add({ action: 'open', folder: FOLDER, sessionId: SESSION_ID });
    run.fake.state.windowState.fire({ focused: true });
    await waitFor(() => run.fake.state.panels.length > 0, 'the Familiar panel tab');
    assert.equal(run.fake.state.panels[0].viewType, 'familiar.panel');
    assert.deepEqual(run.fake.state.terminals, [], 'not attached');
    assert.deepEqual(stub.jobCalls(), [], 'no stop, no rm');
    assert.deepEqual(run.fake.state.opened, [], 'not handed to the chat panel either');
  } finally {
    stub.restore();
    run.cleanup();
  }
});
