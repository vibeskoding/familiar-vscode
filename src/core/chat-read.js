'use strict';
// Reads one transcript record for the chat history text index (no `vscode` import) without ever holding picture bytes. A message with
// pictures is one jsonl line that holds them as base64 and can be many megabytes. A short line is parsed as it is and its image blocks
// are emptied. A long line is read in chunks of CHUNK_BYTES through a filter that drops every run of RUN_MIN or more base64 characters
// (a picture's `data`, never prose), so at most one chunk of picture bytes exists at a time and the kept text (the line minus its
// pictures) is parsed. Complexity: O(bytes of the line) time, O(CHUNK_BYTES + kept bytes) space; the kept bytes are the text of the message.
const { stripImages } = require('./transcript-images');

/** Lines up to this size are read whole. */
const WHOLE_BYTES = 262144;
const CHUNK_BYTES = 262144;
/** A run of base64 characters this long is a picture, not text. */
const RUN_MIN = 2048;
const BACKSLASH = 0x5c;

/** True for the characters of the base64 alphabet. */
const isBase64 = (b) => (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a) || (b >= 0x30 && b <= 0x39) || b === 0x2b || b === 0x2f || b === 0x3d;

/** A filter that copies bytes and drops long base64 runs; `push(chunk)` returns the bytes to keep so far, `end()` the rest. State survives across chunks. */
class RunFilter {
  constructor() {
    this.pending = [];
    this.dropping = false;
    this.escaped = false;
  }

  push(chunk) {
    const out = [];
    let keepFrom = 0;
    const flushKept = (to) => {
      if (to > keepFrom) out.push(Buffer.from(chunk.subarray(keepFrom, to)));
    };
    for (let i = 0; i < chunk.length; i += 1) {
      const b = chunk[i];
      const ok = !this.escaped && isBase64(b);
      this.escaped = !this.escaped && b === BACKSLASH;
      if (this.dropping) {
        if (ok) {
          keepFrom = i + 1;
          continue;
        }
        this.dropping = false;
        keepFrom = i;
      }
      if (ok) {
        this.pending.push(b);
        if (this.pending.length >= RUN_MIN) {
          // The run is a picture: what came before it stays, the run itself goes.
          flushKept(i + 1 - this.pending.length < keepFrom ? keepFrom : i + 1 - this.pending.length);
          this.dropping = true;
          this.pending = [];
          keepFrom = i + 1;
        }
      } else {
        this.pending = [];
      }
    }
    if (!this.dropping) flushKept(chunk.length);
    return Buffer.concat(out);
  }
}

/**
 * The record at `off`, `len` bytes of the file behind `handle`, parsed, with its pictures emptied; undefined for a line that is not JSON.
 * A run that starts in an earlier chunk of a kept part is kept whole (it was shorter than RUN_MIN when the chunk ended).
 */
async function readRecord(handle, off, len) {
  try {
    if (len <= WHOLE_BYTES) {
      const buf = Buffer.alloc(len);
      const { bytesRead } = await handle.read(buf, 0, len, off);
      return stripImages(JSON.parse(buf.toString('utf8', 0, bytesRead)));
    }
    const filter = new RunFilter();
    const kept = [];
    const chunk = Buffer.alloc(CHUNK_BYTES);
    for (let at = 0; at < len; at += CHUNK_BYTES) {
      const want = Math.min(CHUNK_BYTES, len - at);
      const { bytesRead } = await handle.read(chunk, 0, want, off + at);
      if (!bytesRead) break;
      kept.push(filter.push(chunk.subarray(0, bytesRead)));
    }
    return stripImages(JSON.parse(Buffer.concat(kept).toString('utf8')));
  } catch {
    return undefined;
  }
}

module.exports = { readRecord, RunFilter, WHOLE_BYTES, CHUNK_BYTES, RUN_MIN };
