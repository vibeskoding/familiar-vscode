'use strict';
// The virtualised list of the transcript (render spike section 4.3, SPK-P5). The host sends the height estimate of every item and
// windows of items; the page keeps a Fenwick tree of heights, draws only the items near the view (13 to 21 of them) and asks for the
// windows it is missing. Heights are measured after drawing in one batched read, and the scroll position is corrected by the height
// change of the items above the view, so the view does not jump. Stuck to the bottom (within 8 px), new items keep it there.
// Do NOT put `will-change` on the rows layer: the spike saw it degrade scrolling (risk R5, cause not proven).
// Complexity: n items, k drawn: O(k log n) per frame, O(k) DOM nodes, 6 bytes per item beside the tree; payload cache bounded (800).
const { h } = require('./dom');
const { Fenwick } = require('./fenwick');
const { play } = require('./motion');
const { morph, holdsSelection } = require('./morph');

const OVERSCAN_PX = 1000;
const STICK_PX = 8;
const CACHE_MAX = 800;
const PREFETCH = 30;
/** Items between two runs of a copy that are asked for along with them: one more question costs more. */
const RUN_GAP = 4;
const MAX_WANT = 60;
const FRESH_BUDGET = 3;
const MEASURE_EPSILON = 0.5;
const SCROLL_SAVE_MS = 250;
const PIN_SEARCH = 400;
const REVEAL_ITEMS = 4;
const REVEAL_SETTLE_MS = 800;
const ARRIVAL_TOP_PX = 8;
/** Frames after a new width in which the reader's line is put back: a table is fitted again one to two frames later (table-fit.js). */
const REFIT_FRAMES = 3;
/** Steps down from an item to the reader's line: the bound of the saved path (panel-protocol.js SCROLL). */
const LINE_DEPTH = 64;

class VirtualList {
  /**
   * `scroller`, `spacer`, `rows`: the page's three elements; `render(item)` makes one item's element; `want(from, to)` asks the host
   * for items; `onScroll(state)` gets `{ anchor, offset, stick }` shortly after the view moved; `onPin(item|undefined)` the prompt to
   * pin at the top; `onStick(boolean)`. `frame`, `delay` and `clearDelay` are test seams.
   */
  constructor({ scroller, spacer, rows, render, want, onScroll, onPin, onStick, settle = () => undefined, frame = (fn) => requestAnimationFrame(fn), delay = (fn, ms) => setTimeout(fn, ms), clearDelay = (id) => clearTimeout(id) }) {
    Object.assign(this, { scroller, spacer, rows, render, want, onScroll, onPin, onStick, settle, frame, delay, clearDelay });
    this.n = 0;
    this.fen = new Fenwick([]);
    this.measured = new Uint8Array(0);
    this.cache = new Map();
    this.drawn = new Map();
    this.asked = new Set();
    this.stick = true;
    // The scroll position the list last saw or left the view at while stuck to the end (see `catchUp`).
    this.endTop = 0;
    this.scheduled = false;
    this.saving = undefined;
    this.syncing = false;
    this.disposed = false;
    this.revision = 0;
    this.hold = undefined;
    this.arrival = undefined;
    this.settledAt = 0;
    this.watched = new Set();
    this.observer = typeof ResizeObserver === 'function' ? new ResizeObserver((entries) => this.onResized(entries)) : undefined;
    scroller.addEventListener('scroll', () => this.onScrolled(), { passive: true });
  }

