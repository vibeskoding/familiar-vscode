'use strict';
// The readiness signal of a new attach (src/core/attach-ready.js): a new file in the CLI's attach-journal folder resolves `ready` after a short margin;
// no folder, an old file, a failed watch or a disposed watch give no signal; every watcher and timer is closed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { watchAttachReady, JOURNAL_DIR } = require('../../src/core/attach-ready');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const folderOf = (configDir) => path.join(configDir, ...JOURNAL_DIR);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const settled = (promise, ms) => Promise.race([promise.then(() => true), sleep(ms).then(() => false)]);

test('no journal folder (another CLI version) gives no signal, so the channel keeps its full settle', async () => {
  assert.equal(await watchAttachReady(tempDir('ready-none-')), undefined);
});

test('a new file in the folder resolves ready; a file that was there before does not', async () => {
  const configDir = tempDir('ready-new-');
  fs.mkdirSync(folderOf(configDir), { recursive: true });
  fs.writeFileSync(path.join(folderOf(configDir), 'old.json'), '{}');
  const signal = await watchAttachReady(configDir, { marginMs: 5 });
  assert.equal(await settled(signal.ready, 80), false, 'the old file is not a signal');
  fs.writeFileSync(path.join(folderOf(configDir), 'new.json'), '{}');
  assert.equal(await settled(signal.ready, 2000), true);
  signal.dispose();
});

test('dispose before the file appears ends the watch: ready never resolves', async () => {
  const configDir = tempDir('ready-dispose-');
  fs.mkdirSync(folderOf(configDir), { recursive: true });
  const signal = await watchAttachReady(configDir, { marginMs: 5 });
  signal.dispose();
  fs.writeFileSync(path.join(folderOf(configDir), 'late.json'), '{}');
  assert.equal(await settled(signal.ready, 150), false);
});

test('the margin is waited after the file appears, and the watcher and timers are closed afterwards', async () => {
  const closed = [];
  const timers = { set: (fn, ms) => { const handle = { fn, ms, cleared: false }; timers.all.push(handle); return handle; }, clear: (h) => { h.cleared = true; }, all: [] };
  let notify;
  const listing = ['a.json'];
  const watch = (dir, options, listener) => {
    notify = listener;
    return { close: () => closed.push(dir), on: () => undefined };
  };
  const signal = await watchAttachReady('/config', { watch, readdir: async () => [...listing], timers, marginMs: 40, giveUpMs: 1000 });
  assert.deepEqual(timers.all.map((t) => t.ms), [1000], 'only the give-up timer runs before a file appears');
  notify();
  await sleep(5);
  assert.equal(timers.all.length, 1, 'an event with no new file starts nothing');
  listing.push('b.json');
  notify();
  await sleep(5);
  assert.deepEqual(timers.all.map((t) => t.ms), [1000, 40]);
  timers.all[1].fn();
  assert.equal(await settled(signal.ready, 50), true);
  assert.equal(closed.length, 1, 'the watcher is closed once ready fired');
  assert.ok(timers.all[0].cleared, 'the give-up timer is cleared');
  signal.dispose();
  assert.equal(closed.length, 1, 'a second dispose closes nothing again');
});

test('a watch that throws gives no signal; the give-up timer ends a watch that saw nothing', async () => {
  const configDir = tempDir('ready-throw-');
  fs.mkdirSync(folderOf(configDir), { recursive: true });
  assert.equal(await watchAttachReady(configDir, { watch: () => { throw new Error('EMFILE'); } }), undefined);
  const closed = [];
  const timers = { set: (fn) => { timers.fn = fn; return 1; }, clear: () => undefined };
  const signal = await watchAttachReady(configDir, { watch: () => ({ close: () => closed.push(1), on: () => undefined }), timers });
  timers.fn();
  assert.equal(closed.length, 1);
  assert.equal(await settled(signal.ready, 50), false);
});
