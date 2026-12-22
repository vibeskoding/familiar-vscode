'use strict';
// Move to This Project (familiar.moveHere) and familiar.otherFolderOpen (ask, currentWindow, move): the move is Claude Code's /cd, driven
// through the fake editor and a fake claude (test/vscode/folders-fixture.js). A move only moves; the two ways that also open the
// session in the chat panel are the Open question's Move to This Project and otherFolderOpen = move.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { window, job, sid, FOLDER, DEAD_PID } = require('./folders-fixture');

const TITLE = 'Fix the login bug';
const PANEL_URL = (id) => `vscode://anthropic.claude-code/open?session=${id}`;

/** A window with one saved session in another folder; `rows` is the agents listing. */
function setup(options = {}) {
  const t = window({ tabLabel: TITLE, ...options });
  const elsewhere = t.dir('other-project');
  t.write(elsewhere, sid(1));
  t.panelAccepts();
  return { ...t, elsewhere, session: (over = {}) => ({ sessionId: sid(1), cwd: elsewhere, title: TITLE, ...over }) };
}

const MOVE_HERE_BUTTON = 'Move to This Project';

/** Open (a click) a session of another folder and answer the question with Move to This Project: the one move that also opens it. */
async function openAndMoveHere(t, session = t.session()) {
  t.run.fake.state.answers.push(MOVE_HERE_BUTTON);
  await t.command('familiar.openInChatPanel', { session });
}

const unchanged = (t, id = sid(1)) => {
  assert.equal(fs.existsSync(t.transcriptIn(t.elsewhere, id)), true, 'the conversation stays where it was');
  assert.equal(fs.existsSync(t.transcriptIn(FOLDER, id)), false, 'nothing arrived in this folder');
  assert.deepEqual(t.cdCalls ? t.cdCalls() : t.stub.cdCalls(), []);
};

test('Move to This Project runs /cd in the session\'s folder, returns a saved session to saved, and does not open it', async () => {
  const t = setup();
  try {
    await t.command('familiar.moveHere', { session: t.session() });
    assert.deepEqual(t.stub.cdCalls(), [{ args: ['--resume', sid(1), '--bg', '--', `/cd ${FOLDER}`], cwd: t.elsewhere }]);
    assert.equal(fs.existsSync(t.transcriptIn(FOLDER, sid(1))), true);
    assert.equal(fs.existsSync(path.join(path.dirname(t.transcriptIn(FOLDER, sid(1))), sid(1), 'note.txt')), true, 'the side folder came along');
    assert.equal(fs.existsSync(t.transcriptIn(t.elsewhere, sid(1))), false);
    assert.deepEqual(t.stub.jobCalls(), [['rm', 'ee000001']], 'the job /cd created is removed: it is a saved conversation again');
    assert.deepEqual(t.rows, []);
    assert.deepEqual(t.run.fake.state.opened, [], 'a move command only moves');
    assert.equal(t.run.fake.state.terminals.length, 0);
    assert.deepEqual(t.messages('warning'), [], 'no question for an explicit command on an idle session');
    assert.deepEqual(t.messages('error'), []);
    assert.ok(t.run.fake.state.status.some((s) => /moved "Fix the login bug" to vscode$/.test(s)), t.run.fake.state.status.join('|'));
  } finally {
    t.cleanup();
  }
});

test('Move to This Project from the palette lists only sessions of other folders; a background session stays one and is not opened', async () => {
  const t = setup();
  try {
    t.rows.push(job(1, { cwd: t.elsewhere, name: TITLE }), job(2, { cwd: FOLDER, name: 'Belongs here' }));
    t.run.fake.state.quickPick = (items) => { t.picked = items.map((i) => i.label); return items[0]; };
    const provider = t.view('background').options.treeDataProvider;
    await waitFor(async () => (await provider.getChildren()).some((n) => n.children), 'the listed rows');
    await t.command('familiar.moveHere');
    assert.deepEqual(t.picked, [TITLE], 'the session of this folder is not offered');
    assert.deepEqual(t.stub.jobCalls(), [['rm', 'ab12cd01']], 'the stale row goes; the job /cd made stays: a background session stays in Background');
    assert.equal(t.rows.find((r) => r.sessionId === sid(1)).cwd, FOLDER, 'in Background, now under this folder');
    assert.deepEqual(t.run.fake.state.opened, []);
    assert.equal(fs.existsSync(t.transcriptIn(FOLDER, sid(1))), true);
  } finally {
    t.cleanup();
  }
});

