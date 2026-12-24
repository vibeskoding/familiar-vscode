'use strict';
// A session whose folder was renamed or deleted, Retry in Chat Panel for a session of another folder, and the batch actions
// of a Projects folder. Driven through the fake editor and a fake claude (test/vscode/folders-fixture.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setTimeout: delay } = require('node:timers/promises');
const { waitFor } = require('./harness');
const { window, job, sid, FOLDER, DEAD_PID } = require('./folders-fixture');

const TITLE = 'Release 0.1.0';
const MOVE_HERE = 'Move to This Project';
const MOVE_TO_FOLDER = 'Change Directory…';
const OPEN_ITS_PROJECT = 'Open Its Project';
const ATTACH_TO_TERMINAL = 'Open in Terminal';

/** A window with one saved session whose folder (under the scratch folder) does not exist any more. */
function setup(options = {}) {
  const t = window({ tabLabel: TITLE, ...options });
  const gone = path.join(t.run.scratch, 'renamed', 'familiar');
  t.write(gone, sid(1));
  t.panelAccepts();
  return { ...t, gone, session: (over = {}) => ({ sessionId: sid(1), cwd: gone, title: TITLE, ...over }) };
}

const warnings = (t) => t.messages('warning');
const infos = (t) => t.messages('info');
/** The offer is a notification the code does not await: wait until the move it triggered has put the conversation into `dir` (and, when given, removed the recreated folder `gone`). */
const movedTo = (t, dir, gone) => waitFor(
  () => fs.existsSync(t.transcriptIn(dir, sid(1))) && (!gone || (!fs.existsSync(gone) && !fs.existsSync(path.dirname(gone)))), 'the move to finish');

test('opening a session whose folder is gone never says the CLI is missing: one notification offers the two moves, ignoring it starts nothing', async () => {
  const t = setup();
  try {
    await t.command('familiar.openInChatPanel', { session: t.session() });
    const ask = infos(t)[0];
    assert.equal(ask.message, `"Release 0.1.0" cannot open: its folder ${t.gone} no longer exists. Move it to continue it; the move recreates that folder empty for a moment.`);
    assert.deepEqual(ask.items, [MOVE_HERE, MOVE_TO_FOLDER]);
    assert.equal(ask.modal, false, 'a notification, not a modal dialog');
    assert.deepEqual(warnings(t), [], 'a recreatable folder is an info, not a warning');
    assert.deepEqual(t.messages('error'), [], 'no "Claude Code CLI not found"');
    await delay(50);
    assert.deepEqual(t.stub.calls.filter((a) => !['agents', '--version'].includes(a[0])), [], 'nothing was started');
    assert.deepEqual(t.run.fake.state.terminals, []);
    assert.equal(fs.existsSync(t.gone), false, 'the folder is not created by just looking');
  } finally {
    t.cleanup();
  }
});

test('a session whose folder cannot stand in (a file is in its path) is explained in a warning without offering a move', async () => {
  const t = window({ tabLabel: TITLE });
  try {
    const file = path.join(t.run.scratch, 'now-a-file');
    fs.writeFileSync(file, '');
    const cwd = path.join(file, 'project');
    t.write(cwd, sid(1));
    await t.command('familiar.openInChatPanel', { session: { sessionId: sid(1), cwd, title: TITLE } });
    const ask = warnings(t)[0];
    assert.match(ask.message, /^"Release 0\.1\.0" cannot open: its folder .* is not available \(.*now-a-file is not a folder\)\. Make it available again, for example by mounting its drive\.$/);
    assert.ok(ask.message.includes(cwd), ask.message);
    assert.deepEqual(ask.items, ['Report'], 'no move is offered');
    assert.equal(ask.modal, false);
    assert.equal(ask.detail, undefined, 'the text is in the message, not in a detail');
    assert.deepEqual(infos(t), [], 'no move offer');
    assert.deepEqual(t.stub.cdCalls(), []);
  } finally {
    t.cleanup();
  }
});

test('Attach to Terminal and Retry in Chat Panel on a session whose folder is gone offer the same; a running job is attached without asking', async () => {
  const t = setup();
  try {
    await t.command('familiar.attach', { session: t.session() });
    await t.command('familiar.openInChatPanel', { session: t.session() });
    assert.deepEqual(infos(t).map((m) => m.items), [[MOVE_HERE, MOVE_TO_FOLDER], [MOVE_HERE, MOVE_TO_FOLDER]]);
    assert.deepEqual(warnings(t), []);
    assert.deepEqual(t.messages('error'), []);
    await t.command('familiar.attach', { session: t.session({ kind: 'background', id: 'ab12cd01', pid: DEAD_PID, state: 'working', name: TITLE }) });
    assert.equal(infos(t).length, 2, 'no third offer');
    assert.deepEqual(t.run.fake.state.terminals.map((x) => x.options.shellArgs), [['attach', 'ab12cd01']]);
  } finally {
    t.cleanup();
  }
});

