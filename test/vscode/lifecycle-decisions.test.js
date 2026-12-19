'use strict';
// Decided answers of the lifecycle matrix (docs/qa/lifecycle-matrix.md, Q1, Q3, Q4): why a terminal opened (familiar.otherFolderOpen
// = currentWindow), an unconfirmed panel keeps the row, Remove takes every job of a conversation after one confirmation.
const test = require('node:test');
const assert = require('node:assert/strict');
const { waitFor } = require('./harness');
const { window, job, sid, DEAD_PID } = require('./folders-fixture');
const { handoffs } = require('./handoff-fixture');

test('Q1: with familiar.otherFolderOpen = currentWindow a session of another folder opens in a terminal, and a notice says why and offers to move it', async () => {
  const t = window({ settings: { 'familiar.otherFolderOpen': 'currentWindow' } });
  try {
    const other = t.dir('other');
    t.write(other, sid(1));
    await t.command('familiar.open', { session: { sessionId: sid(1), cwd: other, title: 'Saved' } });
    await waitFor(() => t.run.fake.state.terminals.length === 1, 'the terminal');
    const notice = t.messages('info').find((m) => /opens in a terminal/.test(m.message));
    assert.ok(notice, 'a notice');
    assert.match(notice.message, /"Saved" belongs to .*other, which is not open in this window/);
    assert.deepEqual(notice.items, ['Move to This Project', 'Move to Folder…']);
  } finally {
    t.cleanup();
  }
});

test('Q1: the button of the move offer moves the session into this project', async () => {
  const t = handoffs();
  try {
    const moved = [];
    const handoff = t.make({ deps: { moveHere: async (s, options) => moved.push([s.sessionId, options]) } });
    t.fake.state.folders.push(__dirname); // the first button exists only when this window has a folder
    t.fake.state.answers.push('Move to This Project');
    handoff.offerMove({ ...t.session, name: 'Chat' }, '"Chat" belongs to elsewhere, which is not open in this window, so it opens in a terminal.');
    await waitFor(() => moved.length === 1, 'the move');
    assert.equal(moved[0][0], t.session.sessionId);
  } finally {
    t.cleanup();
  }
});

test('Q3: when the panel takes the URL but never shows the chat, the row is kept and the user is told', async () => {
  const t = handoffs();
  try {
    t.rows.push({ kind: 'background', id: 'ab12cd34', sessionId: t.session.sessionId, cwd: t.session.cwd, name: 'Chat', state: 'done' });
    const removed = [];
    const handoff = t.make({ deps: { verifyTimeoutMs: 80, runJob: async (verb, id) => removed.push([verb, id]), stopJob: async () => true } });
    t.fake.vscode.env.openExternal = async () => true;
    await handoff.handToPanel({ kind: 'background', id: 'ab12cd34', sessionId: t.session.sessionId, cwd: t.session.cwd, name: 'Chat' });
    assert.deepEqual(removed, [], 'the row stays');
    const notice = t.fake.state.messages.find((m) => /did not show "Chat" yet/.test(m.message));
    assert.ok(notice, 'a notice');
    assert.match(notice.message, /stays in Background/);
  } finally {
    t.cleanup();
  }
});

test('Q3: when the chat does show, the row is removed as before', async () => {
  const t = handoffs();
  try {
    t.rows.push({ kind: 'background', id: 'ab12cd34', sessionId: t.session.sessionId, cwd: t.session.cwd, name: 'Chat', state: 'done' });
    const removed = [];
    const handoff = t.make({ deps: { verifyTimeoutMs: 800, runJob: async (verb, id) => removed.push([verb, id]) } });
    const { FakeTabInputWebview } = require('./fake-vscode');
    t.fake.vscode.env.openExternal = async () => {
      t.fake.state.tabGroups.push({ viewColumn: 1, tabs: [{ label: 'Chat', input: new FakeTabInputWebview('claudeVSCodePanel') }] });
      return true;
    };
    await handoff.handToPanel({ kind: 'background', id: 'ab12cd34', sessionId: t.session.sessionId, cwd: t.session.cwd, name: 'Chat' });
    assert.deepEqual(removed, [['rm', 'ab12cd34']]);
  } finally {
    t.cleanup();
  }
});

test('Q4: Remove on a session with hidden duplicate jobs asks once with the count and removes every job', async () => {
  const t = window({ answers: ['Remove'] });
  try {
    const a = t.dir('proj-a');
    t.write(a, sid(1));
    t.rows.push(job(1, { cwd: a, id: 'aaaaaaaa', updatedAt: 1 }), job(1, { cwd: a, id: 'bbbbbbbb', updatedAt: 9 }), job(1, { cwd: a, id: 'cccccccc', updatedAt: 5 }));
    const provider = t.view('background').options.treeDataProvider;
    const row = await waitFor(async () => {
      const groups = (await provider.getChildren()).filter((n) => n.children);
      const rows = groups.flatMap((g) => g.children());
      return rows.length === 1 && rows[0];
    }, 'one row for the conversation');
    assert.equal(row.session.id, 'bbbbbbbb', 'the most recent job');
    assert.deepEqual([...row.session.hiddenJobs].sort(), ['aaaaaaaa', 'cccccccc']);
    await t.command('familiar.remove', row);
    const ask = t.messages('warning')[0];
    assert.ok(ask.message.startsWith('Remove "Chat 1" (3 background jobs) from Background?'), ask.message);
    assert.equal(ask.modal, false, 'a notification, not a dialog');
    assert.equal(t.messages('warning').length, 1, 'one confirmation');
    assert.deepEqual(t.stub.jobCalls().map((c) => c[1]).sort(), ['aaaaaaaa', 'bbbbbbbb', 'cccccccc']);
  } finally {
    t.cleanup();
  }
});

test('Q4: Remove on a plain row is unchanged: one job, the same question', async () => {
  const t = window({ answers: ['Remove'] });
  try {
    const a = t.dir('proj-a');
    t.write(a, sid(1));
    t.rows.push(job(1, { cwd: a, pid: DEAD_PID }));
    const provider = t.view('background').options.treeDataProvider;
    const row = await waitFor(async () => (await provider.getChildren()).filter((n) => n.children).flatMap((g) => g.children())[0], 'the row');
    await t.command('familiar.remove', row);
    const ask = t.messages('warning')[0];
    assert.ok(ask.message.startsWith('Remove "Chat 1" from Background?'), ask.message);
    assert.equal(ask.modal, false, 'a notification, not a dialog');
    assert.deepEqual(t.stub.jobCalls(), [['rm', 'ab12cd01']]);
  } finally {
    t.cleanup();
  }
});