test('a running background session asks first: declining stops and moves nothing; confirming stops it, then /cd', async () => {
  const t = setup();
  try {
    t.rows.push(job(1, { cwd: t.elsewhere, name: TITLE, pid: DEAD_PID, state: 'blocked' }));
    const running = () => t.session({ kind: 'background', id: 'ab12cd01', pid: DEAD_PID, name: TITLE });
    await t.command('familiar.moveHere', { session: running() });
    const ask = t.messages('warning')[0];
    assert.match(ask.message, /^"Fix the login bug" is running in the background\. Move it to this project\?/);
    assert.equal(ask.modal, false, 'a notification');
    assert.deepEqual(ask.items, ['Stop and Move']);
    assert.match(ask.detail, /From: .*other-project/);
    assert.ok(ask.detail.includes(`To: ${FOLDER}`));
    assert.match(ask.detail, /process is stopped first/);
    assert.match(ask.detail, /\/cd/);
    assert.deepEqual(t.stub.jobCalls(), []);
    assert.deepEqual(t.stub.cdCalls(), []);
    t.run.fake.state.answers.push('Stop and Move');
    await t.command('familiar.moveHere', { session: running() });
    assert.deepEqual(t.stub.jobCalls().map((c) => c[0]), ['stop', 'rm'], 'stop first, then /cd, and the stale row goes; the job /cd made stays in Background');
    assert.deepEqual(t.run.fake.state.opened, [], 'not opened');
    assert.equal(t.stub.calls.findIndex((a) => a[0] === 'stop') < t.stub.calls.findIndex((a) => a[0] === '--resume'), true);
    assert.equal(fs.existsSync(t.transcriptIn(FOLDER, sid(1))), true);
  } finally {
    t.cleanup();
  }
});

test('a job that is working but has no process id in the listing counts as running: stop with the confirmation, then /cd', async () => {
  const t = setup();
  try {
    t.rows.push(job(1, { cwd: t.elsewhere, name: TITLE, state: 'blocked' }));
    const running = () => t.session({ kind: 'background', id: 'ab12cd01', name: TITLE });
    await t.command('familiar.moveHere', { session: running() });
    assert.deepEqual(t.messages('warning')[0].items, ['Stop and Move']);
    assert.deepEqual(t.stub.cdCalls(), [], 'declined');
    t.run.fake.state.answers.push('Stop and Move');
    await t.command('familiar.moveHere', { session: running() });
    assert.deepEqual(t.stub.jobCalls().map((c) => c[0]), ['stop', 'rm']);
    assert.equal(fs.existsSync(t.transcriptIn(FOLDER, sid(1))), true);
  } finally {
    t.cleanup();
  }
});

test('a process that is still alive after the stop is never resumed: /cd would fork a new session', async () => {
  const t = setup({ answers: ['Stop and Move'] });
  const { host } = require('../../src/core');
  const wait = host.waitForExit;
  try {
    t.rows.push(job(1, { cwd: t.elsewhere, name: TITLE, pid: process.pid, state: 'blocked' }));
    host.waitForExit = async () => true;
    await t.command('familiar.moveHere', { session: t.session({ kind: 'background', id: 'ab12cd01', pid: process.pid, name: TITLE }) });
    assert.match(t.messages('warning').at(-1).message, /is running again, so it was not moved/);
    assert.deepEqual(t.stub.cdCalls(), []);
    unchanged(t);
  } finally {
    host.waitForExit = wait;
    t.cleanup();
  }
});

