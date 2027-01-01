'use strict';
// Runs the pinned conformance corpus against our model functions, one suite per area, one subtest per case.
const test = require('node:test');
const assert = require('node:assert/strict');
const model = require('../../src/core/model');
const shellRecord = require('../../src/core/shell-record');
const cacheClock = require('../../src/core/cache-clock');
const digest = require('./conformance-digest');
const { detect } = require('../../src/webview/renderers/detect');
const { transcriptView } = require('./conformance-transcript');
const { PINNED, loadCorpus, observe } = require('./conformance-corpus');

// Every function an area can map to: the model, the shell-record parser (`src/core/shell-record.js`), the cache clock and the working clock (`src/core/cache-clock.js`), the decision digest (`test/core/conformance-digest.js`, a shape adapter over `src/core/digest-*.js`), renderer detection (`src/webview/renderers/detect.js`; the corpus pins the kind) and the transcript view (`test/core/conformance-transcript.js`, a shape adapter over the index and the item builder).
const IMPLEMENTATIONS = { ...model, ...shellRecord, cacheClock: cacheClock.cacheClock, workingClock: cacheClock.workingClock, ...digest, renderDetect: (input) => detect(input).kind, transcriptView };

// Areas whose module is not on this branch yet: reported as `todo`, never as a pass. The guard test of each fails as soon as
// the function exists, so a stale entry can never hide real cases.
const PENDING = {};

// Cases where we differ from the corpus on purpose: our result and the reason. A stale entry fails.
const ONE_STREAM = 'CLI 2.1.357 writes one stream alone for a command it did not run (its working folder was gone, 2027-01-01)';
const HTML_DRAWN = 'HTML is shown as a page on request since 2.5.3 (docs/chat-panel-decisions.md "D-HTML"); the corpus follows with the mobile app';
const DIFFERENCES = {
  ...Object.fromEntries(['source-lang-html', 'source-lang-htm', 'source-name-index-html', 'source-mime-text-html-head-doctype-html', 'svg-inside-html-is-not-svg']
    .map((id) => [`renderDetect/${id}`, { ours: { ok: 'html' }, why: HTML_DRAWN }])),
  'shellRecord/output-stdout-tags-missing': { ours: { ok: { kind: 'output', stdout: '', stderr: 'e' } }, why: ONE_STREAM },
  'shellRecord/output-stderr-tags-missing': { ours: { ok: { kind: 'output', stdout: 'a', stderr: '' } }, why: ONE_STREAM },
};

const suites = loadCorpus();

test('corpus: every area is either run here or marked pending, and none is empty', () => {
  assert.equal(suites.length, PINNED.suites);
  assert.equal(suites.reduce((n, s) => n + s.cases.length, 0), PINNED.cases);
  for (const suite of suites) {
    assert.ok(suite.cases.length > 0, `${suite.function} has no cases`);
    assert.ok(Object.hasOwn(IMPLEMENTATIONS, suite.function) || Object.hasOwn(PENDING, suite.function), `unmapped area: ${suite.function}`);
  }
  for (const name of Object.keys(PENDING)) assert.ok(suites.some((s) => s.function === name), `pending area not in the corpus: ${name}`);
  const ids = new Set(suites.flatMap((s) => s.cases.map((c) => `${s.function}/${c.id}`)));
  for (const name of Object.keys(DIFFERENCES)) assert.ok(ids.has(name), `recorded difference for no case: ${name}`);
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
        const difference = DIFFERENCES[`${suite.function}/${c.id}`];
        if (difference) assert.notDeepEqual(difference.ours, c.expect, 'the corpus agrees with us now: remove the recorded difference');
        assert.deepEqual(observe(IMPLEMENTATIONS[suite.function], c.input), difference ? difference.ours : c.expect, c.description || c.id);
      });
    }
  });
}
