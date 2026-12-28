'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sessionSize, sizeWatch, UNREAD_LOOKS } = require('../../src/core/session-size');

const runner = (answers) => (file, args, options, callback) => {
  const answer = answers(file, args);
  callback(answer === undefined ? new Error('failed') : null, answer || '');
};

test('Linux: the size of the terminal on file descriptor 0 of the process', async () => {
  const calls = [];
  const run = runner((file, args) => { calls.push([file, ...args]); return '30 100\n'; });
  assert.deepEqual(await sessionSize(4321, { platform: 'linux', run, readlink: async () => '/dev/pts/3' }), { cols: 100, rows: 30 });
  assert.deepEqual(calls, [['/bin/stty', '-F', '/dev/pts/3', 'size']]);
});

test('macOS: the device from ps, and stty with -f', async () => {
  const run = runner((file) => (file === '/bin/ps' ? 'ttys004\n' : '24 80'));
  assert.deepEqual(await sessionSize(4321, { platform: 'darwin', run }), { cols: 80, rows: 24 });
});

test('no size on Windows, without a process, a terminal or a sensible answer', async () => {
  const linux = (over) => sessionSize(4321, { platform: 'linux', run: runner(() => '30 100'), readlink: async () => '/dev/pts/3', ...over });
  assert.equal(await sessionSize(4321, { platform: 'win32' }), undefined);
  assert.equal(await sessionSize(undefined, { platform: 'linux' }), undefined);
  assert.equal(await linux({ readlink: async () => 'pipe:[123]' }), undefined);
  assert.equal(await linux({ readlink: async () => { throw new Error('gone'); } }), undefined);
  assert.equal(await linux({ run: runner(() => undefined) }), undefined);
  assert.equal(await linux({ run: runner(() => '0 0') }), undefined);
  assert.equal(await linux({ run: runner(() => '30 100000') }), undefined);
});

test('sizeWatch: another size ends the attach at once; an unknown one only after several looks in a row, and never while it is busy', () => {
  const size = { cols: 100, rows: 30 };
  const fits = sizeWatch(size);
  assert.deepEqual([fits(size), fits({ cols: 100, rows: 31 }), fits({ cols: 99, rows: 30 })], [true, false, false]);
  for (let look = 1; look < UNREAD_LOOKS; look += 1) assert.equal(fits(undefined), true);
  assert.equal(fits(size), true, 'a look that reads starts the count again');
  for (let look = 1; look < UNREAD_LOOKS; look += 1) assert.equal(fits(undefined), true);
  assert.equal(fits(undefined), false);
  let busy = true;
  const held = sizeWatch(size, () => busy);
  for (let look = 0; look < 10 * UNREAD_LOOKS; look += 1) assert.equal(held(undefined), true);
  assert.equal(held({ cols: 1, rows: 1 }), false);
  busy = false;
  assert.deepEqual(Array.from({ length: UNREAD_LOOKS }, () => held(undefined)).at(-1), false);
});
