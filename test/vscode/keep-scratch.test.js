'use strict';
// Every path that runs `claude rm` keeps the job's scratch files (jobs/<id>/tmp): they move to Familiar's trash first and
// Restore Deleted Session… brings them back. The stub `claude rm` erases the job's folder like the CLI (2.1.357).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setTimeout: delay } = require('node:timers/promises');
const { waitFor } = require('./harness');
const { window, job, sid, FOLDER } = require('./folders-fixture');
const { trash } = require('../../src/core');

const RESULT = 'ünï result 文件.txt';

/** Job `id` of session `n`: a state with no worktree of its own and one scratch file. Returns the job folder. */
function scratchJob(t, id, n, cwd) {
  const dir = path.join(t.run.configDir, 'jobs', id);
  fs.mkdirSync(path.join(dir, 'tmp'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ sessionId: sid(n), cwd, name: `Chat ${n}`, state: 'done', bgIsolation: 'none' }));
  fs.writeFileSync(path.join(dir, 'tmp', RESULT), `scratch of ${id}`);
  return dir;
}

/** After `claude rm <id>` ran: the job folder is gone, its scratch file is in a trash entry, and Restore puts it back. */
async function assertKept(t, id) {
  await waitFor(() => t.stub.jobCalls().some((c) => c[0] === 'rm' && c[1] === id), `rm ${id}`);
  const jobDir = path.join(t.run.configDir, 'jobs', id);
  assert.equal(fs.existsSync(jobDir), false, 'claude rm erased the job folder');
  const entries = await trash.listTrash({ configDir: t.run.configDir });
  const entry = entries.find((e) => e.items.some((i) => i.rel === `jobs/${id}`));
  assert.ok(entry, `a trash entry holds the scratch of ${id} (entries: ${entries.length})`);
  assert.match(entry.title, new RegExp(`scratch files of job ${id}`));
  await trash.restore(entry, { configDir: t.run.configDir });
  assert.equal(fs.readFileSync(path.join(jobDir, 'tmp', RESULT), 'utf8'), `scratch of ${id}`, 'restored');
}

/** Every session row of a view, whatever the grouping. */
async function sessionsOf(t, view = 'background') {
  const out = [];
  const walk = async (items) => {
    for (const item of items) {
      if (item.session) out.push(item);
      else if (typeof item.children === 'function') await walk(await item.children());
    }
  };
  await walk(await t.view(view).options.treeDataProvider.getChildren());
  return out;
}

test('Dismiss (removal.js): after the restore window the scratch files are in the trash, not erased', async () => {
  const t = window({ restoreWindowMs: 300 });
  try {
    t.write(FOLDER, sid(1));
    scratchJob(t, 'ab12cd01', 1, FOLDER);
    t.rows.push(job(1, { cwd: FOLDER }));
    const row = await waitFor(async () => (await sessionsOf(t))[0], 'the Background row');
    await t.command('familiar.remove', row);
    await assertKept(t, 'ab12cd01');
  } finally {
    t.cleanup();
  }
});

test('Remove All (batch.js): each removed job keeps its scratch files; a job without any makes no trash entry', async () => {
  const t = window({ answers: ['Remove'] });
  try {
    const a = t.dir('proj-a');
    t.write(a, sid(1));
    t.write(a, sid(2));
    scratchJob(t, 'ab12cd01', 1, a);
    t.rows.push(job(1, { cwd: a }), job(2, { cwd: a }));
    const node = await waitFor(async () => (await t.view('background').options.treeDataProvider.getChildren()).find((n) => n.label === 'proj-a'), 'the group');
    await t.command('familiar.group.remove', node);
    await waitFor(() => t.stub.jobCalls().filter((c) => c[0] === 'rm').length === 2, 'both rm calls');
    assert.equal((await trash.listTrash({ configDir: t.run.configDir })).length, 1, 'only the job with scratch files has an entry');
    await assertKept(t, 'ab12cd01');
  } finally {
    t.cleanup();
  }
});

test('Dismiss Background in the chat panel (panel-menu.js) keeps the scratch files', async () => {
  const t = window({ answers: ['Dismiss'] });
  try {
    t.write(FOLDER, sid(1));
    scratchJob(t, 'ab12cd01', 1, FOLDER);
    t.rows.push(job(1, { cwd: FOLDER }));
    const row = await waitFor(async () => (await sessionsOf(t))[0], 'the Background row');
    await t.command('familiar.open', row);
    await waitFor(() => t.run.fake.state.panels.length === 1, 'the Familiar panel');
    const panel = t.run.fake.state.panels[0];
    await delay(50);
    panel.send({ v: 1, type: 'menu.run', item: 'dismiss' });
    await assertKept(t, 'ab12cd01');
  } finally {
    t.cleanup();
  }
});

test('the hand-off to the chat panel (handoff.js) drops the row and keeps the scratch files', async () => {
  const t = window({ settings: { 'familiar.officialPanel.enabled': true } });
  try {
    t.panelAccepts('Chat 1');
    t.write(FOLDER, sid(1));
    scratchJob(t, 'ab12cd01', 1, FOLDER);
    t.rows.push(job(1, { cwd: FOLDER }));
    await t.command('familiar.openInChatPanel', { session: job(1, { cwd: FOLDER }) });
    await assertKept(t, 'ab12cd01');
  } finally {
    t.cleanup();
  }
});

test('Remove on an empty chat (handoff.js) keeps the scratch files', async () => {
  const t = window({ answers: ['Remove'] });
  try {
    scratchJob(t, 'ab12cd01', 1, FOLDER);
    await t.command('familiar.open', { session: job(1, { cwd: FOLDER, empty: true }) });
    await assertKept(t, 'ab12cd01');
  } finally {
    t.cleanup();
  }
});

test('the tidy-up after a move (moving.js) keeps the scratch files of the old job', async () => {
  const t = window({ tabLabel: 'Chat 1' });
  try {
    const elsewhere = t.dir('other-project');
    t.write(elsewhere, sid(1));
    t.panelAccepts();
    scratchJob(t, 'ab12cd01', 1, elsewhere);
    t.rows.push(job(1, { cwd: elsewhere }));
    t.run.fake.state.quickPick = (items) => items[0];
    await waitFor(async () => (await sessionsOf(t)).length === 1, 'the listed row');
    await t.command('familiar.moveHere');
    await assertKept(t, 'ab12cd01');
  } finally {
    t.cleanup();
  }
});

test('Rename of a saved session (extension.js) keeps the scratch files of its temporary job', async () => {
  const tempId = sid(1).slice(0, 8);
  const box = {};
  const t = window({
    onCall: (args) => {
      const said = args[args.indexOf('--') + 1] || '';
      if (args[0] !== '--resume' || !said.startsWith('/rename ')) return;
      box.t.rows.push(job(1, { id: tempId, cwd: box.dir, name: said.slice('/rename '.length) }));
      scratchJob(box.t, tempId, 1, box.dir);
    },
  });
  box.t = t;
  try {
    box.dir = t.dir('rename-here');
    t.write(box.dir, sid(1));
    t.run.fake.state.input = 'New name';
    await t.command('familiar.rename', { session: { sessionId: sid(1), cwd: box.dir, title: 'Old name' } });
    await assertKept(t, tempId);
  } finally {
    t.cleanup();
  }
});