  /** Replace everything (`transcript.init`): estimates for every item, the first window, and the scroll position to restore. */
  reset({ est, from, items, scroll }) {
    this.n = est.length;
    this.fen = new Fenwick(est);
    this.measured = new Uint8Array(this.n);
    this.cache.clear();
    this.asked.clear();
    for (const el of this.drawn.values()) el.remove();
    this.drawn.clear();
    this.setItems(from, items, false);
    this.spacer.style.height = `${this.fen.total}px`;
    this.line = undefined;
    this.stick = !scroll || scroll.stick;
    this.settledAt = performance.now() + REVEAL_SETTLE_MS;
    // The view goes to its place before the first draw, so the first frame holds the right rows and never the top of the list or a placeholder. With
    // a saved line it goes to the top of that item: the pixels into it may be another width's, and could lead past it.
    const line = !this.stick && scroll.line ? { ...scroll.line, index: Math.min(scroll.anchor, this.n - 1) } : undefined;
    this.place(line ? { anchor: scroll.anchor, offset: 0 } : scroll);
    this.syncNow();
    if (line && this.nodeOf(line)) this.keepLine(line);
    else this.place(scroll);
    this.schedule();
  }

  /** Put the view at the end, or at the saved `scroll` position. */
  place(scroll) {
    if (!this.n) return;
    if (this.stick) this.scrollToEnd();
    else this.scroller.scrollTop = this.fen.prefix(Math.min(scroll.anchor, this.n - 1)) + scroll.offset;
  }

  /** Put the items of `transcript.items` or `transcript.append` in the cache (a changed item is drawn again). */
  setItems(from, items, redraw = true) {
    items.forEach((item, k) => {
      const index = from + k;
      if (index >= this.n && redraw) return;
      // An item the page could not put together is asked for again.
      if (!item) {
        this.cache.delete(index);
        this.asked.delete(index);
        return;
      }
      const known = this.cache.get(index);
      if (known && known.item === item) {
        this.asked.delete(index);
        return;
      }
      this.revision += 1;
      this.cache.delete(index);
      this.cache.set(index, { item, rev: this.revision });
      this.asked.delete(index);
    });
    // The oldest first; a drawn item stays. O(items held).
    for (const index of this.cache.keys()) {
      if (this.cache.size <= CACHE_MAX) break;
      if (!this.drawn.has(index)) this.cache.delete(index);
    }
    if (redraw) this.schedule();
  }

  /**
   * The host's list `{ from, n, est, items }` over a list drawn from the client's copy. True when both name the same items by the same numbers, and
   * then only what differs is drawn again: nothing at all when nothing is new. False: the lists do not meet, and the caller starts over. O(items given).
   */
  meet({ from, n, est, items }) {
    const at = (i) => items[i - from];
    let same = from;
    while (same < from + items.length && !this.cache.has(same)) same += 1;
    const first = same;
    while (same < from + items.length && at(same) && this.cache.get(same) && this.cache.get(same).item === at(same)) same += 1;
    if (same === first) return false;
    if (first > from) this.setItems(from, items.slice(0, first - from));
    if (same < n || this.n !== n) this.append({ from: same, n, est: est.slice(same), items: items.slice(same - from) });
    return true;
  }

  /** The items held that lie before `index`, as runs `{ from, to }`: what a copy brought and the host has not looked at. A small gap joins two runs. O(k log k), k items held. */
  heldBefore(index) {
    const runs = [];
    for (const i of [...this.cache.keys()].filter((each) => each < index).sort((a, b) => a - b)) {
      const last = runs[runs.length - 1];
      if (last && i - last.to <= RUN_GAP) last.to = i + 1;
      else runs.push({ from: i, to: i + 1 });
    }
    return runs;
  }

