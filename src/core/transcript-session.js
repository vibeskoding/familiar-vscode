'use strict';
// One session's transcript as the chat panel's list needs it (no `vscode` import): the index of `transcript-index.js`, windows of
// items for the virtualised list, height estimates, the text of one entry for Copy, and the file lookup by session id (a session's
// file moves when `/cd` relocates it). Nothing here watches the file; `transcript-tail.js` calls `refresh` when it changes.
const fs = require('fs');
const path = require('path');
const ids = require('./ids');
const { openRegular } = require('./util');
const { TranscriptIndex, K, E, RENDER_CAP } = require('./transcript-index');
const { foldTodos } = require('./todo-list');
const items = require('./transcript-items');
const images = require('./transcript-images');
const { visibleInput } = require('./visible-text');
const chatText = require('./chat-text');
const { readRecord } = require('./chat-read');
const { summarise, HEAD_BYTES: ENDS_BYTES } = require('./record-tail');

/** Items of one window at most (render spike: a window of 200 held the shared extension host 10 to 25 ms, so a few dozen). */
const MAX_WINDOW = 60;
/** Bytes of records one window may read; a window stops early when the next entry would pass it (at least one entry is always read). */
const WINDOW_BYTES = 8 * 1024 * 1024;
/** Entries and bytes of records one `textBatch` call reads at most. */
const TEXT_ENTRIES = 400;
const TEXT_BYTES = 8 * 1024 * 1024;
/** Records closer than this share one read. */
const SPAN_GAP = 64 * 1024;
/** Items sent with the first window when the page has no saved position: the last screen; and around a saved anchor. */
const INIT_TAIL = 40;
const INIT_BEFORE = 8;
const INIT_AFTER = 32;
const TRANSCRIPT_EXT = '.jsonl';
const MAX_PROJECT_DIRS = 2000;
/** A page of a large record (over RENDER_CAP) drawn in the list: one read and one message, so a record of any size never blocks the host or the page (FC-CGP-06). */
const LARGE_PAGE_BYTES = 64 * 1024;
/** The most of a prompt record that is parsed whole in a window to draw it as a prompt (a pasted picture makes one); a larger one is a large item, drawn in pages. */
const MAX_PARSED_PROMPT_BYTES = 32 * 1024 * 1024;
/** The longest prompt record `imageOf` reads whole: the host-to-page message ceiling for a picture (a quarter of a Gi of base64 characters). */
const MAX_IMAGE_RECORD_BYTES = 2 ** 28;
/** Bytes per read when the file is scanned for the line a record starts on. */
const LOCATE_CHUNK_BYTES = 1024 * 1024;
const NEWLINE = 0x0a;
/** A raw record that may hold a picture in a tool result. */
const RESULT_PICTURE_HINT = /"type"\s*:\s*"image"/;
/** A file smaller than this is read whole before anything is shown: it takes a few milliseconds. */
const PREVIEW_MIN_BYTES = 2 * 1024 * 1024;
/** The first tail of a large file that is indexed for the latest page; it grows fourfold until the page is full. */
const TAIL_BYTES = 1024 * 1024;
const LINE_SCAN_BYTES = 64 * 1024;

/** The offset of the first line that starts at or after `from` in `file`, or `size` when no line starts there. O(bytes up to that line). */
async function lineStartFrom(handle, from, size) {
  const buf = Buffer.alloc(LINE_SCAN_BYTES);
  for (let at = from - 1; at < size;) {
    const { bytesRead } = await handle.read(buf, 0, buf.length, at);
    if (!bytesRead) break;
    const found = buf.subarray(0, bytesRead).indexOf(NEWLINE);
    if (found >= 0) return at + found + 1;
    at += bytesRead;
  }
  return size;
}
/** A raw reply record that can hold a digest: the block's tag, or the words of the numbered list heading (spec 6.1, 6.5). */
const DIGEST_HINT = /familiar-digest|decided for you/i;
/** Records read after a page of a group, to find the results of its last calls. */
const RESULT_LOOKAHEAD = 60;

/** How many of the first `length` bytes of `buf` end on a character boundary (a partial UTF-8 sequence at the end is left for the next page). */
function wholeChars(buf, length) {
  let end = length;
  let back = 0;
  while (end > 0 && back < 4 && (buf[end - 1] & 0xc0) === 0x80) {
    end -= 1;
    back += 1;
  }
  if (end > 0 && buf[end - 1] >= 0xc0) {
    const need = buf[end - 1] >= 0xf0 ? 4 : buf[end - 1] >= 0xe0 ? 3 : 2;
    return back + 1 >= need ? length : end - 1;
  }
  return length;
}

/** Estimated height (CSS px) of an entry before it is measured; the page corrects it (spike: mean error 0.5, total +12 %). */
function estimateHeight(kind, bytes, records) {
  // The transcript's body pitch, row pitch and gaps (panel-tokens.js tx-body-line, tx-row-pitch, tx-turn-gap, tx-group-gap).
  const LINE = 20;
  const ROW = 24;
  const lines = (n, perLine) => Math.max(1, Math.ceil(n / perLine));
  if (kind === E.USER) return Math.min(120, 34 + LINE * Math.min(lines(bytes, 90) - 1, 3));
  if (kind === E.ASSISTANT) return Math.min(2400, 26 + LINE * lines(Math.min(bytes, 60000), 100));
  if (kind === E.TOOLS) return 22 + ROW * Math.min(Math.ceil(records / 2), 12);
  if (kind === E.COMPACT) return 40;
  if (kind === E.NOTICE) return 30;
  return 28;
}

/**
 * The transcript file of session `sessionId` under `<configDir>/projects/<project>/<id>.jsonl`: `hint` (a path the caller already
 * knows) first, else a search of the project folders. Resolves undefined when there is none. At most MAX_PROJECT_DIRS folders are
 * listed. O(project folders) per search.
 */
