'use strict';
// The size of code text (owner decision OD-7, deviation DV-P7; contract LC-230 to LC-234): on every code surface the rendered
// x-height is 0.85 to 0.90 of the x-height of body text, and the line pitch at most 0.80 of the body pitch. A font-size NUMBER cannot
// hold that on every font (a monospace font at the same number looks larger), so the page measures the x-height of both fonts and sets
// the size of code text from the ratio: `--familiar-code-size`. The ink height of the letter x is read from a canvas
// (`actualBoundingBoxAscent + Descent`), which is the glyph box of the font as drawn. Complexity: O(1) per measurement.

/** Target and accepted range of code x-height over body x-height (LC-230). */
const TARGET = 0.875;
const MIN_RATIO = 0.83;
const MAX_RATIO = 0.92;
/** A size outside this is a broken measurement (a font that did not load), not a font: the token's own value stays. */
const MIN_SIZE = 8;
const MAX_SIZE = 16;
const PROBE_SIZE = 200;

/** The ink height of "x" in `family` at PROBE_SIZE px, per px of font size (the x-height in em), or undefined when it cannot be read. */
function xHeightEm(family, canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  ctx.font = `${PROBE_SIZE}px ${family}`;
  const m = ctx.measureText('x');
  const height = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  return Number.isFinite(height) && height > 0 ? height / PROBE_SIZE : undefined;
}

/**
 * The font size (CSS px, one decimal) at which `codeFamily` has `TARGET` times the x-height of `bodyFamily` at `bodySize` px, or
 * undefined when a font cannot be measured or the result is implausible. O(1).
 */
function codeSizeFor({ bodyFamily, bodySize, codeFamily, canvas }) {
  const body = xHeightEm(bodyFamily, canvas);
  const code = xHeightEm(codeFamily, canvas);
  if (!body || !code) return undefined;
  const size = Math.round(((TARGET * body * bodySize) / code) * 10) / 10;
  return size >= MIN_SIZE && size <= MAX_SIZE ? size : undefined;
}

/** True when `ratio` is within the accepted range of the contract (the test of LC-234 uses the same numbers). */
const inRange = (ratio) => ratio >= MIN_RATIO && ratio <= MAX_RATIO;

module.exports = { codeSizeFor, xHeightEm, inRange, TARGET, MIN_RATIO, MAX_RATIO, MIN_SIZE, MAX_SIZE };
