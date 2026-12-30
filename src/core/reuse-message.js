'use strict';
// A sent message taken up again (Up-arrow recall, or a pasted Copy of it): its words as shown (no `@path` lines, no wrapper of a long paste), and the files it carried as
// chips, so sending it gives the same record (no `vscode` import). The page gets names only. O(text + files x path components).
const path = require('path');
const ids = require('./ids');
const fs = require('fs');
const { TOKEN, splitImageMentions, isOwnFile, viewText } = require('./message-images');
const { resolveWritten } = require('./file-target');
const { realpathNoShare } = require('./safe-path');
const { mentionToken } = require('./composer-logic');
const { nameOf } = require('./composer-attachments');

/** Tokens numbered from 1 in order of first appearance, when one is above the number of pictures (a terminal's own numbering). */
function renumbered(text, pictures) {
  const seen = [...new Set([...text.matchAll(TOKEN)].map((m) => Number(m[1])))];
  if (seen.every((n) => n <= pictures)) return text;
  const order = new Map(seen.map((n, k) => [n, k + 1]));
  return text.replace(TOKEN, (whole, n) => `[Image #${order.get(Number(n))}]`);
}

/**
 * `{ text, files }` of the message `raw`: the pictures first (`blocks` image blocks of the record, then the named image files), each with the
 * token it has in the text, then other files Familiar wrote. `ownOnly` (a paste): only Familiar's own files become chips, any other mention
 * line stays in the text, where the user can see it.
 */
function parse(raw, { blocks = 0, ownOnly = false } = {}) {
  const split = splitImageMentions(raw);
  const foreign = (n) => ownOnly && !isOwnFile(n);
  const kept = [...split.names, ...split.files].filter(foreign);
  const pictures = [
    ...Array.from({ length: blocks }, (_, k) => ({ kind: 'image', block: k + 1 })),
    ...split.names.filter((n) => !foreign(n)).map((name) => ({ kind: 'image', path: name })),
  ];
  const text = renumbered(viewText(split.text), pictures.length);
  const present = new Set([...text.matchAll(TOKEN)].map((m) => Number(m[1])));
  const files = [
    ...pictures.map((f, k) => (present.has(k + 1) ? { ...f, token: k + 1 } : f)),
    ...split.files.filter((n) => !foreign(n)).map((name) => ({ kind: 'file', path: name })),
  ].map((f, k) => ({ ...f, name: f.path ? nameOf(f.path) : `image ${k + 1}` }));
  return { text: [text, ...kept.map(mentionToken)].filter(Boolean).join('\n'), files };
}

/** True when the real path `real` lies in the real folder `folder`; never when there is no folder. `p` is a test seam. */
const contains = (folder, real, p = path) => folder !== undefined && ids.isInside(real, folder, p);

/**
 * The file a named path stands for now, or `{ ...file, gone: true }`. `where` is `{ place, trusted, confined, own }`: `confined` (a paste) takes
 * only a file that really lies in the folder `own`, and none when there is no such folder. A picture from an image block is in the record itself.
 */
async function locate(file, { place, trusted, confined = false, own }) {
  if (!file.path) return file;
  try {
    const { abs } = resolveWritten(file.path, place);
    const real = abs && await realpathNoShare(abs, trusted);
    if (!real || !(await fs.promises.stat(real)).isFile()) return { ...file, gone: true };
    if (confined && !contains(own && await realpathNoShare(own, [own]), real)) return { ...file, gone: true };
    return { ...file, path: real };
  } catch {
    return { ...file, gone: true };
  }
}

const locateAll = (files, where) => Promise.all(files.map((file) => locate(file, where)));

/** What the page is told of a file: never its path. */
const chipOf = ({ kind, name, token, gone }) => ({ kind, name, ...(token ? { token } : {}), ...(gone ? { gone: true } : {}) });

/** The parsed prompt at entry `i` of `session`, or undefined when it is not a prompt with files. */
async function ofEntry(session, i) {
  const pictures = await session.imageCountOf(i);
  const raw = await session.textOf(i);
  if (raw === undefined) return undefined;
  const parsed = parse(raw, { blocks: Math.max(0, pictures - splitImageMentions(raw).names.length) });
  return parsed.files.length ? parsed : undefined;
}

module.exports = { parse, contains, locate, locateAll, chipOf, ofEntry };
