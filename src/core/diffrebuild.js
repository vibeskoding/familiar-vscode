'use strict';
// Before and after text of the files a session edited, rebuilt from the tool calls in its transcript (epic E6; no `vscode` import).
// Everything here comes from an untrusted file: the transcript names the files, the strings and the order. There is no limit a user can
// meet in a normal session: the scan streams the transcript and keeps only a small record of each call (its id, tool, file and where its
// line sits in the file); the text of a call is read again from the file, for the one file a diff is asked for, and dropped afterwards.
// The only limits are memory safeguards against a crafted file, each named below with its reason. A file of the folder is read only when
// it lies inside the roots the caller names (after `realpath`). Nothing here writes.
//
// What is known about a file, and how: a `Write` gives the whole content. An `Edit` or `MultiEdit` changes the content known at that
// point. When the first call on a file is an edit and no `Write` of the file is in the session, the file on disk is the state after
// the last call, so the calls are undone from the end; the result is trusted only if applying them again gives the disk text back.
// Where none of this works, `snippetOf` gives the tool's own `old_string` and `new_string`, and the caller says so in the title.
// Line endings are read as `\n` on both sides (the tool strings, `Write` content and the disk text), so a CRLF file matches.
const fs = require('fs');
const os = require('os');
const path = require('path');
const ids = require('./ids');
const { realpathNoShare } = require('./safe-path');
const { isNetworkPath } = require('./path-scan');
const { linesOf: linesOfText } = require('./diffsnip');
const { bytesBefore } = require('./call-tracker');

/**
 * Memory safeguard: the longest text (in characters) one side of a diff, a file read from disk, or any step of a rebuild may have.
 * An edit is refused, before it allocates, when its result would be longer, so a short `old_string` with many matches and a long
 * `new_string` cannot grow a string without bound. 128 Mi characters is far above any source file and below V8's string limit.
 */
const MAX_STATE_CHARS = 128 * 1024 * 1024;
/** Memory safeguard: one transcript line is held whole to parse it; a longer one is skipped, so a crafted file cannot exhaust memory. */
const MAX_RECORD_BYTES = 64 * 1024 * 1024;
const CHUNK_BYTES = 256 * 1024;
/** A rebuild that has run this long gives the event loop a turn before its next edit: the extension host stays responsive. */
const SLICE_MS = 12;
/** The id of a call is at most this long: the page protocol's field limit for it (real ids are about 30 characters). */
const MAX_ID_CHARS = 80;
/** The tools whose calls change a file. */
const TOOLS = Object.freeze({ Edit: 'edit', MultiEdit: 'edit', Write: 'write' });

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : undefined);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
/** `\r\n` read as `\n`. */
const eol = (s) => s.replace(/\r\n/g, '\n');
const isWrite = (op) => op.tool === 'Write';

// ---------- applying and undoing one edit ----------

/** `{ o, n, all }` of the raw `edit` object, or undefined when its strings are missing. */
function readEdit(edit) {
  if (!isObject(edit)) return undefined;
  const o = str(edit.old_string);
  const n = str(edit.new_string);
  if (o === undefined || n === undefined) return undefined;
  return { o: eol(o), n: eol(n), all: edit.replace_all === true };
}

/** How many times `part` occurs in `text`, without overlap. Allocates nothing. O(length). */
function countOf(text, part) {
  let count = 0;
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + part.length)) count += 1;
  return count;
}

/**
 * `content` with `from` replaced by `to` (every match when `all`, else the one match), or undefined when `from` is not found, is not unique
 * without `all`, or the result would be longer than MAX_STATE_CHARS. The length is computed first, so nothing is allocated for a result
 * that is refused. The text is cut and joined, never passed to `replace`, so `$&` in `to` stays literal. O(length).
 */
function replaceText(content, from, to, all) {
  const found = countOf(content, from);
  if (found === 0 || (found > 1 && !all)) return undefined;
  if (content.length + (all ? found : 1) * (to.length - from.length) > MAX_STATE_CHARS) return undefined;
  if (all) return content.split(from).join(to);
  const at = content.indexOf(from);
  return content.slice(0, at) + to + content.slice(at + from.length);
}

