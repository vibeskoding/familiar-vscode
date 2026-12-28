'use strict';
// host.run with `group: true`: a program that starts children has its whole process group ended on timeout and on exit, so no child outlives the call.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const host = require('../../src/core/host');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (fn, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return fn();
};

// The script starts a grandchild that sleeps, writes its pid to a file, and then waits.
const script = (pidFile, exitAfterMs) => `
const cp = require('child_process');
const fs = require('fs');
const child = cp.spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
fs.writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));
${exitAfterMs ? `setTimeout(() => process.exit(0), ${exitAfterMs});` : 'setInterval(() => {}, 1000);'}
`;

test('a timeout ends the program and the children it started (the whole process group)', { skip: process.platform === 'win32' }, async () => {
  const dir = tempDir('test-host-group-');
  const pidFile = path.join(dir, 'pid');
  await assert.rejects(host.run(process.execPath, ['-e', script(pidFile, 0)], { cwd: dir, timeoutMs: 400, group: true }), (err) => err.code === 'ETIMEDOUT');
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  assert.ok(await until(() => !alive(pid)), 'the grandchild is gone');
});

test('without the group option the child of a timed-out program is left behind (the reason for the option)', { skip: process.platform === 'win32' }, async () => {
  const dir = tempDir('test-host-nogroup-');
  const pidFile = path.join(dir, 'pid');
  await assert.rejects(host.run(process.execPath, ['-e', script(pidFile, 0)], { cwd: dir, timeoutMs: 400 }), (err) => err.code === 'ETIMEDOUT');
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  const survived = alive(pid);
  if (survived) process.kill(pid, 'SIGKILL');
  assert.equal(survived, true);
});

test('a program that ends by itself returns its output and its children are ended too', { skip: process.platform === 'win32' }, async () => {
  const dir = tempDir('test-host-group-ok-');
  const pidFile = path.join(dir, 'pid');
  const out = await host.run(process.execPath, ['-e', `${script(pidFile, 300)}console.log('done');`], { cwd: dir, timeoutMs: 5000, group: true });
  assert.match(out, /done/);
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  assert.ok(await until(() => !alive(pid)), 'the grandchild is gone');
});

test('an output over the limit rejects and an error exit keeps its code', { skip: process.platform === 'win32' }, async () => {
  await assert.rejects(host.run(process.execPath, ['-e', "console.log('x'.repeat(5000))"], { timeoutMs: 5000, group: true, maxBuffer: 100 }));
  await assert.rejects(host.run(process.execPath, ['-e', 'process.exit(3)'], { timeoutMs: 5000, group: true }), (err) => err.code === 3);
});

test('a program that ended while a child holds its output open is done, with its output and exit code; the child is ended', { skip: process.platform === 'win32' }, async () => {
  const dir = tempDir('test-host-group-held-');
  // The child inherits stdout and stderr, does not end on SIGTERM, and outlives the program. The output is larger than one pipe buffer.
  const holder = (pidFile, code) => `
const cp = require('child_process');
const kept = cp.spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000)"], { stdio: ['ignore', 'pipe', 'inherit'] });
const holds = cp.spawn('sleep', ['30'], { stdio: 'inherit' });
kept.stdout.once('data', () => {
  require('fs').writeFileSync(${JSON.stringify(pidFile)}, JSON.stringify([kept.pid, holds.pid]));
  process.stdout.write('x'.repeat(300000) + 'end', () => process.exit(${code}));
});
`;
  const call = (pidFile, code) => host.run(process.execPath, ['-e', holder(pidFile, code)], { cwd: dir, timeoutMs: 20000, group: true });
  const started = Date.now();
  const out = await call(path.join(dir, 'ok'), 0);
  assert.equal(out.length, 300003);
  assert.ok(out.endsWith('end'));
  await assert.rejects(call(path.join(dir, 'failed'), 3), (err) => err.code === 3);
  assert.ok(Date.now() - started < 20000, 'neither call waited for its timeout');
  for (const name of ['ok', 'failed']) {
    const pids = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    assert.ok(await until(() => pids.every((pid) => !alive(pid)), 10000), `${name}: the children are gone`);
  }
});
