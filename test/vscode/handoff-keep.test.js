'use strict';
// A background session with work still running is never stopped by Familiar's own hand-off, and the notice that Claude
// Code took a session into a panel says what that stopped. Synthetic transcripts only; no real claude command runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setTimeout: delay } = require('node:timers/promises');
const { activateExtension, waitFor } = require('./harness');

const SESSION_ID = '0d7c1f2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f';
const JOB_ID = 'ab12cd34';
const DEAD_PID = 2147483646;
const FOLDER = path.join(__dirname);
const AGENTS = 'agents --json --all';
const STOP_AND_OPEN = 'Stop and open in panel';
const SETTLE_MS = 150;

const agentLaunch = (id) => ({ type: 'user', message: { role: 'user', content: 'x' }, toolUseResult: { isAsync: true, status: 'async_launched', agentId: id } });
const shellLaunch = (id) => ({ type: 'user', message: { role: 'user', content: 'x' }, toolUseResult: { stdout: '', stderr: '', backgroundTaskId: id } });
const finished = (id) => ({ type: 'user', message: { role: 'user', content: `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>t</tool-use-id>\n<output-file>/o</output-file>\n<status>completed</status>\n</task-notification>` } });
const turn = { type: 'user', message: { role: 'user', content: 'hello' } };

const idle = (over = {}) => ({ kind: 'background', id: JOB_ID, sessionId: SESSION_ID, cwd: FOLDER, name: 'Chat', pid: DEAD_PID, status: 'waiting', ...over });
const working = (over = {}) => idle({ status: 'busy', state: 'working', ...over });

/** An open window listing `rows()`; `write(lines)` sets the session's transcript in the scratch config folder. */
function windowWith(rows, answers = []) {
  const { host, sources } = require('../../src/core');
  const original = host.run;
  const calls = [];
  host.run = async (file, args) => {
    calls.push(args);
    return args.join(' ') === AGENTS ? JSON.stringify(rows()) : '';
  };
  const run = activateExtension({ settings: { 'familiar.claudePath': process.execPath }, folders: [FOLDER], claudeInstalled: true, answers });
  const messages = (level) => run.fake.state.messages.filter((m) => m.level === level);
  return {
    run, calls, messages,
    stops: () => calls.filter((a) => a[0] === 'stop'),
    jobCalls: () => calls.filter((a) => ['stop', 'rm'].includes(a[0])),
    write(lines, sid = SESSION_ID) {
      const file = sources.transcriptOf(sid, FOLDER, run.configDir);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
    },
    open: (row) => run.fake.vscode.commands.executeCommand('familiar.open', { session: row }),
    /** Dispose the extension (it ends the wait for the chat panel) and let the pending command settle while the claude stub is still in place. */
    async settle(opening) {
      run.dispose();
      await opening.catch(() => undefined);
    },
    cleanup() {
      host.run = original;
      run.cleanup();
    },
  };
}

const attached = (w) => w.run.fake.state.terminals.filter((t) => (t.options.shellArgs || []).join(' ') === `attach ${JOB_ID}`);

/** The session is kept alive: no stop, no rm, an attach terminal, the kept notice, and a modal that offers the explicit stop. */
async function assertKept(w, reason) {
  assert.deepEqual(w.jobCalls(), [], 'nothing stopped or removed');
  assert.equal(attached(w).length, 1, 'attached in a terminal');
  assert.deepEqual(w.run.fake.state.opened, [], 'not handed to the chat panel');
  const ask = w.messages('warning')[0];
  assert.deepEqual(ask.items, [STOP_AND_OPEN]);
  const notice = w.messages('info').find((m) => /kept running in Background/.test(m.message));
  assert.ok(notice, 'the kept notice');
  assert.equal(notice.message, `"Chat" kept running in Background: ${reason}`);
}

const TASKS_TEXT = (n) => `${n} background ${n === 1 ? 'task' : 'tasks'} still running; open it in the chat panel after they finish`;
const WORKING_TEXT = 'it is working right now; open it in the chat panel when it is idle';

const keptCases = [
  ['idle with 2 pending (an agent and a shell command)', idle, [turn, agentLaunch('a1'), shellLaunch('b2')], TASKS_TEXT(2)],
  ['idle with 1 pending among finished ones', idle, [turn, agentLaunch('a1'), shellLaunch('b2'), finished('a1')], TASKS_TEXT(1)],
  ['working with 3 pending', working, [turn, agentLaunch('a1'), agentLaunch('a2'), agentLaunch('a3')], TASKS_TEXT(3)],
  ['working with none pending', working, [turn, agentLaunch('a1'), finished('a1')], WORKING_TEXT],
  ['working, transcript unknown', working, ['not a transcript'], WORKING_TEXT],
];

