'use strict';
// The files and images attached to a message (no `vscode` import; FC-CMP-01, P2-071). The host owns every path: the page gets an id and a
// name and names the id when it sends, so a page can never make the host read or mention a path it did not pick. An attached file goes
// into the message as an `@path` mention on its own line, the CLI's own way to name a file.
const crypto = require('crypto');
const path = require('path');
const ids = require('./ids');
const { MAX_ATTACHMENTS, MAX_IMAGE_BYTES } = require('./composer-protocol');

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ID_BYTES = 6;
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);
const MAX_NAME_CHARS = 200;

/** `image` for a picture file by its extension, else `file`. */
const kindOf = (name) => (IMAGE_EXTENSIONS.has(path.extname(String(name)).toLowerCase()) ? 'image' : 'file');

/** The file extension (without the dot) of an image by its first bytes, or undefined: PNG, JPEG, GIF and WEBP only. O(1). */
function imageExtension(bytes) {
  const b = Buffer.from(bytes.subarray ? bytes.subarray(0, 12) : bytes);
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length >= 6 && (b.subarray(0, 6).toString('latin1') === 'GIF87a' || b.subarray(0, 6).toString('latin1') === 'GIF89a')) return 'gif';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return undefined;
}

/** A name for a chip: the file's base name on one line, at most 200 characters. */
const nameOf = (file) => path.basename(String(file)).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, MAX_NAME_CHARS) || 'file';

/** The attachments of one panel, bounded by MAX_ATTACHMENTS: `id -> { kind, name, path, own }` (`own`: the host wrote the file and removes it). */
class AttachmentSet {
  constructor() {
    this.items = new Map();
  }

  get size() {
    return this.items.size;
  }

  /** Add an absolute file `file`; returns `{ id, kind, name }`, or `{ error: 'many' | 'bad' }`. */
  add(file, { kind = kindOf(file), name = nameOf(file), own = false } = {}) {
    if (this.items.size >= MAX_ATTACHMENTS) return { error: 'many' };
    if (!ids.isAbsolutePath(file) || /[\u0000-\u001f\u007f-\u009f]/.test(file)) return { error: 'bad' };
    // A space or an @ in the path would start another mention in the message; the CLI's quoting is not documented, so such a path is refused.
    if (/[@\s]/.test(file)) return { error: 'name' };
    const id = crypto.randomBytes(ID_BYTES).toString('hex');
    this.items.set(id, { kind, name, path: file, own });
    return { id, kind, name };
  }

  /** Remove `id`; resolves the removed entry (so a caller can delete a file the host wrote), or undefined. */
  remove(id) {
    const item = this.items.get(id);
    this.items.delete(id);
    return item;
  }

  /** The paths behind `idList`, in that order; an id that is not here is skipped, a repeated id counts once. O(ids). */
  paths(idList) {
    return [...new Set(idList)].map((id) => this.items.get(id)).filter(Boolean).map((item) => item.path);
  }

  /** The chips the page may show: `[{ id, kind, name }]`. */
  list() {
    return [...this.items].map(([id, { kind, name }]) => ({ id, kind, name }));
  }

  /** Forget `idList` (after they were sent); the entries whose file the host wrote are returned so the caller can delete them. */
  take(idList) {
    return [...new Set(idList)].map((id) => this.remove(id)).filter(Boolean);
  }

  /** Forget everything; resolves the removed entries. */
  clear() {
    const all = [...this.items.values()];
    this.items.clear();
    return all;
  }
}

/** The message text with the attached files named below it, one `@path` per line. A path with a control character cannot get here (`add` refuses it). */
function withMentions(text, files) {
  return files.length ? `${text}${text.endsWith('\n') || !text ? '' : '\n'}${files.map((f) => `@${f}`).join('\n')}` : text;
}

module.exports = { MAX_FILE_BYTES, MAX_IMAGE_BYTES, kindOf, imageExtension, nameOf, AttachmentSet, withMentions };