test('a running background session that does not stop is not moved', async () => {
  const t = setup({ answers: ['Stop and Move'] });
  const { host } = require('../../src/core');
  const wait = host.waitForExit;
  try {
    t.rows.push(job(1, { cwd: t.elsewhere, name: TITLE, pid: process.pid, state: 'blocked' }));
    host.waitForExit = async () => false;
    await t.command('familiar.moveHere', { session: t.session({ kind: 'background', id: 'ab12cd01', pid: process.pid, name: TITLE }) });
    assert.deepEqual(t.stub.jobCalls(), [['stop', 'ab12cd01']], 'stopped, but it did not end: no /cd and no rm');
    assert.match(t.messages('warning').at(-1).message, /did not stop, so it was not moved/);
    unchanged(t);
  } finally {
    host.waitForExit = wait;
    t.cleanup();
  }
});

test('with several folders open the user picks the target; cancelling the pick changes nothing; one folder needs no pick', async () => {
  const second = path.join(__dirname, '..');
  const t = setup({ folders: [FOLDER, second] });
  try {
    t.run.fake.state.quickPick = () => undefined;
    await t.command('familiar.moveHere', { session: t.session() });
    unchanged(t);
    t.run.fake.state.quickPick = (items) => { t.items = items; return items.find((i) => i.folder === second); };
    await t.command('familiar.moveHere', { session: t.session() });
    assert.deepEqual(t.items.map((i) => i.description), [FOLDER, second]);
    assert.equal(fs.existsSync(t.transcriptIn(second, sid(1))), true, 'moved into the folder that was picked');
    assert.equal(t.stub.cdCalls()[0].args.at(-1), `/cd ${second}`);
  } finally {
    t.cleanup();
  }
  const one = setup();
  try {
    one.run.fake.state.quickPick = () => { throw new Error('no pick expected'); };
    await one.command('familiar.moveHere', { session: one.session() });
    assert.equal(fs.existsSync(one.transcriptIn(FOLDER, sid(1))), true);
  } finally {
    one.cleanup();
  }
});

test('when the chat panel refuses the session moved by the Open question it opens in a terminal instead', async () => {
  const t = setup();
  try {
    t.run.fake.vscode.env.openExternal = async () => false;
    await openAndMoveHere(t);
    await waitFor(() => fs.existsSync(t.transcriptIn(FOLDER, sid(1))), 'the move');
    await waitFor(() => t.run.fake.state.terminals.length > 0, 'the terminal');
    assert.ok(t.run.fake.state.status.some((s) => /could not open "Fix the login bug"; it stays in Background, attached in a terminal/.test(s)));
  } finally {
    t.cleanup();
  }
});

const PANEL_CASES = [
  ['a chat panel of this window', { inPanel: true }, /is open in a chat panel of this window\. Close it there first/],
  ['a chat panel of another window', { inOtherWindow: true }, /is open in a chat panel of another window\. Close it there first/],
];
for (const [where, flags, message] of PANEL_CASES) {
  test(`Move to This Project refuses while the session is open in ${where}, and changes nothing`, async () => {
    const t = setup();
    try {
      t.rows.push({ kind: 'interactive', sessionId: sid(1), cwd: t.elsewhere, name: TITLE, pid: DEAD_PID, ...flags });
      await t.command('familiar.moveHere', { session: t.session() });
      assert.match(t.messages('warning')[0].message, message);
      unchanged(t);
      assert.deepEqual(t.stub.jobCalls(), []);
      assert.deepEqual(t.run.fake.state.opened, []);
    } finally {
      t.cleanup();
    }
  });
}

test('Move to This Project refuses while the session runs in a terminal', async () => {
  const t = setup();
  try {
    t.rows.push({ kind: 'interactive', sessionId: sid(1), cwd: t.elsewhere, name: TITLE, pid: DEAD_PID });
    await t.command('familiar.moveHere', { session: t.session() });
    assert.match(t.messages('warning')[0].message, /is running in a terminal \(pid \d+\)\. Close it first/);
    unchanged(t);
  } finally {
    t.cleanup();
  }
});