for (const [name, make, lines, reason] of keptCases) {
  test(`hand-off keeps it alive: ${name}`, async () => {
    const w = windowWith(() => [make()]);
    try {
      w.write(lines);
      await w.open(make());
      await assertKept(w, reason);
    } finally {
      w.cleanup();
    }
  });
}

const stoppedCases = [
  ['idle, no transcript at all (unknown)', undefined],
  ['idle, transcript is not a transcript (unknown)', ['not a transcript']],
  ['idle, no pending work', [turn, agentLaunch('a1'), finished('a1')]],
  ['idle, conversation only', [turn]],
];

for (const [name, lines] of stoppedCases) {
  test(`hand-off stops it as before: ${name}`, async () => {
    const w = windowWith(() => [idle()]);
    try {
      if (lines) w.write(lines);
      const opening = w.open(idle());
      await waitFor(() => w.stops().length > 0, 'the stop');
      assert.deepEqual(w.stops(), [['stop', JOB_ID]]);
      assert.equal(w.messages('warning').length, 0, 'a click on an idle session asks nothing');
      assert.equal(attached(w).length, 0);
      await w.settle(opening);
    } finally {
      w.cleanup();
    }
  });
}

test('"Stop and open in panel" is the explicit way to stop a session with pending work or one that is working', async () => {
  for (const make of [idle, working]) {
    const w = windowWith(() => [make()], [STOP_AND_OPEN]);
    try {
      w.write([turn, agentLaunch('a1')]);
      const opening = w.open(make());
      await waitFor(() => w.stops().length > 0, 'the stop after the explicit choice');
      assert.deepEqual(w.stops(), [['stop', JOB_ID]]);
      assert.equal(attached(w).length, 0);
      assert.equal(w.messages('info').some((m) => /kept running/.test(m.message)), false);
      await w.settle(opening);
    } finally {
      w.cleanup();
    }
  }
});

test('a tab event never stops a session with pending work, and does not ask to stop an idle one either', async () => {
  const w = windowWith(() => [idle()]);
  try {
    w.write([turn, agentLaunch('a1')]);
    await waitFor(() => w.calls.some((a) => a.join(' ') === AGENTS), 'the first listing');
    const tab = { label: 'Chat', input: new (require('./fake-vscode').FakeTabInputWebview)('claudeVSCodePanel') };
    w.run.fake.state.tabGroups.push({ viewColumn: 1, tabs: [tab] });
    w.run.fake.state.tabsChanged.fire({ opened: [tab], closed: [], changed: [] });
    await waitFor(() => attached(w).length > 0, 'the attach terminal');
    assert.deepEqual(w.jobCalls(), []);
  } finally {
    w.cleanup();
  }
});

test('the move notice names the background tasks the move stopped, once, and says nothing when there were none or it is unknown', async () => {
  const cases = [
    ['pending', [turn, agentLaunch('a1'), agentLaunch('a2')], '"Chat" moved from Background to the chat panel of this window; 2 background tasks it was running were stopped'],
    ['one pending', [turn, shellLaunch('b1')], '"Chat" moved from Background to the chat panel of this window; 1 background task it was running was stopped'],
    ['none pending', [turn, agentLaunch('a1'), finished('a1')], '"Chat" moved from Background to the chat panel of this window'],
    ['unknown', undefined, '"Chat" moved from Background to the chat panel of this window'],
  ];
  for (const [name, lines, expected] of cases) {
    // The session is listed only after its transcript exists: the first read of a session is the one the notice relies on.
    const rows = [];
    const w = windowWith(() => rows);
    try {
      if (lines) w.write(lines);
      rows.push(working());
      const poll = async () => {
        const before = w.calls.filter((a) => a.join(' ') === AGENTS).length;
        await w.run.fake.vscode.commands.executeCommand('familiar.refresh');
        await waitFor(() => w.calls.filter((a) => a.join(' ') === AGENTS).length > before, 'a poll');
        await delay(SETTLE_MS);
      };
      await poll();
      rows[0] = { kind: 'interactive', sessionId: SESSION_ID, cwd: FOLDER, name: 'Chat', pid: DEAD_PID, inPanel: true };
      await poll();
      await waitFor(() => w.messages('info').some((m) => /moved from Background/.test(m.message)), `the notice (${name})`);
      const notices = w.messages('info').filter((m) => /moved from Background/.test(m.message));
      assert.equal(notices.length, 1, name);
      assert.equal(notices[0].message, expected, name);
    } finally {
      w.cleanup();
    }
  }
});