/** `content` with edit `e` applied, or undefined (see replaceText). An empty old text creates the content of an empty file. */
function applyEdit(content, e) {
  if (e.o === '') return content === '' && e.n.length <= MAX_STATE_CHARS ? e.n : undefined;
  return replaceText(content, e.o, e.n, e.all);
}

/** `content` with edit `e` undone (its new text put back to the old), or undefined when that is not certain. */
function undoEdit(content, e) {
  return e.n === '' ? undefined : replaceText(content, e.n, e.o, e.all);
}

// A rebuild reads the whole content once per edit: time O(edits x length), which a session of many edits (`replace_all` most of all) on a
// large file makes long. Nothing is cut short. The steps below are generators that yield after each edit, so `cooperate` can let the
// event loop run in between; `finish` runs them in one go.

/** `content` after call `op` (a `Write` replaces it; an edit call applies its edits in order), or undefined. O(edits x length). */
function* applySteps(content, op) {
  if (isWrite(op)) return op.content;
  let cur = content;
  for (let i = 0; i < op.edits.length && cur !== undefined; i += 1) {
    cur = applyEdit(cur, op.edits[i]);
    yield;
  }
  return cur;
}

/** `content` with every edit of `op` undone, last first, or undefined. */
function* undoSteps(content, op) {
  if (isWrite(op)) return undefined;
  let cur = content;
  for (let i = op.edits.length - 1; i >= 0 && cur !== undefined; i -= 1) {
    cur = undoEdit(cur, op.edits[i]);
    yield;
  }
  return cur;
}

