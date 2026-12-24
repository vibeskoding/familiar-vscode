'use strict';
// How Familiar reads a session's transcript and process: the state words of Projects (needs the core-states change), the
// background tasks of an old process (core-states) and chat panel sessions listed in Background (background-ux).
const assert = require('node:assert/strict');
const { describe, it, before, beforeEach, afterEach, after } = require('node:test');
const vscode = require('vscode');
const { FAILED, FORK, INTERRUPTED, MINUTE_MS, REWOUND, SAVED } = require('../fixtures/data');
const session = require('../lib/session');
const { waitFor } = require('../lib/wait');
const { status } = require('../lib/features');

// The hand-off to the Claude Code panel (a URI to its stand-in, stopping a background job for it) is behind familiar.officialPanel.enabled
// since epic E8 (default off); these groups test that hand-off, so they switch it on once the build has the switch.
const officialPanelOn = () => (status('e8').on ? session.familiar().update('officialPanel.enabled', true, vscode.ConfigurationTarget.Global) : undefined);

/**
 * Retry in Chat Panel (`familiar.openInChatPanel`, shown only while familiar.officialPanel.enabled is on): since epic E8 a click on a row opens the
 * Familiar panel, and this command is the one way left to the hand-off to the Claude Code panel. The command waits for the user's answer to its
 * question, so it is not awaited here; `listed` is the row the fake CLI lists (the shape a tree row carries).
 */
const retryInChatPanel = (listed) => {
  vscode.commands.executeCommand('familiar.openInChatPanel', { session: listed }).then(undefined, () => undefined);
};

const rowOf = async (title, text) => (await session.rows(title)).find((r) => r.text.includes(text));

