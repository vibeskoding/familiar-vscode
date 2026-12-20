'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseArgs, commandFor, firstFailure } = require('../../tools/flake/rerun');

const RERUN = path.resolve(__dirname, '..', '..', 'tools', 'flake', 'rerun.js');
const RUNS = 3;
const SECOND_MS = 1000;
const CLEAN_TIMEOUT_MS = 60 * SECOND_MS;
// Inside `node --test` this variable makes a nested `node --test` run nothing and report success; the script under test must start clean.
const { NODE_TEST_CONTEXT, ...CLEAN_ENV } = process.env;
const spawnClean = (args) => spawnSync(process.execPath, args, { encoding: 'utf8', timeout: CLEAN_TIMEOUT_MS, env: CLEAN_ENV });

test('parseArgs: defaults, every option, and each refusal', () => {
  assert.deepEqual(parseArgs(['a.test.js']).options, { runs: 20, cpus: undefined, timeoutMs: 300000, targets: ['a.test.js'] });
  assert.deepEqual(parseArgs(['--runs', '5', '--cpus', '0-1', '--timeout-ms', '9000', 'a', 'b']).options, { runs: 5, cpus: '0-1', timeoutMs: 9000, targets: ['a', 'b'] });
  for (const bad of [['--runs', '0', 'a'], ['--runs', '1.5', 'a'], ['--runs', 'x', 'a'], ['--timeout-ms', '0', 'a'], ['--cpus', '0;ls', 'a'], ['--nope', 'a'], []]) {
    assert.equal(typeof parseArgs(bad).error, 'string', JSON.stringify(bad));
  }
});

test('commandFor: nice on POSIX, taskset only on Linux, neither on Windows', () => {
  const node = process.execPath;
  assert.deepEqual(commandFor('t.js', {}, 'linux'), ['nice', '-n', '10', node, '--test', '--test-reporter=tap', 't.js']);
  assert.deepEqual(commandFor('t.js', { cpus: '0,1' }, 'linux').slice(0, 4), ['taskset', '-c', '0,1', 'nice']);
  assert.equal(commandFor('t.js', { cpus: '0' }, 'darwin')[0], 'nice');
  assert.deepEqual(commandFor('t.js', { cpus: '0' }, 'win32'), [node, '--test', '--test-reporter=tap', 't.js']);
});

test('firstFailure: the first failing test with its error, nothing for a green run', () => {
  const tap = ['TAP version 13', 'ok 1 - fine', 'not ok 2 - broken', '  ---', "  error: 'boom'", '  ...', 'not ok 3 - later', '1..3'].join('\n');
  const found = firstFailure(tap);
  assert.match(found, /^not ok 2 - broken\n {2}---\n {2}error: 'boom'/);
  assert.equal(found.includes('later'), true, 'context lines may run on into the next test');
  assert.equal(firstFailure('ok 1 - fine\n1..1'), undefined);
  assert.equal(firstFailure(''), undefined);
});

test('the script reports a green target and a failing one with its first failure, and exits 0 and 1', () => {
  const green = path.resolve(__dirname, 'fixtures', 'green.js');
  const red = path.resolve(__dirname, 'fixtures', 'red.js');
  const ok = spawnClean([RERUN, '--runs', String(RUNS), green]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, new RegExp(`PASS .*green.js: ${RUNS}/${RUNS} green, 0 failed`));
  const bad = spawnClean([RERUN, '--runs', String(RUNS), red]);
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.match(bad.stdout, new RegExp(`FAIL .*red.js: 0/${RUNS} green, ${RUNS} failed`));
  assert.match(bad.stdout, /first failure, run 1:\n {4}not ok 1 - always fails/);
  assert.equal(spawnClean([RERUN]).status, 2);
});
