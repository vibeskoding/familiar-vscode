'use strict';
// The size of code text, fitted to the body text by x-height (owner, 2026-12-22: inline code must never look bigger than the text around it, whatever the font).
// Code takes the editor's own font (OD-21), so a fixed number cannot hold: DejaVu Sans Mono, Liberation Mono and Nimbus Mono have different x-heights at one
// size. The page measures the ink height of the letter x in the body font and in the code font on a canvas. Inline code aims at 0.87 of the body's x-height:
// the screen snaps an x-height to whole pixels, so 0.92 came out as tall as the body's (DejaVu Sans Mono at device pixel ratio 1.5: 11 rows against 11), and a
// monospace face that is as tall reads larger, being wider (owner, 2026-12-23). The inline size is in em, so it follows the text it sits in (headings, popovers,
// small notes). Code blocks, diff rows and shell rows aim at 0.92 (owner, 2026-12-22), in px of the body size. A screen that snaps an x-height to whole pixels
// (Windows: Consolas came out 6 rows against 8) can draw that size far from its share, so the size is then moved, never past the body's, until the drawn
// x-height is in the band again. O(1) per measurement (a bounded number of steps).

/** The x-height of inline code, and of block code, against the body text's. */
const INLINE_X_SHARE = 0.87;
const BLOCK_X_SHARE = 0.92;
/** The least code size against the text size, for a font with a very large x-height; the most is the share itself. */
const MIN_SHARE = 0.7;
/** The drawn x-height of code against the body's (FC-CODE-01): inline code, and block code. */
const INLINE_BAND = [0.85, 0.9];
const BLOCK_BAND = [0.85, 0.925];
const STEP = 0.25;
const EM_STEP = 0.005;
const PROBE_SIZE = 200;
/** The alpha from which a pixel counts as ink: half coverage. */
const HALF_INK = 128;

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

/** The rows of pixels that carry at least half the ink of "x" when `family` is drawn `devicePx` high, or undefined when pixels cannot be read. O(devicePx^2). */
function inkRows(ctx, family, devicePx) {
  if (typeof ctx.getImageData !== 'function') return undefined;
  const box = Math.ceil(devicePx * 2);
  ctx.clearRect(0, 0, box, box);
  ctx.font = `${devicePx}px ${family}`;
  ctx.fillStyle = '#000';
  ctx.fillText('x', 1, Math.ceil(devicePx * 1.25));
  const { data } = ctx.getImageData(0, 0, box, box);
  let rows = 0;
  for (let y = 0; y < box; y += 1) {
    for (let x = 0; x < box; x += 1) {
      if (data[(y * box + x) * 4 + 3] >= HALF_INK) {
        rows += 1;
        break;
      }
    }
  }
  return rows || undefined;
}

/**
 * The ink height of "x" in `family` as it is drawn at `size` CSS px on a screen of `ratio` device pixels per CSS px, or undefined when the font cannot be
 * read. A screen that snaps its text metrics to whole pixels (Linux, Windows) reports the drawn height itself. macOS reports the outline's fraction of a
 * pixel while it still draws whole rows, so there the rows are counted. O(size^2).
 */
function xHeightPx(family, size, canvas, ratio) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  ctx.font = '10px sans-serif';
  ctx.font = `${size}px ${family}`;
  const set = /([\d.]+)px/.exec(String(ctx.font));
  if (!set || Math.abs(Number(set[1]) - size) > 0.01) return undefined;
  const m = ctx.measureText('x');
  const height = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  if (!Number.isFinite(height) || !(height > 0)) return undefined;
  if (Number.isInteger(height)) return height;
  const rows = inkRows(ctx, family, roundToStep(size * ratio, 0.1));
  return rows ? rows / ratio : height;
}