  /** `transcript.append`: the list is now `n` long and its items from `from` on changed. Resolves whether the view was at the end. */
  append({ from, n, est, items }) {
    // The flag follows the scroll events, which arrive after the scroll itself: a turn that lands in between is judged by where the view is now.
    const wasStuck = this.stick || this.distanceFromEnd() <= STICK_PX;
    // Where the view is, taken before the heights from `from` on go back to estimates: an item above the view may change.
    const anchor = wasStuck ? undefined : this.position();
    for (let i = from; i < Math.max(this.n, n); i += 1) this.cache.delete(i);
    this.fen.replaceFrom(from, est);
    const measured = new Uint8Array(n);
    measured.set(this.measured.subarray(0, Math.min(from, n)));
    this.measured = measured;
    const before = this.n;
    this.n = n;
    this.setItems(from, items, false);
    // An item beyond the old end is new: it enters with a short reveal, when it arrives live (the view at the end, the page settled, a few items, not
    // the reader's own prompt). A loaded transcript or a burst appears at once. An item that only changed (a streaming reply) never replays it.
    const live = wasStuck && n - Math.max(from, before) <= REVEAL_ITEMS && performance.now() >= this.settledAt;
    if (live) {
      for (let i = Math.max(from, before); i < n; i += 1) {
        const fresh = this.cache.get(i);
        if (fresh && fresh.item.k !== 'user') fresh.enter = true;
      }
      this.arrival = { from: Math.max(from, before), n };
    }
    this.spacer.style.height = `${this.fen.total}px`;
    // The rows are drawn once, on the next frame, however many appends arrive before it (a burst from the host costs one pass).
    if (wasStuck) this.scrollToEnd();
    else this.holdAnchor(anchor);
    this.schedule();
    return wasStuck;
  }

  /** Put the view back on `anchor` (an item and the offset into it) after the heights above it changed. */
  holdAnchor({ anchor, offset }) {
    if (!this.n) return;
    this.syncing = true;
    this.own(() => { this.scroller.scrollTop = this.fen.prefix(Math.min(anchor, this.n - 1)) + offset; });
    this.syncing = false;
  }

  /**
   * Run `change`, which gives the rows another width, and keep the reader's place in the same frame: a view at the end stays at the end, else the
   * line at the top of the view stays there. O(k log n + depth x children) for the k drawn items.
   */
  keepPlace(change) {
    this.catchUp();
    const held = this.stick ? undefined : this.lineAtTop();
    this.line = undefined;
    change();
    this.syncNow();
    if (held) this.keepLine(held);
  }

  /** Where what the reader sees starts: under the header the scroller pads for. */
  viewTop() {
    return this.scroller.getBoundingClientRect().top + (parseFloat(getComputedStyle(this.scroller).paddingTop) || 0);
  }

  /**
   * The innermost element in the flow that crosses the top of the view (or the first below it), as `{ index, path, above, height }`: its item, the
   * child numbers down to it (a row drawn again has other nodes in the same places), its top against the view's and its height.
   */
  lineAtTop() {
    const edge = this.viewTop();
    // A stuck or floating part stays where it is whatever the width does, so it says nothing about the place.
    const shows = (node) => {
      const box = node.getBoundingClientRect();
      return box.height > 0 && box.bottom > edge && !/sticky|absolute|fixed/.test(getComputedStyle(node).position);
    };
    let node = [...this.drawn.values()].filter((el) => el.dataset.filled && el.getBoundingClientRect().bottom > edge)
      .sort((a, b) => Number(a.dataset.i) - Number(b.dataset.i))[0];
    if (!node) return undefined;
    const index = Number(node.dataset.i);
    const path = [];
    while (path.length < LINE_DEPTH && node.getBoundingClientRect().top < edge) {
      const at = Array.prototype.findIndex.call(node.children, shows);
      if (at < 0) break;
      path.push(at);
      node = node.children[at];
    }
    const box = node.getBoundingClientRect();
    return { index, path, above: Math.round(box.top - edge), height: Math.max(1, Math.round(box.height)) };
  }

  /** The element of `{ index, path }` as it is drawn now, or undefined. */
  nodeOf({ index, path }) {
    let node = this.drawn.get(index);
    if (!node || !node.dataset.filled) return undefined;
    for (const at of path) {
      node = node.children[at];
      if (!node) return undefined;
    }
    return node;
  }

  /** Put `line` back where it was, in this frame and the next ones, for as long as nobody else scrolls. */
  keepLine(line) {
    this.line = { ...line, left: this.scroller.scrollTop };
    this.settleLine(this.line, REFIT_FRAMES);
  }

