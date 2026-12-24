'use strict';
// test/support/instance-guard.js: a browser or window ends, and its profile goes, however its launcher ends. The launcher is a real
// process that is killed. The `window` cases need no browser; the `browser` cases are skipped without one.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('../core/helpers');
const { guardInstance } = require('../support/instance-guard');
const { marker, instanceOf, parseCimLines, programOf, processes } = require('../support/reaper');
const browser = require('../page/browser');

const RUNNER = path.join(__dirname, 'fixtures', 'guarded-runner.js');
const WAIT_MS = 30000;
const skipBrowser = browser.findBrowser() ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';

test.after(cleanup);

async function until(condition, what) {
  const end = Date.now() + WAIT_MS;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const alive = (pid) => processes().some((entry) => entry.pid === pid);

/** End `pid` if it still runs: it can end between the listing and the kill. */
function endIfRunning(pid) {
  try {
    process.kill(pid, 'SIGKILL');
  } catch (err) {
    if (err.code !== 'ESRCH') throw err;
  }
}
const using = (profile) => instanceOf(processes(), marker(profile));
const gone = (profile) => until(() => using(profile).size === 0 && !fs.existsSync(profile), `the instance of ${profile} to end`);

/** Start the launcher (directly or under `node --test`), kill the process started here with `signal`, and expect nothing left. */
async function killLauncher(t, { kind, signal, underRunner = false }) {
  const report = path.join(tempDir('test-guard-'), 'report');
  const env = { ...process.env, FAMILIAR_KIND: kind, FAMILIAR_REPORT: report };
  // Set by the runner of this file: with it, a nested `node --test` would not run, and a direct launcher would watch this process.
  delete env.NODE_TEST_CONTEXT;
  const launcher = spawn(process.execPath, underRunner ? ['--test', RUNNER] : [RUNNER], { env, stdio: 'ignore' });
  t.after(() => launcher.kill('SIGKILL'));
  await until(() => fs.existsSync(report), 'the instance to start');
  const [profile, holder] = fs.readFileSync(report, 'utf8').split('\n');
  // A killed runner leaves its test file's process behind (that is the case under test): this test ends it.
  t.after(() => endIfRunning(Number(holder)));
  const extra = [];
  if (kind === 'window') {
    await until(() => fs.existsSync(`${report}.child`), 'the child of the window');
    extra.push(Number(fs.readFileSync(`${report}.child`, 'utf8')));
    assert.ok(alive(extra[0]));
  }
  assert.ok(using(profile).size > 0, 'the instance runs before the kill');
  launcher.kill(signal);
  await gone(profile);
  for (const pid of extra) await until(() => !alive(pid), 'the child that does not name the profile to end');
}

for (const [kind, skip] of [['window', false], ['browser', skipBrowser]]) {
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    test(`a ${kind} ends with its profile when its launcher gets ${signal}`, { skip }, (t) => killLauncher(t, { kind, signal }));
    test(`a ${kind} ends with its profile when the test runner gets ${signal}`, { skip }, (t) => killLauncher(t, { kind, signal, underRunner: true }));
  }
}

test('close of a page-test browser ends every one of its processes and removes its profile', { skip: skipBrowser }, async () => {
  const chrome = await browser.launchBrowser(browser.findBrowser());
  assert.ok(using(chrome.profile).size > 0);
  await chrome.close();
  assert.equal(using(chrome.profile).size, 0);
  assert.equal(fs.existsSync(chrome.profile), false);
});

test('release with keep ends the instance and leaves the folder', async (t) => {
  const profile = tempDir('test-window-');
  const guard = guardInstance(profile);
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', '--', `--user-data-dir=${profile}`], { stdio: 'ignore' });
  t.after(() => child.kill('SIGKILL'));
  const ended = new Promise((resolve) => child.once('exit', resolve));
  await guard.release({ keep: true });
  await ended;
  assert.ok(fs.existsSync(profile));
});

test('only a --flag argument naming the folder or a path below it marks a process', () => {
  const mark = marker('/r/.cache/p-1');
  const hits = ['chrome\0--user-data-dir=/r/.cache/p-1\0', 'chrome --user-data-dir=/r/.cache/p-1', 'code --logsPath=/r/.cache/p-1/logs', 'chrome "--user-data-dir=/r/.cache/p-1" x'];
  const misses = ['chrome --user-data-dir=/r/.cache/p-12', 'chrome --user-data-dir=/r/.cache/p-1x/y', 'tail -f /r/.cache/p-1/log', 'chrome --user-data-dir=/other/r/.cache/p-1'];
  assert.deepEqual(hits.filter((command) => !mark.test(command)), []);
  assert.deepEqual(misses.filter((command) => mark.test(command)), []);
});

test('the instance is the marked processes and their descendants, not their parents or neighbours', () => {
  const entry = (pid, ppid, command = 'x') => ({ pid, ppid, command });
  const list = [entry(10, 1), entry(11, 10, 'c --user-data-dir=/r/.cache/p'), entry(12, 11), entry(13, 12), entry(14, 10)];
  assert.deepEqual([...instanceOf(list, marker('/r/.cache/p')).keys()].sort(), [11, 12, 13]);
});

// Windows keeps a dead parent's id and reuses it: the runner's console host was ended with a browser that got that id (CI run 51398317390).
test('a process older than the one that now has its parent id is not part of the instance', () => {
  const entry = (pid, ppid, created, command = 'x') => ({ pid, ppid, created, command });
  const list = [entry(11, 1, 500, 'c --user-data-dir=/r/.cache/p'), entry(12, 11, 600), entry(13, 12, 700), entry(20, 11, 100, 'conhost.exe'), entry(21, 20, 200),
    entry(22, 12, 599), entry(30, 11, 500), entry(31, 11, 0)];
  const strangers = [];
  assert.deepEqual([...instanceOf(list, marker('/r/.cache/p'), (e, parent) => strangers.push([e.pid, parent.pid])).keys()].sort(), [11, 12, 13, 30, 31]);
  assert.deepEqual(strangers, [[20, 11], [22, 12]]);
});

test('the Windows listing is read with its start times, a process without a command line or a start time included', () => {
  const out = '0 0 0 \r\n4 0 639019 \r\n12 4 639020 "C:\\Program Files\\x\\chrome.exe" --user-data-dir=D:\\a\r\n  continued line\r\n';
  assert.deepEqual(parseCimLines(out), [{ pid: 0, ppid: 0, created: 0, command: '' }, { pid: 4, ppid: 0, created: 639019, command: '' },
    { pid: 12, ppid: 4, created: 639020, command: '"C:\\Program Files\\x\\chrome.exe" --user-data-dir=D:\\a' }]);
});

test('the reaper log names a program without its folder or arguments', () => {
  assert.deepEqual(['"C:\\Program Files\\x\\chrome.exe" --a=b', '\\??\\C:\\Windows\\system32\\conhost.exe 0x4', '/usr/bin/node -e secret', ''].map(programOf),
    ['chrome.exe', 'conhost.exe', 'node', '?']);
});
