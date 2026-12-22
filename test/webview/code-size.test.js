'use strict';
// The calibration of code text (OD-7): the arithmetic against a fake canvas whose fonts have a known x-height. The measurement of the
// real glyph boxes in a browser is `glyph-box.test.js` (LC-234).
const test = require('node:test');
const assert = require('node:assert/strict');
const { codeSizeFor, xHeightEm, inRange, TARGET, MIN_RATIO, MAX_RATIO, MIN_SIZE, MAX_SIZE } = require('../../src/webview/code-size');

/** A canvas whose font `<size>px <family>` has an ink "x" of `heights[family]` em. */
const canvasWith = (heights) => ({
  getContext: () => {
    const ctx = {
      font: '',
      measureText() {
        const [, size, family] = /^(\d+(?:\.\d+)?)px (.+)$/.exec(ctx.font);
        const em = heights[family];
        return { actualBoundingBoxAscent: em === undefined ? NaN : em * Number(size) * 0.9, actualBoundingBoxDescent: em === undefined ? 0 : em * Number(size) * 0.1 };
      },
    };
    return ctx;
  },
});

test('xHeightEm reads the ink height of x per em, and gives undefined for a font it cannot measure or no context', () => {
  const canvas = canvasWith({ A: 0.5, B: 0.54 });
  assert.ok(Math.abs(xHeightEm('A', canvas) - 0.5) < 1e-9);
  assert.equal(xHeightEm('Nope', canvas), undefined);
  assert.equal(xHeightEm('A', { getContext: () => null }), undefined);
});

test('codeSizeFor: the size at which code x-height is 0.875 of body x-height, for small, ordinary and large monospace fonts', () => {
  const heights = { body: 0.52, small: 0.46, ordinary: 0.54, large: 0.6 };
  const canvas = canvasWith(heights);
  for (const code of ['small', 'ordinary', 'large']) {
    const size = codeSizeFor({ bodyFamily: 'body', bodySize: 13, codeFamily: code, canvas });
    const ratio = (heights[code] * size) / (heights.body * 13);
    assert.ok(inRange(ratio), `${code}: ratio ${ratio}`);
    assert.ok(Math.abs(ratio - TARGET) < 0.01, `${code}: ratio ${ratio}`);
  }
});

test('codeSizeFor: a different body size scales the code size with it', () => {
  const canvas = canvasWith({ body: 0.5, mono: 0.5 });
  assert.equal(codeSizeFor({ bodyFamily: 'body', bodySize: 13, codeFamily: 'mono', canvas }), 11.4);
  assert.equal(codeSizeFor({ bodyFamily: 'body', bodySize: 16, codeFamily: 'mono', canvas }), 14);
});

test('codeSizeFor: an unmeasurable font or an implausible size leaves the token alone (undefined)', () => {
  const canvas = canvasWith({ body: 0.5, mono: 0.5, tiny: 5, huge: 0.05 });
  assert.equal(codeSizeFor({ bodyFamily: 'body', bodySize: 13, codeFamily: 'missing', canvas }), undefined);
  assert.equal(codeSizeFor({ bodyFamily: 'missing', bodySize: 13, codeFamily: 'mono', canvas }), undefined);
  assert.equal(codeSizeFor({ bodyFamily: 'body', bodySize: 13, codeFamily: 'tiny', canvas }), undefined, 'below the minimum size');
  assert.equal(codeSizeFor({ bodyFamily: 'body', bodySize: 13, codeFamily: 'huge', canvas }), undefined, 'above the maximum size');
  assert.ok(MIN_SIZE < MAX_SIZE);
});

test('inRange: the contract range 0.83 to 0.92 with its edges, and the target lies in 0.85 to 0.90', () => {
  assert.equal(inRange(MIN_RATIO), true);
  assert.equal(inRange(MAX_RATIO), true);
  assert.equal(inRange(MIN_RATIO - 0.001), false);
  assert.equal(inRange(MAX_RATIO + 0.001), false);
  assert.ok(TARGET >= 0.85 && TARGET <= 0.9);
});
