'use strict';
// The chat line height setting (src/core/line-height.js): the default is the token table, a value in range scales every line pitch and vertical gap
// of the transcript together, rows stay click targets, and anything else falls back to the default.
const test = require('node:test');
const assert = require('node:assert/strict');
const lineHeight = require('../../src/core/line-height');
const tokens = require('../../src/core/panel-tokens');

const px = (value) => Number.parseFloat(value);
const table = (name) => px(tokens.SIZES[name]);

test('the default, 1.4, is the token table itself: nothing to override and no style', () => {
  assert.equal(lineHeight.DEFAULT, 1.4);
  assert.deepEqual(lineHeight.lineTokens(1.4), {});
  assert.equal(lineHeight.lineHeightCss(1.4), '');
  assert.equal(Math.round(table('font-size') * 1.4), table('tx-body-line'), 'the body line of the table is 1.4 of the body size');
});

test('a missing, non-number or out-of-range value is the default; the bounds themselves are taken', () => {
  for (const value of [undefined, null, '1.6', NaN, Infinity, 1.19, 1.81, 0, -1.4, 2, true, {}]) assert.equal(lineHeight.normalize(value), 1.4, String(value));
  for (const value of [1.2, 1.25, 1.5, 1.8]) assert.equal(lineHeight.normalize(value), value);
  assert.deepEqual(lineHeight.lineTokens('1.8'), {});
});

for (const multiple of [1.2, 1.5, 1.8]) {
  test(`at ${multiple}: the body line is the body size times it in whole pixels, every gap scales by it over 1.4, rows stay at least a target`, () => {
    const out = lineHeight.lineTokens(multiple);
    const k = multiple / 1.4;
    assert.equal(out['tx-body-line'], `${Math.round(14 * multiple)}px`);
    for (const name of ['tx-quote-line', 'tx-fence-line', 'tx-code-line', 'tx-note-line']) assert.ok(Number.isInteger(px(out[name])), `${name} is whole pixels: ${out[name]}`);
    for (const name of ['tx-para-gap', 'tx-leadin-gap', 'tx-heading-gap', 'tx-after-heading', 'tx-list-gap', 'tx-reply-gap', 'tx-group-gap', 'tx-turn-gap', 'tx-turn-end-gap', 'tx-user-row', 'tx-bubble-pad-y']) {
      assert.ok(Math.abs(px(out[name]) - table(name) * k) <= 0.05, `${name}: ${out[name]} against ${table(name)} x ${k}`);
    }
    for (const name of ['tx-group-height', 'tx-row-pitch', 'tx-agent-pitch']) assert.ok(px(out[name]) >= table('target-min'), `${name} ${out[name]}`);
    assert.equal(out['tx-heading-line'], String(multiple));
    // Fonts never change.
    for (const name of Object.keys(out)) assert.doesNotMatch(name, /size/, name);
    // Every name is a token of the table and one the page clears.
    for (const name of Object.keys(out)) {
      assert.ok(Object.prototype.hasOwnProperty.call(tokens.SIZES, name), name);
      assert.ok(lineHeight.SCALED.includes(name), name);
    }
    assert.match(lineHeight.lineHeightCss(multiple), /^:root \{\n {2}--familiar-tx-body-line: \d+px;/);
  });
}

test('ratios hold: the paragraph gap stays the same share of the body line at the bounds (within rounding)', () => {
  const share = (out) => px(out['tx-para-gap'] || tokens.SIZES['tx-para-gap']) / px(out['tx-body-line'] || tokens.SIZES['tx-body-line']);
  const base = share({});
  for (const multiple of [1.2, 1.8]) assert.ok(Math.abs(share(lineHeight.lineTokens(multiple)) - base) < 0.02, `${multiple}`);
});
