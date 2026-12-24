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

/** A canvas that snaps an x-height to whole pixels as a Windows screen does: `table` gives the x-height in em, `snap` the rounding of a drawn size. */
function snappingCanvas(table, snap) {
  let font = '10px sans-serif';
  const ctx = {
    get font() { return font; },
    set font(value) { if (value.replace(/^[\d.]+px /, '') in table) font = value; },
    measureText() {
      const size = Number.parseFloat(font);
      const height = table[font.replace(/^[\d.]+px /, '')] * size;
      return { actualBoundingBoxAscent: size === 200 ? height : snap(height), actualBoundingBoxDescent: 0 };
    },
  };
  return { getContext: () => ctx };
}

test('codeSizesFor: a screen that snaps the x-height to whole pixels gets a size whose DRAWN x-height is in the band, never above the body text', () => {
  const table = { 'sans-serif': 0.5, arial: 0.519, consolas: 0.49 };
  for (const snap of [Math.round, Math.floor, Math.ceil]) {
    for (let bodySize = 12; bodySize <= 18; bodySize += 1) {
      const canvas = snappingCanvas(table, snap);
      const sizes = codeSizesFor({ bodyFamily: 'arial', bodySize, codeFamily: 'consolas', canvas });
      const bodyX = snap(0.519 * bodySize);
      for (const [px, high] of [[sizes.block, 0.925], [sizes.inline * bodySize, 0.9]]) {
        assert.ok(px <= bodySize, `${px}px code against ${bodySize}px text`);
        const reachable = Array.from({ length: bodySize * 4 + 1 }, (_, i) => snap(0.49 * (i / 4)) / bodyX).some((r) => r >= 0.85 && r <= high);
        const ratio = snap(0.49 * px + 1e-9) / bodyX;
        if (reachable) assert.ok(ratio >= 0.85 && ratio <= high, `${snap.name} body ${bodySize}: ${ratio.toFixed(3)} at ${px}px`);
      }
    }
  }
});

/**
 * A canvas as macOS draws: the metrics are the outline's fraction of a pixel, the ink is whole rows, a little more than the outline by the font
 * smoothing. `table` gives per font the x-height in em and what the smoothing adds, in px (the values measured on a hosted macOS 26 runner).
 */
function fractionalCanvas(table) {
  let font = '10px sans-serif';
  let drawn = 0;
  const of = () => table[font.replace(/^[\d.]+px /, '')];
  const xOf = () => of().em * Number.parseFloat(font);
  const ctx = {
    get font() { return font; },
    set font(value) { if (value.replace(/^[\d.]+px /, '') in table) font = value; },
    measureText: () => ({ actualBoundingBoxAscent: xOf(), actualBoundingBoxDescent: 0 }),
    clearRect() {},
    fillText() { drawn = Math.floor(xOf() + of().adds); },
    getImageData(x, y, width, height) {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let row = 0; row < drawn; row += 1) data[(row * width + 1) * 4 + 3] = 255;
      return { data };
    },
  };
  return { getContext: () => ctx };
}

test('codeSizesFor: a screen with fractional metrics but whole-row ink (macOS at one device pixel per px) is judged by the rows it draws', () => {
  // Arial and Menlo at 14 px: 0.87em inline is 11.55 px, 6 rows against 8 for the body; the seventh row is reached at 12.05 px.
  const table = { 'sans-serif': { em: 0.5, adds: 0.5 }, arial: { em: 0.5186, adds: 0.8 }, menlo: { em: 0.5469, adds: 0.45 } };
  const sizes = codeSizesFor({ bodyFamily: 'arial', bodySize: 14, codeFamily: 'menlo', canvas: fractionalCanvas(table) });
  assert.ok(Math.abs(sizes.inline * 14 - 12.05) < 0.01, `inline code at ${sizes.inline * 14} px`);
  assert.equal(sizes.block, 12.25, 'block code already draws 7 rows');
});
