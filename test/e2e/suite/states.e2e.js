'use strict';
// How Familiar reads a session's transcript and process: the state words of Projects (needs the core-states change), the
// background tasks of an old process (core-states) and chat panel sessions listed in Background (background-ux).
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const { FAILED, FORK, INTERRUPTED, MINUTE_MS, REWOUND, SAVED } = require('../fixtures/data');
const session = require('../lib/session');
const { waitFor } = require('../lib/wait');

const rowOf = async (title, text) => (await session.rows(title)).find((r) => r.text.includes(text));
const wordsOf = (row) => row.text.replace(row.text.split('·')[0], '');

describe('The state of a session', () => {
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  it('Projects says "rewound" for the original of a rewound chat, "interrupted" for a stopped turn, and keeps "failed" for a real failure', async () => {
    const [rewound, fork, interrupted, failed] = await waitFor('the four conversations in Projects', async () => {
      const rows = [REWOUND, FORK, INTERRUPTED, FAILED].map((s) => rowOf('Projects', s.title));
      const found = await Promise.all(rows);
      return found.every(Boolean) ? found : undefined;
    });
    assert.match(wordsOf(rewound), /rewound/, `the original says rewound: ${rewound.text}`);
    assert.doesNotMatch(rewound.text, /failed/, 'the original does not say failed, although it ends on a prompt nobody answered');
    assert.match(rewound.label, /rewound/, 'a screen reader says it too');
    assert.match(wordsOf(interrupted), /interrupted/, `the interrupted turn says interrupted: ${interrupted.text}`);
    assert.doesNotMatch(interrupted.text, /failed/);
    assert.match(wordsOf(failed), /failed/, `a conversation that ended on an unanswered prompt, with no fork, still says failed: ${failed.text}`);
    assert.doesNotMatch(fork.text, /rewound|failed|interrupted/, `the newer chat is a normal conversation: ${fork.text}`);
  });
});

describe('Open on a background session whose background tasks are from an earlier process', () => {
  const OPENED_MS = 10 * MINUTE_MS;
  const base = { folder: 'alpha', state: 'idle', status: 'idle', alive: true, ageMs: OPENED_MS, detail: 'Waiting for a prompt', reply: 'Done.' };
  /** A launch record of a background shell command, written `ago` ms ago (the shape Claude Code writes). */
  const launch = (sessionId, taskId, ago) => ({
    type: 'user', sessionId, timestamp: new Date(Date.now() - ago).toISOString(),
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_01', content: 'started' }] },
    toolUseResult: { backgroundTaskId: taskId, command: 'npm run watch' },
  });
  const OLD = { ...base, id: 'f6a7b8c9', sessionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', name: 'Idle after an earlier process' };
  const CURRENT = { ...base, id: 'a7b8c9d0', sessionId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', name: 'Idle with its own task' };

  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  it('treats it as idle: no warning that tasks are running, and it is handed to the chat panel', async () => {
    // The task was launched 20 minutes ago, 10 minutes before the process of the job started: stopping a process ends its tasks.
    session.addBackground(OLD, { extra: [launch(OLD.sessionId, 'bshell01', 2 * OPENED_MS)] });
    await waitFor('the session in Background', async () => (await session.backgroundTexts()).some((t) => t.includes(OLD.name)));
    assert.ok(await session.clickRow('Background', OLD.name));
    await waitFor('the session sent to the chat panel', () => session.panelRequests().some((u) => u.includes(OLD.sessionId)), { timeoutMs: 30000 });
    assert.deepEqual(await session.notices('still running'), [], 'no warning about running tasks');
    assert.ok(session.cliCalls().some((c) => c.args[0] === 'stop' && c.args[1] === OLD.id), 'the idle process was stopped for the hand-off');
  });

  it('still warns, and stops nothing, when the task was launched by the current process', async () => {
    session.addBackground(CURRENT, { extra: [launch(CURRENT.sessionId, 'bshell02', MINUTE_MS)] });
    await waitFor('the session in Background', async () => (await session.backgroundTexts()).some((t) => t.includes(CURRENT.name)));
    assert.ok(await session.clickRow('Background', CURRENT.name));
    const warning = await waitFor('the warning about the running task', async () => (await session.notices('1 background task still running'))[0]);
    assert.ok(warning.buttons.some((b) => b.label === 'Stop and open in panel'), 'the user decides whether to stop it');
    await vscode.commands.executeCommand('notifications.clearAll');
    await session.settle();
    assert.deepEqual(session.cliCalls().filter((c) => c.args[0] === 'stop'), [], 'closing the warning stops nothing');
    assert.deepEqual(session.panelRequests(), [], 'and sends nothing to the chat panel');
  });
});

describe('A session open in a chat panel', () => {
  const [PANEL] = SAVED;
  let panelProcess;
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    if (panelProcess) {
      panelProcess.kill();
      panelProcess = undefined;
    }
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  it('is listed in Background as well as in Projects', async () => {
    // A chat panel session is an interactive claude process that is a child of this window's extension host. The test runs
    // in that host, so a child process of the test is one; the fake CLI lists it under the id of a saved conversation.
    panelProcess = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    session.changeSessions((all) => [...all, {
      kind: 'interactive', sessionId: PANEL.sessionId, cwd: `${session.fixture.work}/alpha`, name: PANEL.title, pid: panelProcess.pid, startedAt: Date.now(),
    }]);
    await vscode.commands.executeCommand('familiar.refresh');
    const inBackground = await waitFor('the chat panel session in Background', () => rowOf('Background', PANEL.title));
    assert.match(inBackground.label, /in chat panel/i, inBackground.label);
    const inProjects = await rowOf('Projects', PANEL.title);
    assert.ok(inProjects, 'and it stays in Projects');
    assert.match(inProjects.label, /in chat panel/i, inProjects.label);
  });
});
