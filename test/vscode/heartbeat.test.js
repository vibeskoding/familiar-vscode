'use strict';
// The one notice when this window's heartbeat cannot be written (src/vscode/heartbeat.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createFake, installFake } = require('./fake-vscode');
const { waitFor, refreshAndWait } = require('./harness');
const { window } = require('./folders-fixture');

/** A Heartbeat over `write`, with the fake editor installed; `fake.state.messages` holds what the user was told. */
function withHeartbeat(write, run) {
  const fake = createFake();
  const hook = installFake(fake);
  const { Heartbeat, FAILURES_BEFORE_NOTICE } = require('../../src/vscode/heartbeat');
  return Promise.resolve(run(new Heartbeat(write), fake, FAILURES_BEFORE_NOTICE)).finally(() => hook.uninstall());
}
const failing = (code = 'EACCES') => async () => { throw Object.assign(new Error('/secret/path/windows.json.d: denied'), { code }); };

test('a write that keeps failing is told once, as a non-modal warning with the error code and no path', () => withHeartbeat(failing(), async (hb, fake, limit) => {
  for (let i = 1; i < limit; i += 1) await hb.beat();
  assert.deepEqual(fake.state.messages, [], 'fewer failures than the limit say nothing');
  await hb.beat();
  assert.equal(fake.state.messages.length, 1);
  const [shown] = fake.state.messages;
  assert.equal(shown.level, 'warning');
  assert.equal(shown.modal, false);
  assert.deepEqual(shown.items, []);
  assert.match(shown.message, /cannot record that this window is running \(EACCES\)/);
  assert.match(shown.message, /other windows may not recognise/);
  assert.doesNotMatch(shown.message, /secret|windows\.json/);
  for (let i = 0; i < 10; i += 1) await hb.beat();
  assert.equal(fake.state.messages.length, 1, 'never repeated');
}));

test('one transient failure, or failures separated by a success, say nothing; a success resets the count but a later notice is still once', () => {
  let outcomes;
  const write = async () => { if (outcomes.shift() === 'fail') throw Object.assign(new Error('busy'), { code: 'EBUSY' }); };
  return withHeartbeat(write, async (hb, fake, limit) => {
    outcomes = ['fail', 'ok', 'fail', 'fail', 'ok', 'fail', 'ok'];
    for (let i = 0; i < 7; i += 1) await hb.beat();
    assert.deepEqual(fake.state.messages, []);
    outcomes = Array(limit).fill('fail');
    for (let i = 0; i < limit; i += 1) await hb.beat();
    assert.equal(fake.state.messages.length, 1);
    assert.match(fake.state.messages[0].message, /\(EBUSY\)/);
    outcomes = ['ok', ...Array(limit).fill('fail')];
    for (let i = 0; i <= limit; i += 1) await hb.beat();
    assert.equal(fake.state.messages.length, 1, 'a recovery does not re-arm the notice');
  });
});

test('an error without a plain code (a message with text, a non-string code, a thrown string) shows "error", never its text', () => withHeartbeat(async () => { throw 'C:\\Users\\someone\\windows.json'; }, async (hb, fake, limit) => {
  for (let i = 0; i < limit; i += 1) await hb.beat();
  assert.match(fake.state.messages[0].message, /\(error\)/);
  assert.doesNotMatch(fake.state.messages[0].message, /someone|Users/);
}));

test('beat never throws, even when the write throws', () => withHeartbeat(failing(), async (hb) => {
  await assert.doesNotReject(hb.beat());
}));

test('activated, then the registry cannot be written: the warning comes once after three polls, and a window that can write says nothing', async () => {
  // The write fails by an injected error, not by renaming or replacing the storage folder: Windows refuses to rename a folder the host holds (EPERM).
  const { windows } = require('../../src/core');
  const original = windows.WindowRegistry.prototype.beat;
  const state = { failing: false };
  windows.WindowRegistry.prototype.beat = function beat(info) {
    if (state.failing) return Promise.reject(Object.assign(new Error('denied'), { code: 'EACCES' }));
    return original.call(this, info);
  };
  const t = window();
  const { run } = t;
  const notices = () => run.fake.state.messages.filter((m) => /cannot record that this window/.test(m.message));
  try {
    await waitFor(() => fs.existsSync(path.join(run.scratch, 'global-storage', 'windows.json.d')), 'the first heartbeat');
    assert.deepEqual(notices(), [], 'a writable folder: no notice');
    state.failing = true;
    for (let i = 0; i < 4; i += 1) await refreshAndWait(run, t.stub.listings);
    await waitFor(() => notices().length === 1, 'the notice');
    assert.equal(notices()[0].level, 'warning');
    assert.equal(notices()[0].modal, false);
    assert.match(notices()[0].message, /\(EACCES\)/);
    await refreshAndWait(run, t.stub.listings);
    assert.equal(notices().length, 1, 'not repeated');
  } finally {
    windows.WindowRegistry.prototype.beat = original;
    t.cleanup();
  }
});

test('a window that cannot read its own start key is told once after three polls, with the code ENOSTARTKEY, and says no-start-key in Copy Diagnostics', async () => {
  const { host } = require('../../src/core');
  const original = host.ProcessTable.prototype.snapshot;
  host.ProcessTable.prototype.snapshot = async function snapshot(pids, options) {
    const rows = await original.call(this, pids, options);
    rows.delete(process.pid);
    return rows;
  };
  const t = window();
  const { run } = t;
  const notices = () => run.fake.state.messages.filter((m) => /cannot record that this window/.test(m.message));
  try {
    for (let i = 0; i < 4; i += 1) await refreshAndWait(run, t.stub.listings);
    await waitFor(() => notices().length === 1, 'the notice');
    assert.match(notices()[0].message, /\(ENOSTARTKEY\)/);
    assert.equal(notices()[0].modal, false);
    assert.equal(fs.existsSync(path.join(run.scratch, 'global-storage', 'windows.json.d')), false, 'nothing was registered');
    await t.command('familiar.copyDiagnostics');
    assert.match(run.fake.state.clipboard.at(-1), /^Window heartbeat: no-start-key/m);
    await refreshAndWait(run, t.stub.listings);
    assert.equal(notices().length, 1, 'not repeated');
  } finally {
    host.ProcessTable.prototype.snapshot = original;
    t.cleanup();
  }
});
