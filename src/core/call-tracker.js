'use strict';
// The open tool calls of ONE transcript file, tracked over the whole file (no `vscode` import). A tail window cannot prove that nothing
// else is open, and "nothing else is open" is what lets a card offer a key, so the file is read from its start once and then only what was
// appended. Anything that was not fully read is reported: a line over the cap or damaged (for good, until the file is rewritten) and a last
// line still being written (for this read). Time O(appended bytes) per read, memory O(one line + open calls + resolved calls, each an id,
// a fingerprint and two times).
const { openRegular, readLines } = require('./util');
const { blocksOf, fingerprint } = require('./pending-call');
const { LIMITS } = require('./hook-protocol');

/** How many bytes before the read position tell an append from a rewrite. */
const MARK_BYTES = 128;

async function bytesBefore(handle, at) {
  const buffer = Buffer.alloc(Math.min(at, MARK_BYTES));
  const { bytesRead } = await handle.read(buffer, 0, buffer.length, at - buffer.length);
  return buffer.subarray(0, bytesRead);
}

class CallTracker {
  /** `side`: a sub-agent's file, where every record is a sidechain record. `maxLineBytes` is a test seam. */
  constructor(file, { side = false, maxLineBytes = LIMITS.REQUEST_BYTES } = {}) {
    this.file = file;
    this.side = side;
    this.maxLineBytes = maxLineBytes;
    this.queue = Promise.resolve();
    this.reset();
  }

  reset() {
    this.offset = 0;
    this.size = 0;
    this.mark = Buffer.alloc(0);
    this.open = new Map();
    this.done = new Set();
    /** Resolved calls, `{ id, fingerprint, at, doneAt }` (record times, epoch ms, or undefined): which twins a hook request could have been about. */
    this.resolved = new Map();
    this.damaged = false;
  }

  take(line) {
    if (!line) return;
    if (!line.startsWith('{') || !line.endsWith('}')) {
      this.damaged = true;
      return;
    }
    if (!line.includes('"tool_use"') && !line.includes('"tool_result"')) return;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      this.damaged = true;
      return;
    }
    const time = Date.parse(record.timestamp);
    const at = Number.isFinite(time) ? time : undefined;
    for (const block of blocksOf(record, this.side)) {
      if (block.type === 'tool_use' && typeof block.id === 'string' && block.id && typeof block.name === 'string' && block.name && !this.done.has(block.id)) {
        this.open.set(block.id, { id: block.id, name: block.name, input: block.input, at });
      } else if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
        const was = this.open.get(block.tool_use_id);
        if (was) {
          const input = was.input && typeof was.input === 'object' && !Array.isArray(was.input) ? was.input : {};
          this.resolved.set(was.id, { id: was.id, fingerprint: fingerprint(was.name, input), at: was.at, doneAt: at });
        }
        this.open.delete(block.tool_use_id);
        this.done.add(block.tool_use_id);
      }
    }
  }

  /** Read what was appended. Resolves `{ calls, complete }`; rejects when the file cannot be read. Reads of one tracker run one after the other. */
  read() {
    const run = this.queue.catch(() => undefined).then(() => this.readOnce());
    this.queue = run;
    return run;
  }

  async readOnce() {
    const handle = await openRegular(this.file);
    let streaming = false;
    try {
      const { size } = await handle.stat();
      if (size < this.offset || !this.mark.equals(await bytesBefore(handle, this.offset))) this.reset();
      this.size = size;
      if (size > this.offset) {
        const state = {};
        let held;
        streaming = true;
        for await (const line of readLines(this.file, { handle, start: this.offset, end: size, maxLineBytes: this.maxLineBytes, state })) {
          this.take(held);
          held = line;
        }
        // The last line counts only when its line break was there; one still being written is read again next time.
        if (state.offset === size) this.take(held);
        if (state.skipped) this.damaged = true;
        this.offset = state.offset;
        const after = await openRegular(this.file);
        try {
          this.mark = await bytesBefore(after, this.offset);
        } finally {
          await after.close();
        }
      }
    } catch (e) {
      // Half a read leaves no trustworthy state.
      this.reset();
      throw e;
    } finally {
      if (!streaming) await handle.close();
    }
    return { calls: [...this.open.values()], resolved: [...this.resolved.values()], complete: !this.damaged && this.offset === this.size };
  }
}

module.exports = { CallTracker, MARK_BYTES, bytesBefore };