  settleLine(line, frames) {
    if (this.disposed || this.line !== line) return;
    // The view is not where the list left it: the reader scrolled, and the reader's place wins.
    if (Math.abs(this.scroller.scrollTop - line.left) >= 1) {
      this.line = undefined;
      return;
    }
    this.own(() => this.putLine(line));
    if (frames > 0) this.frame(() => this.settleLine(line, frames - 1));
    else this.line = undefined;
  }

  /** Scroll so `line` is where it was; of an element cut by the top edge the same share stays above it. */
  putLine(line) {
    const node = this.nodeOf(line);
    if (!node) return;
    const box = node.getBoundingClientRect();
    const want = line.above < 0 ? line.above * (box.height / line.height) : line.above;
    const by = box.top - this.viewTop() - want;
    if (Math.abs(by) >= 1) this.scroller.scrollTop += by;
  }

  /** A write of the list's own to the scroll position, which is no scroll of the reader's for a line being kept. */
  own(write) {
    const line = this.line;
    const ours = line && Math.abs(this.scroller.scrollTop - line.left) < 1;
    write();
    if (ours) line.left = this.scroller.scrollTop;
  }

  onScrolled() {
    if (this.syncing) return;
    const stick = this.distanceFromEnd() <= STICK_PX;
    if (stick !== this.stick) {
      this.stick = stick;
      this.onStick(stick);
    }
    if (stick) this.endTop = this.scroller.scrollTop;
    this.schedule();
    this.saveSoon();
  }

  /**
   * A scroll moves the view before its event says so, and a message of the host can be handled in between: a reader who has moved up from the end is taken
   * at their word now, before anything follows the end again. Call it before the page is changed. O(1).
   */
  catchUp() {
    if (this.stick && this.scroller.scrollTop < this.endTop - 1) this.onScrolled();
  }

  /** Put the view at the very end and remember where that is. */
  toBottom() {
    this.scroller.scrollTop = this.scroller.scrollHeight;
    this.endTop = this.scroller.scrollTop;
  }

  distanceFromEnd() {
    return this.scroller.scrollHeight - this.scroller.scrollTop - this.scroller.clientHeight;
  }

  scrollToEnd() {
    this.syncing = true;
    this.toBottom();
    this.syncing = false;
    this.stick = true;
    this.onStick(true);
  }

  /** Scroll so that item `index` is at the top of the view. */
  scrollToIndex(index) {
    this.stick = false;
    this.scroller.scrollTop = this.fen.prefix(Math.max(0, Math.min(index, this.n - 1)));
    this.schedule();
  }

  saveSoon() {
    if (this.saving !== undefined) this.clearDelay(this.saving);
    this.saving = this.delay(() => {
      this.saving = undefined;
      this.onScroll(this.saved());
    }, SCROLL_SAVE_MS);
  }

  /** `{ anchor, offset, stick }`: the item at the top of the view and how far into it the top edge lies. */
  position() {
    const top = this.scroller.scrollTop;
    const anchor = Math.max(0, this.fen.indexAt(top));
    return { anchor, offset: Math.round(top - this.fen.prefix(anchor)), stick: this.stick };
  }

  /** The position to keep for a page drawn later, maybe in another width: with the line at the top of the view. */
  saved() {
    const place = this.position();
    const line = place.stick ? undefined : this.lineAtTop();
    if (!line || line.index !== place.anchor) return place;
    const { path, above, height } = line;
    return { ...place, line: { path, above, height } };
  }

  schedule() {
    if (this.scheduled || this.disposed) return;
    this.scheduled = true;
    this.frame(() => {
      this.scheduled = false;
      if (!this.disposed) this.syncNow();
    });
  }

  /** One pass: draw what is near the view, measure it, correct the position, ask for what is missing. */
  syncNow() {
    this.own(() => this.draw());
  }

