'use strict';
// How the reader runs the attach. The last test starts the real launch with a program that records every byte its terminal gets: nothing,
// not even an end-of-file, may reach it while it runs or when the reader stops.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Terminal } = require('@xterm/headless');
const { streamLaunch, SCRIPT_BIN } = require('../../src/core/stream-launch');
const { AttachScreen } = require('../../src/core/attach-screen');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const plan = { file: '/opt/cli bin', args: ['attach', 'abc123'] };
const size = { cols: 100, rows: 30 };

test('the terminal gets the session size, and the program and its arguments travel in the environment only', () => {
  const launch = streamLaunch(plan, size, { platform: 'linux', env: { HOME: '/h' }, exists: () => true });
  assert.equal(launch.file, '/bin/sh');
  assert.ok(!launch.args.join(' ').includes('abc123'));
  assert.ok(!launch.env.FAMILIAR_ATTACH_INNER.includes('abc123'));
  assert.match(launch.env.FAMILIAR_ATTACH_INNER, /stty cols 100 rows 30 && exec "\$FAMILIAR_ATTACH_ARG0" "\$FAMILIAR_ATTACH_ARG1" "\$FAMILIAR_ATTACH_ARG2"$/);
  assert.deepEqual([launch.env.FAMILIAR_ATTACH_ARG0, launch.env.FAMILIAR_ATTACH_ARG2, launch.env.HOME], ['/opt/cli bin', 'abc123', '/h']);
  assert.deepEqual([launch.cols, launch.rows], [100, 30]);
});

test('no launch on Windows, without script, or without a size', () => {
  assert.equal(streamLaunch(plan, size, { platform: 'win32', exists: () => true }), undefined);
  assert.equal(streamLaunch(plan, size, { platform: 'linux', exists: () => false }), undefined);
  assert.equal(streamLaunch(plan, undefined, { platform: 'linux', exists: () => true }), undefined);
  assert.equal(streamLaunch(plan, { cols: '1;rm', rows: 3 }, { platform: 'linux', exists: () => true }), undefined);
});

const alive = (pid) => { try { process.kill(-pid, 0); return true; } catch { return false; } };
const until = async (check, ms = 8000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

test('the real launch: the program sees the size and receives no input, and stopping ends every process', { skip: process.platform !== 'linux' || !fs.existsSync(SCRIPT_BIN) }, async () => {
  const dir = tempDir();
  const program = path.join(dir, 'fake-cli');
  const got = path.join(dir, 'input');
  const sized = path.join(dir, 'size');
  fs.writeFileSync(program, `#!/bin/sh\nstty size > '${sized}'\nstty raw -echo\nexec cat > '${got}'\n`, { mode: 0o700 });
  const reader = new AttachScreen({ Terminal, launch: streamLaunch({ file: program, args: [] }, size), onReply: () => {} });
  reader.start();
  const { pid } = reader.child;
  try {
    await until(() => fs.existsSync(got) && fs.existsSync(sized));
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(fs.readFileSync(sized, 'utf8').trim(), '30 100');
    reader.stop();
    await until(() => !alive(pid));
    assert.equal(fs.statSync(got).size, 0, 'no byte reached the terminal of the program');
  } finally {
    reader.stop();
    if (alive(pid)) process.kill(-pid, 'SIGKILL');
  }
});
