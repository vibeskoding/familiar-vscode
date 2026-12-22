'use strict';
// The picture behind an `@path` line of a sent prompt, when the transcript does not hold its bytes (no `vscode` import). The path comes from a
// transcript, so what may be read is decided here: without a click only Familiar's own attachment folder and the session's folders, on a click
// any local file; never a network share (safe-path.js), and only bytes that are a picture leave. O(path components + file bytes).
const fs = require('fs');
const { openRegular } = require('./util');
const ids = require('./ids');
const { imageExtension } = require('./composer-attachments');
const { realpathNoShare } = require('./safe-path');
const { sessionRoots } = require('./session-roots');

/** The largest file whose base64 fits the page message (panel-protocol `MAX_PICTURE_CHARS`): a ceiling of the channel, not a choice. */
const MAX_FILE_BYTES = Math.floor(2 ** 28 / 4) * 3;
/** Bytes that say what a picture is (`imageExtension`). */
const HEAD_BYTES = 12;
const MIMES = Object.freeze({ png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' });

/** `{ mime, data }` (base64) of the regular file at `real`, or undefined; the type is read first, so a file that is no picture is never read whole. */
async function bytesOf(real) {
  const handle = await openRegular(real);
  try {
    const { size } = await handle.stat();
    if (size > MAX_FILE_BYTES) return undefined;
    const head = Buffer.alloc(HEAD_BYTES);
    await handle.read(head, 0, HEAD_BYTES, 0);
    const extension = imageExtension(head);
    return extension ? { mime: MIMES[extension], data: (await handle.readFile()).toString('base64') } : undefined;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** True when the real path may be read without a click: inside the attachment folder `own` or one of the session's folders. */
async function isSessionFile(real, { own, current, job, home }) {
  const [ownReal, roots] = await Promise.all([own ? fs.promises.realpath(own).catch(() => undefined) : undefined, sessionRoots({ current, job, home })]);
  return [ownReal, ...roots].some((root) => root !== undefined && ids.isInside(real, root));
}

/**
 * The picture of the first of `targets` (`{ abs }` of `resolveWritten`, a refused one has none) that may be read and is a picture, else
 * undefined. `where` is `{ asked, own, current, job, home, trusted }`: `asked` says the user clicked. Never rejects.
 */
async function read(targets, where) {
  for (const { abs } of targets) {
    if (!abs) continue;
    try {
      const real = await realpathNoShare(abs, where.trusted);
      if (!real || !(where.asked || await isSessionFile(real, where))) continue;
      const found = await bytesOf(real);
      if (found) return found;
    } catch {
      // Gone or unreadable: the next place, else no picture.
    }
  }
  return undefined;
}

module.exports = { read, MAX_FILE_BYTES };