test('a /cd that fails is reported with Claude Code\'s message and nothing is opened', async () => {
  const t = setup({ cd: 'fails' });
  try {
    await t.command('familiar.moveHere', { session: t.session() });
    assert.equal(t.messages('error')[0].message, 'Could not move "Fix the login bug": /cd failed: no such folder');
    assert.equal(fs.existsSync(t.transcriptIn(t.elsewhere, sid(1))), true);
    assert.deepEqual(t.run.fake.state.opened, []);
  } finally {
    t.cleanup();
  }
});

test('when this folder already has the session, /cd\'s refusal is reported and the original stays', async () => {
  const t = setup();
  try {
    t.write(FOLDER, sid(1));
    await t.command('familiar.moveHere', { session: t.session() });
    assert.match(t.messages('error')[0].message, /Could not move "Fix the login bug": \/cd failed: the target already has this session/);
    assert.equal(fs.existsSync(t.transcriptIn(t.elsewhere, sid(1))), true);
  } finally {
    t.cleanup();
  }
});

test('a folder that waits for trust approval is left for the user: attach and approve; the job stays', async () => {
  const t = setup({ cd: 'blocked' });
  try {
    await t.command('familiar.moveHere', { session: t.session() });
    assert.match(t.messages('error')[0].message, /"Fix the login bug" is waiting for you to approve the folder: attach to it \(Attach to Terminal\) and approve\./);
    assert.deepEqual(t.stub.jobCalls(), [], 'the job is not removed');
    assert.deepEqual(t.run.fake.state.opened, []);
  } finally {
    t.cleanup();
  }
});

test('a /cd job that is blocked for no stated reason, or another one, fails the move too: it is neither stopped nor removed (fail closed)', async () => {
  for (const cd of ['blocked-bare', 'blocked-other']) {
    const t = setup({ cd });
    try {
      await t.command('familiar.moveHere', { session: t.session() });
      assert.match(t.messages('error')[0].message, /Could not move "Fix the login bug": its new job is blocked and Familiar left it as it is: attach to it \(Attach to Terminal\) to see what it needs\./, cd);
      assert.deepEqual(t.stub.jobCalls(), [], `${cd}: the job is neither stopped nor removed`);
      assert.deepEqual(t.run.fake.state.opened, []);
    } finally {
      t.cleanup();
    }
  }
});

test('Move to This Project says so for a session of this window\'s folder, for no folder, for an invalid id; Restricted Mode runs nothing', async () => {
  const t = setup();
  try {
    await t.command('familiar.moveHere', { session: t.session({ cwd: FOLDER }) });
    assert.match(t.messages('info')[0].message, /already belongs to a folder of this window/);
    await t.command('familiar.moveHere', { session: t.session({ sessionId: 'not-a-uuid' }) });
    await t.command('familiar.moveHere', { session: t.session({ cwd: 'relative/dir' }) });
    assert.equal(t.messages('error').length, 2);
    assert.match(t.messages('error')[0].message, /no valid session id or folder/);
    assert.deepEqual(t.stub.cdCalls(), []);
  } finally {
    t.cleanup();
  }
  const none = setup({ folders: [] });
  try {
    await none.command('familiar.moveHere', { session: none.session() });
    assert.match(none.messages('info')[0].message, /Open a folder first/);
    assert.deepEqual(none.stub.cdCalls(), []);
  } finally {
    none.cleanup();
  }
});

test('in Restricted Mode no claude command runs for a move', async () => {
  const t = setup({ trusted: false });
  try {
    await t.command('familiar.moveHere', { session: t.session() });
    assert.ok(t.messages('warning').concat(t.messages('info')).some((m) => /Restricted Mode/.test(m.message)));
    assert.deepEqual(t.stub.cdCalls(), []);
    unchanged(t);
  } finally {
    t.cleanup();
  }
});

// ---------- familiar.otherFolderOpen = move ----------