async function resolveTranscript(sessionId, { configDir, hint } = {}) {
  if (!ids.isSessionId(sessionId)) return undefined;
  const name = `${sessionId}${TRANSCRIPT_EXT}`;
  const isFile = async (file) => {
    const st = await fs.promises.lstat(file).catch(() => undefined);
    return Boolean(st && st.isFile());
  };
  if (ids.isAbsolutePath(hint) && path.basename(hint) === name && await isFile(hint)) return hint;
  if (!ids.isAbsolutePath(configDir)) return undefined;
  const base = path.join(configDir, 'projects');
  const realBase = await fs.promises.realpath(base).catch(() => undefined);
  if (!realBase) return undefined;
  const dirs = (await fs.promises.readdir(base).catch(() => [])).slice(0, MAX_PROJECT_DIRS);
  for (const dir of dirs) {
    const file = path.join(base, dir, name);
    if (!(await isFile(file))) continue;
    // A project folder that is a link to somewhere else is not followed: the folder must stay under the projects folder.
    const realDir = await fs.promises.realpath(path.join(base, dir)).catch(() => undefined);
    if (realDir && path.dirname(realDir) === realBase) return file;
  }
  return undefined;
}

/** The tools whose calls change files the CLI can restore. */
const FILE_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

/** A path as the index holds it (the inside of a JSON string) read back, or undefined for a cut one. */
function unescaped(path) {
  if (!path) return undefined;
  try {
    return JSON.parse(`"${path}"`);
  } catch {
    return undefined;
  }
}

const blocksOfDoc = (doc) => (doc && doc.message && Array.isArray(doc.message.content) ? doc.message.content.filter(Boolean) : []);

/** What the viewer needs of a record of a tool group: the id of each call, and the prints of the pictures of each result. */
const viewedBlocks = (doc) => blocksOfDoc(doc).flatMap((block) => {
  if (block.type === 'tool_result') return [{ of: block.tool_use_id, prints: images.resultImageSources(block).map((source) => images.printOf(source.data)) }];
  return /tool_use$/.test(block.type) ? [{ id: block.id }] : [];
});

class TranscriptSession {
  /** `file` is the transcript path; `cwd` the session folder (shown paths are relative to it); `alloc(n)` makes the read buffers of large records (a test seam that counts them). */
  constructor({ file, cwd, alloc = Buffer.alloc } = {}) {
    this.file = file;
    this.alloc = alloc;
    this.cwd = cwd;
    this.index = new TranscriptIndex();
    this.queue = Promise.resolve();
    /** What each item of an input was made from (inputsOf), as long as the item lives. */
    this.inputs = new WeakMap();
  }

