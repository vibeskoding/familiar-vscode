'use strict';
// The host side of the pictures of a reply (no `vscode` import): which addresses the reply's text names, where each one really points and
// whether that is inside the session's folder, and the bytes of the file when it is a picture. Symlinks are resolved before the decision,
// one at a time (safe-path.js), so a link never leads to a network share that the user's own folders do not hold.
// Nothing is read but the named file, and only bytes that look like a picture leave this module.
const path = require('path');
const fs = require('fs');
const { fileURLToPath } = require('url');
const { Marked } = require('marked');
const { openRegular } = require('../core/util');
const { localImageRef, refKey } = require('../core/image-ref');
const { resolveWritten, inspect } = require('../core/file-target');
const { realpathNoShare } = require('../core/safe-path');

/** The largest file whose base64 fits the page message (panel-protocol `MAX_PICTURE_CHARS`): a ceiling of the channel, not a choice. */
const MAX_FILE_BYTES = Math.floor(2 ** 28 / 4) * 3;
/** How far into a file the opening `<svg` tag is looked for, past a prolog and comments. */
const SVG_PROLOG_CHARS = 65536;
// Linear on any input: no two parts of the DOCTYPE branch can take the same character, so a file that never closes it costs one pass.
const SVG_PROLOG = /^(?:\s|<\?[^]*?\?>|<!--[^]*?-->|<!DOCTYPE[^>[]*(?:\[[^\]]*\][^>]*)?>)*/i;

/** The image addresses of the Markdown `text` that may name a local file, by key. O(length). */
function imageRefs(text) {
  const found = new Map();
  const marked = new Marked({ gfm: true });
  try {
    marked.walkTokens(marked.lexer(String(text)), (token) => {
      if (token.type === 'image' && localImageRef(token.href)) found.set(refKey(token.href), token.href);
    });
  } catch {
    // A text the parser cannot take (nesting that overflows it) is shown as plain text on the page: it has no pictures.
  }
  return found;
}

/** The media type of `bytes` by their content, or undefined when they are not a picture the page draws. */
function sniff(bytes) {
  const ascii = (from, to) => bytes.toString('latin1', from, to);
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (ascii(0, 3) === '\xff\xd8\xff') return 'image/jpeg';
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  const head = bytes.toString('utf8', 0, SVG_PROLOG_CHARS).replace(/^\uFEFF/, '');
  return /^<svg[\s/>]/i.test(head.slice(SVG_PROLOG.exec(head)[0].length)) ? 'image/svg+xml' : undefined;
}

/** The ways an address can be written as a path: a `file:` address as its path, else as written and percent-decoded. */
function pathsOf(href) {
  if (/^file:/i.test(href)) {
    try {
      return [fileURLToPath(href)];
    } catch {
      return [];
    }
  }
  try {
    return [...new Set([href, decodeURIComponent(href)])];
  } catch {
    return [href];
  }
}

const within = (root, file) => {
  const rel = path.relative(root, file);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

/** The real path of one of the user's own folders (each is trusted for itself), or undefined when there is none: a folder that is gone holds nothing. */
const realFolder = async (folder) => (folder ? realpathNoShare(folder, [folder]).catch(() => undefined) : undefined);

/**
 * The real paths of the folders that count as the session's: the folder it works in now (`current`) and the job's (`job`). A filesystem
 * root, a folder that is or holds the home folder, and a folder above the job's never count: after such a `cd` every picture below it
 * would show without a click.
 */
async function sessionRoots({ current, job, home }) {
  const [now, started, homeReal] = await Promise.all([current, job, home].map(realFolder));
  const tooWide = (folder) => folder === path.parse(folder).root || folder === homeReal
    || (homeReal !== undefined && within(folder, homeReal)) || (started !== undefined && within(folder, started));
  return [...new Set([now, started])].filter((folder) => folder !== undefined && !tooWide(folder));
}

/**
 * The file `href` names, or undefined: `{ real, inside }`, `real` with every symlink followed and `inside` true when it lies in one of
 * the session's folders (`session`, see `sessionRoots`). `places` are the `{ cwd, home, fallback }` to resolve a written path against, the
 * first that finds a file wins.
 */
async function locate(href, places, session) {
  const roots = await sessionRoots(session);
  for (const written of pathsOf(href)) {
    for (const place of places) {
      const { abs } = resolveWritten(written, place);
      if (!abs) continue;
      const found = await inspect(abs, [place.cwd, place.home, place.fallback]);
      if (found.state !== 'exists') continue;
      const real = found.real || abs;
      return { real, inside: roots.some((root) => within(root, real)) };
    }
  }
  return undefined;
}

/** The first `length` bytes of an open file (fewer when it is shorter), leaving its read position at the start. */
async function headOf(handle, length) {
  const buf = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buf, 0, length, 0);
  return buf.subarray(0, bytesRead);
}

/**
 * `{ mime, data }` (base64) of the picture at the real path `real`, or undefined: not a regular file, too large, or not a picture. The
 * type is read from the first bytes, so a file that is not a picture is never read whole.
 */
async function readPicture(real, maxBytes = MAX_FILE_BYTES) {
  let handle;
  try {
    handle = await openRegular(real);
    const { size } = await handle.stat();
    if (size > maxBytes) return undefined;
    const mime = sniff(await headOf(handle, Math.min(size, SVG_PROLOG_CHARS)));
    return mime ? { mime, data: (await handle.readFile()).toString('base64') } : undefined;
  } catch {
    return undefined;
  } finally {
    if (handle) await handle.close().catch(() => undefined);
  }
}

module.exports = { imageRefs, sniff, locate, readPicture, MAX_FILE_BYTES };
