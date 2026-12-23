'use strict';
// A transcript path that is not a regular file (a FIFO planted in a project folder) is skipped, never read: opening a FIFO
// for reading would block a thread of the pool forever.
const test = require('node:test');
const assert = require('node:assert/strict');
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const { openRegular } = require('../../src/core/util');
const host = require('../../src/core/host');
const tasks = require('../../src/core/tasks');
const h = require('./helpers');

test.after(h.cleanup);

const POSIX = process.platform !== 'win32';
const WAIT_MS = 3000;

/** Resolves with the promise's outcome, or `hung` when it does not settle: a blocked open must fail the test, not stall it. */
const settle = (promise) => Promise.race([
  promise.then((value) => ({ value }), (error) => ({ error })),
  new Promise((resolve) => setTimeout(() => resolve({ hung: true }), WAIT_MS).unref()),
]);

function fifo() {
  const file = path.join(h.tempDir(), 'transcript.jsonl');
  cp.execFileSync('mkfifo', [file]);
  return file;
}

test('openRegular opens a regular file and returns its handle', async () => {
  const file = path.join(h.tempDir(), 'a.jsonl');
  fs.writeFileSync(file, 'x\n');
  const handle = await openRegular(file);
  try {
    assert.equal((await handle.stat()).isFile(), true);
  } finally {
    await handle.close();
  }
});

test('openRegular refuses a directory and a missing file with their own errors', async () => {
  const dir = h.tempDir();
  // Windows may refuse to open a directory itself (EISDIR, EPERM) where POSIX opens it and fstat says it is not a file.
  const code = (await settle(openRegular(dir))).error.code;
  assert.ok(['ENOTREG', ...(process.platform === 'win32' ? ['EISDIR', 'EPERM'] : [])].includes(code), code);
  assert.equal((await settle(openRegular(path.join(dir, 'nope')))).error.code, 'ENOENT');
});

test('openRegular does not follow a symbolic link', async () => {
  const dir = h.tempDir();
  fs.writeFileSync(path.join(dir, 'real'), 'x');
  fs.symlinkSync(path.join(dir, 'real'), path.join(dir, 'link'));
  assert.equal((await settle(openRegular(path.join(dir, 'link')))).error.code, 'ELOOP');
});

test('openRegular refuses a link by lstat where the platform has no O_NOFOLLOW (Windows), and still opens a file', async () => {
  const dir = h.tempDir('test-nofollow-');
  fs.writeFileSync(path.join(dir, 'file'), 'x');
  fs.symlinkSync(path.join(dir, 'file'), path.join(dir, 'link'), 'file');
  const windows = { O_RDONLY: fs.constants.O_RDONLY };
  assert.equal((await settle(openRegular(path.join(dir, 'link'), fs, windows))).error.code, 'ELOOP');
  assert.equal((await settle(openRegular(path.join(dir, 'nope'), fs, windows))).error.code, 'ENOENT');
  await (await openRegular(path.join(dir, 'file'), fs, windows)).close();
});

test('a FIFO is refused at once by openRegular, readTail, readHead and readRange', { skip: !POSIX }, async () => {
  const file = fifo();
  for (const [name, call] of [['openRegular', () => openRegular(file)], ['readTail', () => host.readTail(file, 1024)], ['readHead', () => host.readHead(file)], ['readRange', () => host.readRange(file, 0, 10)]]) {
    const outcome = await settle(call());
    assert.equal(outcome.hung, undefined, `${name} must not block on a FIFO`);
    assert.equal(outcome.error && outcome.error.code, 'ENOTREG', name);
  }
});

test('pendingBackgroundWork of a FIFO is undefined (unknown), not a hang and not 0', { skip: !POSIX }, async () => {
  const outcome = await settle(tasks.pendingBackgroundWork(fifo()));
  assert.equal(outcome.hung, undefined);
  assert.equal(outcome.value, undefined);
});

test('pendingBackgroundWork and readTail still read a regular transcript', async () => {
  const file = path.join(h.tempDir(), 't.jsonl');
  fs.writeFileSync(file, `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'hi' } })}\n`);
  assert.equal(await tasks.pendingBackgroundWork(file), 0);
  assert.match(await host.readTail(file, 1024), /"hi"/);
});
