'use strict';
// Colour arithmetic for the diagram theme (pure, no DOM): parse the colours the computed style gives (`#rgb`, `#rrggbb`, `rgb()`, `rgba()`),
// the WCAG contrast of two colours, and the more readable of two text colours on a fill. The drawing is an image, so its text colour is chosen
// at render time from the resolved fill: one rule that holds in every theme, including high contrast.

/** `[r, g, b]` (0 to 255) of `value`, or undefined when it is not a colour this file reads (a name, a `var()`, an alpha below 1 counts as its colour). */
function parseColour(value) {
  const text = String(value || '').trim();
  let m = /^#([0-9a-f]{3})$/i.exec(text);
  if (m) return [...m[1]].map((c) => parseInt(c + c, 16));
  m = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(text);
  if (m) return [0, 2, 4].map((at) => parseInt(m[1].slice(at, at + 2), 16));
  m = /^rgba?\(\s*(\d{1,3}(?:\.\d+)?)[\s,]+(\d{1,3}(?:\.\d+)?)[\s,]+(\d{1,3}(?:\.\d+)?)/i.exec(text);
  return m ? [m[1], m[2], m[3]].map((n) => Math.min(255, Math.round(parseFloat(n)))) : undefined;
}

const linear = (v) => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** Relative luminance (WCAG 2.2) of `[r, g, b]`. */
const luminance = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

/** Contrast ratio of two colours (strings), or 0 when either is not readable. */
function contrast(a, b) {
  const pa = parseColour(a);
  const pb = parseColour(b);
  if (!pa || !pb) return 0;
  const [hi, lo] = [luminance(pa), luminance(pb)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The text contrast of WCAG 2.2 (1.4.3). */
const TEXT_CONTRAST = 4.5;

/** Of two colours, the one that reads better on `fill`. */
const better = (fill, light, dark) => (contrast(fill, dark) > contrast(fill, light) ? dark : light);

/**
 * Whichever of `light` and `dark` reads better on `fill`; when neither reaches TEXT_CONTRAST (a mid-tone fill of a contrast theme),
 * white or black, one of which always does. `light` when `fill` or `dark` is not a colour this file reads.
 */
function readableOn(fill, light, dark) {
  if (!parseColour(fill) || !parseColour(dark)) return light;
  const own = better(fill, light, dark);
  return contrast(fill, own) >= TEXT_CONTRAST ? own : better(fill, '#ffffff', '#000000');
}

module.exports = { parseColour, contrast, readableOn, luminance };
