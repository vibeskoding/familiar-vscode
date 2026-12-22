'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { codeSizesFor, xHeightEm, BLOCK_RATIO } = require('../../src/webview/code-size');

/** A canvas whose fonts have the x-heights (in em) given by `table`, keyed by the family text; an unknown family keeps the previous font, as a real canvas does. */
function canvasOf(table) {
  let font = '10px sans-serif';
  const ctx = {
    get font() { return font; },
    set font(value) { const family = value.replace(/^\d+px /, ''); if (family in table) font = value; },
    measureText() {
      const size = Number.parseFloat(font);
      const family = font.replace(/^\d+px /, '');
      return { actualBoundingBoxAscent: (table[family] ?? 0.5) * size, actualBoundingBoxDescent: 0 };
    },
  };
  return { getContext: () => ctx };
}

const CANVAS = canvasOf({ 'sans-serif': 0.5, body: 0.52, mono: 0.55, 'tiny mono': 0.4, 'huge mono': 0.8 });

test('xHeightEm: the ink height of x per em of the font; a list the canvas cannot parse is undefined, not the previous font', () => {
  assert.ok(Math.abs(xHeightEm('body', CANVAS) - 0.52) < 1e-9);
  assert.equal(xHeightEm('not a font', CANVAS), undefined);
  assert.equal(xHeightEm('mono', { getContext: () => null }), undefined);
});

test('codeSizesFor: inline code has the body x-height, in steps of 0.25; block code keeps the contract ratio to it', () => {
  const sizes = codeSizesFor({ bodyFamily: 'body', bodySize: 14, codeFamily: 'mono', canvas: CANVAS });
  assert.equal(sizes.inline, 13.25); // 14 x 0.52 / 0.55 = 13.236
  assert.equal(sizes.block, 12.5); // 13.25 x 12.25 / 13 = 12.49
  assert.ok(Math.abs(BLOCK_RATIO - 12.25 / 13) < 1e-12);
});

test('codeSizesFor: a code font with a small x-height is held to the body size, a large one to 70 % of it; the same fonts give the same sizes', () => {
  assert.equal(codeSizesFor({ bodyFamily: 'body', bodySize: 14, codeFamily: 'tiny mono', canvas: CANVAS }).inline, 14);
  assert.equal(codeSizesFor({ bodyFamily: 'body', bodySize: 14, codeFamily: 'huge mono', canvas: CANVAS }).inline, 9.75);
  assert.deepEqual(codeSizesFor({ bodyFamily: 'body', bodySize: 14, codeFamily: 'mono', canvas: CANVAS }), codeSizesFor({ bodyFamily: 'body', bodySize: 14, codeFamily: 'mono', canvas: CANVAS }));
});

test('codeSizesFor: a font that cannot be measured, or no body size, gives undefined so the token values stay', () => {
  assert.equal(codeSizesFor({ bodyFamily: 'body', bodySize: 14, codeFamily: 'unknown', canvas: CANVAS }), undefined);
  assert.equal(codeSizesFor({ bodyFamily: 'unknown', bodySize: 14, codeFamily: 'mono', canvas: CANVAS }), undefined);
  assert.equal(codeSizesFor({ bodyFamily: 'body', bodySize: 0, codeFamily: 'mono', canvas: CANVAS }), undefined);
  assert.equal(codeSizesFor({ bodyFamily: 'body', bodySize: Number.NaN, codeFamily: 'mono', canvas: CANVAS }), undefined);
});