  draw() {
    if (!this.n) {
      this.rows.replaceChildren();
      this.drawn.clear();
      this.spacer.style.height = '0px';
      this.onPin(undefined);
      return;
    }
    this.syncing = true;
    const top = this.scroller.scrollTop;
    const viewport = this.scroller.clientHeight;
    const firstVisible = this.fen.indexAt(top);
    const { first, last } = this.span(firstVisible, this.fen.indexAt(top + viewport), this.fen.indexAt(top - OVERSCAN_PX), this.fen.indexAt(top + viewport + OVERSCAN_PX));
    const order = [];
    const missing = [];
    let refocus;
    const keep = new Set();
    const fresh = [];
    for (let i = first; i <= last; i += 1) {
      const entry = this.cache.get(i);
      let el = this.drawn.get(i);
      if (entry) {
        if (this.stale(i)) {
          if (el && el.dataset.filled && holdsSelection(el)) {
            // The reader holds a selection here: patch the drawn row in place so its nodes, and with them the selection, stay.
            const fresh = this.render(entry.item);
            if (fresh.tagName === el.tagName) morph(el, fresh);
            else el = fresh;
          } else {
            if (el && el.contains(document.activeElement)) refocus = { index: i, selector: selectorOf(document.activeElement) };
            el = this.render(entry.item);
          }
          el.__rev = entry.rev;
          fresh.push(el);
          el.dataset.filled = '1';
          if (entry.enter) {
            el.style.setProperty('--familiar-reveal-chars', String(el.textContent.length));
            el.classList.add('mo-enter');
          }
          if (entry.fx) play(el, entry.fx);
          entry.enter = false;
          entry.fx = undefined;
        }
      } else {
        if (!el) el = placeholder(i, this.fen.heights[i]);
        missing.push(i);
      }
      this.drawn.set(i, el);
      keep.add(i);
      order.push(el);
    }
    for (const i of this.drawn.keys()) if (!keep.has(i)) this.drawn.delete(i);
    reconcile(this.rows, order);
    if (refocus && refocus.selector) {
      const target = this.drawn.get(refocus.index) && this.drawn.get(refocus.index).querySelector(refocus.selector);
      if (target) target.focus({ preventScroll: true });
    }
    for (const el of fresh) this.settle(el);
    let seen = top + this.measure(order, first, firstVisible);
    this.watch(order);
    // Placed by `top`, not a transform: a sticky header inside a row is placed from the layout position, which a transform does not change.
    this.rows.style.top = `${this.fen.prefix(first)}px`;
    this.spacer.style.height = `${this.fen.total}px`;
    // The view's position is read again only when this pass moved it past what is known: a read after the writes above forces a layout of its own.
    const moved = this.holdItem() | this.followArrival();
    if (this.stick) this.toBottom();
    if (moved || this.stick) seen = this.scroller.scrollTop;
    this.syncing = false;
    this.request(missing, firstVisible);
    this.pin(firstVisible, seen);
  }

  /**
   * The item the reader just changed (a row opened, a group closed): its top stays where it was on screen, whatever happened to its height.
   * Taken in `refresh` (not for an item wholly above the view), applied once the item is drawn again and measured, in the same pass, before the frame is painted. Stuck to the end, opening an item
   * lets the stick go so the header stays; closing one that ends at the end of the list leaves the view there, the last line fully in view.
   */
  holdItem() {
    const hold = this.hold;
    if (!hold) return 0;
    const entry = this.cache.get(hold.index);
    const el = this.drawn.get(hold.index);
    if (!entry || !el || el.__rev !== entry.rev) return 0;
    this.hold = undefined;
    const target = this.lead() + this.fen.prefix(hold.index) - hold.top;
    const end = this.scroller.scrollHeight - this.scroller.clientHeight;
    if (this.stick && target >= end - STICK_PX) return 0;
    // The reader acted on this item: the view stays on it, even at the end (the stick is let go; it comes back when the view reaches the end again).
    if (this.stick) {
      this.stick = false;
      this.onStick(false);
    }
    this.scroller.scrollTop = target;
    // The browser clamps a position past the end without a scroll event: the view is at the end again, stuck to it.
    if (this.distanceFromEnd() <= STICK_PX) {
      this.stick = true;
      this.endTop = this.scroller.scrollTop;
      this.onStick(true);
    }
    return 1;
  }