// One top-level suite (suite/index.js counts them); the groups below are nested in it.
describe('Session states', () => {
  before(() => session.open());
  beforeEach(() => session.reset());
  afterEach(async (t) => {
    if (!t.passed) await session.screenshot(t.name);
  });
  after(() => session.close());

  describe('The state of a session', () => {
    it('Projects says "rewound" for the original of a rewound chat, "interrupted" for a stopped turn, and keeps "failed" for a real failure', async () => {
      const [rewound, fork, interrupted, failed] = await waitFor('the four conversations in Projects', async () => {
        const rows = [REWOUND, FORK, INTERRUPTED, FAILED].map((s) => rowOf('Projects', s.title));
        const found = await Promise.all(rows);
        return found.every(Boolean) ? found : undefined;
      });
      assert.match(rewound.text, /rewound/, `the original says rewound: ${rewound.text}`);
      assert.doesNotMatch(rewound.text, /failed/, 'the original does not say failed, although it ends on a prompt nobody answered');
      assert.match(rewound.label, /rewound/, 'a screen reader says it too');
      assert.match(interrupted.text, /interrupted/, `the interrupted turn says interrupted: ${interrupted.text}`);
      assert.doesNotMatch(interrupted.text, /failed/);
      assert.match(failed.text, /failed/, `a conversation that ended on an unanswered prompt, with no fork, still says failed: ${failed.text}`);
      assert.doesNotMatch(fork.text, /rewound|failed|interrupted/, `the newer chat is a normal conversation: ${fork.text}`);
    });
  });

  describe('Open on a background session whose background tasks are from an earlier process', () => {
    beforeEach(officialPanelOn);
    const OPENED_MS = 10 * MINUTE_MS;
    // `done` with a live process is an idle job (a live job of any other state counts as working).
    const base = { folder: 'alpha', state: 'done', status: 'idle', alive: true, ageMs: OPENED_MS, detail: 'Waiting for a prompt', reply: 'Done.' };
    /** A launch record of a background shell command, written `ago` ms ago (the shape Claude Code writes). */
    const launch = (sessionId, taskId, ago) => ({
      type: 'user', sessionId, timestamp: new Date(Date.now() - ago).toISOString(),
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_01', content: 'started' }] },
      toolUseResult: { backgroundTaskId: taskId, command: 'npm run watch' },
    });
    const OLD = { ...base, id: 'f6a7b8c9', sessionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', name: 'Idle after an earlier process' };
    const CURRENT = { ...base, id: 'a7b8c9d0', sessionId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', name: 'Idle with its own task' };

    it('treats it as idle: no warning that tasks are running, and it is handed to the chat panel', async () => {
      // The task was launched 20 minutes ago, 10 minutes before the process of the job started: stopping a process ends its tasks.
      const listed = session.addBackground(OLD, { extra: [launch(OLD.sessionId, 'bshell01', 2 * OPENED_MS)] });
      await waitFor('the session in Background', async () => (await session.backgroundTexts()).some((t) => t.includes(OLD.name)));
      // The first observable effect of the click is the stop of the idle process; the panel URI at the end of the chain is awaited below with the normal bound.
      retryInChatPanel(listed);
      await waitFor('the idle process to be stopped for the hand-off', () => session.callsSinceReset().some((c) => c.args[0] === 'stop' && c.args[1] === OLD.id));
      await waitFor('the session sent to the chat panel', async () => {
        if (session.panelRequests().some((u) => u.includes(OLD.sessionId))) return true;
        const calls = session.callsSinceReset().filter((c) => c.args[0] !== 'agents').map((c) => c.args.join(' '));
        throw new Error(`no chat panel request yet; notices ${JSON.stringify(await session.toasts())}; calls ${JSON.stringify(calls)}`);
      }, { timeoutMs: 30000 });
      assert.deepEqual(await session.notices('still running'), [], 'no warning about running tasks');
      assert.ok(session.callsSinceReset().some((c) => c.args[0] === 'stop' && c.args[1] === OLD.id), 'the idle process was stopped for the hand-off');
      const [request] = session.panelRequests().filter((u) => u.includes(OLD.sessionId));
      assert.equal(session.panelQuery(request).get('session'), OLD.sessionId);
      assert.equal(session.panelQuery(request).has('prompt'), false, `an idle session opens in the panel without a pre-filled prompt: ${request}`);
    });

    it('still warns, and stops nothing, when the task was launched by the current process', async () => {
      const listed = session.addBackground(CURRENT, { extra: [launch(CURRENT.sessionId, 'bshell02', MINUTE_MS)] });
      await waitFor('the session in Background', async () => (await session.backgroundTexts()).some((t) => t.includes(CURRENT.name)));
      retryInChatPanel(listed);
      const warning = await waitFor('the warning about the running task', async () => (await session.notices('1 background task still running'))[0]);
      assert.ok(warning.buttons.some((b) => b.label === 'Stop and open in panel'), 'the user decides whether to stop it');
      await vscode.commands.executeCommand('notifications.clearAll');
      await session.settle();
      assert.deepEqual(session.callsSinceReset().filter((c) => c.args[0] === 'stop'), [], 'closing the warning stops nothing');
      assert.deepEqual(session.panelRequests(), [], 'and sends nothing to the chat panel');
    });
  });

  describe('Stop and open in panel on a working background session', () => {
    beforeEach(officialPanelOn);
    const WORKING = {
      id: 'b8c9d0e1', sessionId: 'ffffffff-ffff-4fff-8fff-ffffffffffff', name: 'Working when opened', folder: 'alpha',
      state: 'working', alive: true, ageMs: MINUTE_MS, detail: 'Working', reply: 'Working on it.',
    };

    it('stops it and sends the panel a URI with the continue prompt pre-filled (not sent: the URI only carries it)', async () => {
      const listed = session.addBackground(WORKING);
      await waitFor('the session in Background', async () => (await session.backgroundTexts()).some((t) => t.includes(WORKING.name)));
      const asked = 'it is working right now';
      retryInChatPanel(listed);
      const warning = await waitFor('the question about the working session', async () => (await session.notices(asked))[0]);
      assert.deepEqual(warning.buttons.map((b) => b.label), ['Stop and open in panel']);
      assert.deepEqual(session.panelRequests(), [], 'nothing reaches the panel before the answer');
      assert.ok(await session.clickNoticeButton(asked, 'Stop and open in panel'));
      const request = await waitFor('the session sent to the chat panel', async () => {
        const [found] = session.panelRequests().filter((u) => u.includes(WORKING.sessionId));
        if (found) return found;
        const calls = session.callsSinceReset().filter((c) => c.args[0] !== 'agents').map((c) => c.args.join(' '));
        throw new Error(`no chat panel request yet; notices ${JSON.stringify(await session.toasts())}; calls ${JSON.stringify(calls)}`);
      }, { timeoutMs: 30000 });
      assert.ok(session.callsSinceReset().some((c) => c.args[0] === 'stop' && c.args[1] === WORKING.id), 'the working process was stopped');
      const query = session.panelQuery(request);
      assert.equal(query.get('session'), WORKING.sessionId);
      assert.match(query.get('prompt') || '', /^Familiar \(VS Code extension\): .*while it was working\. Continue where you left off\.$/, `the prompt in ${request}`);
      assert.equal(session.panelRequests().length, 1, 'one request');
    });
  });

  describe('A session open in a chat panel', () => {
    const [PANEL] = SAVED;

    it('is listed in Background, with the in-chat-panel state', async () => {
      // A chat panel session is an interactive claude process that is a child of this window's extension host. The test runs
      // in that host, so a child process of the test is one; the fake CLI lists it under the id of a saved conversation.
      session.changeSessions((all) => [...all, {
        kind: 'interactive', sessionId: PANEL.sessionId, cwd: `${session.fixture.work}/alpha`, name: PANEL.title, pid: session.startProcess(), startedAt: Date.now(),
      }]);
      await vscode.commands.executeCommand('familiar.refresh');
      const inBackground = await waitFor('the chat panel session in Background', () => rowOf('Background', PANEL.title));
      assert.match(inBackground.label, /in Claude Code panel/i, inBackground.label);
    });
  });
});