test('a click with otherFolderOpen = move confirms once, naming both folders, and then moves without asking', async () => {
  const t = setup({ settings: { 'familiar.otherFolderOpen': 'move' }, answers: [] });
  try {
    t.write(t.elsewhere, sid(2));
    await t.command('familiar.openInChatPanel', { session: t.session() });
    const ask = t.messages('warning')[0];
    assert.ok(ask.message.startsWith('Move "Fix the login bug" to this project?'), ask.message);
    assert.equal(ask.modal, false, 'a notification, not a modal dialog');
    assert.deepEqual(ask.items, ['Move Here']);
    assert.ok(ask.detail.includes(`From: ${t.elsewhere}`) && ask.detail.includes(`To: ${FOLDER}`), ask.detail);
    assert.match(ask.detail, /This is asked once\./);
    unchanged(t);
    assert.equal(t.run.context.globalState.get('familiar.moveConfirmed'), undefined, 'declining remembers nothing');
    t.run.fake.state.answers.push('Move Here');
    await t.command('familiar.openInChatPanel', { session: t.session() });
    assert.equal(t.messages('warning').length, 2, 'asked again after a decline');
    assert.equal(fs.existsSync(t.transcriptIn(FOLDER, sid(1))), true);
    assert.equal(t.run.context.globalState.get('familiar.moveConfirmed'), true);
    t.panelAccepts('Second chat');
    await t.command('familiar.openInChatPanel', { session: t.session({ sessionId: sid(2), title: 'Second chat' }) });
    assert.equal(t.messages('warning').length, 2, 'the second click does not ask');
    assert.equal(fs.existsSync(t.transcriptIn(FOLDER, sid(2))), true);
  } finally {
    t.cleanup();
  }
});

const BELONGS = (t) => `"${TITLE}" belongs to ${t.elsewhere}, which is not open in this window`;
const MOVE_BUTTONS = ['Move to This Project', 'Move to Folder…'];
const QUESTION_BUTTONS = ['Open Its Project', 'Move to This Project', 'Attach to Terminal'];
const QUESTION_END = ': open its project, move it here, or attach it to a terminal?';

/** The info notification of a question or an offer; it is not awaited by the code, so wait for it. */
const offer = (t) => waitFor(() => t.messages('info').find((m) => m.message.startsWith(BELONGS(t))), 'the move offer');

// The agents listing is the poll and `--version` is the startup probe: neither starts anything.
const listingOnly = (args) => !['agents', '--version'].includes(args[0]);

/** Nothing started: no terminal, no claude call, the conversation where it was. */
const nothingStarted = (t) => {
  assert.equal(t.run.fake.state.terminals.length, 0, 'no terminal');
  assert.deepEqual(t.stub.calls.filter(listingOnly), [], 'no claude call (the agents listing is the poll)');
  assert.deepEqual(t.run.fake.state.opened, [], 'no chat panel');
  unchanged(t);
};

test('with the default otherFolderOpen (ask) a click starts nothing and asks once: Open Its Project (primary, first) / Move to This Project / Attach to Terminal', async () => {
  const t = setup();
  try {
    await t.command('familiar.openInChatPanel', { session: t.session() });
    const info = await offer(t);
    assert.equal(info.message, `${BELONGS(t)}${QUESTION_END}`);
    assert.deepEqual(info.items, QUESTION_BUTTONS);
    assert.equal(info.modal, false, 'a notification, not a modal dialog');
    assert.equal(t.messages('info').filter((m) => m.message.startsWith(BELONGS(t))).length, 1, 'one notification');
    assert.deepEqual(t.messages('warning'), []);
    nothingStarted(t);
  } finally {
    t.cleanup();
  }
});

test('any unknown value of otherFolderOpen behaves as ask', async () => {
  for (const value of ['nonsense', '', 5]) {
    const t = setup({ settings: { 'familiar.otherFolderOpen': value } });
    try {
      await t.command('familiar.openInChatPanel', { session: t.session() });
      const info = await offer(t);
      assert.ok(info.message.endsWith(QUESTION_END), String(value));
      nothingStarted(t);
    } finally {
      t.cleanup();
    }
  }
});

