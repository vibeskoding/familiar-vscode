'use strict';
// Runs the pinned conformance corpus against our model functions, one suite per area, one subtest per case.
const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('../../src/core/model');
const shellRecord = require('../../src/core/shell-record');
const cacheClock = require('../../src/core/cache-clock');
const digest = require('./conformance-digest');
const { PINNED, loadCorpus, observe } = require('./conformance-corpus');

// Every function an area can map to: the model, the shell-record parser (`src/core/shell-record.js`), the cache clock and the working clock (`src/core/cache-clock.js`) and the decision digest (`test/core/conformance-digest.js`, a shape adapter over `src/core/digest-*.js`).
const IMPLEMENTATIONS = { ...model, ...shellRecord, cacheClock: cacheClock.cacheClock, workingClock: cacheClock.workingClock, ...digest };

// Areas whose module is not on this branch yet: reported as `todo`, never as a pass. The guard test of each fails as soon as
// the function exists, so a stale entry can never hide real cases.
const PENDING = {};

const suites = loadCorpus();

test('corpus: every area is either run here or marked pending, and none is empty', () => {
  assert.equal(suites.length, PINNED.suites);
  assert.equal(suites.reduce((n, s) => n + s.cases.length, 0), PINNED.cases);
  for (const suite of suites) {
    assert.ok(suite.cases.length > 0, `${suite.function} has no cases`);
    assert.ok(Object.hasOwn(IMPLEMENTATIONS, suite.function) || Object.hasOwn(PENDING, suite.function), `unmapped area: ${suite.function}`);
  }
  for (const name of Object.keys(PENDING)) assert.ok(suites.some((s) => s.function === name), `pending area not in the corpus: ${name}`);
});

for (const suite of suites) {
  if (Object.hasOwn(PENDING, suite.function)) {
    test(`conformance: ${suite.function}`, { todo: PENDING[suite.function] }, () => {
      assert.fail(`${suite.function} is pending`);
    });
    test(`conformance: ${suite.function} is still pending`, () => {
      assert.equal(Object.hasOwn(IMPLEMENTATIONS, suite.function), false, `${suite.function} is implemented: remove it from PENDING so its ${suite.cases.length} cases run`);
    });
    continue;
  }
  test(`conformance: ${suite.function}`, async (t) => {
    for (const c of suite.cases) {
      await t.test(c.id, () => {
        assert.deepEqual(observe(IMPLEMENTATIONS[suite.function], c.input), c.expect, c.description || c.id);
      });
    }
  });
}
