'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { tallyText } = require('../../src/webview/render');
const { copy } = require('../../src/core/panel-copy');

const t = (key, vars) => copy(key, vars);

test('TRN-A: the tally of an agent row is tokens, tools and time joined by a middle dot (221.7k tokens, 4 tools, 10s)', () => {
  assert.equal(tallyText({ tokens: 221700, tools: 4, ms: 10000 }, t), '221.7k tokens \u00b7 4 tools \u00b7 10s');
});

test('FC-TRN-07: one tool reads "1 tool", a part that is not known is left out, and nothing known gives an empty tally', () => {
  assert.equal(tallyText({ tokens: 900, tools: 1, ms: 65000 }, t), '900 tokens \u00b7 1 tool \u00b7 1m 5s');
  assert.equal(tallyText({ tools: 3, ms: 4000 }, t), '3 tools \u00b7 4s');
  assert.equal(tallyText({ tokens: 5000 }, t), '5.0k tokens');
  assert.equal(tallyText({}, t), '');
  assert.equal(tallyText({ tools: 0 }, t), '0 tools');
});
