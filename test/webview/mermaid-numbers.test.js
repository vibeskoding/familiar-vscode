'use strict';
// The number of a self message moves to the middle of its loop; every other number stays.
const test = require('node:test');
const assert = require('node:assert/strict');
const { placeNumbers } = require('../../src/webview/renderers/mermaid/numbers');

const number = (y) => `<line x1="10" y1="${y}" x2="10" y2="${y}" stroke-width="0" marker-start="url(#d-sequencenumber)"></line><text x="10" y="${y + 4}" class="sequenceNumber">1</text>`;
const loop = '<path d="M 10,200 C 70,190 70,230 10,220" class="messageLine0"/>';

test('only the number at the start of a loop moves', () => {
  const out = placeNumbers(number(100) + loop + number(200));
  assert.ok(out.includes(number(100)));
  assert.ok(out.includes(number(210)));
  assert.equal(placeNumbers(number(100)), number(100));
});
