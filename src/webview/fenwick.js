'use strict';
// Heights of the list items as a Fenwick (binary indexed) tree: offset of item i, item at an offset, a height change and an append in
// O(log n); building it is O(n). n items need 8 bytes each (a Float64Array tree) plus the heights themselves.
class Fenwick {
  constructor(values = []) {
    this.heights = Float64Array.from(values);
    this.n = this.heights.length;
    this.tree = new Float64Array(this.n + 1);
    this.build();
  }

  /** (Re)build the tree from `heights` in O(n). */
  build() {
    this.tree = new Float64Array(this.n + 1);
    for (let i = 1; i <= this.n; i += 1) {
      this.tree[i] += this.heights[i - 1];
      const parent = i + (i & -i);
      if (parent <= this.n) this.tree[parent] += this.tree[i];
    }
  }

  /** Sum of the heights of items [0, i): the offset of item i. */
  prefix(i) {
    let sum = 0;
    for (let k = Math.min(i, this.n); k > 0; k -= k & -k) sum += this.tree[k];
    return sum;
  }

  get total() {
    return this.prefix(this.n);
  }

  /** Set the height of item `i`. */
  set(i, height) {
    const delta = height - this.heights[i];
    if (delta === 0) return;
    this.heights[i] = height;
    for (let k = i + 1; k <= this.n; k += k & -k) this.tree[k] += delta;
  }

  /** The index of the item that contains `offset` (clamped to [0, n - 1]); -1 when empty. O(log n). */
  indexAt(offset) {
    if (this.n === 0) return -1;
    let pos = 0;
    let rest = Math.max(0, offset);
    let step = 1;
    while (step * 2 <= this.n) step *= 2;
    for (; step > 0; step = Math.floor(step / 2)) {
      const next = pos + step;
      if (next <= this.n && this.tree[next] <= rest) {
        pos = next;
        rest -= this.tree[next];
      }
    }
    return Math.min(pos, this.n - 1);
  }

  /** Replace the list from item `from` on with `values` (the list may grow or shrink): O(log n) per changed item below the old end, O(n) when it shrinks or grows. */
  replaceFrom(from, values) {
    const end = from + values.length;
    if (end === this.n && from <= this.n) {
      values.forEach((v, k) => this.set(from + k, v));
      return;
    }
    const next = new Float64Array(end);
    next.set(this.heights.subarray(0, Math.min(from, this.n)));
    next.set(values, from);
    this.heights = next;
    this.n = end;
    this.build();
  }
}

module.exports = { Fenwick };