  /** Run `fn` after every earlier locked call ended: a refresh never changes the index while a window is being read. */
  locked(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  get epoch() {
    return this.index.epoch;
  }

  get size() {
    return this.index.size;
  }

  /** Point at another file (the session moved). The index restarts: a different file is a different list. */
  setFile(file) {
    return this.locked(() => {
      if (file === this.file) return;
      this.file = file;
      this.index.reset();
    });
  }

  /** Read what was appended: see `TranscriptIndex.update`. Rejects when the file cannot be read. */
  refresh() {
    return this.locked(() => this.index.update(this.file));
  }

  /**
   * Index only the end of a large file, enough for the latest page (`INIT_TAIL` entries). False, with nothing changed, when the file is
   * small or the tail would be the whole file. O(W) time and space, W the bytes of the smallest fourfold window that holds the page: the
   * cost follows the last turns, not the size of the file. `backfill` then indexes the whole file.
   */
  openTail({ minBytes = PREVIEW_MIN_BYTES, firstBytes = TAIL_BYTES } = {}) {
    return this.locked(async () => {
      const handle = await openRegular(this.file);
      try {
        const { size } = await handle.stat();
        if (size < minBytes) return false;
        for (let bytes = firstBytes; bytes < size; bytes *= 4) {
          const start = await lineStartFrom(handle, size - bytes, size);
          const tail = new TranscriptIndex();
          tail.committed = start;
          await tail.update(this.file);
          if (tail.size >= INIT_TAIL) {
            tail.epoch = this.index.epoch + 1;
            this.index = tail;
            return true;
          }
        }
        return false;
      } finally {
        await handle.close().catch(() => undefined);
      }
    });
  }

  /**
   * Index the whole file and put it in the place of the tail index (the epoch rises). Resolves how many entries now stand before the ones
   * the tail had (0 when they cannot be matched), or undefined when the session moved to another file meanwhile. The index reads in
   * chunks, so the host stays responsive. O(file bytes) time, O(records) space.
   */
  async backfill() {
    const { file, index: tail } = this;
    const whole = new TranscriptIndex();
    await whole.update(file);
    return this.locked(async () => {
      if (this.file !== file || this.index !== tail) return undefined;
      await whole.update(file);
      whole.epoch = tail.epoch + 1;
      this.index = whole;
      for (let i = tail.size - 1; i >= 0; i -= 1) {
        const at = whole.entryOfUuid(tail.idOf(i));
        if (at >= i) return at - i;
      }
      return 0;
    });
  }

  /** Height estimates of every entry from `from` (an array of whole numbers, at least 1: a closing line that its run hides is drawn with no height). O(entries). */
  estimates(from = 0) {
    const out = [];
    for (let i = from; i < this.index.entries.length; i += 1) {
      const recs = this.index.recordsOf(i);
      const { kind, fold } = this.index.entries[i];
      out.push(fold && !fold.earlier ? 1 : estimateHeight(kind, recs.reduce((n, r) => n + this.index.len[r], 0), recs.length));
    }
    return out;
  }

  /**
   * Items for entries [from, to), at most MAX_WINDOW and WINDOW_BYTES of records, fewer when the budget ends first. Resolves
   * `{ from, items }`. Reads each span of nearby records once. O(bytes of the records read).
   */
  window(from, to) {
    return this.locked(() => this.windowNow(from, to));
  }

  async windowNow(from, to) {
    const ix = this.index;
    const start = Math.max(0, Math.min(from, ix.size));
    let end = Math.max(start, Math.min(to, ix.size, start + MAX_WINDOW));
    let bytes = 0;
    for (let i = start; i < end; i += 1) {
      bytes += this.readable(i).reduce((n, r) => n + (ix.big[r] ? 0 : ix.len[r]), 0);
      if (bytes > WINDOW_BYTES && i > start) {
        end = i;
        break;
      }
    }
    const wanted = new Set();
    for (let i = start; i < end; i += 1) for (const r of this.readable(i)) if (!ix.big[r]) wanted.add(r);
    const docs = await this.readDocs([...wanted]);
    for (let i = start; i < end; i += 1) {
      await this.readBigPrompt(i, docs);
      await this.readBigResults(this.readable(i), docs);
    }
    const out = [];
    for (let i = start; i < end; i += 1) {
      const item = this.itemOf(i, docs);
      out.push(item);
      await this.noteInput(i, item, docs);
    }
    return { from: start, items: out };
  }

  /**
   * The body of `transcript.init`: the height table of every entry and the first window, around `scroll.anchor` when the page saved a
   * position that was not at the end, else the last screen. O(n) for the table, O(window) for the items.
   */
  async initPayload(scroll) {
    const n = this.size;
    const around = scroll && !scroll.stick && scroll.anchor < n;
    const from = around ? Math.max(0, scroll.anchor - INIT_BEFORE) : Math.max(0, n - INIT_TAIL);
    const to = around ? from + INIT_BEFORE + INIT_AFTER : n;
    const window = await this.window(from, Math.min(to, from + MAX_WINDOW));
    return { epoch: this.epoch, n, est: this.estimates(), from: window.from, items: window.items };
  }

  /** The body of `transcript.append` for the entries from `from` on (at most one window; the page asks for the rest). */
  async appendPayload(from, seq) {
    const start = Math.min(from, this.size);
    const window = await this.window(start, start + MAX_WINDOW);
    return { epoch: this.epoch, seq, from: start, n: this.size, est: this.estimates(start), items: window.items };
  }

  /** The records of entry `i` that are read and parsed: all of them, except that a long group is read only up to MAX_ENTRY_RECORDS (the rest become stubs). */
  readable(i) {
    const recs = this.index.recordsOf(i);
    return this.index.entries[i].kind === E.TOOLS && recs.length > items.MAX_ENTRY_RECORDS ? recs.slice(0, items.MAX_ENTRY_RECORDS) : recs;
  }

  /** The calls of a long group past the parsed records, as `{ name, path }` from the index (no parsing). */
  stubsOf(i) {
    const ix = this.index;
    const recs = ix.recordsOf(i);
    if (ix.entries[i].kind !== E.TOOLS || recs.length <= items.MAX_ENTRY_RECORDS) return undefined;
    return recs.slice(items.MAX_ENTRY_RECORDS).filter((r) => ix.kind[r] === K.TOOLUSE).map((r) => ix.toolMeta.get(r) || { name: '' });
  }

  itemOf(i, docs) {
    const ix = this.index;
    const entry = ix.entries[i];
    const recs = this.readable(i);
    const list = this.docList(recs, docs);
    const typeName = recs.length === 1 ? ix.typeName.get(recs[0]) : undefined;
    const item = items.buildItem(i, entry, list, ix.idOf(i), { cwd: this.cwd, tasks: ix.taskNotes, typeName, stubs: this.stubsOf(i), recsTotal: ix.recordsOf(i).length, parsed: recs.length });
    // A message right after a reply with an action row: the page counts that row's room toward the turn gap. Said here because the page may
    // draw the message before it has the reply.
    if (item.k === 'user' && ix.entries[i - 1] && ix.entries[i - 1].last) item.afterActions = true;
    // A run of repeated closing lines (closing-lines.js): its id, and how many lines the visible one stands for (0 on the others).
    if (entry.fold) item.fold = { id: ix.uuid[entry.fold.first.r0], earlier: entry.fold.earlier };
    // What the reader opened is kept by this: the first record of the entry. A group gains records as results arrive, so its `id` (its last) moves.
    const from = ix.uuid[ix.recordsOf(i)[0]];
    if (from) item.from = from;
    return item;
  }

  /** Remember what `item` (entry `i`) was made from when someone typed it; of a record too large to parse, what its two ends tell. O(1), or two short reads. */
  async noteInput(i, item, docs) {
    const ix = this.index;
    const [rec] = ix.recordsOf(i);
    if (ix.places.has(rec)) this.inputs.set(item, { id: ix.uuid[rec], at: ix.places.get(rec), record: docs.get(rec) || await this.endsOf(rec) });
  }

  /** The record `rec` as its first and last bytes tell it (record-tail.js `summarise`), or undefined when they cannot be read. */
  async endsOf(rec) {
    const { off: { [rec]: from }, len: { [rec]: length } } = this.index;
    try {
      const handle = await openRegular(this.file);
      try {
        const read = async (at) => {
          const buf = Buffer.alloc(Math.min(ENDS_BYTES, length));
          const { bytesRead } = await handle.read(buf, 0, buf.length, at);
          return buf.toString('utf8', 0, bytesRead);
        };
        return summarise(await read(from), await read(from + Math.max(0, length - ENDS_BYTES)));
      } finally {
        await handle.close();
      }
    } catch {
      return undefined;
    }
  }

  /** The records behind those of `list` (items of this session) that someone typed, for the messages they hold (delivery-match.js `sourceAt`): `[{ id, at, record }]`. O(items). */
  inputsOf(list) {
    return list.map((item) => this.inputs.get(item)).filter(Boolean);
  }

  /** `{ rec, doc, size, big, time, nextTime }` for each record of `recs`, from the parsed `docs` (a Map). */
  docList(recs, docs) {
    const ix = this.index;
    return recs.map((r) => {
      const at = ix.chainPos[r];
      const next = at >= 0 && at + 1 < ix.chain.length ? ix.time[ix.chain[at + 1]] : 0;
      const whole = docs.has(r);
      return { rec: r, doc: ix.big[r] && !whole ? null : docs.get(r) || null, size: ix.len[r], big: ix.big[r] === 1 && !whole, time: ix.time[r], nextTime: next };
    });
  }

  /** `count` records of entry `i` from position `from`, read and listed (to find the results of the calls among them). */
  async docsFrom(i, from, count) {
    const recs = this.index.recordsOf(i).slice(from, from + count);
    const docs = await this.readDocs(recs.filter((r) => !this.index.big[r]));
    await this.readBigResults(recs, docs);
    return this.docList(recs, docs);
  }

  /**
   * Rows of the group at entry `i` for its records [from, to): the next page of a long group. Resolves `{ rows, next }`; `next` is the
   * record position to ask from next, undefined when the group ends there. The records after `to` are read only to find results.
   */
  rowsPage(i, from, to) {
    return this.locked(async () => {
      const ix = this.index;
      const entry = ix.entries[i];
      if (!entry || entry.kind !== E.TOOLS) return { rows: [], next: undefined };
      const recs = ix.recordsOf(i);
      const start = Math.max(0, Math.min(from, recs.length));
      const end = Math.min(recs.length, Math.max(start, to));
      const base = recs.slice(0, start).filter((r) => ix.kind[r] === K.THINK || ix.kind[r] === K.TOOLUSE).length;
      const list = await this.docsFrom(i, start, end - start + RESULT_LOOKAHEAD);
      return { rows: items.toolRows(list, { cwd: this.cwd, tasks: ix.taskNotes }, { limit: end - start, base }), next: end < recs.length ? end : undefined };
    });
  }

  /** The records from the one holding block `ri` of group `i` on (enough to find its result), as a list. */
  async blockDocs(i, ri) {
    const pos = this.index.blockPos(i, ri);
    return pos < 0 ? [] : this.docsFrom(i, pos, RESULT_LOOKAHEAD + 1);
  }

  /** Parsed records for record indexes `recs`: a Map from index to object (a record that is not JSON is left out; with `accept(raw)` a record it refuses is not parsed and is left out too). */
  async readDocs(recs, accept) {
    const ix = this.index;
    const out = new Map();
    if (!recs.length) return out;
    const sorted = [...recs].sort((a, b) => ix.off[a] - ix.off[b]);
    const spans = [];
    for (const r of sorted) {
      const last = spans[spans.length - 1];
      const end = ix.off[r] + ix.len[r];
      if (last && ix.off[r] - last.end <= SPAN_GAP && end - last.start <= WINDOW_BYTES) {
        last.end = end;
        last.recs.push(r);
      } else {
        spans.push({ start: ix.off[r], end, recs: [r] });
      }
    }
    const handle = await openRegular(this.file);
    try {
      for (const span of spans) {
        const buf = Buffer.alloc(span.end - span.start);
        const { bytesRead } = await handle.read(buf, 0, buf.length, span.start);
        for (const r of span.recs) {
          const from = ix.off[r] - span.start;
          if (from + ix.len[r] > bytesRead) continue;
          try {
            const raw = buf.toString('utf8', from, from + ix.len[r]);
            if (accept && !accept(raw)) continue;
            out.set(r, JSON.parse(raw));
          } catch {
            // A line that is not JSON is drawn as an unsupported item.
          }
        }
      }
    } finally {
      await handle.close().catch(() => undefined);
    }
    return out;
  }

  /**
   * A prompt or reply record over the render cap (a pasted picture or a very long text) is drawn as a message, not as a large item: it is parsed
   * here, its picture bytes dropped, and put into `docs`. Up to MAX_PARSED_PROMPT_BYTES; a larger line stays a large item, drawn in pages.
   */
  async readBigPrompt(i, docs) {
    const ix = this.index;
    const { kind } = ix.entries[i];
    if (kind !== E.USER && kind !== E.LARGE) return;
    for (const r of this.readable(i)) {
      if (!ix.big[r] || ix.len[r] > MAX_PARSED_PROMPT_BYTES) continue;
      const handle = await openRegular(this.file);
      try {
        const buf = Buffer.alloc(ix.len[r]);
        const { bytesRead } = await handle.read(buf, 0, buf.length, ix.off[r]);
        docs.set(r, images.stripImages(JSON.parse(buf.toString('utf8', 0, bytesRead))));
      } catch {
        // A line that is not JSON stays a large item.
      } finally {
        await handle.close().catch(() => undefined);
      }
    }
  }

  /**
   * A tool result record over the render cap that holds a picture (a screenshot makes one) is drawn as a tool row, not as a large one:
   * it is parsed here, its picture bytes dropped, and put into `docs`. A larger line than a picture message can carry stays large.
   */
  async readBigResults(recs, docs) {
    const ix = this.index;
    for (const r of recs) {
      if (!ix.big[r] || ix.kind[r] !== K.TOOLRESULT || ix.len[r] > MAX_IMAGE_RECORD_BYTES || docs.has(r)) continue;
      const found = await this.readDocs([r], (raw) => RESULT_PICTURE_HINT.test(raw));
      if (found.has(r)) docs.set(r, images.stripResultImages(found.get(r)));
    }
  }

  /** The result block of the call at block `ri` of the tools entry `i`, with its picture bytes, or undefined. */
  async resultBlockOf(i, ri) {
    const ix = this.index;
    const entry = ix.entries[i];
    const pos = entry && entry.kind === E.TOOLS ? ix.blockPos(i, ri) : -1;
    if (pos < 0) return undefined;
    let id;
    for (const r of ix.recordsOf(i).slice(pos, pos + RESULT_LOOKAHEAD + 1)) {
      if (ix.len[r] > MAX_IMAGE_RECORD_BYTES) continue;
      const doc = (await this.readDocs([r])).get(r);
      const content = doc && doc.message && Array.isArray(doc.message.content) ? doc.message.content : [];
      for (const block of content) {
        if (!block) continue;
        if (id === undefined && /tool_use$/.test(block.type)) id = block.id;
        else if (id !== undefined && block.type === 'tool_result' && block.tool_use_id === id) return block;
      }
    }
    return undefined;
  }

  /** How many pictures the result of row `ri` of the tools entry `i` holds. */
  resultImageCount(i, ri) {
    return this.locked(async () => images.resultImageSources(await this.resultBlockOf(i, ri)).length);
  }

  /** Picture `n` (1-based) of the result of row `ri` of the tools entry `i` as `{ mime, data }`, or undefined. */
  resultImageOf(i, ri, n) {
    return this.locked(async () => images.resultPicture(await this.resultBlockOf(i, ri), n));
  }

  /**
   * The replies and prompts the decision digest reads, for the entries from `from` on, as `{ entries, next }`: `entries` is `{ i, kind: 'assistant' |
   * 'user', id, at, text }` in order (`id` the uuid of the entry, `at` epoch milliseconds), `next` the entry to ask from next (the batch ends at
   * MAX_WINDOW read entries or WINDOW_BYTES, so the host yields between batches). A reply is returned only when its raw record holds the digest
   * tag or the words "Decided for you" (the others cannot carry an item, and are not parsed); prompts only when `wantUsers` or when a reply of
   * this batch carries items. A record over the render cap is read whole up to MAX_PARSED_PROMPT_BYTES. O(bytes of the records read).
   */
  digestBatch(from, wantUsers) {
    return this.locked(() => this.digestBatchNow(from, wantUsers));
  }

  async digestBatchNow(from, wantUsers) {
    const ix = this.index;
    const start = Math.max(0, Math.min(from, ix.size));
    const replies = [];
    const prompts = [];
    let bytes = 0;
    let next = start;
    while (next < ix.size && replies.length + prompts.length < MAX_WINDOW && (bytes <= WINDOW_BYTES || next === start)) {
      const kind = ix.entries[next].kind;
      const rec = ix.recordsOf(next)[0];
      if (kind === E.ASSISTANT || kind === E.LARGE) replies.push({ i: next, rec });
      else if (kind === E.USER) prompts.push({ i: next, rec });
      else if (kind !== E.TOOLS) {
        next += 1;
        continue;
      }
      if (kind !== E.TOOLS && !ix.big[rec]) bytes += ix.len[rec];
      next += 1;
    }
    const docs = await this.readDocs(replies.filter((e) => !ix.big[e.rec]).map((e) => e.rec), (raw) => DIGEST_HINT.test(raw));
    for (const e of replies) if (ix.big[e.rec] && ix.len[e.rec] <= MAX_PARSED_PROMPT_BYTES) await this.readBigRecord(e.rec, docs);
    const hit = replies.filter((e) => docs.has(e.rec));
    const wantPrompts = wantUsers || hit.length > 0;
    const promptDocs = wantPrompts ? await this.readDocs(prompts.filter((e) => !ix.big[e.rec]).map((e) => e.rec)) : new Map();
    if (wantPrompts) for (const e of prompts) await this.readBigPrompt(e.i, promptDocs);
    const out = [];
    for (const e of hit) out.push({ i: e.i, kind: 'assistant', id: ix.idOf(e.i), at: ix.time[e.rec], text: items.fullText(E.ASSISTANT, [{ doc: docs.get(e.rec) }]) });
    if (wantPrompts) {
      for (const e of prompts) if (promptDocs.has(e.rec)) out.push({ i: e.i, kind: 'user', id: ix.idOf(e.i), at: ix.time[e.rec], text: items.fullText(E.USER, [{ doc: promptDocs.get(e.rec) }]) });
    }
    return { entries: out.sort((a, b) => a.i - b.i), next };
  }

  /**
   * What the viewer lists of the entries from `from` on (preview-entries.js), as `{ facts, next }`: the pictures of a prompt, the text of a
   * reply, and the rows of a tool group with their files and pictures. A call reads at most TEXT_ENTRIES entries and about WINDOW_BYTES, so
   * the host yields between calls; at least one entry is always read. O(bytes of the records read).
   */
  previewBatch(from) {
    return this.locked(() => this.previewBatchNow(from));
  }

  async previewBatchNow(from) {
    const ix = this.index;
    const start = Math.max(0, Math.min(from, ix.size));
    const facts = [];
    let next = start;
    let bytes = 0;
    while (next < ix.size && next - start < TEXT_ENTRIES && (bytes < WINDOW_BYTES || next === start)) {
      const { kind } = ix.entries[next];
      const recs = ix.recordsOf(next);
      bytes += recs.reduce((sum, r) => sum + ix.len[r], 0);
      if (kind === E.USER) facts.push({ i: next, kind: 'user', pics: await this.promptPicturesOf(recs[0]), bytes: ix.len[recs[0]] });
      else if (kind === E.ASSISTANT || kind === E.LARGE) facts.push({ i: next, kind: 'assistant', text: items.fullText(E.ASSISTANT, await this.messageDocs(next)) || '' });
      else if (kind === E.TOOLS) facts.push({ i: next, kind: 'tools', rows: await this.previewRows(recs) });
      next += 1;
    }
    return { facts, next };
  }

  async promptPicturesOf(r) {
    if (this.index.len[r] > MAX_IMAGE_RECORD_BYTES) return [];
    const doc = (await this.readDocs([r])).get(r);
    return doc ? images.promptPictures(doc) : [];
  }

  /** The tool calls of a group as `{ row, name, file, pics, bytes }` (`bytes`: the record of its pictures), `row` counted as the chat counts it. Results are parsed only when they hold a picture. */
  async previewRows(recs) {
    const ix = this.index;
    const rows = [];
    const uses = [];
    let row = 0;
    for (const r of recs) {
      if (ix.kind[r] !== K.THINK && ix.kind[r] !== K.TOOLUSE) continue;
      if (ix.kind[r] === K.TOOLUSE) {
        const meta = ix.toolMeta.get(r) || {};
        rows.push({ row, name: meta.name, file: unescaped(meta.path), pics: [] });
        uses.push(r);
      }
      row += 1;
    }
    const results = recs.filter((r) => ix.kind[r] === K.TOOLRESULT && ix.len[r] <= MAX_IMAGE_RECORD_BYTES);
    const pictured = (await this.viewedRecords(results, (raw) => RESULT_PICTURE_HINT.test(raw))).filter(([, blocks]) => blocks.some((block) => block.prints.length));
    if (!pictured.length) return rows;
    const byId = new Map();
    const calls = await this.viewedRecords(uses.filter((r) => !ix.big[r]));
    const rowOf = new Map(uses.map((r, k) => [r, rows[k]]));
    for (const [r, blocks] of calls) for (const block of blocks) byId.set(block.id, rowOf.get(r));
    for (const [r, blocks] of pictured) {
      for (const block of blocks) {
        const owner = byId.get(block.of);
        if (!owner) continue;
        owner.pics.push(...block.prints);
        owner.bytes = ix.len[r];
      }
    }
    return rows;
  }

  /**
   * `[record, viewedBlocks]` of `recs`, each record parsed once for an index: a group that grows is asked again and again. `test` tells
   * from the raw line which records are worth parsing. O(bytes of the records not seen before).
   */
  async viewedRecords(recs, test) {
    if (!this.viewed || this.viewed.index !== this.index) this.viewed = { index: this.index, blocks: new Map() };
    const { blocks } = this.viewed;
    const unseen = recs.filter((r) => !blocks.has(r));
    const docs = await this.readDocs(unseen, test);
    for (const r of unseen) blocks.set(r, viewedBlocks(docs.get(r)));
    return recs.map((r) => [r, blocks.get(r)]);
  }

  /**
   * The messages of entries [from, to) for the chat history, as `{ items, next }`: `items` are `chat-text.itemOf` results (prompts, replies and typed
   * slash commands, in entry order) and `next` the entry to ask from next (a call reads at most TEXT_ENTRIES entries and TEXT_BYTES of records, so the
   * host yields between calls; at least one entry is always read). A record is read through `chat-read`, so a picture's bytes are never held. O(bytes read).
   */
  textBatch(from, to) {
    return this.locked(() => this.textBatchNow(from, to));
  }

  async textBatchNow(from, to) {
    const ix = this.index;
    const start = Math.max(0, Math.min(from, ix.size));
    const stop = Math.max(start, Math.min(to, ix.size));
    const out = [];
    let next = start;
    let bytes = 0;
    if (start === stop) return { items: out, next };
    const handle = await openRegular(this.file);
    try {
      while (next < stop && next - start < TEXT_ENTRIES && (bytes < TEXT_BYTES || next === start)) {
        const kind = ix.entries[next].kind;
        if (kind === E.USER || kind === E.ASSISTANT || kind === E.LARGE || kind === E.NOTICE) {
          const rec = ix.recordsOf(next)[0];
          bytes += ix.len[rec];
          const item = chatText.itemOf(next, ix.idOf(next), ix.time[rec], kind, await readRecord(handle, ix.off[rec], ix.len[rec]));
          if (item) out.push(item);
        }
        next += 1;
      }
    } finally {
      await handle.close().catch(() => undefined);
    }
    return { items: out, next };
  }

  /** A record over the render cap, parsed whole into `docs` when it holds a digest hint (a failure leaves it out). */
  async readBigRecord(r, docs) {
    const ix = this.index;
    const handle = await openRegular(this.file);
    try {
      const buf = Buffer.alloc(ix.len[r]);
      const { bytesRead } = await handle.read(buf, 0, buf.length, ix.off[r]);
      const raw = buf.toString('utf8', 0, bytesRead);
      if (DIGEST_HINT.test(raw)) docs.set(r, JSON.parse(raw));
    } catch {
      // A line that is not JSON holds no digest.
    } finally {
      await handle.close().catch(() => undefined);
    }
  }

  /** How many pictures the prompt at entry `i` has (0 for anything else), as its item says. */
  async imageCountOf(i) {
    const ix = this.index;
    if (!Number.isInteger(i) || i < 0 || i >= ix.size || ix.entries[i].kind !== E.USER) return 0;
    const { items: found } = await this.window(i, i + 1);
    return found[0] && found[0].k === 'user' ? found[0].images || 0 : 0;
  }

  /** Picture `n` (1-based) of the prompt at entry `i` as `{ mime, data }` (base64), or undefined: not a prompt, no such picture, or its bytes are nowhere (`fromPath`: see `pictureOf`). */
  imageOf(i, n, fromPath) {
    return this.locked(async () => {
      const ix = this.index;
      const entry = ix.entries[i];
      if (!entry || entry.kind !== E.USER || !Number.isInteger(n) || n < 1) return undefined;
      const r = ix.recordsOf(i)[0];
      if (ix.len[r] > MAX_IMAGE_RECORD_BYTES) return undefined;
      return images.pictureOf(this.file, ix.off[r], ix.len[r], n, fromPath);
    });
  }

  /** The records of entry `i` as `{ doc, size, big }`, read now. */
  async docsOf(i) {
    const ix = this.index;
    const recs = this.readable(i);
    const docs = await this.readDocs(recs.filter((r) => !ix.big[r]));
    await this.readBigPrompt(i, docs);
    return recs.map((r) => ({ doc: ix.big[r] && !docs.has(r) ? null : docs.get(r) || null, size: ix.len[r], big: ix.big[r] === 1 && !docs.has(r) }));
  }

  /** The whole text of the user message or reply at entry `i` (for Copy), or undefined. */
  textOf(i) {
    return this.locked(async () => {
      const entry = this.index.entries[i];
      if (!entry || (entry.kind !== E.USER && entry.kind !== E.ASSISTANT && entry.kind !== E.LARGE)) return undefined;
      return items.fullText(entry.kind === E.USER ? E.USER : E.ASSISTANT, await this.messageDocs(i));
    });
  }

  /** `docsOf`, with a record over the render cap parsed too. */
  async messageDocs(i) {
    const docs = await this.readDocs(this.readable(i).filter((r) => !this.index.big[r]));
    await this.readBigPrompt(i, docs);
    return this.docList(this.readable(i), docs);
  }

  /** The whole text of the assistant entries from `from` on, in order (what a preview of the reply being written is compared with). */
  replyTexts(from) {
    return this.locked(async () => {
      const texts = [];
      for (let i = Math.max(0, from); i < this.index.entries.length; i += 1) {
        const { kind } = this.index.entries[i];
        if (kind === E.ASSISTANT || kind === E.LARGE) texts.push(items.fullText(E.ASSISTANT, await this.messageDocs(i)) || '');
      }
      return texts;
    });
  }

  /**
   * What a rewind to the prompt at entry `i` needs: `{ uuid, raw, sameLater, later, edits }` (`raw` its whole text, `later` the prompts after
   * it, `sameLater` those `same(raw, text)` calls alike, `edits` whether a file was written from it on), or undefined when it is not a
   * prompt. O(bytes of the later messages).
   */
  async rewindFacts(i, same) {
    const raw = await this.textOf(i);
    const ix = this.index;
    if (raw === undefined || ix.entries[i].kind !== E.USER) return undefined;
    let later = 0;
    let sameLater = 0;
    for (let next = i + 1; next < ix.size; next += 1) {
      if (ix.entries[next].kind !== E.USER) continue;
      later += 1;
      if (same(raw, await this.textOf(next))) sameLater += 1;
    }
    const edits = ix.chain.slice(ix.entries[i].a).some((r) => FILE_TOOLS.has((ix.toolMeta.get(r) || {}).name));
    return { uuid: ix.uuid[ix.recordsOf(i)[0]], raw, later, sameLater, edits };
  }

  /**
   * The user's prompts of the current branch, newest first: `[{ item, text, at }]`, for the /rewind list; `at` is the record's time in ms, or
   * undefined when the record has none. O(bytes of the prompts).
   */
  async prompts() {
    const out = [];
    const ix = this.index;
    for (let i = ix.size - 1; i >= 0; i -= 1) {
      if (ix.entries[i].kind !== E.USER) continue;
      const text = await this.textOf(i);
      const at = ix.time[ix.recordsOf(i)[0]];
      if (text !== undefined) out.push({ item: i, text, at: at > 0 ? at : undefined });
    }
    return out;
  }

  /** The CLI rewound to before the record `uuid` (see `TranscriptIndex.cutBefore`). */
  cutBefore(uuid, last) {
    return this.locked(() => this.index.cutBefore(uuid, last));
  }

  /** The CLI has the messages of a rewind again (see `TranscriptIndex.uncut`). */
  uncut() {
    return this.locked(() => this.index.uncut());
  }

  /**
   * The newest plan the session submitted on its current branch: `{ text, use, outcome?, feedback?, edited? }`, or undefined. O(plan records) to find it,
   * then one read of that record and the few after it that hold its result.
   */
  latestPlan() {
    return this.locked(async () => {
      const ix = this.index;
      const at = this.newestPlanAt();
      if (at < 0) return undefined;
      const recs = ix.chain.slice(at, at + 1 + RESULT_LOOKAHEAD);
      const docs = await this.readDocs(recs.filter((r) => !ix.big[r] || r === ix.chain[at]));
      return items.planOf(recs.map((r) => docs.get(r)).filter(Boolean));
    });
  }

  /** The place of the newest plan call on the current branch, or -1. O(plan records). */
  newestPlanAt() {
    let at = -1;
    for (const r of this.index.planRecs) if (this.index.chainPos[r] > at) at = this.index.chainPos[r];
    return at;
  }

  /** The entry that holds the newest plan, or -1. O(plan records + log entries). */
  planEntry() {
    return this.locked(() => {
      const at = this.newestPlanAt();
      return at < 0 ? -1 : this.index.entryOfRecord(this.index.chain[at]);
    });
  }

  /** The full result text of row `row` of the tools entry `i` (up to the cap), or undefined. */
  resultOf(i, row, part) {
    return this.locked(async () => {
      const entry = this.index.entries[i];
      if (!entry || (part === 'plan' && entry.kind !== E.TOOLS)) return undefined;
      if (entry.kind === E.SHELL) return items.fullShell(await this.docsOf(i), row);
      if (entry.kind === E.USER || entry.kind === E.ASSISTANT) return items.fullText(entry.kind, await this.docsOf(i));
      if (entry.kind !== E.TOOLS) return undefined;
      const docs = await this.blockDocs(i, row);
      if (part === 'cmd') return items.fullCommand(docs);
      if (part === 'msg' || part === 'hook' || part === 'desc' || part === 'plan') return items.fullPart(docs, part);
      return items.fullResult(docs, 0, { cwd: this.cwd }, part);
    });
  }

  /**
   * The paths the session's Write, Edit, MultiEdit and NotebookEdit calls named, as written (unescaped), for "Not created yet": a click on a path
   * that does not exist yet says so when the transcript shows the call that will make it. O(tool calls); called on a click only.
   */
  writtenPaths() {
    const names = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
    const out = [];
    for (const meta of this.index.toolMeta.values()) {
      const written = names.has(meta.name) ? unescaped(meta.path) : undefined;
      if (written) out.push(written);
    }
    return out;
  }

  /** The file of row `row` of the tools entry `i` (a path the transcript named) and the first line of its range, or undefined. */
  fileOf(i, row) {
    return this.locked(async () => {
      const entry = this.index.entries[i];
      if (!entry || entry.kind !== E.TOOLS) return undefined;
      const target = items.toolRows(await this.blockDocs(i, row), { cwd: this.cwd, tasks: this.index.taskNotes }, { limit: 1 })[0];
      return target && target.file ? { path: target.file.raw, line: target.range ? target.range.from : undefined } : undefined;
    });
  }

  /**
   * Where the first record of entry `i` lies in the session file, for the large-item Open action: `{ file, line }` (`line` counts from 1), or
   * undefined when the entry does not exist, the file is gone or is not a regular file. The record is never read into memory: the file is
   * scanned in LOCATE_CHUNK_BYTES chunks only to count the line breaks before it, and the editor opens the file itself. A file that
   * was cut short while it is scanned gives the line it ends on. O(file bytes before the record) time, O(LOCATE_CHUNK_BYTES) memory.
   */
  locationOf(i) {
    return this.locked(async () => {
      const ix = this.index;
      if (i < 0 || i >= ix.size) return undefined;
      const stop = ix.off[ix.recordsOf(i)[0]];
      let handle;
      try {
        handle = await openRegular(this.file);
      } catch {
        return undefined;
      }
      try {
        const buf = this.alloc(Math.min(LOCATE_CHUNK_BYTES, Math.max(stop, 1)));
        let line = 1;
        for (let at = 0; at < stop;) {
          const { bytesRead } = await handle.read(buf, 0, Math.min(buf.length, stop - at), at);
          if (!bytesRead) break;
          for (let found = buf.indexOf(NEWLINE); found >= 0 && found < bytesRead; found = buf.indexOf(NEWLINE, found + 1)) line += 1;
          at += bytesRead;
        }
        return { file: this.file, line };
      } catch {
        return undefined;
      } finally {
        await handle.close().catch(() => undefined);
      }
    });
  }

  /**
   * One page of the large record `rec` of entry `i`, from byte `from` of the record: `{ text, total, next }` (`next` undefined at the end), or
   * undefined when `rec` is not a large record of that entry or the file is gone. A page is at most LARGE_PAGE_BYTES and ends on a character
   * boundary, so the pages join to the whole record text. A record that was cut short while it is read gives what exists and ends. Peak
   * memory is one page whatever the size of the record: O(LARGE_PAGE_BYTES) space, O(page) time.
   */
  largePage(i, rec, from) {
    return this.locked(async () => {
      const ix = this.index;
      if (i < 0 || i >= ix.size || !ix.recordsOf(i).includes(rec) || ix.big[rec] !== 1) return undefined;
      const total = ix.len[rec];
      const start = Math.max(0, Math.min(from, total));
      let handle;
      try {
        handle = await openRegular(this.file);
      } catch {
        return undefined;
      }
      try {
        const buf = this.alloc(Math.min(LARGE_PAGE_BYTES, total - start));
        const { bytesRead } = await handle.read(buf, 0, buf.length, ix.off[rec] + start);
        const used = start + bytesRead >= total ? bytesRead : wholeChars(buf, bytesRead);
        const next = start + used < total && used > 0 ? start + used : undefined;
        // The record is drawn as text: a hidden or controlling character of a huge tool input shows as a token, as in every row.
        return { text: visibleInput(buf.toString('utf8', 0, used)), total, next };
      } catch {
        return undefined;
      } finally {
        await handle.close().catch(() => undefined);
      }
    });
  }

  /** True when entry `i` is a large item (over the render cap). */
  isLarge(i) {
    const ix = this.index;
    return i >= 0 && i < ix.size && ix.recordsOf(i).some((r) => ix.big[r] === 1);
  }

  /**
   * The task list of the active chain (todo-list.js): the records that write it, from the newest `TodoWrite` on, folded in chain order.
   * Cached while the same records are on the chain. Resolves `[{ id, text, active, state }]`. O(todo records on the chain).
   */
  todoList() {
    return this.locked(async () => {
      const ix = this.index;
      const recs = ix.todoRecs.filter((r) => ix.chainPos[r] >= 0 && !ix.big[r]).sort((a, b) => ix.chainPos[a] - ix.chainPos[b]);
      const key = `${ix.epoch}:${recs.length}:${recs.length ? recs[recs.length - 1] : -1}`;
      if (this.todoCache && this.todoCache.key === key) return this.todoCache.list;
      let from = 0;
      recs.forEach((r, n) => {
        const meta = ix.toolMeta.get(r);
        if (meta && meta.name === 'TodoWrite') from = n;
      });
      const docs = await this.readDocs(recs.slice(from));
      const list = foldTodos(recs.slice(from).map((r) => docs.get(r) || null));
      this.todoCache = { key, list };
      return list;
    });
  }

  /** Whether the last record leaves the turn open (a call, a result, a prompt): the end of a turn is a record too. O(1) beside `turnKind`. */
  get turnOpen() {
    const kind = this.index.turnKind();
    return kind !== K.ASSISTANT && kind !== K.ERROR && kind !== K.SHELLOUT && kind !== K.SKIP && this.index.size > 0;
  }

  /** The newest user prompt's time (ms), whether the last record is one the CLI is still answering, and what it is doing; for the working line. */
  turnState() {
    const ix = this.index;
    let lastUser = -1;
    const lastKind = ix.turnKind();
    for (let i = ix.size - 1; i >= 0; i -= 1) {
      if (ix.entries[i].kind === E.USER) {
        lastUser = i;
        break;
      }
    }
    const phase = lastKind === K.TOOLUSE || lastKind === K.TOOLRESULT ? 'run' : 'think';
    // Output tokens of the running turn: one count per message (its records repeat the same usage). O(records of the turn).
    const from = lastUser >= 0 ? ix.chainPos[ix.recordsOf(lastUser)[0]] : 0;
    const perMessage = new Map();
    for (let p = Math.max(0, from); p < ix.chain.length; p += 1) {
      const usage = ix.outputs.get(ix.chain[p]);
      if (usage) perMessage.set(usage.id || ix.chain[p], usage.n);
    }
    let tokens = 0;
    for (const n of perMessage.values()) tokens += n;
    return { tokens, since: lastUser >= 0 ? ix.time[ix.recordsOf(lastUser)[0]] : 0, open: this.turnOpen, phase };
  }
}

module.exports = { TEXT_ENTRIES, LARGE_PAGE_BYTES, MAX_PARSED_PROMPT_BYTES, TranscriptSession, resolveTranscript, estimateHeight, MAX_WINDOW, WINDOW_BYTES, RENDER_CAP, INIT_TAIL, INIT_BEFORE, INIT_AFTER, PREVIEW_MIN_BYTES, TAIL_BYTES };
