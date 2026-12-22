'use strict';
// Copy of a sent message (no `vscode` import): the words another program gets, and what the composer needs to make the same message again. The
// clipboard holds only what the message shows (no path, no marker in the plain text); the files stay here, in one small record per copied text
// in Familiar's storage, found again from the pasted words, so a paste in any window of Familiar gives the chips back. Files older than the
// attachment sweep go with it. O(text + files).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const attachments = require('./composer-attachments');
const { copy } = require('./panel-copy');
const { TOKEN } = require('./message-images');

const RECORD_MODE = 0o600;

const key = (text) => crypto.createHash('sha256').update(String(text).replace(/\r\n?/g, '\n').trim()).digest('hex');
const recordPath = (dir, text) => path.join(dir, `copy-${key(text)}.json`);

/** The words of the parsed message `{ text, files }`, then a line for each file the words do not already name and for each missing one. */
function plainOf({ text, files }) {
  const placed = new Set([...text.matchAll(TOKEN)].map((m) => Number(m[1])));
  const lines = files.map((file, k) => {
    if (file.kind !== 'image') return copy(file.gone ? 'copy.file.gone' : 'copy.file', { name: file.name });
    const n = file.token || k + 1;
    if (file.gone) return copy('copy.image.gone', { n });
    return placed.has(file.token) ? '' : `[Image #${n}]`;
  }).filter(Boolean);
  return [text, lines.join('\n')].filter(Boolean).join('\n\n');
}

/** True when the message is one picture and no words: the picture itself is what is copied. */
const isOnePicture = ({ text, files }) => files.length === 1 && files[0].kind === 'image' && !files[0].gone && text.replace(TOKEN, '').trim() === '';

/** Keep the message behind the copied `plain` text. A failure only means a later paste is plain text. */
async function remember(dir, plain, { text, files }) {
  if (!dir) return;
  try {
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    await fs.promises.writeFile(recordPath(dir, plain), JSON.stringify({ text, files }), { mode: RECORD_MODE });
  } catch {
    // Not kept.
  }
}

/** The message `{ text, files }` behind the pasted `plain` text, or undefined. */
async function recall(dir, plain) {
  if (!dir) return undefined;
  try {
    const found = JSON.parse(await fs.promises.readFile(recordPath(dir, plain), 'utf8'));
    return typeof found.text === 'string' && Array.isArray(found.files) ? found : undefined;
  } catch {
    return undefined;
  }
}

/** Picture `n` of the prompt at entry `i`, which only the record holds, written as a new file in `dir`: `{ path }`, or `{ gone: true }`. */
async function saveBlock(session, i, n, dir, mode) {
  const picture = await session.imageOf(i, n).catch(() => undefined);
  const bytes = picture && Buffer.from(picture.data, 'base64');
  const extension = bytes && attachments.imageExtension(bytes);
  if (!extension) return { gone: true };
  const file = path.join(dir, `paste-${crypto.randomBytes(8).toString('hex')}.${extension}`);
  try {
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    await fs.promises.writeFile(file, bytes, { mode, flag: 'wx' });
    return { path: file };
  } catch {
    return { gone: true };
  }
}

module.exports = { plainOf, isOnePicture, remember, recall, saveBlock };
