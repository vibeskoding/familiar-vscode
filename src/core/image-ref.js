'use strict';
// What a Markdown image of a reply may name, and the short key that stands for it on the page. Pure (page and host share it). A picture
// is shown only from a file on this machine; a remote or data address stays the alt text. The page sends the key, never the path: the
// host looks the key up in the reply's own text.

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const WINDOWS_DRIVE = /^[A-Za-z]:[\\/]/;

/** `href` when it can name a local file (a path, or a `file:` address), else undefined. O(length). */
function localImageRef(href) {
  if (typeof href !== 'string' || !href || /^(?:\/\/|\\\\|#|\?)/.test(href)) return undefined;
  if (/^file:/i.test(href) || WINDOWS_DRIVE.test(href)) return href;
  return SCHEME.test(href) ? undefined : href;
}

/** FNV-1a of the UTF-16 units of `text`, started at `seed`, as 8 hex digits. O(length). */
function fnv(text, seed) {
  let hash = seed;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return hash.toString(16).padStart(8, '0');
}

/** A 16 digit key of an address (two 32-bit hashes). */
const refKey = (href) => fnv(href, 0x811c9dc5) + fnv(href, 0x050c5d1f);

module.exports = { localImageRef, refKey };
