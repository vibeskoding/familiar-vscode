'use strict';
// Familiar's own tidy-ups give `claude rm` only a job whose state says it has no worktree of its own: the job a move
// started, the row a hand-off to the chat panel leaves, and the temporary job of Rename. Such a job stays and the user is told.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { window, job, sid } = require('./folders-fixture');

/** Write job `id`'s state.json with `bgIsolation` (the fixture leaves a job folder that exists alone). */
function jobState(t, id, n, cwd, bgIsolation) {
  const dir = path.join(t.run.configDir, 'jobs', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ sessionId: sid(n), cwd, state: 'done', bgIsolation }));
}

test('a saved session moved to another folder: the job the move started is kept (stopped) when it has a worktree, and the note says which job', async () => {
  const t = window();
  try {
    const from = t.dir('saved-old');
    const to = t.dir('saved-new');
    t.write(from, sid(1));
    jobState(t, 'ee000001', 1, to, 'worktree'); // the id the fixture gives the job its /cd creates
    t.run.fake.state.quickPick = (items) => items.find((i) => i.browse);
    t.run.fake.state.openDialog = () => [{ fsPath: to }];
    await t.command('familiar.moveToFolder', { session: { sessionId: sid(1), cwd: from, title: 'Saved one' } });
    const note = /The background job the move started .* stays stopped in Background instead of going back to saved/;
    await waitFor(() => t.messages('info').some((m) => note.test(m.message)), 'the note');
    assert.equal(t.stub.jobCalls().some((c) => c[0] === 'rm'), false, 'no claude rm');
    assert.equal(t.messages('info').some((m) => /old background job/.test(m.message)), false, 'it is not called an old job');
  } finally {
    t.cleanup();
  }
});

/** One hand-off to the chat panel of a background job whose state says `isolation`; resolves the `runJob` calls and the messages. */
async function handOffWith(isolation) {
  const { handoffs } = require('./handoff-fixture');
  const { FakeTabInputWebview } = require('./fake-vscode');
  const t = handoffs();
  try {
    const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'jobs', 'ab12cd34');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ sessionId: t.session.sessionId, bgIsolation: isolation }));
    const row = { kind: 'background', id: 'ab12cd34', sessionId: t.session.sessionId, cwd: t.session.cwd, name: 'Chat', state: 'done' };
    t.rows.push(row);
    const removed = [];
    const handoff = t.make({ deps: { verifyTimeoutMs: 800, runJob: async (verb, id) => removed.push([verb, id]) } });
    t.fake.vscode.env.openExternal = async () => {
      t.fake.state.tabGroups.push({ viewColumn: 1, tabs: [{ label: 'Chat', input: new FakeTabInputWebview('claudeVSCodePanel') }] });
      return true;
    };
    await handoff.handToPanel({ ...row });
    return { removed, messages: t.fake.state.messages.map((m) => m.message) };
  } finally {
    t.cleanup();
  }
}

test('opening a background session in the chat panel keeps its row when its job has a worktree, and says so', async () => {
  const { removed, messages } = await handOffWith('worktree');
  assert.deepEqual(removed, []);
  assert.ok(messages.some((m) => /background job has a worktree of its own/.test(m)));
});

test('opening a background session in the chat panel removes a plain job\'s row as before, without a note', async () => {
  const { removed, messages } = await handOffWith('none');
  assert.deepEqual(removed, [['rm', 'ab12cd34']]);
  assert.equal(messages.some((m) => /worktree of its own/.test(m)), false);
});

/** Rename a saved session whose temporary job (the one /rename starts) has state `isolation`; resolves the job calls and infos. */
async function renameWith(isolation) {
  const tempId = sid(1).slice(0, 8);
  const box = {};
  const pushRenamed = (args) => {
    const text = args[args.indexOf('--') + 1] || '';
    if (args[0] === '--resume' && text.startsWith('/rename ')) box.t.rows.push(job(1, { id: tempId, cwd: box.dir, name: text.slice('/rename '.length) }));
  };
  const t = window({ onCall: pushRenamed });
  box.t = t;
  try {
    box.dir = t.dir('rename-here');
    t.write(box.dir, sid(1));
    jobState(t, tempId, 1, box.dir, isolation);
    t.run.fake.state.input = 'New name';
    await t.command('familiar.rename', { session: { sessionId: sid(1), cwd: box.dir, title: 'Old name' } });
    await waitFor(() => t.run.fake.state.status.some((s) => /renamed to "New name"/.test(s)), 'the rename');
    return { tempId, jobCalls: t.stub.jobCalls(), infos: t.messages('info').map((m) => m.message) };
  } finally {
    t.cleanup();
  }
}

test('Rename of a saved session keeps its temporary job (stopped) when that job has a worktree, and says so', async () => {
  const { tempId, jobCalls, infos } = await renameWith('worktree');
  assert.deepEqual(jobCalls, [['stop', tempId]], 'stopped, not removed');
  assert.ok(infos.some((m) => /Renamed to "New name"\. Its temporary background job has a worktree of its own/.test(m)));
});

test('Rename of a saved session removes a plain temporary job as before, without a note', async () => {
  const { tempId, jobCalls, infos } = await renameWith('none');
  assert.deepEqual(jobCalls, [['stop', tempId], ['rm', tempId]]);
  assert.equal(infos.some((m) => /worktree of its own/.test(m)), false);
});