test('moving a session whose folder is gone: one notification, no further question, /cd runs in the folder recreated empty for it, which is removed afterwards', async () => {
  const seen = [];
  const t = setup({ answers: [MOVE_HERE], onCall: (args, opts) => { if (args[0] === '--resume') seen.push(fs.existsSync(opts.cwd)); } });
  try {
    await t.command('familiar.openInChatPanel', { session: t.session() });
    await movedTo(t, FOLDER, t.gone);
    assert.match(infos(t)[0].message, /the move recreates that folder empty for a moment/);
    assert.deepEqual(warnings(t), [], 'the missing-folder notification is the only question: the move does not ask again');
    assert.deepEqual(t.stub.cdCalls(), [{ args: ['--resume', sid(1), '--bg', '--', `/cd ${FOLDER}`], cwd: t.gone }]);
    assert.deepEqual(seen, [true], 'the folder existed while claude ran in it');
    assert.equal(fs.existsSync(t.gone), false, 'the recreated folder is gone again');
    assert.equal(fs.existsSync(path.dirname(t.gone)), false, 'and so is the parent it had to create');
    assert.equal(fs.existsSync(t.run.scratch), true, 'what existed before stays');
    assert.equal(fs.existsSync(t.transcriptIn(FOLDER, sid(1))), true, 'the conversation is in the new folder');
    assert.deepEqual(t.messages('error'), []);
  } finally {
    t.cleanup();
  }
});

test('a recreated folder that something wrote into during the move stays, and the user is told', async () => {
  const t = setup({
    answers: [MOVE_HERE],
    onCall: (args, opts) => { if (args[0] === '--resume') fs.writeFileSync(path.join(opts.cwd, 'left.txt'), 'x'); },
  });
  try {
    await t.command('familiar.openInChatPanel', { session: t.session() });
    await waitFor(() => infos(t).some((m) => /could not be removed again/.test(m.message)), 'the notice that the folder stays');
    assert.equal(fs.existsSync(path.join(t.gone, 'left.txt')), true, 'content is never removed');
  } finally {
    t.cleanup();
  }
});

test('Change Directory… from the missing-folder notification moves the session to the picked folder', async () => {
  const t = setup({ answers: [MOVE_TO_FOLDER] });
  try {
    const target = t.dir('familiar-vscode');
    t.run.fake.state.quickPick = (items) => items.find((i) => i.folder === target) || items.find((i) => i.browse);
    t.run.fake.state.openDialog = () => [{ fsPath: target }];
    await t.command('familiar.openInChatPanel', { session: t.session() });
    await movedTo(t, fs.realpathSync(target));
    assert.deepEqual(t.stub.cdCalls().map((c) => c.args.at(-1)), [`/cd ${fs.realpathSync(target)}`]);
    // The stand-in folder goes once the move has tidied up, a moment after the transcript arrived in the target.
    await waitFor(() => !fs.existsSync(t.gone), 'the recreated folder removed again');
    assert.equal(infos(t).filter((m) => m.items.length).length, 1, 'one offer');
    assert.deepEqual(warnings(t), [], 'and no further question');
    assert.deepEqual(t.messages('error'), []);
  } finally {
    t.cleanup();
  }
});

test('Move All of sessions that share a missing folder, or missing sibling folders of a missing parent: each /cd finds its folder, none is left behind', async () => {
  const seen = [];
  let active = 0;
  let most = 0;
  const t = window({
    answers: ['Move'],
    onCall: async (args, opts) => {
      if (args[0] !== '--resume') return;
      active += 1;
      most = Math.max(most, active);
      await delay(30);
      seen.push(fs.existsSync(opts.cwd));
      active -= 1;
    },
  });
  try {
    const parent = path.join(t.run.scratch, 'renamed');
    const shared = path.join(parent, 'shared');
    const [b, c] = [path.join(parent, 'b'), path.join(parent, 'c')];
    const cwds = [shared, shared, b, c];
    cwds.forEach((cwd, i) => t.write(cwd, sid(i + 1)));
    const to = t.dir('new-home');
    t.run.fake.state.quickPick = (items) => items.find((i) => i.browse);
    t.run.fake.state.openDialog = () => [{ fsPath: to }];
    const folder = { section: 'projects', path: parent, label: 'renamed', sessions: cwds.map((cwd, i) => ({ sessionId: sid(i + 1), cwd, title: `S${i + 1}` })) };
    await t.command('familiar.group.moveToFolder', { folder });
    assert.match(warnings(t)[0].detail, /The folder of 4 sessions no longer exists/);
    assert.deepEqual(seen, [true, true, true, true], 'every /cd ran in an existing folder');
    assert.equal(most, 1, 'moves out of missing folders run one at a time');
    assert.equal(fs.existsSync(parent), false, 'no stand-in folder is left behind');
    for (let n = 1; n <= 4; n += 1) assert.equal(fs.existsSync(t.transcriptIn(fs.realpathSync(to), sid(n))), true, `session ${n} moved`);
    assert.match(t.messages('info').at(-1).message, /^Moved 4 of 4 sessions/);
  } finally {
    t.cleanup();
  }
});

