'use strict';
// The records at the end of a session's transcript, read incrementally and in pieces (no `vscode` import). A message with pictures is one
// transcript line that holds the pictures as base64, so a line can be many megabytes: it is never held whole. A line up to FULL_LINE_BYTES is parsed
// as usual; a longer one is classified from its first HEAD_BYTES and its last TAIL_BYTES (the type, the first content block, the flags and the
// timestamp the CLI writes after the content) and its middle is skipped. The reader remembers how far it has read, so each poll reads only what
// was appended: a huge line already counted is never read again. A file that was rewritten instead of appended to (restored, replaced, synced) is noticed by the bytes just
// before the old position, checked on every poll, and read again from the start. Memory is O(chunk + window), time O(appended bytes + MARK_BYTES) per poll.
const { openRegular } = require('./util');

const CHUNK_BYTES = 65536;
const HEAD_BYTES = 8192;
const TAIL_BYTES = 8192;
const FULL_LINE_BYTES = 1048576;
/** Technical safeguard, not a product limit: how far back the start of the first line of the window is looked for (so a damaged file cannot make the first read endless). */
const MAX_BACK_BYTES = 1024 * 1024 * 1024;
const NEWLINE = 0x0a;
/** How many bytes before the read position are kept to tell an append from a rewrite (a transcript line ends with its uuid and time, so a rewrite differs there). */
const MARK_BYTES = 128;

const decode = (raw) => {
  try {
    return JSON.parse(`"${raw}"`);
  } catch {
    return raw;
  }
};

/** The record a line too long to hold stands for: what `input-probe.inputKind` and the counters read, taken from the line's head and tail. O(HEAD + TAIL). */
function summarise(head, tail) {
  const type = /"type":"(user|assistant|system|queue-operation|summary)"/.exec(head);
  const stamp = /"timestamp":"([^"]+)"/.exec(tail) || /"timestamp":"([^"]+)"/.exec(head);
  const uuid = /"uuid":"([0-9A-Za-z-]{1,64})"/.exec(tail) || /"uuid":"([0-9A-Za-z-]{1,64})"/.exec(head);
  const flag = (name) => new RegExp(`"${name}":true`).test(head) || new RegExp(`"${name}":true`).test(tail);
  const record = { type: type ? type[1] : undefined, timestamp: stamp ? stamp[1] : undefined, oversize: true };
  if (uuid) record.uuid = uuid[1];
  if (flag('isSidechain')) record.isSidechain = true;
  if (flag('isMeta')) record.isMeta = true;
  if (/"rowSource":"harness"/.test(head) || /"rowSource":"harness"/.test(tail)) record.rowSource = 'harness';
  const operation = /"operation":"(\w+)"/.exec(head);
  if (operation) record.operation = operation[1];
  if (/"type":"queued_command"/.test(head)) {
    const mode = /"commandMode":"([a-z-]+)"/.exec(head) || /"commandMode":"([a-z-]+)"/.exec(tail);
    const prompt = /"prompt":"((?:[^"\\]|\\.)*)/.exec(head);
    // A line this long holds pictures: a task notification never does, so a mode that neither end shows is read as a person's.
    record.type = 'attachment';
    record.attachment = { type: 'queued_command', commandMode: mode ? mode[1] : 'prompt', prompt: prompt ? decode(prompt[1]) : '' };
    return record;
  }
  // A tool result names its call before its content (the CLI's usual order); one that names it after cannot be told from its two ends.
  const result = /"content":\[\{(?:"type":"tool_result",)?"tool_use_id":"([A-Za-z0-9_-]{1,128})"/.exec(head);
  if (result) record.resultOf = result[1];
  const string = /"content":"((?:[^"\\]|\\.)*)/.exec(head);
  const block = /"content":\[\{"type":"(\w+)"/.exec(head);
  if (record.type === 'user' || record.type === 'assistant') {
    if (string) record.message = { role: record.type, content: decode(string[1]) };
    else if (block) {
      const first = block[1] === 'text' ? { type: 'text', text: decode(((/"text":"((?:[^"\\]|\\.)*)/.exec(head) || [])[1]) || '') } : { type: block[1] };
      record.message = { role: record.type, content: [first] };
    }
  }
  return record;
}

class RecordTail {
  /**
   * `file`: the transcript; `windowBytes`: how much of the end is kept (a record stays while any part of it is inside); `open` is a test seam
   * (it resolves a handle with `stat` and `read`).
   */
  constructor(file, { windowBytes = 262144, open = openRegular } = {}) {
    this.file = file;
    this.windowBytes = windowBytes;
    this.open = open;
    this.reset();
  }

  reset() {
    this.scanned = undefined;
    this.records = [];
    this.line = undefined;
    this.mark = undefined;
  }

