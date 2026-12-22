'use strict';
// The shared detection fixtures (also the mobile app's): every case, and every kind has a case.
const test = require('node:test');
const assert = require('node:assert/strict');
const { detect } = require('../../../src/webview/renderers/detect');
const fixtures = require('../../fixtures/render/renderDetect.json');

test('renderDetect.json: every case detects as written', () => {
  for (const { input, kind } of fixtures.cases) assert.equal(detect(input).kind, kind, JSON.stringify(input));
});

test('renderDetect.json: the listed kinds are exactly the kinds the cases expect', () => {
  assert.deepEqual([...new Set(fixtures.cases.map((c) => c.kind))].sort(), fixtures.kinds);
});

test('detect takes no input, non-strings and a very long head', () => {
  assert.equal(detect().kind, 'source');
  assert.equal(detect({ lang: 5, mime: {}, name: null, head: [] }).kind, 'source');
  assert.equal(detect({ head: 'a'.repeat(5_000_000) }).kind, 'source');
});
