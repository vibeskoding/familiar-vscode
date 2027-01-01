'use strict';
// Reading the pictures of one user message out of the session's jsonl, on demand (no `vscode` import). The transcript index and the items
// never hold picture bytes: an item carries a count, and the page asks for picture N of item I when it draws it. Two places in the file hold bytes:
// an image block of the user record itself (`source.data`, base64), and an `attachment` record that follows the user record when the
// CLI read an `@path` image file (`attachment.type` "file", `attachment.filename`, `attachment.content.file.base64`). A message the CLI took
// during a turn has neither: its picture is only the file the `@path` line names, which the caller reads under its own rules.
// Complexity: a read is O(bytes of the record, or of the records scanned after it); the scan stops at the next prompt or reply and
// after MAX_SCAN_LINES lines. Space is O(one line).
const { openRegular } = require('./util');
const { splitImageMentions } = require('./message-images');
const { stripHidden } = require('./notice');
const { contentOf } = require('./queued-command');

/** The media types the page can draw (and the host protocol accepts). */
const IMAGE_MIMES = Object.freeze(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
/** Records after the user record that are looked at for its attachment records (the CLI writes them straight after). */
const MAX_SCAN_LINES = 400;
const READ_STEP = 1048576;
const LF = 0x0a;
const FILE_MARK = Buffer.from('"attachment":{"type":"file"');
const ATTACHMENT_MARK = Buffer.from('"type":"attachment"');
const PROMPT_MARKS = [Buffer.from('"type":"user"'), Buffer.from('"type":"assistant"')];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The image blocks of a parsed record's message content, in order. */
const imageBlocks = (doc) => {
  const content = contentOf(doc);
  return Array.isArray(content) ? content.filter((b) => isObject(b) && b.type === 'image') : [];
};

/** The pictures of a tool_result block the page can draw, as their `source` objects, in order. */
const resultImageSources = (block) => (isObject(block) && Array.isArray(block.content) ? block.content : [])
  .filter((b) => isObject(b) && b.type === 'image' && isObject(b.source) && b.source.type === 'base64' && IMAGE_MIMES.includes(b.source.media_type))
  .map((b) => b.source);

/** Picture `n` (1-based) of a tool_result block as `{ mime, data }`, or undefined. */
const resultPicture = (block, n) => {
  const source = resultImageSources(block)[n - 1];
  return source && picture(source.media_type, source.data);
};

/**
 * `doc` (a user record holding tool results) with the bytes of every result picture dropped, in its content and in `toolUseResult`, so
 * a record of many MiB can be drawn as a tool row. The media type stays, so the pictures are still counted. Mutates and returns `doc`.
 */
function stripResultImages(doc) {
  const content = contentOf(doc);
  for (const block of Array.isArray(content) ? content : []) for (const source of resultImageSources(block)) delete source.data;
  const file = isObject(doc) && isObject(doc.toolUseResult) ? doc.toolUseResult.file : undefined;
  if (isObject(file)) delete file.base64;
  return doc;
}

/** `doc` with the base64 of each image block dropped (the page never gets it), so a record of many MiB can be drawn as a prompt. Mutates and returns `doc`. */
function stripImages(doc) {
  for (const block of imageBlocks(doc)) if (isObject(block.source)) block.source = { type: block.source.type, media_type: block.source.media_type };
  return doc;
}

/** `{ mime, data }` for a base64 payload of an allowed type, else undefined. */
const picture = (mime, data) => (IMAGE_MIMES.includes(mime) && typeof data === 'string' && data ? { mime, data } : undefined);

/** Picture `n` (1-based) of the user record `doc`, as `{ mime, data }` from its image blocks, or undefined. */
function inlinePicture(doc, n) {
  const block = imageBlocks(doc)[n - 1];
  return block && isObject(block.source) && block.source.type === 'base64' ? picture(block.source.media_type, block.source.data) : undefined;
}

/** The lines of `handle` from byte `from` to `size`, one Buffer each, as an async generator. */
async function* linesFrom(handle, from, size) {
  let pos = from;
  let rest = Buffer.alloc(0);
  while (pos < size) {
    const buf = Buffer.alloc(Math.min(READ_STEP, size - pos));
    const { bytesRead } = await handle.read(buf, 0, buf.length, pos);
    if (!bytesRead) return;
    pos += bytesRead;
    let chunk = Buffer.concat([rest, buf.subarray(0, bytesRead)]);
    let at = chunk.indexOf(LF);
    while (at >= 0) {
      yield chunk.subarray(0, at);
      chunk = chunk.subarray(at + 1);
      at = chunk.indexOf(LF);
    }
    rest = chunk;
  }
}

/**
 * The picture that the `@path` line number `k` (0-based, among the image lines) of a prompt named, from the `attachment` records after byte `after`:
 * the record whose filename is `name`, else the k-th image attachment seen. Resolves `{ mime, data }` or undefined. O(bytes scanned).
 */
async function attachmentPicture(handle, after, size, name, k) {
  let seen = 0;
  let lines = 0;
  let fallback;
  for await (const line of linesFrom(handle, after, size)) {
    lines += 1;
    if (lines > MAX_SCAN_LINES) break;
    if (!line.includes(ATTACHMENT_MARK)) {
      if (PROMPT_MARKS.some((m) => line.includes(m))) break;
      continue;
    }
    if (!line.includes(FILE_MARK)) continue;
    let doc;
    try {
      doc = JSON.parse(line.toString('utf8'));
    } catch {
      continue;
    }
    const a = doc && doc.attachment;
    const file = isObject(a) && isObject(a.content) && a.content.type === 'image' && isObject(a.content.file) ? a.content.file : undefined;
    const found = file && picture(file.type, file.base64);
    if (!found) continue;
    if (a.filename === name) return found;
    if (seen === k) fallback = found;
    seen += 1;
  }
  return fallback;
}

/** The files the image `@path` lines of a prompt name, from the same text the bubble is made of (hidden blocks cut), so they number the same way. */
function mentionsOf(doc) {
  const content = contentOf(doc);
  const texts = typeof content === 'string' ? [content] : Array.isArray(content) ? content.filter((b) => isObject(b) && b.type === 'text').map((b) => String(b.text)) : [];
  return splitImageMentions(texts.map(stripHidden).filter(Boolean).join('\n\n')).names;
}

/** Characters of the end of a picture's base64 that, with its length, tell two pictures apart without holding either. */
const PRINT_TAIL = 48;
const printOf = (data) => (typeof data === 'string' ? `${data.length}:${data.slice(-PRINT_TAIL)}` : undefined);

/** The pictures of a prompt in their order, as `{ print }` for an image block and `{ print, name }` for an `@path` line. O(bytes of text). */
const promptPictures = (doc) => [
  ...imageBlocks(doc).map((block) => ({ print: printOf(block.source && block.source.data) })),
  ...mentionsOf(doc).map((name) => ({ print: `@${name}`, name })),
];

/**
 * Picture `n` (1-based) of the prompt stored at `off`, `len` in `file`: its image blocks first, then the image `@path` lines of its text.
 * Resolves `{ mime, data }` or undefined (no such picture, or its bytes are nowhere). This module reads only the transcript; `fromPath(name)`
 * decides whether the file an `@path` line names may be read when the transcript does not hold its bytes, and resolves the same shape.
 */
async function pictureOf(file, off, len, n, fromPath = () => undefined) {
  const handle = await openRegular(file);
  try {
    const buf = Buffer.alloc(len);
    const { bytesRead } = await handle.read(buf, 0, len, off);
    const doc = JSON.parse(buf.toString('utf8', 0, bytesRead));
    const inline = imageBlocks(doc).length;
    if (n <= inline) return inlinePicture(doc, n);
    const k = n - inline - 1;
    const name = mentionsOf(doc)[k];
    if (name === undefined) return undefined;
    const st = await handle.stat();
    return await attachmentPicture(handle, off + len + 1, st.size, name, k) || await fromPath(name);
  } finally {
    await handle.close().catch(() => undefined);
  }
}

module.exports = { IMAGE_MIMES, promptPictures, printOf, resultImageSources, resultPicture, stripResultImages, stripImages, pictureOf, inlinePicture, attachmentPicture, imageBlocks };
