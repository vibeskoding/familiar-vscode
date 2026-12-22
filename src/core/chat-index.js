'use strict';
// The text index of one chat for its History popover and its Up-arrow recall (no `vscode` import), and the lazy search over it.
//
// ChatIndex keeps one item per message the user can read: `{ i, id, role, at, text, norm, pics }` (the entry index the page draws it
// under, the record's uuid, `you` or `ai`, epoch milliseconds, the NFC text, its same-length fold, the picture count). No picture bytes,
// thinking, tool input or output are ever stored. It is built from the tail: the newest entries first, then older ones in steps, and
// every later append is read forward, so a long chat answers its newest messages at once. Items live in two arrays: `newer` (ascending
// by `i`: the first block read from the tail, then every append) and `older` (descending, grows with the backfill); both grow at the end, so no step moves
// existing items. A change from entry `from` on (the active turn grew, a rewind) drops the items from `from` on and reads them again.
//
// ChatQuery walks the index newest first and collects the messages that hold every word of a query, only as far as the caller asks
// (`fill`), in slices of a few milliseconds so the host never blocks; a newer message and a cut are applied to the matches found so far
// instead of starting over.
//
// Complexity: n messages, L total characters. Building: O(bytes read) time, O(L) space (text plus fold). A query: O(L) time over its
// lifetime (every message is looked at once; a live change costs O(changed messages)), O(matches) space. `itemAt` and `below` O(log n).
const { yieldToLoop } = require('./util');
const fold = require('./chat-fold');

/** Entries one backfill step covers; the source reads at most its own batch per call. */
const BACKFILL_ENTRIES = 400;
/** Milliseconds one slice of a query may hold the event loop. */
const SLICE_MS = 8;

class ChatIndex {
  /** `source` has `size`, `epoch` and `textBatch(from, to) -> { items, next }` (a TranscriptSession). Listeners (`subscribe`) hear `{ kind: 'add' }` after items were added, `{ kind: 'cut', from }` after items from entry `from` on were dropped, and `{ kind: 'idle' }` when a run ended. */
  constructor(source) {
    this.source = source;
    this.listeners = new Set();
    this.running = undefined;
    this.dirty = false;
    this.disposed = false;
    this.reset();
  }

  reset() {
    this.epoch = this.source.epoch;
    this.newer = [];
    this.older = [];
    this.lo = undefined;
    this.hi = undefined;
    this.split = undefined;
    this.version = (this.version || 0) + 1;
  }

  /** Call `fn(event)` for every change; returns the function that stops it. */
  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify(event) {
    for (const fn of [...this.listeners]) fn(event);
  }

  get count() {
    return this.newer.length + this.older.length;
  }

  /** True when every entry of the chat is covered: nothing older is left to read and nothing newer waits. */
  get complete() {
    return this.lo === 0 && this.hi === this.source.size;
  }

  /** The `p`th message counted from the newest (0 is the newest), or undefined. O(1). */
  itemAt(p) {
    if (p < 0 || p >= this.count) return undefined;
    return p < this.newer.length ? this.newer[this.newer.length - 1 - p] : this.older[p - this.newer.length];
  }

