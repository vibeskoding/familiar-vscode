'use strict';
// Cooperative time slicing for building tree rows. A builder is a generator that calls `yield` where it may pause; `drain` runs it to the end
// at once (the synchronous API), `drainAsync` gives the event loop back (`setImmediate`) at every `yield`, so no single block of the extension
// host exceeds about SLICE_MS. The same code path serves both, so the rows are identical; only the pauses differ.

/** The time one slice may take before a builder yields; `ms` can be changed by tests (0 yields after every row). */
const slice = { ms: 20 };
const STALE = Symbol('the build was overtaken by a newer one');

// When the current slice of the event loop began (ms, `performance.now`): the moment the last pause ended. Shared by every build, so a run
// of small builds one after the other (each finishing within its own budget) still gives the loop back once the budget is used up.
// Infinity while a synchronous `drain` runs, which never yields.
let sliceStart = performance.now();
const now = () => performance.now();
const yieldToLoop = () => new Promise((resolve) => setImmediate(resolve));

/** Run generator `gen` to its end without pausing and return its value. */
function drain(gen) {
  const outer = sliceStart;
  sliceStart = Number.POSITIVE_INFINITY;
  try {
    let step = gen.next();
    while (!step.done) step = gen.next();
    return step.value;
  } finally {
    sliceStart = outer;
  }
}

/** Give the event loop back, then start a new slice. */
async function pause() {
  await yieldToLoop();
  sliceStart = now();
}

/**
 * Run `gen`, giving the event loop back at each of its `yield`s, and before it starts when the slice is already used up (builds that follow
 * each other share one budget). `stale()` is asked after every pause: when it says true the build is dropped and `STALE` is resolved.
 * Time: the work of `gen` plus one `setImmediate` per slice.
 */
async function drainAsync(gen, { stale } = {}) {
  if (sliceUsed()) {
    await pause();
    if (stale && stale()) {
      gen.return();
      return STALE;
    }
  }
  let step = gen.next();
  while (!step.done) {
    await pause();
    if (stale && stale()) {
      gen.return();
      return STALE;
    }
    step = gen.next();
  }
  return step.value;
}

/** Inside a builder: true when the current slice is used up (and the builder should `yield`). */
const sliceUsed = () => now() - sliceStart >= slice.ms;

/** Generator: `list.map(fn)` that yields whenever the slice is used up. O(n) time and space. */
function* mapSliced(list, fn) {
  const out = [];
  for (const item of list) {
    out.push(fn(item));
    if (sliceUsed()) yield;
  }
  return out;
}

module.exports = { slice, STALE, drain, drainAsync, mapSliced, sliceUsed };