/** The result of `steps`, run without a pause. */
function finish(steps) {
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** The result of `steps`, with a turn of the event loop after each SLICE_MS of work; undefined once `signal` is aborted. */
async function cooperate(steps, signal) {
  let since = Date.now();
  for (;;) {
    if (signal && signal.aborted) return undefined;
    const step = steps.next();
    if (step.done) return step.value;
    if (Date.now() - since < SLICE_MS) continue;
    await new Promise((resolve) => setImmediate(resolve));
    since = Date.now();
  }
}

// ---------- reading the calls ----------

/**
 * The calls of one transcript record (a parsed line): an array of `{ id, tool, file, edits | content }` for each `Edit`, `MultiEdit`
 * and `Write` block, with the text normalised. A block that is not well formed is skipped.
 */
function opsOfRecord(record) {
  const blocks = isObject(record) && isObject(record.message) && Array.isArray(record.message.content) ? record.message.content : [];
  const out = [];
  for (const block of blocks) {
    if (!isObject(block) || block.type !== 'tool_use' || !has(TOOLS, block.name) || !isObject(block.input)) continue;
    const id = str(block.id);
    const file = str(block.input.file_path);
    if (!id || id.length > MAX_ID_CHARS || !file || file.includes('\0')) continue;
    const op = { id, tool: block.name, file };
    if (block.name === 'Write') {
      const content = str(block.input.content);
      if (content === undefined) continue;
      op.content = eol(content);
    } else {
      const raw = block.name === 'Edit' ? [block.input] : block.input.edits;
      if (!Array.isArray(raw) || raw.length === 0) continue;
      const edits = raw.map(readEdit);
      if (edits.some((e) => e === undefined)) continue;
      op.edits = edits;
    }
    out.push(op);
  }
  return out;
}

/** The tool_use ids a record's `tool_result` blocks report as failed (`is_error`) or as a created file: `{ failed, created }`. */
function resultsOfRecord(record) {
  const failed = [];
  const created = [];
  const blocks = isObject(record) && isObject(record.message) && Array.isArray(record.message.content) ? record.message.content : [];
  for (const block of blocks) {
    if (!isObject(block) || block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue;
    if (block.is_error === true) failed.push(block.tool_use_id);
    else if (isObject(record.toolUseResult) && record.toolUseResult.type === 'create') created.push(block.tool_use_id);
  }
  return { failed, created };
}

/**
 * Lines added and removed by one call, as `{ add, del }` (the header pill counts per call, like the group header of the transcript). A
 * `Write` adds every line of its content. Each edit of an `Edit` or `MultiEdit` removes the lines of `old_string` and adds those of
 * `new_string`, after the lines both share at the start and at the end are left out (an edit that repeats its context lines counts only
 * what changed); `replace_all` counts once. O(length of the call's text).
 */
function countsOfCall(op) {
  if (isWrite(op)) return { add: linesOfText(op.content).length, del: 0 };
  let add = 0;
  let del = 0;
  for (const e of op.edits) {
    const a = linesOfText(e.o);
    const b = linesOfText(e.n);
    let head = 0;
    while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
    let tail = 0;
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
    del += a.length - head - tail;
    add += b.length - head - tail;
  }
  return { add, del };
}

const MAYBE_CALL = /"tool_use"/;
const MAYBE_RESULT = /"tool_result"/;

/**
 * Takes transcript lines one by one and keeps a small record of each call: `{ id, tool, file, add, del, off, len }` (`add` and `del` the lines
 * it adds and removes, see `countsOfCall`; `off` and `len` are the byte position of its line). Its text is not kept: `loadOps` reads it again when a diff is asked for. Memory O(calls), not O(file).
 */
class Collector {
  constructor(source) {
    this.source = source;
    this.ops = [];
    this.failed = new Set();
    this.created = new Set();
  }

  /** `text` is the line, `off` and `len` its position in bytes. A line is parsed only when it names `tool_use` or `tool_result`. */
  add(text, off, len) {
    const call = MAYBE_CALL.test(text);
    if (!call && !MAYBE_RESULT.test(text)) return;
    let record;
    try {
      record = JSON.parse(text);
    } catch {
      return;
    }
    if (call) {
      for (const op of opsOfRecord(record)) this.ops.push({ id: op.id, tool: op.tool, file: op.file, ...countsOfCall(op), off, len });
    } else {
      const got = resultsOfRecord(record);
      got.failed.forEach((id) => this.failed.add(id));
      got.created.forEach((id) => this.created.add(id));
    }
  }

  result() {
    return { ops: this.ops, failed: this.failed, created: this.created, source: this.source };
  }
}

/** A source of line text by position: `open()` resolves `{ read(off, len), close() }`. */
const memorySource = (buffer) => ({
  open: async () => ({ read: async (off, len) => buffer.toString('utf8', off, off + len), close: async () => undefined }),
});

const fileSource = (file) => ({
  open: async () => {
    const handle = await fs.promises.open(file, 'r');
    return {
      read: async (off, len) => {
        const buf = Buffer.alloc(len);
        const { bytesRead } = await handle.read(buf, 0, len, off);
        return buf.toString('utf8', 0, bytesRead);
      },
      close: () => handle.close().catch(() => undefined),
    };
  },
});

/** The calls of an array of transcript lines, with an in-memory source (used by the tests and for small inputs). */
function collect(lines) {
  const buffer = Buffer.from(lines.join('\n'));
  const c = new Collector(memorySource(buffer));
  let off = 0;
  for (const line of lines) {
    const len = Buffer.byteLength(line);
    c.add(line, off, len);
    off += len + 1;
  }
  return c.result();
}

/**
 * Lines of `file` as `{ text, off, len }`, streamed: a line over `maxRecordBytes` is skipped (see MAX_RECORD_BYTES) and the rest read on.
 * No limit on the size of the file. Memory O(record + chunk), time O(bytes from `start`, the first byte of a line). `open` marks the last line when its
 * line break is not there yet.
 */
async function* linesOf(file, { signal, maxRecordBytes = MAX_RECORD_BYTES, start: from = 0 } = {}) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const buf = Buffer.alloc(CHUNK_BYTES);
    let pending = [];
    let size = 0;
    let skipping = false;
    let lineStart = from;
    let base = from;
    for (;;) {
      if (signal && signal.aborted) return;
      const { bytesRead } = await handle.read(buf, 0, CHUNK_BYTES, base);
      if (bytesRead === 0) break;
      let start = 0;
      for (let i = 0; i < bytesRead; i += 1) {
        if (buf[i] !== 10) continue;
        if (!skipping && size + (i - start) <= maxRecordBytes) {
          pending.push(Buffer.from(buf.subarray(start, i)));
          const bytes = Buffer.concat(pending);
          yield { text: bytes.toString('utf8'), off: lineStart, len: bytes.length };
        }
        pending = [];
        size = 0;
        skipping = false;
        start = i + 1;
        lineStart = base + i + 1;
      }
      if (start < bytesRead && !skipping) {
        size += bytesRead - start;
        if (size > maxRecordBytes) {
          skipping = true;
          pending = [];
        } else {
          pending.push(Buffer.from(buf.subarray(start, bytesRead)));
        }
      }
      base += bytesRead;
    }
    if (!skipping && size > 0) {
      const bytes = Buffer.concat(pending);
      yield { text: bytes.toString('utf8'), off: lineStart, len: bytes.length, open: true };
    }
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** The calls of the transcript `file`, streamed; an unreadable file resolves an empty result. O(bytes read). */
async function scanTranscript(file, { signal, maxRecordBytes } = {}) {
  const c = new Collector(fileSource(file));
  try {
    for await (const { text, off, len } of linesOf(file, { signal, maxRecordBytes })) c.add(text, off, len);
  } catch {
    return new Collector(fileSource(file)).result();
  }
  return c.result();
}

/** True when `text` is a whole record: a line whose end is still being written does not parse. */
function isWhole(text) {
  try {
    return isObject(JSON.parse(text));
  } catch {
    return false;
  }
}

/**
 * The calls of one transcript that grows: `read()` gives what `scanTranscript` gives, but each read takes only the bytes added since the last one. A file that
 * shrank, or whose bytes before the read position differ (a rewrite), is read from its start. One read at a time. Time O(new bytes), memory O(calls).
 */
class EditScan {
  constructor(file) {
    this.file = file;
    this.busy = Promise.resolve();
    this.reset();
  }

  reset() {
    this.collector = new Collector(fileSource(this.file));
    this.offset = 0;
    this.mark = Buffer.alloc(0);
  }

  read(options) {
    const run = this.busy.then(() => this.readOnce(options));
    this.busy = run.catch(() => undefined);
    return run;
  }

  async readOnce({ signal } = {}) {
    try {
      if (!await this.sameFile()) this.reset();
      for await (const { text, off, len, open } of linesOf(this.file, { signal, start: this.offset })) {
        // The end of the file can be a record still being written: it is read again next time.
        if (open && !isWhole(text)) break;
        this.collector.add(text, off, len);
        this.offset = off + len + (open ? 0 : 1);
      }
      this.mark = await this.before(this.offset);
    } catch {
      this.reset();
    }
    return this.collector.result();
  }

  async before(at) {
    const handle = await fs.promises.open(this.file, 'r');
    try {
      return await bytesBefore(handle, at);
    } finally {
      await handle.close();
    }
  }

  /** Whether what was read is still there. A shorter file gives fewer bytes, which differ. O(1). */
  async sameFile() {
    return this.offset === 0 || this.mark.equals(await this.before(this.offset));
  }
}

// ---------- the plan: calls grouped by file ----------

const KEY_FOLD = (p) => p;

/**
 * The calls of a session grouped by file: `{ files: Map<absolute path, { path, inside, ops }>, byId: Map<id, { group, index }>, source }`.
 * A failed call (the tool reported an error: refused, or no match) is left out, it changed nothing. A relative path is read against
 * `cwd`. `inside` is true when the path lies in one of `roots` (lexically; the disk read checks `realpath` again). O(calls).
 */
function plan(scan, { cwd, roots, fold = KEY_FOLD } = {}) {
  const files = new Map();
  const byId = new Map();
  for (const call of scan.ops) {
    if (scan.failed.has(call.id) || byId.has(call.id)) continue;
    const abs = path.isAbsolute(call.file) ? path.normalize(call.file) : ids.isAbsolutePath(cwd) ? path.resolve(cwd, call.file) : undefined;
    if (!abs || !ids.isAbsolutePath(abs)) continue;
    const key = fold(abs);
    let group = files.get(key);
    if (!group) {
      group = { path: abs, inside: (roots || []).some((r) => ids.isInside(abs, r)), ops: [] };
      files.set(key, group);
    }
    group.ops.push({ ...call, created: scan.created.has(call.id) });
    byId.set(call.id, { group, index: group.ops.length - 1 });
  }
  return { files, byId, source: scan.source };
}

/**
 * The calls of `group` with their text, read again from the source: undefined when a record cannot be read or no longer holds the call
 * (the transcript was rewritten). The text lives only as long as the caller holds the result. O(bytes of the file's calls).
 */
async function loadOps(planned, group) {
  const src = await planned.source.open();
  try {
    const byRecord = new Map();
    const out = [];
    for (const meta of group.ops) {
      let record = byRecord.get(meta.off);
      if (!record) {
        record = new Map();
        try {
          opsOfRecord(JSON.parse(await src.read(meta.off, meta.len))).forEach((op) => record.set(op.id, op));
        } catch {
          return undefined;
        }
        byRecord.set(meta.off, record);
      }
      const full = record.get(meta.id);
      if (!full) return undefined;
      out.push({ ...meta, ...full });
    }
    return out;
  } catch {
    return undefined;
  } finally {
    await src.close();
  }
}

// ---------- states ----------

/**
 * The text of `file` for the disk anchor: undefined when it is missing, not a regular file, over `maxBytes` (a memory safeguard: the file
 * is read whole), or not inside `roots` after realpath, so a link cannot lead out of them.
 */
async function readInside(file, roots, { maxBytes = MAX_STATE_CHARS } = {}) {
  // A file a tool call names, or a link in the session's folder, can lead to a network share: it is touched only when the session's own folder
  // (the first root), the home, or a root written as a share holds it.
  const trusted = [roots[0], os.homedir(), ...roots.filter(isNetworkPath)];
  try {
    const real = await realpathNoShare(file, trusted);
    if (!real) return undefined;
    const realRoots = await Promise.all(roots.map((r) => realpathNoShare(r, trusted).catch(() => undefined)));
    if (!realRoots.some((r) => r !== undefined && ids.isInside(real, r))) return undefined;
    const st = await fs.promises.stat(real);
    if (!st.isFile() || st.size > maxBytes) return undefined;
    return eol(await fs.promises.readFile(real, 'utf8'));
  } catch {
    return undefined;
  }
}

/**
 * The text of the file before the first call of `ops` (`disk` is the text on disk, or undefined): empty when the first call is a `Write`
 * that created the file, the disk text with every call undone when there is no `Write` in the session and the undo is verified, else undefined.
 */
function* startSteps(ops, disk) {
  const first = ops[0];
  if (isWrite(first)) return first.created ? '' : undefined;
  if (disk === undefined || ops.some(isWrite)) return undefined;
  let cur = disk;
  for (let i = ops.length - 1; i >= 0 && cur !== undefined; i -= 1) cur = yield* undoSteps(cur, ops[i]);
  if (cur === undefined) return undefined;
  let again = cur;
  for (let i = 0; i < ops.length && again !== undefined; i += 1) again = yield* applySteps(again, ops[i]);
  return again === disk ? cur : undefined;
}

const startOf = (ops, disk) => finish(startSteps(ops, disk));

/**
 * `{ before, after }` for calls `from` to `to` of `ops` (the same index for one call, 0 and the last for the whole session), or undefined
 * when they cannot be rebuilt. It starts at the last `Write` before `from`, so only the calls since then are applied.
 * O(calls x length), and every step is bounded by MAX_STATE_CHARS.
 */
function* betweenSteps(ops, from, to, disk) {
  let lastWrite = -1;
  for (let i = from - 1; i >= 0 && lastWrite < 0; i -= 1) if (isWrite(ops[i])) lastWrite = i;
  let cur = lastWrite >= 0 ? ops[lastWrite].content : yield* startSteps(ops, disk);
  for (let at = lastWrite >= 0 ? lastWrite + 1 : 0; at < from && cur !== undefined; at += 1) cur = yield* applySteps(cur, ops[at]);
  if (cur === undefined) return undefined;
  const before = cur;
  for (let i = from; i <= to && cur !== undefined; i += 1) cur = yield* applySteps(cur, ops[i]);
  return cur === undefined ? undefined : { before, after: cur };
}

const between = (ops, from, to, disk) => finish(betweenSteps(ops, from, to, disk));

/** True when the diff of calls from `from` needs the disk text: the first call is an edit and the session has no Write of the file. */
const needsDisk = (ops) => !ops.some(isWrite);

/** The tool's own text of call `op` as a pair: the fallback when a file cannot be rebuilt. */
function snippetOf(op) {
  if (op.edits) return { before: op.edits.map((e) => e.o).join('\n'), after: op.edits.map((e) => e.n).join('\n') };
  return { before: '', after: op.content };
}

/**
 * The diff of call `id`: `{ file, before, after, mode }` with `mode` `full` (rebuilt: the file before and after the call) or `snippet`
 * (the tool's own text). `readDisk(path)` gives the disk text (see `readInside`) and is called only when it is needed. Resolves undefined
 * for an id the session has no change for, when the transcript no longer holds the call, or once `signal` is aborted.
 */
async function diffOfCall(planned, id, { readDisk = () => undefined, signal } = {}) {
  const hit = planned.byId.get(id);
  const ops = hit ? await loadOps(planned, hit.group) : undefined;
  if (!ops) return undefined;
  const disk = needsDisk(ops) && hit.group.inside ? await readDisk(hit.group.path) : undefined;
  const full = await cooperate(betweenSteps(ops, hit.index, hit.index, disk), signal);
  if (signal && signal.aborted) return undefined;
  if (full) return { file: hit.group.path, ...full, mode: 'full' };
  return { file: hit.group.path, ...snippetOf(ops[hit.index]), mode: 'snippet' };
}

/** The diff of the whole session for `group` (first call to last), the same shape; a file that cannot be rebuilt gives the last call's snippet. */
async function diffOfFile(planned, group, { readDisk = () => undefined, signal } = {}) {
  const ops = await loadOps(planned, group);
  if (!ops) return undefined;
  const disk = needsDisk(ops) && group.inside ? await readDisk(group.path) : undefined;
  const full = await cooperate(betweenSteps(ops, 0, ops.length - 1, disk), signal);
  if (signal && signal.aborted) return undefined;
  if (full) return { file: group.path, ...full, mode: 'full' };
  return { file: group.path, ...snippetOf(ops[ops.length - 1]), mode: 'snippet' };
}

/**
 * `{ path, name, calls, status, id, lastId, added, removed }` of each file of the plan, in order of first change: `A` when the first call
 * created it, else `M`; `added` and `removed` are the sums of the counts of its calls. O(calls).
 */
function listFiles(planned) {
  return [...planned.files.values()].map((group) => {
    const first = group.ops[0];
    return {
      path: group.path, name: path.basename(group.path), calls: group.ops.length, status: first.tool === 'Write' && first.created ? 'A' : 'M',
      id: first.id, lastId: group.ops[group.ops.length - 1].id,
      added: group.ops.reduce((n, op) => n + op.add, 0), removed: group.ops.reduce((n, op) => n + op.del, 0),
    };
  });
}

/** `{ files, added, removed }` of the whole plan: the figures of the header pill, the sum over `listFiles`. Zeros for no call. O(calls). */
function summary(planned) {
  const list = listFiles(planned);
  return { files: list.length, added: list.reduce((n, f) => n + f.added, 0), removed: list.reduce((n, f) => n + f.removed, 0) };
}

module.exports = {
  MAX_STATE_CHARS, MAX_RECORD_BYTES, TOOLS,
  applyEdit, undoEdit, opsOfRecord, resultsOfRecord, Collector, collect, linesOf, scanTranscript, EditScan, plan, loadOps, readInside, startOf, between, snippetOf,
  diffOfCall, diffOfFile, listFiles, summary, countsOfCall,
};