test('Stop and Remove of a job whose folder is gone run from the home folder instead of failing', async () => {
  const t = setup({ restoreWindowMs: 500 });
  try {
    t.rows.push(job(1, { cwd: t.gone, name: TITLE }));
    await t.command('familiar.remove', { session: { ...t.rows[0] } });
    await waitFor(() => t.stub.calls.some((a) => a[0] === 'rm'), 'the removal after the restore window');
    const rm = t.stub.calls.find((a) => a[0] === 'rm');
    assert.deepEqual(rm, ['rm', 'ab12cd01']);
    assert.deepEqual(t.messages('error'), []);
  } finally {
    t.cleanup();
  }
});

test('Retry in Chat Panel on a session of another folder shows the same three-button question as Open; each button does what it says, ignoring it does nothing', async () => {
  for (const [answer, check] of [
    [undefined, async (t) => {
      await delay(50);
      assert.deepEqual([t.stub.cdCalls(), t.run.fake.state.terminals, t.run.fake.state.executed.filter((e) => e[0] === 'vscode.openFolder')], [[], [], []]);
    }],
    [OPEN_ITS_PROJECT, async (t) => {
      await waitFor(() => t.run.fake.state.executed.some((e) => e[0] === 'vscode.openFolder'), 'the folder window');
      assert.deepEqual([t.stub.cdCalls(), t.run.fake.state.terminals], [[], []]);
    }],
    [MOVE_HERE, async (t) => {
      await waitFor(() => t.run.fake.state.opened.length === 1, 'the chat panel to open after the move');
      assert.deepEqual(t.stub.cdCalls().map((c) => c.args.at(-1)), [`/cd ${FOLDER}`]);
    }],
    [ATTACH_TO_TERMINAL, async (t) => {
      await waitFor(() => t.run.fake.state.terminals.length === 1, 'the terminal');
      assert.deepEqual([t.stub.cdCalls(), t.run.fake.state.opened], [[], []]);
    }],
  ]) {
    const t = window({ tabLabel: TITLE, answers: answer ? [answer] : [] });
    try {
      t.elsewhere = t.dir('other-project');
      t.write(t.elsewhere, sid(1));
      t.panelAccepts();
      await t.command('familiar.openInChatPanel', { session: { sessionId: sid(1), cwd: t.elsewhere, title: TITLE } });
      const ask = infos(t)[0];
      assert.equal(ask.message, `"${TITLE}" belongs to ${t.elsewhere}, which is not open in this window: open its project, move it here, or attach it to a terminal?`, String(answer));
      assert.equal(ask.modal, false, 'a notification, not a modal dialog');
      assert.deepEqual(ask.items, [OPEN_ITS_PROJECT, MOVE_HERE, ATTACH_TO_TERMINAL]);
      assert.deepEqual(warnings(t), []);
      await check(t);
      assert.deepEqual(t.messages('error'), [], String(answer));
    } finally {
      t.cleanup();
    }
  }
});

test('a Projects folder carries the sessions of its whole subtree, is marked running when one runs, and offers its batch actions', async () => {
  const t = window({ folders: [FOLDER] });
  try {
    const sub = path.join(FOLDER, 'fixtures-subtree');
    const deeper = path.join(sub, 'deeper');
    t.write(sub, sid(1));
    t.write(deeper, sid(2));
    t.rows.push(job(2, { cwd: deeper, pid: DEAD_PID, state: 'working' }));
    const view = t.view('projects');
    view.visible = true;
    view.visibility.fire({ visible: true });
    const provider = view.options.treeDataProvider;
    const node = await waitFor(async () => (await provider.getChildren()).find((n) => n.folder && n.folder.path === sub), 'the folder node');
    assert.deepEqual(node.folder.sessions.map((s) => s.sessionId).sort(), [sid(1), sid(2)], 'its own session and the one below it');
    assert.equal(node.contextValue, 'projects.folder.running');
  } finally {
    t.cleanup();
  }
});

