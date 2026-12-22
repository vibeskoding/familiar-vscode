'use strict';
// The launch of the hidden attach terminal: a wide pty on POSIX through `sh`, the plain attach on Windows, and no way for an argument
// (a job id included) to be run as shell code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { attachLaunch, ATTACH_COLS, ATTACH_ROWS } = require('../../src/core/attach-plan');
const { cleanup, tempDir } = require('./helpers');

test.after(cleanup);

const PLAN = { file: '/opt/claude/bin/claude', args: ['attach', 'aa000001'] };

test('POSIX: sh widens the pty to 500x60 and then execs the program; the program and its arguments are positional parameters', () => {
  for (const platform of ['linux', 'darwin']) {
    const launch = attachLaunch(PLAN, { platform });
    assert.equal(launch.file, '/bin/sh');
    assert.deepEqual(launch.args, ['-c', 'PATH=/usr/bin:/bin stty cols 500 rows 60 2>/dev/null; exec "$@"', 'sh', PLAN.file, 'attach', 'aa000001']);
  }
  assert.deepEqual([ATTACH_COLS, ATTACH_ROWS], [500, 60]);
});

test('Windows: the plan is returned unchanged (no sh, no stty)', () => {
  assert.deepEqual(attachLaunch(PLAN, { platform: 'win32' }), PLAN);
});

test('the script text is a constant: nothing of the program or its arguments is in it', () => {
  const hostile = { file: '/bin/echo; touch /tmp/p', args: ['attach', 'x; touch /tmp/p', '$(touch /tmp/p)', '`touch /tmp/p`', "'\""] };
  const [, script] = attachLaunch(hostile, { platform: 'linux' }).args;
  assert.equal(script, attachLaunch(PLAN, { platform: 'linux' }).args[1]);
});

test('a hostile id is passed as one argument and never run: executing the launch touches nothing', { skip: process.platform === 'win32' }, () => {
  const dir = tempDir('test-attach-plan-');
  const marker = path.join(dir, 'p');
  const hostileId = `x; touch ${marker}`;
  const dump = path.join(dir, 'argv.json');
  const script = path.join(dir, 'dump.js');
  fs.writeFileSync(script, `require('fs').writeFileSync(process.argv[2], JSON.stringify(process.argv.slice(3)));`);
  const launch = attachLaunch({ file: process.execPath, args: [script, dump, 'attach', hostileId] }, { platform: 'linux' });
  const run = spawnSync(launch.file, launch.args, { stdio: 'ignore' });
  assert.equal(run.status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(dump, 'utf8')), ['attach', hostileId], 'the id arrived intact as one argument');
  assert.equal(fs.existsSync(marker), false, 'the hostile id did nothing');
});

test('a failing stty (no terminal on stdin) does not stop the attach', { skip: process.platform === 'win32' }, () => {
  const run = spawnSync(...Object.values(attachLaunch({ file: process.execPath, args: ['-e', 'process.exit(7)'] }, { platform: 'linux' })), { stdio: 'ignore' });
  assert.equal(run.status, 7, 'the program ran and its exit code came through exec');
});

test('a planted stty earlier in PATH never runs, and the program still gets the user\'s own PATH (security review: untrusted search path)', { skip: process.platform === 'win32' }, () => {
  const dir = tempDir('test-attach-stty-');
  const planted = path.join(dir, 'bin');
  fs.mkdirSync(planted);
  const marker = path.join(dir, 'planted-ran');
  fs.writeFileSync(path.join(planted, 'stty'), `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 });
  const dump = path.join(dir, 'path.txt');
  const script = path.join(dir, 'dump.js');
  fs.writeFileSync(script, `require('fs').writeFileSync(process.argv[2], process.env.PATH);`);
  const userPath = `${planted}${path.delimiter}${process.env.PATH}`;
  const launch = attachLaunch({ file: process.execPath, args: [script, dump] }, { platform: 'linux' });
  const run = spawnSync(launch.file, launch.args, { stdio: 'ignore', env: { ...process.env, PATH: userPath } });
  assert.equal(run.status, 0);
  assert.equal(fs.existsSync(marker), false, 'the planted stty did not run');
  assert.equal(fs.readFileSync(dump, 'utf8'), userPath, 'the program saw the original PATH, planted entry included');
  const control = spawnSync('/bin/sh', ['-c', 'stty size 2>/dev/null; true'], { stdio: 'ignore', env: { ...process.env, PATH: userPath } });
  assert.equal(control.status, 0);
  assert.equal(fs.existsSync(marker), true, 'control: a plain stty lookup does find the planted one, so the test can fail');
});
