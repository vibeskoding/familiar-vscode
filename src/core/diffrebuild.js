'use strict';
// Before and after text of the files a session edited, rebuilt from the tool calls in its transcript (epic E6; no `vscode` import).
// Everything here comes from an untrusted file: the transcript names the files, the strings and the order. The module reads the
// transcript as a stream with a cap on a record and on the whole scan, keeps a bounded number of calls and a bounded number of
// characters, and reads a file of the folder only when it lies inside the roots the caller names (after `realpath`). It never writes.
//
// What is known about a file, and how: a `Write` gives the whole content. An `Edit` or `MultiEdit` changes the content known at that
// point. When the first call on a file is an edit and no `Write` of the file is in the session, the file on disk is the state after
// the last call, so the calls are undone from the end; the result is trusted only if applying them again gives the disk text back.
// Where none of this works, `snippetOf` gives the tool's own `old_string` and `new_string`, and the caller says so in the title.
// Line endings are read as `\n` on both sides (the tool strings, `Write` content and the disk text), so a CRLF file matches.
const fs = require('fs');
const path = require('path');
const ids = require('./ids');

/** At most this many characters of one side of a diff (about 1 MB of text). */
const MAX_CONTENT_CHARS = 1000000;
/** Calls kept per file; a later call is listed but has no chain, so it opens as a snippet. */
const MAX_OPS_PER_FILE = 200;
/** Files kept per session, and calls kept in all. */
const MAX_FILES = 2000;
const MAX_OPS = 5000;
/** Characters of tool text kept in all; a call over the budget keeps no text (it opens as a cut snippet). */
const MAX_RETAINED_CHARS = 64000000;
/** A transcript record over this many bytes is skipped (an image or a huge result), the scan reads at most MAX_SCAN_BYTES. */
const MAX_RECORD_BYTES = 8 * 1024 * 1024;
const MAX_SCAN_BYTES = 256 * 1024 * 1024;
const CHUNK_BYTES = 256 * 1024;
const MAX_ID_CHARS = 80;
const MAX_EDITS_PER_CALL = 200;
/** The tools whose calls change a file. */
const TOOLS = Object.freeze({ Edit: 'edit', MultiEdit: 'edit', Write: 'write' });

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : undefined);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
/** `\r\n` read as `\n`. */
const eol = (s) => s.replace(/\r\n/g, '\n');

// ---------- applying and undoing one edit ----------

/** `{ o, n, all }` of the raw `edit` object, or undefined when its strings are missing. */
function readEdit(edit) {
  if (!isObject(edit)) return undefined;
  const o = str(edit.old_string);
  const n = str(edit.new_string);
  if (o === undefined || n === undefined) return undefined;
  return { o: eol(o), n: eol(n), all: edit.replace_all === true };
}

const countIn = (text, part) => {
  const first = text.indexOf(part);
  if (first < 0) return 0;
  return text.indexOf(part, first + part.length) < 0 ? 1 : 2;
};

/** `content` with edit `e` applied, or undefined when it does not apply cleanly (text not found, or not unique without `all`). O(length). */
function applyEdit(content, e) {
  if (e.o === '') return content === '' ? e.n : undefined;
  const found = countIn(content, e.o);
  if (found === 0 || (found > 1 && !e.all)) return undefined;
  if (e.all) return content.split(e.o).join(e.n);
  const at = content.indexOf(e.o);
  return content.slice(0, at) + e.n + content.slice(at + e.o.length);
}

/** `content` with edit `e` undone (its new text put back to the old), or undefined when that is not certain. O(length). */
function undoEdit(content, e) {
  if (e.n === '') return undefined;
  const found = countIn(content, e.n);
  if (found === 0 || (found > 1 && !e.all)) return undefined;
  if (e.all) return content.split(e.n).join(e.o);
  const at = content.indexOf(e.n);
  return content.slice(0, at) + e.o + content.slice(at + e.n.length);
}

/** `content` after call `op` (a `Write` replaces it; an edit call applies its edits in order), or undefined. O(edits x length). */
function applyOp(content, op) {
  if (op.content !== undefined && op.edits === undefined) return op.content;
  if (!op.edits || content === undefined) return undefined;
  let cur = content;
  for (const e of op.edits) {
    cur = applyEdit(cur, e);
    if (cur === undefined) return undefined;
  }
  return cur;
}