/**
 * `size` (CSS px), or the nearest size in STEP steps whose drawn x-height is in `band` of the body's `bodyX`: only when the screen draws `size` outside
 * the band AND further out than the font's own proportions (`perEm` code, `bodyEm` body) say, so it is the pixel snapping that is undone, never a font's
 * design. Never above `bodySize`, never under MIN_SHARE of it; `size` when no step lands in the band. O(bodySize / STEP).
 */
function drawnSize({ size, band: [low, high], bodyX, bodySize, bodyEm, perEm, family, canvas, ratio: pixels }) {
  const ratioAt = (px) => {
    const x = xHeightPx(family, px, canvas, pixels);
    return x && x / bodyX;
  };
  const ratio = ratioAt(size);
  if (!ratio) return size;
  const nominal = (size * perEm) / (bodySize * bodyEm);
  const short = ratio < Math.min(low, nominal - 1e-6);
  const tall = ratio > Math.max(high, nominal + 1e-6);
  if (!short && !tall) return size;
  const step = short ? STEP : -STEP;
  for (let px = size + step; px <= bodySize && px >= MIN_SHARE * bodySize; px += step) {
    const at = ratioAt(px);
    if (at >= low && at <= high) return px;
  }
  return size;
}

const roundToStep = (value, step) => Number((Math.round(value / step) * step).toFixed(3));
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * The size of inline code in em of its surrounding text, and of block code in CSS px for a body of `bodySize` px in `bodyFamily`, or undefined when a font
 * cannot be measured. Each gives its share of the body's x-height and never exceeds that share of the text size. O(1).
 */
function codeSizesFor({ bodyFamily, bodySize, codeFamily, canvas, ratio = 1 }) {
  const body = xHeightEm(bodyFamily, canvas);
  const code = xHeightEm(codeFamily, canvas);
  if (!body || !code || !(bodySize > 0)) return undefined;
  const share = (of) => roundToStep(clamp((of * body) / code, MIN_SHARE, of), EM_STEP);
  const bodyX = xHeightPx(bodyFamily, bodySize, canvas, ratio);
  const drawn = (size, band) => (bodyX ? drawnSize({ size, band, bodyX, bodySize, bodyEm: body, perEm: code, family: codeFamily, canvas, ratio }) : size);
  const inline = share(INLINE_X_SHARE);
  const inlinePx = inline * bodySize;
  const inlineDrawn = drawn(inlinePx, INLINE_BAND);
  return {
    inline: inlineDrawn === inlinePx ? inline : Number((inlineDrawn / bodySize).toFixed(4)),
    block: drawn(roundToStep(share(BLOCK_X_SHARE) * bodySize, STEP), BLOCK_BAND),
  };
}

/**
 * Fit the code sizes of this page to its body text, that of `body`, now and whenever the fonts change, until `signal` aborts. The fonts are compared
 * first, so a theme change or an unrelated style write costs two string reads and a measurement happens once per font change. The sizes are written only
 * when they change: the root style attribute is watched.
 */
function watchCodeSize(body, signal) {
  const canvas = document.createElement('canvas');
  // Asked once, here: the first request for the context decides how its pixels are kept.
  canvas.getContext('2d', { willReadFrequently: true });
  let seen = '';
  function fit() {
    const style = getComputedStyle(body);
    const mono = getComputedStyle(document.documentElement).getPropertyValue('--familiar-font-mono').trim();
    const ratio = window.devicePixelRatio || 1;
    const key = `${style.fontFamily}|${style.fontSize}|${mono}|${ratio}`;
    if (key === seen || !mono) return;
    seen = key;
    const sizes = codeSizesFor({ bodyFamily: style.fontFamily, bodySize: Number.parseFloat(style.fontSize), codeFamily: mono, canvas, ratio });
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
  // A window moved to a screen of another pixel ratio is resized: the rows drawn there differ.
  window.addEventListener('resize', fit, { signal });
  signal.addEventListener('abort', () => changes.disconnect(), { once: true });
}

module.exports = { codeSizesFor, watchCodeSize, xHeightEm, INLINE_X_SHARE, BLOCK_X_SHARE, MIN_SHARE };
