'use strict';
// The separate image viewer (no `vscode` import): what the host may send to its page and the data URL of a picture. The page is the diagram
// panel's (`viewerHtml` of diagram-viewer.js, same policy: `img-src data:` only, no `blob:`, no remote address), with the script
// `dist/webview/image-viewer.js`. A picture is shown in an `<img>` of a `data:` URL the host builds from bytes it read itself.
const { IMAGE_MIMES } = require('./transcript-images');

/** The `data:` address of a picture (`mime` one of IMAGE_MIMES, `base64` the bytes), or undefined for a type the page cannot draw. O(1). */
function pictureUrl(mime, base64) {
  return IMAGE_MIMES.includes(mime) && typeof base64 === 'string' && /^[A-Za-z0-9+/]*={0,2}$/.test(base64) && base64 ? `data:${mime};base64,${base64}` : undefined;
}

/** True when `n` is a whole number from 1 to `count`. */
const isPosition = (n, count) => Number.isInteger(n) && n >= 1 && n <= count;

module.exports = { pictureUrl, isPosition };