test('Delete All Sessions… on a Projects folder says the folder stays, deletes only the conversations, and the folder is untouched', async () => {
  const t = window({ answers: ['Delete'] });
  try {
    const project = t.dir('project-to-keep');
    fs.writeFileSync(path.join(project, 'keep.txt'), 'mine');
    t.write(project, sid(1));
    t.write(project, sid(2));
    const folder = { section: 'projects', path: project, label: 'project-to-keep', sessions: [{ sessionId: sid(1), cwd: project, title: 'A' }, { sessionId: sid(2), cwd: project, title: 'B' }] };
    await t.command('familiar.group.delete', { folder });
    const ask = warnings(t)[0];
    assert.match(ask.message, /Delete 2 session\(s\) of "project-to-keep"\?/);
    assert.ok(ask.detail.includes(`the folder ${project} and its files stay`), ask.detail);
    assert.equal(fs.existsSync(t.transcriptIn(project, sid(1))), false);
    assert.equal(fs.existsSync(t.transcriptIn(project, sid(2))), false);
    assert.equal(fs.readFileSync(path.join(project, 'keep.txt'), 'utf8'), 'mine', 'the project folder and its files stay');
  } finally {
    t.cleanup();
  }
});

test('Delete runs no CLI command for any job, with or without a worktree of its own: the job folders go to the trash', async () => {
  const t = window({ answers: ['Delete'] });
  try {
    const project = t.dir('worktree-project');
    t.write(project, sid(1));
    t.write(project, sid(2));
    const jobs = path.join(t.run.configDir, 'jobs');
    for (const [id, n, bgIsolation] of [['ab12cd01', 1, 'worktree'], ['ab12cd02', 2, 'none']]) {
      fs.mkdirSync(path.join(jobs, id), { recursive: true });
      fs.writeFileSync(path.join(jobs, id, 'state.json'), JSON.stringify({ sessionId: sid(n), cwd: project, bgIsolation, state: 'done' }));
      t.rows.push(job(n, { cwd: project }));
    }
    const folder = { section: 'projects', path: project, label: 'worktree-project', sessions: [1, 2].map((n) => ({ kind: 'background', id: `ab12cd0${n}`, sessionId: sid(n), cwd: project, title: `S${n}` })) };
    await t.command('familiar.group.delete', { folder });
    assert.deepEqual(t.stub.jobCalls(), [], '`claude rm` would erase a job folder, or delete a worktree');
    for (const id of ['ab12cd01', 'ab12cd02']) assert.equal(fs.existsSync(path.join(jobs, id)), false, 'the job folder went to the trash');
  } finally {
    t.cleanup();
  }
});

test('Delete fails closed: no claude rm for a job whose state cannot be read (missing, not JSON)', async () => {
  const t = window({ answers: ['Delete'] });
  try {
    const project = t.dir('unreadable-state');
    t.write(project, sid(1));
    t.write(project, sid(2));
    const jobs = path.join(t.run.configDir, 'jobs');
    fs.mkdirSync(path.join(jobs, 'ab12cd01'), { recursive: true }); // a job folder without a state.json
    fs.mkdirSync(path.join(jobs, 'ab12cd02'), { recursive: true });
    fs.writeFileSync(path.join(jobs, 'ab12cd02', 'state.json'), '{not json');
    for (const n of [1, 2]) t.rows.push(job(n, { cwd: project }));
    const folder = { section: 'projects', path: project, label: 'unreadable-state', sessions: [1, 2].map((n) => ({ kind: 'background', id: `ab12cd0${n}`, sessionId: sid(n), cwd: project, title: `S${n}` })) };
    await t.command('familiar.group.delete', { folder });
    assert.deepEqual(t.stub.jobCalls(), [], 'claude rm could delete a worktree it cannot see: it is not run');
    assert.equal(fs.existsSync(t.transcriptIn(project, sid(1))), false, 'the conversations are still deleted');
  } finally {
    t.cleanup();
  }
});

test('Move All to Folder… on a folder group picks any folder, asks once and moves every session of the group', async () => {
  const t = window({ answers: ['Move'] });
  try {
    const from = t.dir('old-name');
    const to = t.dir('new-name');
    t.write(from, sid(1));
    t.write(from, sid(2));
    t.run.fake.state.quickPick = (items) => items.find((i) => i.browse);
    t.run.fake.state.openDialog = () => [{ fsPath: to }];
    const folder = { section: 'projects', path: from, label: 'old-name', sessions: [1, 2].map((n) => ({ sessionId: sid(n), cwd: from, title: `S${n}` })) };
    await t.command('familiar.group.moveToFolder', { folder });
    assert.equal(warnings(t).length, 1, 'one question');
    assert.ok(warnings(t)[0].message.startsWith('Move 2 sessions to "new-name"?'), warnings(t)[0].message);
    assert.deepEqual(t.stub.cdCalls().map((c) => c.args.at(-1)), Array(2).fill(`/cd ${fs.realpathSync(to)}`));
    for (const n of [1, 2]) assert.equal(fs.existsSync(t.transcriptIn(fs.realpathSync(to), sid(n))), true);
  } finally {
    t.cleanup();
  }
});