test('ask: Move to This Project in the question runs the move flow and then opens the session in the chat panel', async () => {
  const here = setup({ answers: ['Move to This Project'] });
  try {
    await here.command('familiar.openInChatPanel', { session: here.session() });
    await waitFor(() => fs.existsSync(here.transcriptIn(FOLDER, sid(1))), 'the move');
    assert.deepEqual(here.stub.cdCalls(), [{ args: ['--resume', sid(1), '--bg', '--', `/cd ${FOLDER}`], cwd: here.elsewhere }]);
    await waitFor(() => here.run.fake.state.opened.length === 1, 'the chat panel');
    assert.deepEqual(here.run.fake.state.opened, [PANEL_URL(sid(1))]);
    assert.deepEqual(here.messages('warning'), [], 'an idle session needs no question');
  } finally {
    here.cleanup();
  }
});

test('ask in a window without a folder offers Open Its Project and Attach to Terminal only', async () => {
  const t = setup({ folders: [] });
  try {
    await t.command('familiar.openInChatPanel', { session: t.session() });
    const info = await offer(t);
    assert.deepEqual(info.items, ['Open Its Project', 'Attach to Terminal']);
    assert.equal(t.run.fake.state.terminals.length, 0);
    assert.deepEqual(t.stub.calls.filter(listingOnly), []);
  } finally {
    t.cleanup();
  }
});

test('otherFolderOpen = currentWindow opens the session in a terminal, moves nothing, and offers the move in a notification', async () => {
  const t = setup({ settings: { 'familiar.otherFolderOpen': 'currentWindow' } });
  try {
    await t.command('familiar.openInChatPanel', { session: t.session() });
    await waitFor(() => t.run.fake.state.terminals.length > 0, 'the terminal');
    const info = await offer(t);
    assert.equal(info.message, `"${TITLE}" belongs to ${t.elsewhere}, which is not open in this window, so it opens in a terminal.`);
    assert.deepEqual(info.items, MOVE_BUTTONS);
    unchanged(t);
    assert.deepEqual(t.messages('warning'), []);
    assert.deepEqual(t.run.fake.state.opened, [], 'no chat panel for another folder');
  } finally {
    t.cleanup();
  }
});

// ---------- menu ----------

test('the context value of a row ends in .elsewhere exactly when its folder is not an open one', async () => {
  const t = setup();
  try {
    t.rows.push(
      job(1, { cwd: t.elsewhere, name: 'Elsewhere' }),
      job(2, { cwd: FOLDER, name: 'Here' }),
      job(3, { cwd: path.join(FOLDER, 'sub'), name: 'Below', state: 'working', pid: DEAD_PID }),
    );
    t.write(FOLDER, sid(2));
    const provider = t.view('background').options.treeDataProvider;
    const items = await waitFor(async () => {
      // The rows of this window's folder are top-level (no folder node in a one-folder window); the others are in their group.
      const all = (await provider.getChildren()).flatMap((g) => (g.children ? g.children() : [g]));
      return all.length === 3 && all;
    }, 'the three rows');
    const by = Object.fromEntries(items.map((i) => [i.session.name, i.contextValue]));
    assert.equal(by.Elsewhere, 'background.bg.stopped.groupable.elsewhere');
    assert.equal(by.Here, 'background.bg.stopped.groupable');
    assert.equal(by.Below, 'background.bg.running.groupable.elsewhere', 'a subfolder is not the folder the panel resumes');
  } finally {
    t.cleanup();
  }
});

