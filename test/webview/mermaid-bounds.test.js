'use strict';
// The view box of a sequence diagram holds the loop of a message to oneself.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fitSelfMessages } = require('../../src/webview/renderers/mermaid/bounds');

const loop = (x) => `<path class="messageLine0" d="M ${x},100 C ${x + 60},90 ${x + 60},130 ${x},120"/>`;
const svg = (body, { width = 300, type = 'sequence' } = {}) =>
  `<svg style="max-width: ${width}px;" viewBox="0 -6 ${width} 200" aria-roledescription="${type}">${body}</svg>`;

test('a loop beyond the right edge widens the view box and the asked width', () => {
  const out = fitSelfMessages(svg(loop(299)));
  assert.match(out, /viewBox="0 -6 346 200"/);
  assert.match(out, /max-width: 346px/);
});

test('a drawing whose loops fit, has none, or is of another type is left as it is', () => {
  for (const source of [svg(loop(100)), svg(''), svg(loop(299), { type: 'flowchart-v2' }), '<svg aria-roledescription="sequence"/>']) {
    assert.equal(fitSelfMessages(source), source);
  }
});

test('the widest of several loops counts; the edge itself does not widen', () => {
  assert.match(fitSelfMessages(svg(loop(280) + loop(299) + loop(10))), /viewBox="0 -6 346 200"/);
  const exact = svg(loop(300 - 47));
  assert.equal(fitSelfMessages(exact), exact);
  assert.match(fitSelfMessages(svg(loop(300 - 46))), /viewBox="0 -6 301 200"/);
});
