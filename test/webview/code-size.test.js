'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { codeSizesFor, xHeightEm, INLINE_X_SHARE } = require('../../src/webview/code-size');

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

test('codeSizesFor: inline code aims at 0.87 of the body x-height, in em; block code at 0.92, in px of the body', () => {
  const sizes = codeSizesFor({ bodyFamily: 'body', bodySize: 14, codeFamily: 'mono', canvas: CANVAS });
  assert.equal(sizes.inline, 0.825); // 0.87 x 0.52 / 0.55 = 0.8225
  assert.equal(sizes.block, 12.25); // 0.92 x 0.52 / 0.55 = 0.870; x 14 = 12.18, step 12.25
  for (const codeFamily of ['mono', 'tiny mono', 'huge mono']) assert.ok(codeSizesFor({ bodyFamily: 'body', bodySize: 14, codeFamily, canvas: CANVAS }).block < 14, 'never as large as the body text');
});

test('codeSizesFor: inline code never passes 0.87em (small x-height) or drops under 0.7em (large one)', () => {
  const at = (codeFamily) => codeSizesFor({ bodyFamily: 'body', bodySize: 14, codeFamily, canvas: CANVAS }).inline;
  assert.equal(at('tiny mono'), INLINE_X_SHARE);
  assert.equal(at('huge mono'), 0.7);
});

test('codeSizesFor: a font that cannot be measured, or no body size, gives undefined so the token values stay', () => {
  assert.equal(codeSizesFor({ bodyFamily: 'body', bodySize: 14, codeFamily: 'unknown', canvas: CANVAS }), undefined);
  assert.equal(codeSizesFor({ bodyFamily: 'unknown', bodySize: 14, codeFamily: 'mono', canvas: CANVAS }), undefined);
  assert.equal(codeSizesFor({ bodyFamily: 'body', bodySize: 0, codeFamily: 'mono', canvas: CANVAS }), undefined);
  assert.equal(codeSizesFor({ bodyFamily: 'body', bodySize: Number.NaN, codeFamily: 'mono', canvas: CANVAS }), undefined);
});
