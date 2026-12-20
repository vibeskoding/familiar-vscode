'use strict';
// One bound for every condition wait in test/vscode: SLOWEST_RUNNER_MS (harness.js). A file that defines its own 15 s constant, or
// still says the default is 5 s, drifts from it the next time the bound changes (review of WP03, W3-3).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SLOWEST_RUNNER_MS } = require('./harness');

const OWN_BOUND = /\b15_?000\b|\b15 ?\* ?(SECOND_MS|1000)\b|\b5 s (default|bound)\b|\bdefault of 5 s\b/;
const SKIPPED = new Set(['harness.js', 'wait-bound.test.js']);

test('the bound is 15 s, longer than the 10 s timeout of a Windows process query', () => {
  assert.equal(SLOWEST_RUNNER_MS, 15000);
});

test('no other file in test/vscode defines its own wait bound or names a 5 s default', () => {
  const offenders = [];
  for (const name of fs.readdirSync(__dirname).filter((f) => f.endsWith('.js') && !SKIPPED.has(f))) {
    fs.readFileSync(path.join(__dirname, name), 'utf8').split('\n').forEach((line, i) => {
      if (OWN_BOUND.test(line)) offenders.push(`${name}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders, [], 'import SLOWEST_RUNNER_MS from ./harness (or rely on the default of waitFor)');
});

test('the guard recognises what it is meant to catch', () => {
  for (const bad of ['const WAIT_MS = 15000;', 'const X = 15_000;', 'const X = 15 * SECOND_MS;', '// not the 5 s default', '// a 5 s bound']) assert.match(bad, OWN_BOUND, bad);
  for (const ok of ['restoreWindowMs: 5000', 'const PANEL_PID = 5000;', "'x'.repeat(5000)", 'const WINDOW_MS = 1500;', '115000', '150000']) assert.doesNotMatch(ok, OWN_BOUND, ok);
});