test('D2: a job /cd leaves running is stopped before the chat panel opens it, and before it is removed for a saved session', async () => {
  const t = setup({ cd: 'live' });
  try {
    await openAndMoveHere(t);
    await waitFor(() => t.run.fake.state.opened.length === 1 && t.stub.jobCalls().length === 2, 'the chat panel, and the job removed after it');
    assert.deepEqual(t.stub.jobCalls().map((c) => c[0]), ['stop', 'rm'], 'stop through stopJob, then the hand-off removes it');
    const calls = t.stub.calls.map((a) => a[0]);
    assert.ok(calls.indexOf('stop') < calls.indexOf('rm'));
    assert.deepEqual(t.run.fake.state.opened, [PANEL_URL(sid(1))]);
    t.write(t.elsewhere, sid(2));
    const before = t.stub.jobCalls().length;
    const picks = (items) => items.find((i) => i.browse);
    t.run.fake.state.quickPick = picks;
    const other = t.dir('third');
    t.run.fake.state.openDialog = () => [{ fsPath: other }];
    await t.command('familiar.moveToFolder', { session: t.session({ sessionId: sid(2) }) });
    assert.deepEqual(t.stub.jobCalls().slice(before).map((c) => c[0]), ['stop', 'rm'], 'a move that does not open the session: stop, wait, then rm');
    assert.deepEqual(t.run.fake.state.opened.length, 1, 'no panel for another folder');
  } finally {
    t.cleanup();
  }
});

// ---------- the job /cd leaves listed working and idle ----------

const taskLaunch = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'running' }] }, toolUseResult: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'bg-task-1' } };

test('C1: the job /cd just created, listed working with status idle, is stopped and the session goes to the chat panel', async () => {
  const t = setup({ cd: 'idle' });
  try {
    await openAndMoveHere(t);
    await waitFor(() => t.run.fake.state.opened.length === 1 && t.stub.jobCalls().length === 2, 'the chat panel, and the job removed after it');
    assert.deepEqual(t.run.fake.state.opened, [PANEL_URL(sid(1))], 'in the panel, not kept running in Background');
    assert.deepEqual(t.stub.jobCalls().map((c) => c[0]), ['stop', 'rm']);
    assert.deepEqual(t.messages('warning'), []);
    assert.equal(t.run.fake.state.terminals.length, 0);
  } finally {
    t.cleanup();
  }
});

test('C1: a /cd job with background tasks still pending is not stopped: it is kept running and attached in a terminal', async () => {
  const t = setup({ cd: 'idle' });
  try {
    // /cd moves the transcript: make the moved one end with a background task that never finished.
    const original = fs.readFileSync(t.transcriptIn(t.elsewhere, sid(1)), 'utf8');
    fs.writeFileSync(t.transcriptIn(t.elsewhere, sid(1)), `${original}${JSON.stringify(taskLaunch)}\n`);
    await openAndMoveHere(t);
    await waitFor(() => t.run.fake.state.terminals.length === 1, 'the terminal');
    assert.deepEqual(t.run.fake.state.opened, []);
    assert.deepEqual(t.stub.jobCalls(), [], 'nothing stopped, nothing removed');
  } finally {
    t.cleanup();
  }
});

test('C1: a different working and idle job is still refused by a click', async () => {
  const t = setup();
  try {
    const row = job(1, { cwd: FOLDER, pid: DEAD_PID, state: 'working', status: 'idle', name: TITLE });
    t.rows.push(row);
    t.write(FOLDER, sid(1));
    await t.command('familiar.openInChatPanel', { session: row });
    assert.deepEqual(t.messages('warning')[0].items, ['Stop and open in panel']);
    assert.deepEqual(t.stub.jobCalls(), []);
    assert.deepEqual(t.run.fake.state.opened, []);
  } finally {
    t.cleanup();
  }
});

test('C1: a saved session moved without opening it stops the idle /cd job before it removes it', async () => {
  const t = setup({ cd: 'idle' });
  try {
    t.run.fake.state.quickPick = (items) => items.find((i) => i.browse);
    t.run.fake.state.openDialog = () => [{ fsPath: t.dir('third') }];
    await t.command('familiar.moveToFolder', { session: t.session() });
    assert.deepEqual(t.stub.jobCalls().map((c) => c[0]), ['stop', 'rm']);
    assert.deepEqual(t.run.fake.state.opened, []);
  } finally {
    t.cleanup();
  }
});
