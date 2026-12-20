'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('../core/helpers');
const { removeTree, removeTreeBestEffort, MAX_RETRIES, RETRY_DELAY_MS } = require('../support/remove-tree');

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

test('removeTree asks Node for a bounded retry of the errors Windows gives, and nothing unbounded', (t) => {
  const calls = [];
  t.mock.method(fs, 'rmSync', (target, options) => { calls.push([target, options]); });
  removeTree('some-folder');
  assert.deepEqual(calls, [['some-folder', { recursive: true, force: true, maxRetries: MAX_RETRIES, retryDelay: RETRY_DELAY_MS }]]);
  const worstWaitMs = (RETRY_DELAY_MS * MAX_RETRIES * (MAX_RETRIES + 1)) / 2;
  assert.ok(worstWaitMs <= 10000, `the linear backoff waits ${worstWaitMs} ms at most`);
});

test('a failure that outlasts the retries is thrown by removeTree and swallowed by removeTreeBestEffort', (t) => {
  const locked = Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
  t.mock.method(fs, 'rmSync', () => { throw locked; });
  assert.throws(() => removeTree('x'), (e) => e === locked);
  assert.doesNotThrow(() => removeTreeBestEffort('x'));
});
