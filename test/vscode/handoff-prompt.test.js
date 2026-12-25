'use strict';
// A hand-off that had to stop a session while it was working opens the chat panel with a "continue" prompt pre-filled in the
// prompt box (never sent); every other way into the panel carries no prompt. Synthetic transcripts only; no real claude command runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { handoffs, SESSION_ID } = require('./handoff-fixture');

const STOP_AND_OPEN = 'Stop and open in panel';
const PLAIN = `vscode://anthropic.claude-code/open?session=${SESSION_ID}`;
const JOB_ID = 'ab12cd34';

const agentLaunch = { type: 'user', message: { role: 'user', content: 'x' }, toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'a1' } };

/** A Handoff over the fixture: stops, removals and terminals are recorded, and the panel "opens" at once. */
function setup({ answers = [] } = {}) {
  const t = handoffs();
  const calls = { stop: [], rm: [], terminals: [] };
  t.fake.state.answers.push(...answers);
  t.fake.state.folders = [t.session.cwd];
  t.fake.state.claudeInstalled = true;
  const handoff = t.make({ deps: {
    stopJob: async (r) => { calls.stop.push(r.id); return true; },
    runJob: async (verb, id) => { calls[verb].push(id); },
    terminals: { open: (...args) => calls.terminals.push(args) },
    verifyTimeoutMs: 60,
  } });
  const row = (over = {}) => ({ kind: 'background', id: JOB_ID, sessionId: SESSION_ID, cwd: t.session.cwd, name: 'Chat', pid: 4242, ...over });
  const writeTranscript = (...lines) => {
    const file = t.core.sources.transcriptOf(SESSION_ID, t.session.cwd, process.env.CLAUDE_CONFIG_DIR);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  };
  // The module needs the fake editor installed by handoffs(), so it is read only now.
  const { RESUME_PROMPT } = require('../../src/vscode/handoff');
  return { t, calls, handoff, row, writeTranscript, RESUME_PROMPT, opened: () => t.fake.state.opened };
}

/** The pre-filled prompt of a recorded URI, or undefined when it has none. */
const promptOf = (uri) => new URL(uri).searchParams.get('prompt') ?? undefined;

test('Stop and open in panel on a working session: it stops and the panel opens with the continue prompt pre-filled', async () => {
  const x = setup({ answers: [STOP_AND_OPEN] });
  try {
    const row = x.row({ status: 'busy', state: 'working' });
    x.t.rows.push(row);
    await x.handoff.handToPanel(row);
    assert.deepEqual(x.calls.stop, [JOB_ID]);
    assert.equal(x.opened().length, 1);
    assert.equal(new URL(x.opened()[0]).searchParams.get('session'), SESSION_ID);
    assert.equal(promptOf(x.opened()[0]), x.RESUME_PROMPT);
    assert.doesNotMatch(x.RESUME_PROMPT, /[&=%#+]/, 'nothing the panel could split or decode twice when it reads the URL');
    assert.match(x.RESUME_PROMPT, /^Familiar \(VS Code extension\): .*while it was working\. Continue where you left off\.$/);
  } finally {
    x.t.cleanup();
  }
});

test('Stop and open in panel on an idle session with background tasks still running carries the prompt too', async () => {
  const x = setup({ answers: [STOP_AND_OPEN] });
  try {
    const row = x.row({ status: 'waiting' });
    x.t.rows.push(row);
    x.writeTranscript({ type: 'user', message: { role: 'user', content: 'hello' } }, agentLaunch);
    await x.handoff.handToPanel(row);
    assert.deepEqual(x.calls.stop, [JOB_ID]);
    assert.equal(promptOf(x.opened()[0]), x.RESUME_PROMPT);
  } finally {
    x.t.cleanup();
  }
});

test('declining Stop and open in panel stops nothing and opens nothing, so no prompt goes anywhere', async () => {
  const x = setup();
  try {
    const row = x.row({ status: 'busy', state: 'working' });
    x.t.rows.push(row);
    await x.handoff.handToPanel(row);
    assert.deepEqual(x.calls.stop, []);
    assert.deepEqual(x.opened(), []);
  } finally {
    x.t.cleanup();
  }
});

test('an idle session stopped by a click opens in the panel without a prompt', async () => {
  const x = setup();
  try {
    const row = x.row({ status: 'waiting' });
    x.t.rows.push(row);
    await x.handoff.handToPanel(row);
    assert.deepEqual(x.calls.stop, [JOB_ID]);
    assert.deepEqual(x.opened(), [PLAIN]);
  } finally {
    x.t.cleanup();
  }
});

test('an idle session stopped after the user confirmed a tab event opens without a prompt', async () => {
  const x = setup({ answers: ['Open in Chat Panel'] });
  try {
    const row = x.row({ status: 'waiting' });
    x.t.rows.push(row);
    await x.handoff.handToPanel(row, undefined, { confirm: true });
    assert.deepEqual(x.calls.stop, [JOB_ID]);
    assert.deepEqual(x.opened(), [PLAIN]);
  } finally {
    x.t.cleanup();
  }
});

test('the job of Familiar\'s own /cd is stopped for the hand-off without a prompt, although the CLI never reported it done', async () => {
  const x = setup();
  try {
    // A fresh /cd job has a process, no state yet and an idle status: not working, but the guard keeps any other such job.
    const row = x.row({ status: 'idle' });
    assert.equal(x.t.core.model.isIdleWorking(row), true);
    x.t.rows.push(row);
    await x.handoff.handToPanel(row, undefined, { ownCdJob: JOB_ID });
    assert.deepEqual(x.calls.stop, [JOB_ID]);
    assert.deepEqual(x.opened(), [PLAIN]);
  } finally {
    x.t.cleanup();
  }
});

test('Retry in Chat Panel of a session that is not running opens it without a prompt and stops nothing', async () => {
  const x = setup();
  try {
    const row = x.row({ pid: undefined, state: 'done' });
    x.t.rows.push(row);
    await x.handoff.openInChatPanel(row);
    assert.deepEqual(x.calls.stop, []);
    assert.deepEqual(x.opened(), [PLAIN]);
  } finally {
    x.t.cleanup();
  }
});

test('a saved session opens in the panel without a prompt', async () => {
  const x = setup();
  try {
    await x.handoff.openInChatPanel({ kind: 'saved', sessionId: SESSION_ID, cwd: x.t.session.cwd, name: 'Chat' });
    assert.deepEqual(x.calls.stop, []);
    assert.deepEqual(x.opened(), [PLAIN]);
  } finally {
    x.t.cleanup();
  }
});
