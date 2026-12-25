'use strict';
// When and how often one panel reads the figures of its session's edits (no `vscode` import; the clock and the timers are the Lifecycle's, so a
// test drives them with mock timers). One poller per panel:
//  - a single read at a time: a trigger that arrives mid-read queues exactly one more (the Loop it is built on);
//  - nothing runs while the panel is hidden, and a hidden panel arms no timer;
//  - a read newer than `minIntervalMs` is reused unless forced;
//  - the delay between idle reads is `pollMs`, stretched to `slowFactor` times the last read's duration, so a slow read costs at
//    most 1 / slowFactor of a core's time; a failure waits `failureDelayMs` (no retry storm);
//  - every read carries one signal that ends with the extension, with `dispose()` (a closed tab ends its read) and after `deadlineMs`.
// The figure follows a tool call ending: the transcript tail asks for a read (`trigger`) when it sends new records, and the 2 s
// freshness rule keeps a burst of calls to one read. Between triggers the idle read runs every `pollMs`.
const { Loop, NOOP } = require('./lifecycle');

const POLL_MS = 5000;
const MIN_INTERVAL_MS = 2000;
const FAILURE_DELAY_MS = 60000;
const DEADLINE_MS = 30000;
const SLOW_FACTOR = 4;

/** One AbortSignal that aborts when any of `signals` does; `release()` detaches the listeners. O(signals). */
function linked(signals) {
  const controller = new AbortController();
  const listeners = [];
  const release = () => listeners.forEach(([signal, fn]) => signal.removeEventListener('abort', fn));
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    const fn = () => controller.abort(signal.reason);
    signal.addEventListener('abort', fn, { once: true });
    listeners.push([signal, fn]);
  }
  return { signal: controller.signal, release };
}

class DiffPoller {
  /**
   * `life` (Lifecycle), `read(signal)` resolves a result or rejects, `apply(result)` shows it, `visible()` says whether the panel
   * is on screen. The other options are the constants above, for tests.
   */
  constructor({
    life, read, apply, visible, pollMs = POLL_MS, minIntervalMs = MIN_INTERVAL_MS, failureDelayMs = FAILURE_DELAY_MS,
    deadlineMs = DEADLINE_MS, slowFactor = SLOW_FACTOR, now = Date.now,
  }) {
    Object.assign(this, { life, readFn: read, applyFn: apply, visible, pollMs, minIntervalMs, failureDelayMs, deadlineMs, slowFactor, now });
    this.disposed = false;
    this.lastAt = 0;
    this.fresh = false;
    this.lastMs = 0;
    this.failures = 0;
    this.forceNext = false;
    this.ended = new AbortController();
    this.loop = new Loop(life, () => this.run(), () => this.nextDelay());
  }

  /**
   * Read now, or right after the read in progress; `force` skips the freshness check. A plain trigger resolves with the read it starts or joins;
   * a forced one with a read that starts after the call, as the read in progress may have read the transcript before the change that asked.
   */
  trigger({ force = false } = {}) {
    if (this.disposed) return Promise.resolve();
    if (!force) return this.loop.trigger();
    this.forceNext = true;
    return this.loop.triggerNext();
  }

  /** The panel was hidden: drop the armed timer now (a read in progress ends by itself; it applies to the page that is gone, harmlessly). */
  pause() {
    this.loop.stop();
  }

  /** The next read is a real one, whatever its age (the session or its folder changed). */
  invalidate() {
    this.fresh = false;
  }

  nextDelay() {
    if (this.disposed || !this.visible()) return undefined;
    return this.failures ? this.failureDelayMs : Math.max(this.pollMs, this.slowFactor * this.lastMs);
  }

  async run() {
    const force = this.forceNext;
    this.forceNext = false;
    if (this.disposed || !this.visible()) return;
    if (!force && this.fresh && this.now() - this.lastAt < this.minIntervalMs) return;
    const overdue = new AbortController();
    const deadline = this.life.setTimeout(() => overdue.abort(new Error('the read took too long')), this.deadlineMs);
    const { signal, release } = linked([this.life.signal, this.ended.signal, overdue.signal]);
    const started = this.now();
    let result;
    try {
      result = await this.readFn(signal);
    } catch {
      this.failures += 1;
      return;
    } finally {
      release();
      this.life.clearTimeout(deadline);
    }
    if (this.disposed) return;
    this.failures = 0;
    this.lastAt = this.now();
    this.lastMs = this.lastAt - started;
    this.fresh = true;
    this.applyFn(result);
  }

  /** Stop everything: no timer, and a read in progress is aborted. */
  dispose() {
    this.disposed = true;
    this.ended.abort(new Error('the panel was closed'));
    this.loop.stop();
  }
}

module.exports = { DiffPoller, linked, POLL_MS, MIN_INTERVAL_MS, FAILURE_DELAY_MS, DEADLINE_MS, SLOW_FACTOR };
