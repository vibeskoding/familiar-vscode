'use strict';
// The size of code text, fitted to the body text by x-height (owner, 2026-12-22: inline code must never look bigger than the text around it, whatever the font).
// Code takes the editor's own font (OD-21), so a fixed number cannot hold: DejaVu Sans Mono, Liberation Mono and Nimbus Mono have different x-heights at one
// size. The page measures the ink height of the letter x in the body font and in the code font on a canvas. Inline code gets an x-height of 0.92 of the body's:
// an equal x-height still reads larger, because a monospace face is wider and has taller ascenders. The inline size is in em, so it follows the text it sits
// in (headings, popovers, small notes). Code blocks, diff rows and shell rows are px: the contract's ratio to the size of equal x-height. O(1) per measurement.

/** Code blocks, diff rows and shell rows against inline code: 12.25 / 13, the contract's pair of sizes. */
const BLOCK_RATIO = 12.25 / 13;
/** The x-height of inline code against the body text's. */
const INLINE_X_SHARE = 0.92;
/** The range of a code size against the text size, for a font with a very large or very small x-height: inline code stops at INLINE_X_SHARE, block code at 1. */
const MIN_SHARE = 0.7;
const MAX_SHARE = 1;
const STEP = 0.25;
const EM_STEP = 0.005;
const PROBE_SIZE = 200;

/** The ink height of "x" in `family` at PROBE_SIZE px, per px of font size (the x-height in em), or undefined when the font cannot be read. */
function xHeightEm(family, canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  // A font list the canvas cannot parse leaves the previous font in place, which would measure the wrong face: reset it first, then check that the new one took.
  ctx.font = '10px sans-serif';
  ctx.font = `${PROBE_SIZE}px ${family}`;
  if (!String(ctx.font).includes(`${PROBE_SIZE}px`)) return undefined;
  const m = ctx.measureText('x');
  const height = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  return Number.isFinite(height) && height > 0 ? height / PROBE_SIZE : undefined;
}

const roundToStep = (value, step) => Number((Math.round(value / step) * step).toFixed(3));
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * The size of inline code in em of its surrounding text, and of block code in CSS px for a body of `bodySize` px in `bodyFamily`, or undefined when a font
 * cannot be measured. Inline code has INLINE_X_SHARE of the body's x-height; block code is BLOCK_RATIO of the size of equal x-height. O(1).
 */
function codeSizesFor({ bodyFamily, bodySize, codeFamily, canvas }) {
  const body = xHeightEm(bodyFamily, canvas);
  const code = xHeightEm(codeFamily, canvas);
  if (!body || !code || !(bodySize > 0)) return undefined;
  const equal = body / code;
  const inline = roundToStep(clamp(INLINE_X_SHARE * equal, MIN_SHARE, INLINE_X_SHARE), EM_STEP);
  const block = roundToStep(roundToStep(clamp(equal, MIN_SHARE, MAX_SHARE) * bodySize, STEP) * BLOCK_RATIO, STEP);
  return { inline, block };
}

module.exports = { codeSizesFor, xHeightEm, BLOCK_RATIO, INLINE_X_SHARE, MIN_SHARE, MAX_SHARE };
