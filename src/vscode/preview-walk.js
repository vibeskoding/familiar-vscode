'use strict';
// The lists the viewer tab steps through, one shape for all three: `{ owner, entries, indexOf(key), refresh(), load(entry, { asked }),
// forget(keys) }`, with `message(entry)` where an entry comes from a message and `back()` where the tab came from a chat.
// `load` resolves the content to draw, `{ ask: name, why? }` for a file that waits for the reader's button (`asked`: it was pressed),
// `{ unreadable: name }` for one that cannot be drawn, or undefined for one that is gone. A `load` that reads ahead gives `most`, the
// largest file or record in bytes it may read: anything above is left for the step itself, and resolves undefined.
// - SessionWalk: everything of a chat that can be shown, built on first use from the transcript index and extended by what was appended.
// - FolderWalk: the files of a folder, by name.
// - AttachmentWalk: the pictures of the message being written.
const fs = require('fs');
const path = require('path');
const panelCopy = require('../core/panel-copy');
const { EntryList, entriesOf, isViewable } = require('../core/preview-entries');
const { pictureUrl } = require('../core/image-viewer');
const { blockTitle, isSourceOnly } = require('../core/preview-viewer');
const { inspect } = require('../core/file-target');
const { realpathNoShare } = require('../core/safe-path');
const { isSignInFile } = require('../core/copy-privacy');
const { sessionRoots, within } = require('../core/session-roots');
const { imageExtension, MIME_EXTENSION } = require('../core/composer-attachments');
const { cleanTitle } = require('../core/panel-protocol');

/** The largest file or record read before the reader steps to it; a step itself has no limit. */
const AHEAD_BYTES = 16 * 1024 * 1024;
/** Names sort as a file explorer sorts them: `page-2` before `page-10`. */
const BY_NAME = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** True when the checked file `file` is at most `most` bytes long. */
const fits = async (file, most) => most === Infinity || fs.promises.stat(file).then((stat) => stat.size <= most, () => false);

/** The content of a picture the transcript or a file holds, or undefined for bytes that cannot be drawn. */
function pictureContent(id, found, name = '') {
  const url = found && pictureUrl(found.mime, found.data);
  const title = name ? cleanTitle(name, name) : panelCopy.copy('prv.image');
  return url ? { id, lang: '', name, source: '', url, title } : undefined;
}

/** `entries` without those of `keys`, as a new list. O(entries + keys). */
function without(entries, keys) {
  const gone = new Set(keys);
  return entries.filter((entry) => !gone.has(entry.key));
}

class SessionWalk {
  /**
   * `session` is the chat's TranscriptSession and `owner` its session id. `place()` gives `{ cwd, job, home, trusted }`, `targets(written)`
   * where a written path may point, `sentPicture(asked)` the reader of an `@path` picture, `drawable(input)` asks the formats of the chat,
   * `read(file, trusted)` is the viewer's file reader, `own` Familiar's attachment folder, `message(entry)` and `back()` the chat's own, and
   * `whole()` reads the older entries of a chat of which only the end is indexed yet.
   */
  constructor({ session, owner, place, targets, sentPicture, drawable, read, own, message, back, whole = () => undefined }) {
    Object.assign(this, { session, owner, place, targets, sentPicture, drawable, read, own, message, back, whole });
    this.pending = Promise.resolve();
    this.reset();
  }

  reset() {
    this.list = new EntryList();
    this.upto = 0;
    this.mark = undefined;
    this.epoch = this.session.epoch;
  }

  get entries() {
    return this.list.entries;
  }

  indexOf(key) {
    return this.list.indexOf(key);
  }

  forget(keys) {
    this.list.forget(keys);
  }

  /** Read what the chat gained since the last call. One at a time; O(bytes of the new records and of the last entry read before). */
  refresh() {
    this.pending = this.pending.catch(() => undefined).then(() => this.extend());
    return this.pending;
  }

  /** The first record of entry `i`: it changes when the chat was rewound to before that entry. */
  markOf(i) {
    const ix = this.session.index;
    return i < 0 || i >= ix.size ? undefined : ix.uuid[ix.recordsOf(i)[0]];
  }

  async extend() {
    const { session } = this;
    // The whole chat is listed: a large one that shows its end first is indexed to the start before.
    await this.whole();
    if (this.epoch !== session.epoch || this.upto > session.index.size || this.mark !== this.markOf(this.upto - 1)) this.reset();
    // The last entry read before may have gained records (a tool group, a reply): it is read again.
    let from = Math.max(0, this.upto - 1);
    const env = { drawable: this.drawable, resolve: (written) => (this.targets(written).find((t) => t.abs) || {}).abs };
    while (from < session.index.size) {
      const { facts, next } = await session.previewBatch(from);
      // The index was replaced meanwhile (the session moved, a rewind): the list is read anew.
      if (this.epoch !== session.epoch) return this.extend();
      for (const fact of facts) for (const entry of entriesOf(fact, env)) this.list.add(entry);
      from = next;
    }
    this.upto = from;
    this.mark = this.markOf(from - 1);
  }

  /** True when the real path may be read without a click: Familiar's attachment folder or one of the session's folders. */
  async isOwn(real) {
    const [roots, own] = await Promise.all([sessionRoots(this.sessionFolders()), this.own ? fs.promises.realpath(this.own).catch(() => undefined) : undefined]);
    return [...roots, own].some((root) => root !== undefined && within(root, real));
  }

  sessionFolders() {
    const { cwd, job, home } = this.place();
    return { current: cwd, job, home };
  }