/** `content` with every edit of `op` undone, last first, or undefined. */
function undoOp(content, op) {
  if (!op.edits) return undefined;
  let cur = content;
  for (let i = op.edits.length - 1; i >= 0 && cur !== undefined; i -= 1) cur = undoEdit(cur, op.edits[i]);
  return cur;
}

// ---------- reading the calls ----------

/**
 * The calls of one transcript record (a parsed line): an array of `{ id, tool, file, edits | content }` for each `Edit`, `MultiEdit`
 * and `Write` block, with the text normalised and capped. A block that is not well formed is skipped.
 */
function opsOfRecord(record) {
  const blocks = isObject(record) && isObject(record.message) && Array.isArray(record.message.content) ? record.message.content : [];
  const out = [];
  for (const block of blocks) {
    if (!isObject(block) || block.type !== 'tool_use' || !has(TOOLS, block.name) || !isObject(block.input)) continue;
    const id = str(block.id);
    const file = str(block.input.file_path);
    if (!id || id.length > MAX_ID_CHARS || !file || file.length > 4096 || file.includes('\0')) continue;
    const op = { id, tool: block.name, file };
    if (block.name === 'Write') {
      const content = str(block.input.content);
      if (content === undefined) continue;
      op.chars = content.length;
      op.content = eol(content);
    } else {
      const raw = block.name === 'Edit' ? [block.input] : block.input.edits;
      if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_EDITS_PER_CALL) continue;
      const edits = raw.map(readEdit);
      if (edits.some((e) => e === undefined)) continue;
      op.edits = edits;
      op.chars = edits.reduce((sum, e) => sum + e.o.length + e.n.length, 0);
    }
    out.push(op);
  }
  return out;
}

/** The tool_use ids a record's `tool_result` blocks report as failed (`is_error`) or as a created file, as `{ failed, created }` sets. */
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

const MAYBE_CALL = /"tool_use"/;
const MAYBE_RESULT = /"tool_result"/;

/** Takes transcript lines one by one and keeps the changes: `add(line)`, then `result()`. Memory O(kept calls), not O(file). */
class Collector {
  constructor() {
    this.ops = [];
    this.failed = new Set();
    this.created = new Set();
    this.retained = 0;
    this.truncated = false;
  }

  /** A line is parsed only when it names `tool_use` or `tool_result`; a call over a limit is dropped and `truncated` says so. */
  add(line) {
    const call = MAYBE_CALL.test(line);
    if (!call && !MAYBE_RESULT.test(line)) return;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      return;
    }
    if (call) opsOfRecord(record).forEach((op) => this.addOp(op));
    else {
      const got = resultsOfRecord(record);
      got.failed.forEach((id) => this.failed.add(id));
      got.created.forEach((id) => this.created.add(id));
    }
  }

  addOp(op) {
    if (this.ops.length >= MAX_OPS) {
      this.truncated = true;
      return;
    }
    this.retained += op.chars;
    if (this.retained > MAX_RETAINED_CHARS) {
      // The call stays in the list but keeps no text: it opens as a cut snippet.
      this.retained -= op.chars;
      op.chars = 0;
      op.content = op.content === undefined ? undefined : '';
      op.edits = op.edits ? [] : undefined;
      op.dropped = true;
      this.truncated = true;
    }
    this.ops.push(op);
  }

  result() {
    return { ops: this.ops, failed: this.failed, created: this.created, truncated: this.truncated };
  }
}

/** The changes of an array of transcript lines (a convenience over `Collector`). */
function collect(lines) {
  const c = new Collector();
  for (const line of lines) c.add(line);
  return c.result();
}

