'use strict';
// Small shared helpers of Familiar's core (no `vscode` import): bounded concurrency, single flight, capped line reading,
// work in chunks that give the event loop a turn between them.
const fs = require('fs');

const MAX_LINE_BYTES = 1024 * 1024;
const LF = 0x0a;

/** `fn` over `items` with at most `limit` calls in flight; results in input order. O(n) time, O(n) space. */
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Resolves on the next turn of the event loop, after the I/O callbacks and timers that are due have run. */
const yieldToLoop = () => new Promise((resolve) => setImmediate(resolve));

/** Throws a RangeError unless `size` is a positive integer: a chunk loop that steps by 0, a negative number or NaN never ends. */
function requireChunkSize(size) {
  if (!Number.isInteger(size) || size < 1) throw new RangeError('the chunk size must be a positive integer');
}

/**
 * `mapLimit`, but in chunks of `chunkSize` items with `yieldToLoop()` between them, so work that never waits for I/O (a pass
 * over cached data) cannot hold the event loop for longer than one chunk. Results in input order, as `mapLimit`; `limit` calls
 * in flight inside a chunk (a chunk is finished before the next starts). O(n) time and space; n / chunkSize event-loop turns.
 * Rejects with a RangeError when `chunkSize` is not a positive integer.
 */
async function mapChunked(items, chunkSize, limit, fn) {
  requireChunkSize(chunkSize);
  const results = new Array(items.length);
  for (let from = 0; from < items.length; from += chunkSize) {
    const part = await mapLimit(items.slice(from, from + chunkSize), limit, (item, i) => fn(item, from + i));
    for (let i = 0; i < part.length; i += 1) results[from + i] = part[i];
    if (from + chunkSize < items.length) await yieldToLoop();
  }
  return results;
}

/** Callers with the same key share one running promise; the key is free again once it settles. */
class SingleFlight {
  constructor() {
    this.running = new Map();
  }

  run(key, fn) {
    let p = this.running.get(key);
    if (!p) {
      p = Promise.resolve().then(fn).finally(() => this.running.delete(key));
      this.running.set(key, p);
    }
    return p;
  }
}

/**
 * True when `dir` is a real folder (not a symbolic link, junction or file) that belongs to this user (POSIX). Folders that
 * other local processes can write to must pass this before Familiar reads or deletes anything in them.
 */
async function isOwnFolder(dir) {
  try {
    const st = await fs.promises.lstat(dir);
    return st.isDirectory() && (typeof process.getuid !== 'function' || st.uid === process.getuid());
  } catch {
    return false;
  }
}

/**
 * Open `file` for reading and resolve its handle only when it is a regular file. Opened `O_NONBLOCK` and `O_NOFOLLOW` where the
 * platform has them (a FIFO would otherwise block a thread of the pool forever, a symbolic link is not followed), then checked
 * with fstat; anything else is closed and rejected with code `ENOTREG`. Windows has no `O_NOFOLLOW`, so there a link is refused by
 * `lstat` first (code `ELOOP`, as the open gives elsewhere). `fsApi` is `fs` or a stand-in with `promises.open`. `constants` is a test seam.
 */
async function openRegular(file, fsApi = fs, constants = fs.constants) {
  const { O_RDONLY, O_NONBLOCK = 0, O_NOFOLLOW = 0 } = constants;
  if (!O_NOFOLLOW) {
    // A stand-in without `lstat`, or a path that cannot be looked at, is left to `open`, which reports its own error.
    const st = fsApi.promises.lstat && await fsApi.promises.lstat(file).catch(() => undefined);
    if (st && st.isSymbolicLink()) throw Object.assign(new Error('a link is not followed'), { code: 'ELOOP' });
  }
  const handle = await fsApi.promises.open(file, O_RDONLY | O_NONBLOCK | O_NOFOLLOW);
  try {
    if (!(await handle.stat()).isFile()) throw Object.assign(new Error('Not a regular file'), { code: 'ENOTREG' });
  } catch (err) {
    await handle.close().catch(() => undefined);
    throw err;
  }
  return handle;
}

