'use strict';
// The time guard of rendering. No renderer caps what it accepts (the context window is the only limit); instead every job waits its
// turn: one at a time, a yield to the browser before each (so a click is answered first), started only when its box is on screen and
// the browser idle. A job that hangs stops holding the queue after STALL_MS (its result is still used if it arrives).

/** How long one unsettled job holds back the next. */
const STALL_MS = 15000;
/** The longest stretch of synchronous work of `inSlices`. */
const SLICE_MS = 4;

const yieldToBrowser = () => new Promise((resolve) => setTimeout(resolve, 0));
const whenIdle = (fn) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 500 }) : setTimeout(fn, 0));

/** `{ run(job), whenVisible(element, fn) }`. `run` resolves or rejects with what `job` did. */
function createQueue({ stallMs = STALL_MS } = {}) {
  let chain = Promise.resolve();
  const waiting = new WeakMap();
  const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      const fn = waiting.get(entry.target);
      if (fn) whenIdle(() => { if (entry.target.isConnected) fn(); });
    }
  }) : undefined;

  function run(job) {
    const result = chain.then(yieldToBrowser).then(job);
    chain = new Promise((resolve) => {
      let timer;
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      chain.then(() => { timer = setTimeout(resolve, stallMs); });
      result.then(done, done);
    });
    return result;
  }

  /** Run `fn` when `element` is first on screen and the browser idle. O(1). */
  function whenVisible(element, fn) {
    if (!observer) {
      whenIdle(fn);
      return;
    }
    waiting.set(element, fn);
    observer.observe(element);
  }

  return { run, whenVisible };
}

/**
 * Call `fn(index)` for 0 to `count - 1` in slices of at most SLICE_MS, yielding between slices, so a huge table or tree never blocks a
 * frame. Stops when `alive()` turns false. Resolves true when all ran. O(count).
 */
async function inSlices(count, fn, { alive = () => true, sliceMs = SLICE_MS, now = () => performance.now() } = {}) {
  let end = now() + sliceMs;
  for (let i = 0; i < count; i += 1) {
    if (now() >= end) {
      await yieldToBrowser();
      if (!alive()) return false;
      end = now() + sliceMs;
    }
    fn(i);
  }
  return true;
}

module.exports = { createQueue, inSlices, yieldToBrowser, STALL_MS, SLICE_MS };
