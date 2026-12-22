'use strict';
// The size of code text, fitted to the body text by x-height (owner, 2026-12-22: inline code must never look bigger than the text around it, whatever the font).
// Code takes the editor's own font (OD-21), so a fixed number cannot hold: DejaVu Sans Mono, Liberation Mono and Nimbus Mono have different x-heights at one
// size. The page measures the ink height of the letter x in the body font and in the code font on a canvas. Inline code aims at 0.87 of the body's x-height:
// the screen snaps an x-height to whole pixels, so 0.92 came out as tall as the body's (DejaVu Sans Mono at device pixel ratio 1.5: 11 rows against 11), and a
// monospace face that is as tall reads larger, being wider (owner, 2026-12-23). The inline size is in em, so it follows the text it sits in (headings, popovers,
// small notes). Code blocks, diff rows and shell rows aim at 0.92 (owner, 2026-12-22), in px of the body size. O(1) per measurement.

/** The x-height of inline code, and of block code, against the body text's. */
const INLINE_X_SHARE = 0.87;
const BLOCK_X_SHARE = 0.92;
/** The least code size against the text size, for a font with a very large x-height; the most is the share itself. */
const MIN_SHARE = 0.7;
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
 * cannot be measured. Each gives its share of the body's x-height and never exceeds that share of the text size. O(1).
 */
function codeSizesFor({ bodyFamily, bodySize, codeFamily, canvas }) {
  const body = xHeightEm(bodyFamily, canvas);
  const code = xHeightEm(codeFamily, canvas);
  if (!body || !code || !(bodySize > 0)) return undefined;
  const share = (of) => roundToStep(clamp((of * body) / code, MIN_SHARE, of), EM_STEP);
  return { inline: share(INLINE_X_SHARE), block: roundToStep(share(BLOCK_X_SHARE) * bodySize, STEP) };
}

/**
 * Fit the code sizes of this page to its body text, that of `body`, now and whenever the fonts change, until `signal` aborts. The fonts are compared
 * first, so a theme change or an unrelated style write costs two string reads and a measurement happens once per font change. The sizes are written only
 * when they change: the root style attribute is watched.
 */
function watchCodeSize(body, signal) {
  const canvas = document.createElement('canvas');
  let seen = '';
  function fit() {
    const style = getComputedStyle(body);
    const mono = getComputedStyle(document.documentElement).getPropertyValue('--familiar-font-mono').trim();
    const key = `${style.fontFamily}|${style.fontSize}|${mono}`;
    if (key === seen || !mono) return;
    seen = key;
    const sizes = codeSizesFor({ bodyFamily: style.fontFamily, bodySize: Number.parseFloat(style.fontSize), codeFamily: mono, canvas });
    const root = document.documentElement.style;
    for (const [name, size] of [['--familiar-tx-inline-code-size', sizes && `${sizes.inline}em`], ['--familiar-tx-code-size', sizes && `${sizes.block}px`]]) {
      if (!size) root.removeProperty(name);
      else if (root.getPropertyValue(name) !== size) root.setProperty(name, size);
    }
  }
  fit();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
  // A theme change is a class on the body; a change of the editor font settings arrives as new variables on the root element.
  const changes = new MutationObserver(fit);
  changes.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  changes.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  signal.addEventListener('abort', () => changes.disconnect(), { once: true });
}

module.exports = { codeSizesFor, watchCodeSize, xHeightEm, INLINE_X_SHARE, BLOCK_X_SHARE, MIN_SHARE };