/** At most `limit` calls of the returned function run at once, across every caller that shares it. */
function createLimiter(limit) {
  let running = 0;
  const waiting = [];
  const release = () => {
    running -= 1;
    const next = waiting.shift();
    if (next) next();
  };
  return async (fn) => {
    if (running >= limit) await new Promise((resolve) => waiting.push(resolve));
    running += 1;
    try {
      return await fn();
    } finally {
      release();
    }
  };
}

/**
 * Lines of a UTF-8 file, optionally of the byte range `[start, end)`, without buffering a line longer than
 * `maxLineBytes`: such a line is skipped whole. `state.offset` is the byte offset just after the last line that ended
 * with a line break (a final line without one is yielded but not counted), so a later read can resume there; `state.skipped` says a line was left out.
 * Stops reading when the consumer stops. The file is opened by `openRegular` (no symbolic link, no FIFO) and its handle is
 * closed when the stream ends or the consumer stops. `handle`: an `openRegular` handle of `file` the caller already has, closed the same way.
 * `skipPrefix` (a Buffer): a line that starts with these bytes is passed over without being decoded or yielded (`state.offset` moves past it).
 * O(bytes) time, O(maxLineBytes + 64 KiB) space.
 */
async function* readLines(file, { maxLineBytes = MAX_LINE_BYTES, start = 0, end, state = {}, handle: opened, skipPrefix } = {}) {
  state.offset = start;
  if (end !== undefined && end <= start) return;
  const options = { start };
  if (end !== undefined) options.end = end - 1;
  let chunkStart = start;
  let carry = [];
  let carryBytes = 0;
  let skipping = false;
  const handle = opened || await openRegular(file);
  for await (const chunk of handle.createReadStream(options)) {
    let from = 0;
    for (let nl = chunk.indexOf(LF, from); nl >= 0; nl = chunk.indexOf(LF, from)) {
      const piece = chunk.subarray(from, nl);
      if (!skipping && carryBytes + piece.length <= maxLineBytes) {
        if (!skipPrefix || !startsWith(carry, piece, skipPrefix)) yield decodeLine([...carry, piece]);
      } else if (!skipping) state.skipped = true;
      carry = [];
      carryBytes = 0;
      skipping = false;
      from = nl + 1;
      state.offset = chunkStart + from;
    }
    if (!skipping) {
      const rest = chunk.subarray(from);
      carry.push(rest);
      carryBytes += rest.length;
      if (carryBytes > maxLineBytes) {
        carry = [];
        carryBytes = 0;
        skipping = true;
        state.skipped = true;
      }
    }
    chunkStart += chunk.length;
  }
  if (!skipping && carryBytes && !(skipPrefix && startsWith(carry, carry[carry.length - 1], skipPrefix))) yield decodeLine(carry);
}

/** True when the line made of the pieces `carry` then `piece` starts with `prefix`. The pieces are joined only when the first is shorter than it. */
function startsWith(carry, piece, prefix) {
  let head = carry.length ? carry[0] : piece;
  if (head.length < prefix.length && carry.length) head = Buffer.concat(carry[carry.length - 1] === piece ? carry : [...carry, piece]);
  return head.length >= prefix.length && head.compare(prefix, 0, prefix.length, 0, prefix.length) === 0;
}

/** One line's pieces as text, without a trailing carriage return. */
function decodeLine(parts) {
  const text = Buffer.concat(parts).toString('utf8');
  return text.endsWith('\r') ? text.slice(0, -1) : text;
}

module.exports = { MAX_LINE_BYTES, openRegular, mapLimit, mapChunked, yieldToLoop, requireChunkSize, createLimiter, SingleFlight, readLines, isOwnFolder };