  /** The position, counted from the newest, of the first message whose entry index is below `i` (Infinity: the newest). O(log n). */
  below(i) {
    let lo = 0;
    let hi = this.count;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.itemAt(mid).i < i) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }

  /** Messages with an entry index above `i`, oldest first. O(log n + result). */
  after(i) {
    const out = [];
    for (let p = this.below(i + 1) - 1; p >= 0; p -= 1) out.push(this.itemAt(p));
    return out;
  }

  /** The messages of `role` (any when undefined) that hold text (with `text`), newest first, starting at position `from`, at most `count`. O(skipped + count). */
  newest(count, { role, from = 0, text = false } = {}) {
    const out = [];
    for (let p = from; p < this.count && out.length < count; p += 1) {
      const item = this.itemAt(p);
      if ((!role || item.role === role) && (!text || item.text)) out.push(item);
    }
    return out;
  }

  /** The source changed from entry `from` on (no `from`: nothing held changed; `reset` or a new epoch: a new list): schedule a read. Resolves when the index has caught up. */
  update({ from, reset = false } = {}) {
    if (this.disposed) return Promise.resolve();
    if (reset || this.epoch !== this.source.epoch) {
      this.reset();
      this.notify({ kind: 'cut', from: 0 });
    } else if (from !== undefined && this.hi !== undefined && from < this.hi) {
      this.cutFrom(from);
    }
    return this.sync();
  }

  /** Drop every message from entry `from` on; the part below is still good. */
  cutFrom(from) {
    // Only `newer` can drop items cheaply; a change below the entries it holds (rare: a rewind far back) starts the index over.
    if (this.split !== undefined && from < this.split) {
      this.reset();
      this.notify({ kind: 'cut', from: 0 });
      return;
    }
    this.version += 1;
    let dropped = false;
    while (this.newer.length && this.newer[this.newer.length - 1].i >= from) {
      this.newer.pop();
      dropped = true;
    }
    this.hi = Math.min(this.hi, from);
    if (dropped) {
      this.notify({ kind: 'cut', from });
    }
  }

  /** Catch up with the source: new entries forward, then older ones backward. One run at a time; a call during a run makes it go round again. */
  sync() {
    this.dirty = true;
    if (!this.running) {
      this.running = this.run().finally(() => {
        this.running = undefined;
      });
    }
    return this.running;
  }

  async run() {
    while (this.dirty && !this.disposed) {
      this.dirty = false;
      const epoch = this.epoch;
      // With nothing held yet, the read starts at the tail again: a transcript that was still being read must not be indexed oldest first.
      if (this.lo === undefined || (!this.count && this.hi < this.source.size)) {
        this.lo = this.source.size;
        this.hi = this.source.size;
        this.split = this.source.size;
      }
      await this.forward(epoch);
      await this.backward(epoch);
    }
    this.notify({ kind: 'idle' });
  }

  async forward(epoch) {
    while (!this.disposed && this.epoch === epoch && this.hi < this.source.size) {
      const version = this.version;
      const { items, next } = await this.source.textBatch(this.hi, this.source.size);
      // A cut or a reset while the batch was read makes it stale: the loop reads again from the new position.
      if (this.disposed || this.epoch !== epoch || this.version !== version) continue;
      this.newer.push(...items);
      this.hi = Math.max(next, this.hi + 1);
      if (items.length) this.notify({ kind: 'add' });
      await yieldToLoop();
    }
  }

  async backward(epoch) {
    while (!this.disposed && this.epoch === epoch && this.lo > 0 && !this.dirty) {
      const version = this.version;
      const from = Math.max(0, this.lo - BACKFILL_ENTRIES);
      const block = [];
      for (let at = from; at < this.lo;) {
        const { items, next } = await this.source.textBatch(at, this.lo);
        block.push(...items);
        at = Math.max(next, at + 1);
      }
      if (this.disposed || this.epoch !== epoch || this.version !== version) return;
      if (!this.newer.length && !this.older.length) {
        // The first block is the newest: it is where the active turn grows, so it lives in `newer`, where a cut is cheap.
        this.newer.push(...block);
        this.split = from;
      } else {
        for (let k = block.length - 1; k >= 0; k -= 1) this.older.push(block[k]);
      }
      this.lo = from;
      if (block.length) this.notify({ kind: 'add' });
      await yieldToLoop();
    }
  }

  dispose() {
    this.disposed = true;
  }
}

class ChatQuery {
  /** `words` are folded query words (`chat-fold.words`); none matches every message. `role` limits to `you` or `ai`. */
  constructor(index, words, { role } = {}) {
    this.index = index;
    this.words = words;
    this.role = role;
    this.matches = [];
    this.low = Infinity;
    this.high = -1;
  }

  matchOf(item) {
    if (this.role && item.role !== this.role) return false;
    return this.words.length === 0 || fold.hasAll(item.norm, this.words);
  }

  /** The index dropped its messages from entry `from` on (0: all of them). */
  cut(from) {
    let drop = 0;
    while (drop < this.matches.length && this.matches[drop].i >= from) drop += 1;
    if (drop) this.matches.splice(0, drop);
    if (this.low >= from) {
      this.low = Infinity;
      this.high = -1;
      this.matches = [];
    } else {
      this.high = Math.min(this.high, from - 1);
    }
  }

  /** The messages that arrived after the newest one looked at join the matches at the front. O(log n + new). */
  absorbNewer() {
    if (this.low === Infinity) return;
    const fresh = this.index.after(this.high);
    if (!fresh.length) return;
    this.high = fresh[fresh.length - 1].i;
    const found = fresh.filter((item) => this.matchOf(item));
    if (found.length) this.matches = found.reverse().concat(this.matches);
  }

  /**
   * Look at older messages until `want` matches are held, the index has no more for now, or SLICE_MS passed. Resolves
   * `{ enough, sliced, drained, building }`: `sliced` when it stopped for time (call again after a turn of the event loop), `drained` when it looked at
   * every message the index holds, `building` while the index still reads older entries (a later call may find more). O(messages looked at).
   */
  fill(want, now = Date.now) {
    const t0 = now();
    this.absorbNewer();
    let p = this.index.below(this.low);
    let sliced = false;
    for (; p < this.index.count && this.matches.length < want; p += 1) {
      const item = this.index.itemAt(p);
      if (this.matchOf(item)) this.matches.push(item);
      if (this.low === Infinity) this.high = item.i;
      this.low = item.i;
      if ((p & 63) === 63 && now() - t0 > SLICE_MS) {
        sliced = true;
        p += 1;
        break;
      }
    }
    return { enough: this.matches.length >= want, sliced, drained: !sliced && p >= this.index.count, building: !this.index.complete };
  }
}

module.exports = { ChatIndex, ChatQuery, BACKFILL_ENTRIES, SLICE_MS };
