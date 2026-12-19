'use strict';
// A move never gives `claude rm` a background job that has a worktree of its own (or whose state cannot be read): that
// command deletes the job's worktree. Such jobs stay listed and the user is told. Driven through test/vscode/folders-fixture.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { waitFor } = require('./harness');
const { window, job, sid, FOLDER } = require('./folders-fixture');

/** Write job `id`'s state.json with `bgIsolation` (the fixture leaves a job folder that exists alone). */
function jobState(t, id, n, cwd, bgIsolation) {
  const dir = path.join(t.run.configDir, 'jobs', id);
  fs.mkdirSync(dir, { recursive: true });
  if (bgIsolation !== undefined) fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ sessionId: sid(n), cwd, state: 'done', bgIsolation }));
}

test('moving a background session keeps its old job when that job has a worktree of its own, and says so', async () => {
  const t = window();
  try {
    const other = t.dir('wt-elsewhere');
    t.write(other, sid(1));
    jobState(t, 'ab12cd01', 1, other, 'worktree');
    t.rows.push(job(1, { cwd: other, name: 'Isolated' }));
    t.panelAccepts('Isolated');
    await t.command('familiar.moveHere', { session: { ...t.rows[0] } });
    await waitFor(() => t.stub.cdCalls().length === 1, 'the /cd');
    await waitFor(() => t.messages('info').some((m) => /stays in Background, so no worktree was deleted/.test(m.message)), 'the notice');
    assert.equal(t.stub.jobCalls().some((c) => c[0] === 'rm' && c[1] === 'ab12cd01'), false, 'the worktree job is not given to claude rm');
    assert.equal(fs.existsSync(path.join(t.run.configDir, 'jobs', 'ab12cd01', 'state.json')), true, 'its job folder is untouched');
  } finally {
    t.cleanup();
  }
});

test('moving a background session removes its old job as before when its state says it has no worktree', async () => {
  const t = window();
  try {
    const other = t.dir('plain-elsewhere');
    t.write(other, sid(1));
    jobState(t, 'ab12cd01', 1, other, 'none');
    t.rows.push(job(1, { cwd: other, name: 'Plain' }));
    t.panelAccepts('Plain');
    await t.command('familiar.moveHere', { session: { ...t.rows[0] } });
    await waitFor(() => t.stub.jobCalls().some((c) => c[0] === 'rm' && c[1] === 'ab12cd01'), 'the old job removed');
    assert.equal(t.messages('info').some((m) => /no worktree was deleted/.test(m.message)), false, 'nothing to say');
    assert.equal(fs.existsSync(t.transcriptIn(FOLDER, sid(1))), true);
  } finally {
    t.cleanup();
  }
});

test('an old job whose state cannot be read is kept too (fail closed), and a batch move counts the kept jobs in its summary', async () => {
  const t = window({ answers: ['Move'] });
  try {
    const from = t.dir('mixed-old');
    const to = t.dir('mixed-new');
    for (const n of [1, 2, 3]) t.write(from, sid(n));
    jobState(t, 'ab12cd01', 1, from, 'worktree');
    jobState(t, 'ab12cd02', 2, from, undefined); // a job folder without a state
    jobState(t, 'ab12cd03', 3, from, 'none');
    for (const n of [1, 2, 3]) t.rows.push(job(n, { cwd: from }));
    t.run.fake.state.quickPick = (items) => items.find((i) => i.browse);
    t.run.fake.state.openDialog = () => [{ fsPath: to }];
    const folder = { section: 'background', path: from, label: 'mixed-old', sessions: t.rows.map((r) => ({ ...r })) };
    await t.command('familiar.group.moveToFolder', { folder });
    const summary = t.messages('info').at(-1).message;
    assert.match(summary, /^Moved 3 of 3 sessions/);
    assert.match(summary, /2 old background jobs with a worktree of their own \(or a state Familiar cannot read\) stay in Background/);
    const removed = t.stub.jobCalls().filter((c) => c[0] === 'rm').map((c) => c[1]);
    assert.ok(removed.includes('ab12cd03'), 'the plain old job goes');
    assert.equal(removed.includes('ab12cd01') || removed.includes('ab12cd02'), false, 'the other two stay');
  } finally {
    t.cleanup();
  }
});
