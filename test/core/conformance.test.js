'use strict';
// Runs the pinned conformance corpus against our model functions, one suite per area, one subtest per case.
const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('../../src/core/model');
const { loadCorpus, observe } = require('./conformance-corpus');

// Areas whose module is not on this branch yet: reported as `todo`, never as a pass.
const PENDING = { cacheClock: 'cacheClock module is owned by branch panel-e4' };

const suites = loadCorpus();

test('corpus: every area is either run here or marked pending', () => {
  for (const suite of suites) {
    assert.ok(typeof model[suite.function] === 'function' || Object.hasOwn(PENDING, suite.function), `unmapped area: ${suite.function}`);
  }
  for (const name of Object.keys(PENDING)) assert.ok(suites.some((s) => s.function === name), `pending area not in the corpus: ${name}`);
});

for (const suite of suites) {
  if (Object.hasOwn(PENDING, suite.function)) {
    test(`conformance: ${suite.function}`, { todo: PENDING[suite.function] }, () => {
      assert.equal(typeof model[suite.function], 'function', `${suite.function} is not implemented yet`);
    });
    continue;
  }
  test(`conformance: ${suite.function}`, async (t) => {
    for (const c of suite.cases) {
      await t.test(c.id, () => {
        assert.deepEqual(observe(model[suite.function], c.input), c.expect, c.description || c.id);
      });
    }
  });
}
