'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { activateExtension, waitFor } = require('./harness');

const SESSION_ID = '0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f';
const FOLDER = path.join(__dirname);
const PANEL_URI = `vscode://anthropic.claude-code/open?session=${SESSION_ID}`;

/** A background row as the agents listing returns it. */
const row = (over = {}) => ({
  kind: 'background', id: 'ab12cd34', sessionId: SESSION_ID, cwd: FOLDER, name: 'Fix the login bug', pid: 4242, startKey: 'start-1', ...over,
});
const warnings = (run) => run.fake.state.messages.filter((m) => m.level === 'warning');
const errors = (run) => run.fake.state.messages.filter((m) => m.level === 'error');

/** Replace `host.killProcess` for one test; returns the recorded calls and a restore function. */
function stubKill(behaviour) {
  const { host } = require('../../src/core');
  const original = host.killProcess;
  const calls = [];
  host.killProcess = async (pid, startKey) => { calls.push([pid, startKey]); return behaviour(pid, startKey); };
  return { calls, restore: () => { host.killProcess = original; } };
}

test('Kill passes the pid and its start key to host.killProcess at once, without a question', async () => {
  const stub = stubKill(async () => undefined);
  const run = activateExtension({ answers: [] });
  try {
    await run.fake.vscode.commands.executeCommand('familiar.kill', { session: row() });
    assert.deepEqual(stub.calls, [[4242, 'start-1']]);
    assert.deepEqual(warnings(run), [], 'no question: choosing Kill is the decision');
    assert.ok(run.fake.state.status.some((s) => /killed "Fix the login bug"/.test(s)));
  } finally {
    stub.restore();
    run.cleanup();
  }
});

test('Kill from the palette with no running session says so and kills nothing', async () => {
  const stub = stubKill(async () => undefined);
  const run = activateExtension({ answers: [] });
  try {
    await run.fake.vscode.commands.executeCommand('familiar.kill');
    assert.deepEqual(stub.calls, []);
    assert.ok(run.fake.state.messages.some((m) => m.message === 'No matching session.'));
  } finally {
    stub.restore();
    run.cleanup();
  }
});

test('Kill reports a reused or vanished pid instead of claiming success', async () => {
  const stub = stubKill(async () => { throw new Error('The process is not the one that was listed'); });
  const run = activateExtension({ answers: ['Kill'] });
  try {
    await run.fake.vscode.commands.executeCommand('familiar.kill', { session: row() });
    assert.equal(stub.calls.length, 1);
    assert.ok(warnings(run).some((m) => /was not killed: The process is not the one that was listed/.test(m.message)));
    assert.equal(run.fake.state.status.some((s) => /killed/.test(s)), false);
  } finally {
    stub.restore();
    run.cleanup();
  }
});

test('the chat panel URL is built only for a valid session id', async () => {
  const run = activateExtension({ claudeInstalled: true, folders: [FOLDER] });
  try {
    for (const sessionId of ['../../x', 'abc', '', undefined, `${SESSION_ID}/../x`]) {
      await run.fake.vscode.commands.executeCommand('familiar.openInChatPanel', { session: { sessionId, cwd: FOLDER, name: 'x' } });
    }
    assert.deepEqual(run.fake.state.opened, []);
    assert.equal(run.fake.state.terminals.length, 0);
  } finally {
    run.cleanup();
  }
});

test('a valid session id opens the documented chat panel URL', async () => {
  const run = activateExtension({ claudeInstalled: true, folders: [FOLDER] });
  try {
    const opening = run.fake.vscode.commands.executeCommand('familiar.openInChatPanel', { session: { sessionId: SESSION_ID, cwd: FOLDER, name: 'x' } });
    await waitFor(() => run.fake.state.opened.length > 0, 'the panel URL');
    assert.deepEqual(run.fake.state.opened, [PANEL_URI]);
    run.dispose();
    await opening;
  } finally {
    run.cleanup();
  }
});

test('a background id that is not hex never reaches the claude CLI', async () => {
  const run = activateExtension({ answers: ['Remove', 'Restart', 'Stop', 'Remove', 'Restart', 'Stop', 'Remove', 'Restart', 'Stop', 'Remove', 'Restart', 'Stop'] });
  try {
    for (const id of ['--help', '../x', '', undefined]) {
      await run.fake.vscode.commands.executeCommand('familiar.remove', { session: row({ id }) });
      await run.fake.vscode.commands.executeCommand('familiar.respawn', { session: row({ id }) });
      await run.fake.vscode.commands.executeCommand('familiar.stop', { session: row({ id }) });
    }
    const refused = errors(run).filter((m) => /has no valid background id/.test(m.message));
    assert.equal(refused.length, 12, 'every attempt was refused before any CLI call');
    assert.equal(errors(run).filter((m) => !/has no valid background id|Claude Code CLI not found/.test(m.message)).length, 0);
  } finally {
    run.cleanup();
  }
});