/** Lines of `file` as an async generator: at most MAX_SCAN_BYTES read, a line over MAX_RECORD_BYTES skipped. Memory O(MAX_RECORD_BYTES + chunk). */
async function* linesOf(file, { signal } = {}) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const buf = Buffer.alloc(CHUNK_BYTES);
    let pending = [];
    let size = 0;
    let skipping = false;
    let read = 0;
    while (read < MAX_SCAN_BYTES) {
      if (signal && signal.aborted) return;
      const { bytesRead } = await handle.read(buf, 0, CHUNK_BYTES, read);
      if (bytesRead === 0) break;
      read += bytesRead;
      let start = 0;
      for (let i = 0; i < bytesRead; i += 1) {
        if (buf[i] !== 10) continue;
        if (!skipping) {
          pending.push(Buffer.from(buf.subarray(start, i)));
          yield Buffer.concat(pending).toString('utf8');
        }
        pending = [];
        size = 0;
        skipping = false;
        start = i + 1;
      }
      if (start < bytesRead && !skipping) {
        size += bytesRead - start;
        if (size > MAX_RECORD_BYTES) {
          skipping = true;
          pending = [];
        } else {
          pending.push(Buffer.from(buf.subarray(start, bytesRead)));
        }
      }
    }
    if (!skipping && size > 0) yield Buffer.concat(pending).toString('utf8');
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** Collect the changes of the transcript `file`, streaming; an unreadable file resolves an empty result. O(bytes read). */
async function scanTranscript(file, { signal } = {}) {
  const c = new Collector();
  try {
    for await (const line of linesOf(file, { signal })) c.add(line);
  } catch {
    return new Collector().result();
  }
  return c.result();
}

// ---------- the plan: calls grouped by file ----------

const KEY_FOLD = (p) => p;

/**
 * The calls of a session grouped by file: `{ files: Map<absolute path, { path, inside, ops: [...] }>, byId: Map<id, { group, index }> }`.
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
      if (files.size >= MAX_FILES) continue;
      group = { path: abs, inside: (roots || []).some((r) => ids.isInside(abs, r)), ops: [] };
      files.set(key, group);
    }
    const op = { ...call, created: scan.created.has(call.id), chained: group.ops.length < MAX_OPS_PER_FILE && !call.dropped };
    group.ops.push(op);
    byId.set(call.id, { group, index: group.ops.length - 1 });
  }
  return { files, byId, truncated: scan.truncated };
}

// ---------- states ----------

/** The text of `file` for the disk anchor: undefined when it is missing, not a regular file, over the cap, or not inside `roots` after realpath. */
async function readInside(file, roots) {
  try {
    const real = await fs.promises.realpath(file);
    const realRoots = await Promise.all(roots.map((r) => fs.promises.realpath(r).catch(() => undefined)));
    if (!realRoots.some((r) => r !== undefined && ids.isInside(real, r))) return undefined;
    const st = await fs.promises.stat(real);
    if (!st.isFile() || st.size > MAX_CONTENT_CHARS * 4) return undefined;
    const text = eol(await fs.promises.readFile(real, 'utf8'));
    return text.length > MAX_CONTENT_CHARS ? undefined : text;
  } catch {
    return undefined;
  }
}

/** The chain of `group`: the calls with a text, in order, up to the first call that has none. */
const chainOf = (group) => {
  const n = group.ops.findIndex((op) => !op.chained);
  return n < 0 ? group.ops.length : n;
};

/**
 * The text of the file before the chain starts (`disk` is the text on disk, or undefined): empty when the first call is a `Write` that
 * created the file, the disk text with every call undone when there is no `Write` in the session and the undo is verified, else undefined.
 */
function startOf(group, disk) {
  const n = chainOf(group);
  if (n === 0) return undefined;
  const first = group.ops[0];
  if (first.content !== undefined && first.edits === undefined) return first.created ? '' : undefined;
  if (disk === undefined || n !== group.ops.length || group.ops.some((op) => op.content !== undefined && op.edits === undefined)) return undefined;
  let cur = disk;
  for (let i = n - 1; i >= 0 && cur !== undefined; i -= 1) cur = undoOp(cur, group.ops[i]);
  if (cur === undefined) return undefined;
  let again = cur;
  for (let i = 0; i < n && again !== undefined; i += 1) again = applyOp(again, group.ops[i]);
  return again === disk ? cur : undefined;
}

/**
 * `{ before, after }` for calls `from` to `to` of `group` (the same index for one call, 0 and the last for the whole session), or
 * undefined when they cannot be rebuilt. The `Write` of the first call that created a file starts it empty. O(calls x length).
 */
