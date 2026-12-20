'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('../core/helpers');
const { removeTree, removeTreeAsync, emptyTree, emptyTreeAsync, removeTreeBestEffort, LOCK_CODES, MAX_RETRIES, RETRY_DELAY_MS } = require('../support/remove-tree');

test.after(h.cleanup);

const nested = () => {
  const root = h.tempDir('test-remove-');
  fs.mkdirSync(path.join(root, 'a', 'b'), { recursive: true });
  fs.writeFileSync(path.join(root, 'a', 'b', 'file.txt'), 'x');
  fs.writeFileSync(path.join(root, 'top.txt'), 'y');
  return root;
};

test('removeTree removes a folder with its contents, a single file, and ignores a missing path', () => {
  const root = nested();
  removeTree(root);
  assert.equal(fs.existsSync(root), false);
  const file = path.join(h.tempDir('test-remove-'), 'one.txt');
  fs.writeFileSync(file, 'x');
  removeTree(file);
  assert.equal(fs.existsSync(file), false);
  removeTree(path.join(root, 'never-existed'));
});

test('emptyTree removes everything inside a folder and keeps the folder; a missing or empty folder is fine', () => {
  const root = nested();
  emptyTree(root);
  assert.equal(fs.existsSync(root), true, 'the folder itself stays');
  assert.deepEqual(fs.readdirSync(root), []);
  emptyTree(root);
  emptyTree(path.join(root, 'never-existed'));
});

test('emptyTree throws what is not "missing", for example a path that is a file', () => {
  const file = path.join(h.tempDir('test-remove-'), 'plain.txt');
  fs.writeFileSync(file, 'x');
  assert.throws(() => emptyTree(file), (e) => e.code === 'ENOTDIR');
});

test('removeTree asks Node for a bounded retry of the errors Windows gives, and nothing unbounded', (t) => {
  const calls = [];
  t.mock.method(fs, 'rmSync', (target, options) => { calls.push([target, options]); });
  removeTree('some-folder');
  assert.deepEqual(calls, [['some-folder', { recursive: true, force: true, maxRetries: MAX_RETRIES, retryDelay: RETRY_DELAY_MS }]]);
  const worstWaitMs = (RETRY_DELAY_MS * MAX_RETRIES * (MAX_RETRIES + 1)) / 2;
  assert.ok(worstWaitMs <= 10000, `the linear backoff waits ${worstWaitMs} ms at most`);
});

const failure = (code) => Object.assign(new Error(`${code}: simulated`), { code });

/** Runs `fn` and returns the warnings Node emitted while it ran (they are delivered on the next tick). */
async function warningsDuring(fn) {
  const seen = [];
  const listener = (w) => seen.push(w);
  process.on('warning', listener);
  try {
    fn();
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    process.off('warning', listener);
  }
  return seen;
}

test('a failure that outlasts the retries is thrown by removeTree', (t) => {
  const locked = failure('EBUSY');
  t.mock.method(fs, 'rmSync', () => { throw locked; });
  assert.throws(() => removeTree('x'), (e) => e === locked);
});

test('removeTreeBestEffort swallows each Windows lock code after the retries and warns, naming the leftover folder', async (t) => {
  assert.deepEqual([...LOCK_CODES].sort(), ['EACCES', 'EBUSY', 'ENOTEMPTY', 'EPERM']);
  for (const code of LOCK_CODES) {
    const mock = t.mock.method(fs, 'rmSync', () => { throw failure(code); });
    const warnings = await warningsDuring(() => assert.doesNotThrow(() => removeTreeBestEffort('left-over-folder')));
    assert.equal(warnings.length, 1, code);
    assert.match(warnings[0].message, /left-over-folder/);
    assert.match(warnings[0].message, new RegExp(code));
    mock.mock.restore();
  }
});

test('removeTreeBestEffort rethrows anything that is not a lock, with no warning', async (t) => {
  // Not locks: a real I/O error, a path that is not a folder, a descriptor shortage, an error without a code, a lock code in lower case.
  for (const bad of [failure('EIO'), failure('ENOTDIR'), failure('EMFILE'), new Error('no code'), failure('ebusy'), failure('ENOENTX')]) {
    const mock = t.mock.method(fs, 'rmSync', () => { throw bad; });
    const warnings = await warningsDuring(() => assert.throws(() => removeTreeBestEffort('x'), (e) => e === bad));
    assert.equal(warnings.length, 0, String(bad.code));
    mock.mock.restore();
  }
});

test('removeTreeBestEffort removes a real folder without a warning', async () => {
  const root = nested();
  const warnings = await warningsDuring(() => removeTreeBestEffort(root));
  assert.equal(fs.existsSync(root), false);
  assert.equal(warnings.length, 0);
  assert.doesNotThrow(() => removeTreeBestEffort(path.join(root, 'never-existed')));
});

test('removeTreeAsync removes a folder, a file and a missing path, with the same bounded retry as removeTree and never the blocking call', async (t) => {
  const root = nested();
  await removeTreeAsync(root);
  assert.equal(fs.existsSync(root), false);
  const file = path.join(h.tempDir('test-remove-'), 'one.txt');
  fs.writeFileSync(file, 'x');
  await removeTreeAsync(file);
  assert.equal(fs.existsSync(file), false);
  await removeTreeAsync(path.join(root, 'never-existed'));

  const sync = t.mock.method(fs, 'rmSync', () => { throw new Error('the synchronous removal blocks the extension host thread'); });
  const calls = [];
  t.mock.method(fs.promises, 'rm', async (target, options) => { calls.push([target, options]); });
  await removeTreeAsync('some-folder');
  assert.deepEqual(calls, [['some-folder', { recursive: true, force: true, maxRetries: MAX_RETRIES, retryDelay: RETRY_DELAY_MS }]]);
  assert.equal(sync.mock.callCount(), 0);
});

test('removeTreeAsync rejects with a lock that outlasts the retries', async (t) => {
  const locked = failure('EBUSY');
  t.mock.method(fs.promises, 'rm', async () => { throw locked; });
  await assert.rejects(removeTreeAsync('x'), (e) => e === locked);
});

test('emptyTreeAsync empties a folder and keeps it; a missing or empty folder is fine; a file is an error', async () => {
  const root = nested();
  await emptyTreeAsync(root);
  assert.equal(fs.existsSync(root), true, 'the folder itself stays');
  assert.deepEqual(fs.readdirSync(root), []);
  await emptyTreeAsync(root);
  await emptyTreeAsync(path.join(root, 'never-existed'));
  const file = path.join(h.tempDir('test-remove-'), 'plain.txt');
  fs.writeFileSync(file, 'x');
  await assert.rejects(emptyTreeAsync(file), (e) => e.code === 'ENOTDIR');
});
