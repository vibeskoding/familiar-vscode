'use strict';
// Small shared helpers of Familiar's core (no `vscode` import): bounded concurrency, single flight, capped line reading.
const fs = require('fs');

const MAX_LINE_CHARS = 1024 * 1024;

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
 * Lines of a UTF-8 file, optionally of the byte range `[start, end)`, without buffering a line longer than
 * `maxLineChars`: such a line is skipped whole. Stops reading when the consumer stops. O(bytes) time,
 * O(maxLineChars + 64 KiB) space.
 */
async function* readLines(file, { maxLineChars = MAX_LINE_CHARS, start = 0, end } = {}) {
  const options = { encoding: 'utf8', start };
  if (end !== undefined) options.end = end - 1;
  if (end !== undefined && end <= start) return;
  let carry = '';
  let skipping = false;
  for await (const chunk of fs.createReadStream(file, options)) {
    let from = 0;
    for (let nl = chunk.indexOf('\n', from); nl >= 0; nl = chunk.indexOf('\n', from)) {
      const line = carry + chunk.slice(from, nl);
      if (!skipping && line.length <= maxLineChars) yield line.endsWith('\r') ? line.slice(0, -1) : line;
      carry = '';
      skipping = false;
      from = nl + 1;
    }
    if (!skipping) carry += chunk.slice(from);
    if (carry.length > maxLineChars) {
      carry = '';
      skipping = true;
    }
  }
  if (!skipping && carry) yield carry;
}

module.exports = { MAX_LINE_CHARS, mapLimit, SingleFlight, readLines };