function between(group, from, to, disk) {
  const n = chainOf(group);
  if (to >= n) return undefined;
  const lastWrite = (() => {
    for (let i = from - 1; i >= 0; i -= 1) if (group.ops[i].content !== undefined && group.ops[i].edits === undefined) return i;
    return -1;
  })();
  let cur;
  let at;
  if (lastWrite >= 0) {
    cur = group.ops[lastWrite].content;
    at = lastWrite + 1;
  } else {
    cur = startOf(group, disk);
    at = 0;
  }
  for (; at < from && cur !== undefined; at += 1) cur = applyOp(cur, group.ops[at]);
  if (cur === undefined) return undefined;
  const before = cur;
  for (let i = from; i <= to && cur !== undefined; i += 1) cur = applyOp(cur, group.ops[i]);
  if (cur === undefined || before.length > MAX_CONTENT_CHARS || cur.length > MAX_CONTENT_CHARS) return undefined;
  return { before, after: cur };
}

/** True when the first call of the group is an edit and the session has no Write of the file: the case that needs the disk text. */
const needsDisk = (group, from) => {
  if (chainOf(group) === 0) return false;
  for (let i = 0; i < from; i += 1) if (group.ops[i].content !== undefined && group.ops[i].edits === undefined) return false;
  const first = group.ops[0];
  return !(first.content !== undefined && first.edits === undefined);
};

/** The tool's own text of call `op` as a pair, cut at the cap: the fallback when a file cannot be rebuilt. */
function snippetOf(op) {
  let before = '';
  let after = '';
  if (op.edits) {
    before = op.edits.map((e) => e.o).join('\n');
    after = op.edits.map((e) => e.n).join('\n');
  } else {
    after = op.content || '';
  }
  const cut = before.length > MAX_CONTENT_CHARS || after.length > MAX_CONTENT_CHARS || op.dropped === true;
  return { before: before.slice(0, MAX_CONTENT_CHARS), after: after.slice(0, MAX_CONTENT_CHARS), cut };
}

/**
 * The diff of call `id`: `{ file, before, after, mode, cut }` with `mode` `full` (rebuilt: the file before and after the call) or
 * `snippet` (the tool's own text). `readDisk(path)` gives the disk text (see `readInside`) and is called only when it is needed.
 * Resolves undefined for an id the session has no change for.
 */
async function diffOfCall(planned, id, { readDisk = () => undefined } = {}) {
  const hit = planned.byId.get(id);
  if (!hit) return undefined;
  const { group, index } = hit;
  const disk = needsDisk(group, index) && group.inside ? await readDisk(group.path) : undefined;
  const full = group.ops[index].chained ? between(group, index, index, disk) : undefined;
  if (full) return { file: group.path, ...full, mode: 'full', cut: false };
  return { file: group.path, ...snippetOf(group.ops[index]), mode: 'snippet' };
}

/** The diff of the whole session for `group` (first call to last), the same shape; a file that cannot be rebuilt gives the last call's snippet. */
async function diffOfFile(group, { readDisk = () => undefined } = {}) {
  const last = group.ops.length - 1;
  const lastChained = chainOf(group) - 1;
  const disk = group.inside && needsDisk(group, 0) ? await readDisk(group.path) : undefined;
  const full = lastChained === last ? between(group, 0, last, disk) : undefined;
  if (full) return { file: group.path, ...full, mode: 'full', cut: false };
  return { file: group.path, ...snippetOf(group.ops[last]), mode: 'snippet' };
}

/** `{ path, name, calls, status }` of each file of the plan, in order of first change: `A` when the first call created it, else `M`. O(files). */
function listFiles(planned) {
  return [...planned.files.values()].map((group) => {
    const first = group.ops[0];
    const made = first.content !== undefined && first.edits === undefined && first.created === true;
    return { path: group.path, name: path.basename(group.path), calls: group.ops.length, status: made ? 'A' : 'M', id: first.id, lastId: group.ops[group.ops.length - 1].id };
  });
}

module.exports = {
  MAX_CONTENT_CHARS, MAX_OPS_PER_FILE, MAX_FILES, MAX_OPS, MAX_RETAINED_CHARS, MAX_RECORD_BYTES, MAX_SCAN_BYTES, TOOLS,
  applyEdit, undoEdit, opsOfRecord, resultsOfRecord, Collector, collect, linesOf, scanTranscript, plan, readInside, startOf, between, snippetOf,
  diffOfCall, diffOfFile, listFiles,
};