  /** The bytes of the file just before position `at` (at most MARK_BYTES). */
  async bytesBefore(handle, at) {
    const from = Math.max(0, at - MARK_BYTES);
    const buffer = Buffer.alloc(at - from);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, from);
    return buffer.subarray(0, bytesRead);
  }

  /**
   * Whether what was read is still there: the file did not shrink and the bytes before the read position are the same. Checked on every read, not only
   * when the stat changed: a same-size rewrite within the file system's timestamp granularity (Windows) keeps size and times. O(MARK_BYTES).
   */
  async sameFile(handle, size) {
    if (size < this.scanned) return false;
    return !this.mark || this.mark.equals(await this.bytesBefore(handle, this.scanned));
  }

  /** The start of the line that contains byte `at`, found by reading backwards in chunks; the start of the file when there is none (or the search bound is reached: then the first partial line is skipped). */
  async lineStart(handle, at) {
    let start = at;
    const floor = Math.max(0, at - MAX_BACK_BYTES);
    const chunk = Buffer.alloc(CHUNK_BYTES);
    while (start > floor) {
      const from = Math.max(floor, start - CHUNK_BYTES);
      const { bytesRead } = await handle.read(chunk, 0, start - from, from);
      const found = chunk.subarray(0, bytesRead).lastIndexOf(NEWLINE);
      if (found >= 0) return { start: from + found + 1, whole: true };
      start = from;
    }
    return { start, whole: floor === 0 };
  }

  begin(start, whole) {
    this.line = { start, length: 0, head: Buffer.alloc(0), tail: Buffer.alloc(0), parts: [], whole };
  }

  /** Add `piece` of the open line: its head and tail are kept, and its bytes too while the line is short. */
  feed(piece) {
    const line = this.line;
    if (line.head.length < HEAD_BYTES) line.head = Buffer.concat([line.head, piece.subarray(0, HEAD_BYTES - line.head.length)]);
    line.tail = piece.length >= TAIL_BYTES ? Buffer.from(piece.subarray(piece.length - TAIL_BYTES)) : Buffer.concat([line.tail, piece]).subarray(-TAIL_BYTES);
    if (line.parts && line.length + piece.length <= FULL_LINE_BYTES) line.parts.push(Buffer.from(piece));
    else line.parts = undefined;
    line.length += piece.length;
  }

  /** The line is complete (it ended at `end`): parse it, or summarise it when it was too long to hold. */
  finish(end) {
    const line = this.line;
    this.line = undefined;
    if (!line.whole || line.length === 0) return;
    let record;
    if (line.parts) {
      const text = Buffer.concat(line.parts).toString('utf8');
      if (!text.startsWith('{')) return;
      try {
        record = JSON.parse(text);
      } catch {
        return;
      }
    } else {
      record = summarise(line.head.toString('utf8'), line.tail.toString('utf8'));
    }
    if (record && typeof record === 'object') this.records.push({ start: line.start, end, record });
  }

  /** Read what was appended since the last call, from `from` to `size`, in chunks. */
  async scan(handle, from, size) {
    const chunk = Buffer.alloc(CHUNK_BYTES);
    let at = from;
    while (at < size) {
      const { bytesRead } = await handle.read(chunk, 0, Math.min(CHUNK_BYTES, size - at), at);
      if (!bytesRead) break;
      let begin = 0;
      for (;;) {
        const nl = chunk.subarray(begin, bytesRead).indexOf(NEWLINE);
        if (nl < 0) break;
        this.feed(chunk.subarray(begin, begin + nl));
        this.finish(at + begin + nl + 1);
        begin += nl + 1;
        this.begin(at + begin, true);
      }
      if (begin < bytesRead) this.feed(chunk.subarray(begin, bytesRead));
      at += bytesRead;
    }
    this.scanned = at;
  }

  /** The records of the window: parsed objects, in file order; a line too long to hold is a summary with `oversize: true`. A damaged line is skipped. */
  read() {
    // Two reads at once would share the open line: they run one after the other.
    const run = (this.busy || Promise.resolve()).catch(() => undefined).then(() => this.readOnce());
    this.busy = run;
    return run;
  }

  async readOnce() {
    const handle = await this.open(this.file);
    try {
      const { size } = await handle.stat();
      if (this.scanned !== undefined && !(await this.sameFile(handle, size))) this.reset();
      if (this.scanned === undefined) {
        const found = await this.lineStart(handle, Math.max(0, size - this.windowBytes));
        this.begin(found.start, found.whole);
        this.scanned = found.start;
      }
      const seen = this.scanned;
      if (size > this.scanned) await this.scan(handle, this.scanned, size);
      if (this.scanned !== seen || !this.mark) this.mark = await this.bytesBefore(handle, this.scanned);
      // What was appended since the last read is returned even when it already left the window (a busy turn can write more than the window between
      // two polls): the caller sees every record once.
      const floor = Math.min(size - this.windowBytes, seen);
      this.records = this.records.filter((r) => r.end > floor);
      return this.records.map((r) => r.record);
    } finally {
      await handle.close();
    }
  }
}

module.exports = { RecordTail, summarise, CHUNK_BYTES, HEAD_BYTES, TAIL_BYTES, FULL_LINE_BYTES, MARK_BYTES };