  /** Observe the drawn elements, and only those: a height that changes by itself (a picture, a diagram, a table settling) is caught at once. */
  watch(order) {
    if (!this.observer) return;
    const now = new Set(order);
    for (const el of this.watched) {
      if (now.has(el)) continue;
      this.observer.unobserve(el);
      this.watched.delete(el);
    }
    for (const el of order) {
      if (this.watched.has(el)) continue;
      this.observer.observe(el, { box: 'border-box' });
      this.watched.add(el);
    }
  }

  /**
   * A drawn item changed height without a pass of ours (resize observers run after layout and before paint). Correct the tree and the scroll
   * position by what changed above the view, now, so the first visible row does not move; the rest follows on the next pass.
   */
  onResized(entries) {
    this.own(() => this.correct(entries));
  }

  correct(entries) {
    if (this.syncing || this.disposed || !this.n) return;
    const firstVisible = this.fen.indexAt(this.scroller.scrollTop);
    let shiftAbove = 0;
    let changed = false;
    for (const { target, borderBoxSize } of entries) {
      const i = Number(target.dataset.i);
      if (!target.dataset.filled || this.drawn.get(i) !== target) continue;
      const height = borderBoxSize && borderBoxSize.length ? borderBoxSize[0].blockSize : target.getBoundingClientRect().height;
      if (this.measured[i] && Math.abs(height - this.fen.heights[i]) <= MEASURE_EPSILON) continue;
      if (i < firstVisible) shiftAbove += height - this.fen.heights[i];
      this.fen.set(i, height);
      this.measured[i] = 1;
      changed = true;
    }
    if (!changed) return;
    this.syncing = true;
    this.spacer.style.height = `${this.fen.total}px`;
    if (this.stick) this.toBottom();
    else if (shiftAbove) this.scroller.scrollTop += shiftAbove;
    this.syncing = false;
    this.schedule();
  }

  /**
   * A block that arrived live at the end and is taller than the view is read from its first line: the view stops at its top (the "jump to latest"
   * button shows, as for any reader who is not at the end) instead of running to its last line. A shorter block keeps the view at the end.
   * Applied once the block is drawn and measured, in the same pass, before paint.
   */
  followArrival() {
    const arrival = this.arrival;
    if (!arrival) return 0;
    if (!this.stick) {
      this.arrival = undefined;
      return 0;
    }
    for (let i = arrival.from; i < arrival.n; i += 1) {
      if (!this.measured[i]) return 0;
    }
    this.arrival = undefined;
    const view = this.scroller.clientHeight;
    for (let i = arrival.from; i < arrival.n; i += 1) {
      if (this.fen.heights[i] <= view) continue;
      this.stick = false;
      this.onStick(false);
      this.scroller.scrollTop = this.lead() + this.fen.prefix(i) - ARRIVAL_TOP_PX;
      return 1;
    }
    return 0;
  }

  /** How far into the scrolled content the rows start (padding of the scroller under a header or above a dock); 0 when there is none. */
  lead() {
    return this.spacer.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top + this.scroller.scrollTop;
  }

  /** Whether item `i` has to be drawn (again): it is loaded and its element is missing or older than its data. */
  stale(i) {
    const entry = this.cache.get(i);
    if (!entry) return false;
    const el = this.drawn.get(i);
    return !el || el.__rev !== entry.rev;
  }