  /** The first place a written path names a file at, as `{ abs, real }`, or undefined when there is none. */
  async locate(written) {
    const { trusted } = this.place();
    for (const { abs } of this.targets(written)) {
      if (!abs) continue;
      const found = await inspect(abs, trusted);
      if (found.state === 'exists') return { abs, real: found.real || abs };
    }
    return undefined;
  }

  load(entry, { asked = false, most = Infinity } = {}) {
    if (entry.kind === 'sent') return this.loadSent(entry, asked, most);
    if (entry.kind === 'tool') return this.loadTool(entry, most);
    if (entry.kind === 'block') return Promise.resolve({ id: entry.key, lang: entry.lang, name: '', source: entry.source, title: blockTitle(entry.lang, entry.source, panelCopy.copy) });
    return this.loadFile(entry, asked, most);
  }

  async loadSent(entry, asked, most) {
    if (entry.bytes > most) return undefined;
    const named = entry.mention && most !== Infinity ? await this.locate(entry.mention) : undefined;
    if (named && !await fits(named.real, most)) return undefined;
    const found = await this.session.imageOf(entry.item, entry.n, this.sentPicture(asked)).catch(() => undefined);
    const name = entry.mention ? path.basename(entry.mention) : '';
    const content = pictureContent(entry.key, found, name);
    if (content) return content;
    return entry.mention && !asked && await this.locate(entry.mention) ? { ask: name } : undefined;
  }

  /** A picture a tool read from a path is that file, while it is there and the session's; else the copy the chat holds. */
  async loadTool(entry, most) {
    const there = entry.file && await this.locate(entry.file);
    if (there && await this.isOwn(there.real)) {
      if (!await fits(there.real, most)) return undefined;
      const content = await this.read(there.abs, this.place().trusted);
      if (content) return { ...content, id: entry.key };
    }
    if (entry.bytes > most) return undefined;
    const found = await this.session.resultImageOf(entry.item, entry.row, entry.n).catch(() => undefined);
    return pictureContent(entry.key, found, entry.label);
  }

  async loadFile(entry, asked, most) {
    const there = await this.locate(entry.file);
    if (!there) return undefined;
    const name = path.basename(entry.file);
    if (!asked && !await this.isOwn(there.real)) return { ask: name };
    if (!await fits(there.real, most)) return undefined;
    const content = await this.read(there.abs, this.place().trusted);
    return content ? { ...content, id: entry.key } : { unreadable: name };
  }
}

class FolderWalk {
  /** The files of `folder` the viewer shows; `drawable` and `read` as in SessionWalk. */
  constructor({ folder, drawable, read }) {
    Object.assign(this, { folder, drawable, read });
    this.entries = [];
    this.folderChanges = true;
  }

  /** O(files log files). */
  async refresh() {
    const found = await fs.promises.readdir(this.folder, { withFileTypes: true }).catch(() => []);
    const names = found.filter((e) => !e.isDirectory() && !e.name.startsWith('.') && !isSourceOnly(e.name) && isViewable(e.name, this.drawable)).map((e) => e.name);
    this.entries = names.sort(BY_NAME.compare).map((name) => ({ kind: 'file', key: `f:${path.join(this.folder, name)}`, file: path.join(this.folder, name), label: name }));
  }

  indexOf(key) {
    return this.entries.findIndex((e) => e.key === key);
  }

  forget(keys) {
    this.entries = without(this.entries, keys);
  }

  /** What stands in for a file that waits for the reader: one named as a sign-in file, or one a link leads to outside the folder. */
  async heldBack(entry, real) {
    if (isSignInFile(entry.file) || isSignInFile(real)) return { ask: entry.label, why: 'secret' };
    const root = await realpathNoShare(this.folder, [this.folder]).catch(() => undefined);
    return root !== undefined && within(root, real) ? undefined : { ask: entry.label, why: 'linked' };
  }

  async load(entry, { asked = false, most = Infinity } = {}) {
    // A link that leads to a network share counts as gone: it is not followed, not even to see whether it is there.
    const there = await inspect(entry.file, [this.folder]);
    if (there.state !== 'exists') return undefined;
    const real = there.real || entry.file;
    const held = asked ? undefined : await this.heldBack(entry, real);
    if (held) return held;
    if (!await fits(real, most)) return undefined;
    const content = await this.read(entry.file, [this.folder]);
    return content ? { ...content, id: entry.key } : { unreadable: entry.label };
  }
}

class AttachmentWalk {
  /** `ids` are the attached pictures in their order and `fileOf(id)` the file of one, undefined once it was removed. */
  constructor({ ids, fileOf, owner, back }) {
    this.entries = ids.map((id, k) => ({ kind: 'attached', key: `a:${id}`, id, n: k + 1 }));
    Object.assign(this, { fileOf, owner, back });
  }

  refresh() {
    return Promise.resolve();
  }

  indexOf(key) {
    return this.entries.findIndex((e) => e.key === key);
  }

  forget(keys) {
    this.entries = without(this.entries, keys);
  }

  /** The file is read here and checked by its first bytes. */
  async load(entry, { most = Infinity } = {}) {
    const file = this.fileOf(entry.id);
    const stat = file ? await fs.promises.stat(file).catch(() => undefined) : undefined;
    if (!stat || !stat.isFile() || stat.size > most) return undefined;
    const bytes = await fs.promises.readFile(file);
    const mime = Object.keys(MIME_EXTENSION).find((m) => MIME_EXTENSION[m] === imageExtension(bytes));
    return mime ? pictureContent(entry.key, { mime, data: bytes.toString('base64') }) : undefined;
  }
}

module.exports = { AHEAD_BYTES, SessionWalk, FolderWalk, AttachmentWalk };
