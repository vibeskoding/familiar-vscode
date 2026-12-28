'use strict';
// Backlog of the 0.1.1 appsec review (N-7 and N-10; N-12 is in handoff-row.test.js), each with a test that failed before the fix. Synthetic sessions and a
// fake `claude` (test/vscode/folders-fixture.js); nothing touches the real ~/.claude.
const test = require('node:test');
const assert = require('node:assert/strict');
const { window, job, sid, DEAD_PID } = require('./folders-fixture');

const TITLE = 'Fix the login bug';

/** The job cannot be typed into (its attach does not start), so an idle one is renamed by waking it, stopped first. Call after `window()`; returns the undo. */
function noTyping() {
  const { PanelInput } = require('../../src/vscode/input');
  const real = PanelInput.prototype.send;
  PanelInput.prototype.send = async () => ({ status: 'failed', wrote: false });
  return () => { PanelInput.prototype.send = real; };
}
const jobCalls = (t) => t.stub.jobCalls();

test('N-10: Rename does not wake a conversation whose job did not stop', async () => {
  const { host } = require('../../src/core');
  const waitForExit = host.waitForExit;
  const t = window({ tabLabel: TITLE });
  const typing = noTyping();
  try {
    const dir = t.dir('proj-a');
    t.write(dir, sid(1));
    const row = job(1, { cwd: dir, name: TITLE, pid: DEAD_PID, state: 'blocked', status: 'idle' });
    t.rows.push(row);
    host.waitForExit = async () => false;
    t.run.fake.state.input = 'A new name';
    await t.command('familiar.rename', { session: row });
    assert.deepEqual(jobCalls(t), [['stop', row.id]], 'it asked the job to stop, once');
    assert.equal(t.stub.calls.some((a) => a.includes('--resume')), false, '--resume --bg would fork a new id from a session that may still be alive');
    assert.deepEqual([t.messages('warning'), t.messages('error')], [[], []], 'nothing refused: the name is kept and tried again');
  } finally {
    host.waitForExit = waitForExit;
    typing();
    t.cleanup();
  }
});

test('N-10: Rename of a running job that does stop still renames it', async () => {
  const { host } = require('../../src/core');
  const waitForExit = host.waitForExit;
  const t = window({ tabLabel: TITLE });
  const typing = noTyping();
  try {
    const dir = t.dir('proj-a');
    t.write(dir, sid(1));
    const row = job(1, { cwd: dir, name: TITLE, pid: DEAD_PID, state: 'blocked', status: 'idle' });
    t.rows.push(row);
    host.waitForExit = async () => true;
    t.run.fake.state.input = 'A new name';
    await t.command('familiar.rename', { session: row });
    assert.ok(t.stub.calls.some((a) => a.includes('--resume') && a.includes('/rename A new name')), 'the rename ran after the stop');
    assert.deepEqual(t.messages('warning'), []);
  } finally {
    host.waitForExit = waitForExit;
    typing();
    t.cleanup();
  }
});

test('Rename passes a name longer than 200 characters whole to the CLI (the CLI keeps its own first 200) and starting with a dash', async () => {
  const { host } = require('../../src/core');
  const waitForExit = host.waitForExit;
  const t = window({ tabLabel: TITLE });
  const typing = noTyping();
  try {
    const dir = t.dir('proj-a');
    t.write(dir, sid(1));
    const row = job(1, { cwd: dir, name: TITLE, pid: DEAD_PID, state: 'blocked', status: 'idle' });
    t.rows.push(row);
    host.waitForExit = async () => true;
    const name = `-${'n'.repeat(299)}`;
    t.run.fake.state.input = name;
    await t.command('familiar.rename', { session: row });
    assert.ok(t.stub.calls.some((a) => a.includes('--resume') && a.includes(`/rename ${name}`)), 'the whole 300-character name reached the CLI');
    assert.deepEqual(t.messages('error'), []);
  } finally {
    host.waitForExit = waitForExit;
    typing();
    t.cleanup();
  }
});
