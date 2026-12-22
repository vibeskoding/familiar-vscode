'use strict';
// Colours and XML escaping for the SVG text. Every value of a file reaches the drawing only through these.
const COLOUR = /^(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]{1,24}|(?:rgb|rgba|hsl|hsla)\([0-9.,%\s/]{1,40}\))$/;
const ESCAPES = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
// Characters XML 1.0 does not allow at all.
const ILLEGAL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF￾￿]/gu;

const escapeXml = (text) => String(text).replace(ILLEGAL, '').replace(/[&<>"']/g, (c) => ESCAPES[c]);

/** The colour of a style value: `fallback` when it is absent, `default` or not a plain colour; 'none' is kept. */
const colour = (value, fallback) => (value && value !== 'default' && COLOUR.test(value) ? value : fallback);

/** ` name="value"` for each defined entry. */
const attributes = (values) => Object.entries(values).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => ` ${k}="${escapeXml(v)}"`).join('');

const tag = (name, values, body) => (body === undefined ? `<${name}${attributes(values)}/>` : `<${name}${attributes(values)}>${body}</${name}>`);

const round = (n) => Math.round(n * 100) / 100;

/** draw.io's and Excalidraw's own dark pages: the drawing inverted and its hues turned back, so the author's colours stay recognisable. */
const DARK_FILTER = '<filter id="dark" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="-0.86 0 0 0 0.93 0 -0.86 0 0 0.93 0 0 -0.86 0 0.93 0 0 0 1 0"/><feColorMatrix type="hueRotate" values="180"/></filter>';

module.exports = { escapeXml, colour, tag, round, DARK_FILTER };