  /**
   * The run of items to draw: always the items in the view, then outward through the overscan while at most FRESH_BUDGET items outside the
   * view need a new element, so one frame never lays out a screen of new rows (a long frame). The rest comes on the next frame.
   * O(overscan items).
   */
  span(firstVisible, lastVisible, wantFirst, wantLast) {
    let first = firstVisible;
    let last = lastVisible;
    let fresh = 0;
    const admit = (i) => {
      if (!this.stale(i)) return true;
      if (fresh >= FRESH_BUDGET) return false;
      fresh += 1;
      return true;
    };
    for (let moved = true; moved && (first > wantFirst || last < wantLast);) {
      moved = false;
      if (last < wantLast && admit(last + 1)) { last += 1; moved = true; }
      if (first > wantFirst && admit(first - 1)) { first -= 1; moved = true; }
    }
    if (first > wantFirst || last < wantLast) this.schedule();
    return { first, last };
  }

  /** One batched read of the drawn items' heights, then the tree is updated and the scroll position corrected by what changed above the view. */
  measure(order, first, firstVisible) {
    const heights = order.map((el) => (el.dataset.filled ? el.getBoundingClientRect().height : 0));
    let shiftAbove = 0;
    order.forEach((el, k) => {
      const i = first + k;
      if (!el.dataset.filled || !this.drawn.has(i)) return;
      const height = heights[k];
      if (this.measured[i] && Math.abs(height - this.fen.heights[i]) <= MEASURE_EPSILON) return;
      if (i < firstVisible) shiftAbove += height - this.fen.heights[i];
      this.fen.set(i, height);
      this.measured[i] = 1;
    });
    if (shiftAbove) this.scroller.scrollTop += shiftAbove;
    return shiftAbove;
  }

  /** Ask for the first run of missing items near the view, plus a margin, at most MAX_WANT items and not what is already asked. */
  request(missing, firstVisible) {
    const wanted = missing.filter((i) => !this.asked.has(i));
    if (!wanted.length) return;
    const start = wanted.reduce((best, i) => (Math.abs(i - firstVisible) < Math.abs(best - firstVisible) ? i : best), wanted[0]);
    let from = Math.max(0, start - PREFETCH);
    let to = Math.min(this.n, start + PREFETCH + 1);
    while (from < to && this.cache.has(from)) from += 1;
    while (to > from && this.cache.has(to - 1)) to -= 1;
    to = Math.min(to, from + MAX_WANT);
    if (to <= from) return;
    for (let i = from; i < to; i += 1) this.asked.add(i);
    this.want(from, to);
  }

  /**
   * The prompt to pin at the top while its bubble is above the view (FC-TRN-16): the nearest user item at or above the first visible one.
   * `onPin(item, next)`: `next` is the distance from the view top to the following prompt when that one starts inside the view, so the pin
   * can give way to it. Scans only the drawn items below the pin, so the cost is the number of items in view.
   */
  pin(firstVisible, top = this.scroller.scrollTop) {
    let next;
    for (let i = firstVisible; i >= 0 && i > firstVisible - PIN_SEARCH; i -= 1) {
      const entry = this.cache.get(i);
      // An item that has not arrived may be the prompt itself: the pin stays as it was until it does (never an older prompt).
      if (!entry) return;
      if (entry.item.k !== 'user') continue;
      if (this.fen.prefix(i) + this.fen.heights[i] > top) {
        // This prompt is still on screen: the one before it stays pinned until this one has taken its place.
        next ??= this.fen.prefix(i) - top;
        continue;
      }
      this.onPin(entry.item, next ?? this.nextPromptDistance(i, top));
      return;
    }
    this.onPin(undefined);
  }

  /** Distance from the view top to the first user item after `index`, or undefined when it is not in the view. */
  nextPromptDistance(index, top) {
    const bottom = top + this.scroller.clientHeight;
    for (let j = index + 1; j < this.n; j += 1) {
      const start = this.fen.prefix(j);
      if (start >= bottom) return undefined;
      const entry = this.cache.get(j);
      if (!entry) return undefined;
      if (entry.item.k === 'user') return start - top;
    }
    return undefined;
  }

