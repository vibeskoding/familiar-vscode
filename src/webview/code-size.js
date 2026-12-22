'use strict';
// The size of code text, fitted to the body text by x-height (owner, 2026-12-22: "by eye it must be the same, whatever the font"). Code takes the editor's
// own font (OD-21), so a fixed number cannot hold: DejaVu Sans Mono, Liberation Mono and Nimbus Mono have different x-heights at one size. The page measures
// the ink height of the letter x in the body font and in the code font on a canvas, and sets the inline code size at which the two are equal; code blocks, diff
// rows and shell rows keep the contract's ratio to it (they are slightly smaller than inline code). Complexity: O(1) per measurement.

/** Code blocks, diff rows and shell rows against inline code: 12.25 / 13, the contract's pair of sizes. */
const BLOCK_RATIO = 12.25 / 13;
/** The range of the inline code size against the body size: a font with a very small or very large x-height is held to 70 to 100 % of the body, never larger than the text around it. */
const MIN_SHARE = 0.7;
const MAX_SHARE = 1;
const STEP = 0.25;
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

const roundToStep = (value) => Math.round(value / STEP) * STEP;

/**
 * The sizes (CSS px, in steps of 0.25) of inline code and of block code for a body of `bodySize` px in `bodyFamily`, or undefined when a font cannot be
 * measured. Inline code has the x-height of the body, held to 70 to 100 % of the body size; block code is BLOCK_RATIO of it. O(1).
 */
function codeSizesFor({ bodyFamily, bodySize, codeFamily, canvas }) {
  const body = xHeightEm(bodyFamily, canvas);
  const code = xHeightEm(codeFamily, canvas);
  if (!body || !code || !(bodySize > 0)) return undefined;
  const inline = roundToStep(Math.min(MAX_SHARE * bodySize, Math.max(MIN_SHARE * bodySize, (body * bodySize) / code)));
  return { inline, block: roundToStep(inline * BLOCK_RATIO) };
}

module.exports = { codeSizesFor, xHeightEm, BLOCK_RATIO, MIN_SHARE, MAX_SHARE, STEP };
