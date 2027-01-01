'use strict';
// The lists the viewer tab steps through, one shape for all three: `{ owner, entries, indexOf(key), refresh(), load(entry, { asked }),
// forget(key) }`, with `message(entry)` where an entry comes from a message and `back()` where the tab came from a chat.
// `load` resolves the content to draw, `{ ask: name }` for a file outside the session's folders that waits for the reader's button,
// `{ unreadable: name }` for one that cannot be drawn, or undefined for one that is gone.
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
const { sessionRoots, within } = require('../core/session-roots');
const { imageExtension, MIME_EXTENSION } = require('../core/composer-attachments');
const { cleanTitle } = require('../core/panel-protocol');

/** Names sort as a file explorer sorts them: `page-2` before `page-10`. */
const BY_NAME = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** The content of a picture the transcript or a file holds, or undefined for bytes that cannot be drawn. */
function pictureContent(id, found, name = '') {
  const url = found && pictureUrl(found.mime, found.data);
  const title = name ? cleanTitle(name, name) : panelCopy.copy('prv.image');
  return url ? { id, lang: '', name, source: '', url, title } : undefined;
}

class SessionWalk {
  /**
   * `session` is the chat's TranscriptSession and `owner` its session id. `place()` gives `{ cwd, job, home, trusted }`, `targets(written)`
   * where a written path may point, `sentPicture(asked)` the reader of an `@path` picture, `drawable(input)` asks the formats of the chat,
   * `read(file, trusted)` is the viewer's file reader, `own` Familiar's attachment folder, and `message(entry)` and `back()` the chat's own.
   */
  constructor({ session, owner, place, targets, sentPicture, drawable, read, own, message, back }) {
    Object.assign(this, { session, owner, place, targets, sentPicture, drawable, read, own, message, back });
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

  forget(key) {
    this.list.forget(key);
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
    if (this.epoch !== session.epoch || this.upto > session.index.size || this.mark !== this.markOf(this.upto - 1)) this.reset();
    // The last entry read before may have gained records (a tool group, a reply): it is read again.
    let from = Math.max(0, this.upto - 1);
    const env = { drawable: this.drawable, resolve: (written) => (this.targets(written).find((t) => t.abs) || {}).abs };
    while (from < session.index.size) {
      const { facts, next } = await session.previewBatch(from);
      if (this.epoch !== session.epoch) return;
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

  load(entry, { asked = false } = {}) {
    if (entry.kind === 'sent') return this.loadSent(entry, asked);
    if (entry.kind === 'tool') return this.loadTool(entry);
    if (entry.kind === 'block') return Promise.resolve({ id: entry.key, lang: entry.lang, name: '', source: entry.source, title: blockTitle(entry.lang, entry.source, panelCopy.copy) });
    return this.loadFile(entry, asked);
  }

  async loadSent(entry, asked) {
    const found = await this.session.imageOf(entry.item, entry.n, this.sentPicture(asked)).catch(() => undefined);
    const name = entry.mention ? path.basename(entry.mention) : '';
    const content = pictureContent(entry.key, found, name);
    if (content) return content;
    return entry.mention && !asked && await this.locate(entry.mention) ? { ask: name } : undefined;
  }

  /** A picture a tool read from a path is that file, while it is there and the session's; else the copy the chat holds. */
  async loadTool(entry) {
    const there = entry.file && await this.locate(entry.file);
    if (there && await this.isOwn(there.real)) {
      const content = await this.read(there.abs, this.place().trusted);
      if (content) return { ...content, id: entry.key };
    }
    const found = await this.session.resultImageOf(entry.item, entry.row, entry.n).catch(() => undefined);
    return pictureContent(entry.key, found, entry.label);
  }

  async loadFile(entry, asked) {
    const there = await this.locate(entry.file);
    if (!there) return undefined;
    const name = path.basename(entry.file);
    if (!asked && !await this.isOwn(there.real)) return { ask: name };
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

  forget(key) {
    this.entries = this.entries.filter((e) => e.key !== key);
  }

  async load(entry) {
    const content = await this.read(entry.file, [this.folder]);
    if (content) return { ...content, id: entry.key };
    // A link that leads to a network share counts as gone: it is not followed, not even to see whether it is there.
    return (await inspect(entry.file, [this.folder])).state === 'exists' ? { unreadable: entry.label } : undefined;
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

  forget(key) {
    this.entries = this.entries.filter((e) => e.key !== key);
  }

  /** The file is read here (any size) and checked by its first bytes. */
  async load(entry) {
    const file = this.fileOf(entry.id);
    const stat = file ? await fs.promises.stat(file).catch(() => undefined) : undefined;
    if (!stat || !stat.isFile()) return undefined;
    const bytes = await fs.promises.readFile(file);
    const mime = Object.keys(MIME_EXTENSION).find((m) => MIME_EXTENSION[m] === imageExtension(bytes));
    return mime ? pictureContent(entry.key, { mime, data: bytes.toString('base64') }) : undefined;
  }
}

module.exports = { SessionWalk, FolderWalk, AttachmentWalk };