  /** The cached item of `index`, if it is loaded. */
  itemAt(index) {
    const entry = this.cache.get(index);
    return entry ? entry.item : undefined;
  }

  /** The drawn element of item `index`, if it is on screen. */
  elementAt(index) {
    return this.drawn.get(index);
  }

  /** Draw item `index` again (its local state changed: a group opened). `fx` says what toggled, for the motion layer (see motion.js); `host` marks a change the reader did not make, which never lets go of the end. */
  refresh(index, fx, { host = false } = {}) {
    const entry = this.cache.get(index);
    if (!entry) return;
    entry.fx = fx;
    if (!(host && this.stick)) this.holdAt(index);
    this.revision += 1;
    entry.rev = this.revision;
    this.schedule();
  }

  /**
   * The reader is about to change the height of item `index`: its top stays where it is (applied by the next pass, see `holdItem`). The first
   * change of a pass fixes the place; a second one before the pass keeps it. An item wholly above the view is not held: what the reader is
   * looking at stays instead (the correction in `measure`).
   */
  holdAt(index) {
    const el = this.drawn.get(index);
    if (!el || !el.dataset.filled || this.hold) return;
    const view = this.scroller.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    if (box.bottom > view.top) this.hold = { index, top: box.top - view.top };
  }

  /** Draw every item again (a setting of the whole list changed). A view at the end stays there; else the first visible item stays put. O(n log n) in the items held. */
  refreshAll() {
    for (const index of [...this.cache.keys()].sort((a, b) => a - b)) this.refresh(index);
    if (this.stick) this.hold = undefined;
  }

  dispose() {
    this.disposed = true;
    if (this.observer) this.observer.disconnect();
    if (this.saving !== undefined) this.clearDelay(this.saving);
    this.rows.replaceChildren();
    this.drawn.clear();
    this.cache.clear();
  }
}

/**
 * Make the children of `parent` be `order` with the fewest moves: a node that is already in its place is never touched, so a selection inside it
 * survives an item added or removed elsewhere (`replaceChildren` would detach and re-insert every row). O(children + order).
 */
function reconcile(parent, order) {
  const wanted = new Set(order);
  let at = parent.firstElementChild;
  for (const el of order) {
    while (at && !wanted.has(at)) {
      const next = at.nextElementSibling;
      at.remove();
      at = next;
    }
    if (el === at) at = at.nextElementSibling;
    else parent.insertBefore(el, at);
  }
  while (at) {
    const next = at.nextElementSibling;
    at.remove();
    at = next;
  }
}

/**
 * A selector that finds `el` again in a freshly drawn copy of its item (a group header, a row's chevron, a button with its action): an
 * item is drawn again when the user opens or closes part of it, and keyboard focus must stay where the user left it.
 */
function selectorOf(el) {
  const action = el.getAttribute('data-act');
  if (!action) return el.classList.length ? `${el.tagName.toLowerCase()}.${el.classList[0]}` : undefined;
  const row = el.getAttribute('data-row') || (el.closest('[data-row]') && el.closest('[data-row]').getAttribute('data-row'));
  return `${el.tagName.toLowerCase()}[data-act="${action}"]${el.classList.length ? `.${el.classList[0]}` : ''}${row !== null && row !== undefined && el.hasAttribute('data-row') ? `[data-row="${row}"]` : ''}`;
}

/** The element of an item that has not arrived: its estimated height, held by a minimum height. */
function placeholder(index, height) {
  const el = h('div', { class: 'tx-item placeholder', 'data-i': String(index), 'aria-hidden': 'true' });
  el.style.minHeight = `${height}px`;
  return el;
}

module.exports = { VirtualList, OVERSCAN_PX, STICK_PX, CACHE_MAX, MAX_WANT, PREFETCH };
