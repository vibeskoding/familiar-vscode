'use strict';
// A picture in the viewer tab (no `vscode` import): the data URL of its bytes, which the host read itself (the page's policy allows
// `img-src data:` only, no `blob:`, no remote address), and the positions a page may name.
const { IMAGE_MIMES } = require('./transcript-images');

/** The `data:` address of a picture (`mime` one of IMAGE_MIMES, `base64` the bytes), or undefined for a type the page cannot draw. O(1). */
function pictureUrl(mime, base64) {
  return IMAGE_MIMES.includes(mime) && typeof base64 === 'string' && /^[A-Za-z0-9+/]*={0,2}$/.test(base64) && base64 ? `data:${mime};base64,${base64}` : undefined;
}

/** True when `n` is a whole number from 1 to `count`. */
const isPosition = (n, count) => Number.isInteger(n) && n >= 1 && n <= count;

module.exports = { pictureUrl, isPosition };
