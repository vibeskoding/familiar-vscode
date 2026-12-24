'use strict';
// Timers of the extension in one place, so deactivating it leaves nothing armed and no async loop running.

// Tasks report their own failures; a failure that escapes a timer-started run must not become an unhandled rejection.
const NOOP = () => undefined;

/** Every timer and sleep of the extension; `dispose()` clears them all, ends the child processes started with `signal`, and flags `disposed` for async loops. */
class Lifecycle {
  constructor() {
    this.disposed = false;
    this.pending = new Set();
    this.controller = new AbortController();
  }

  /** Aborts on `dispose()`: pass it to `host.run` so a child process still running at deactivation or Reload Window is killed with the window. */
  get signal() {
    return this.controller.signal;
  }

  /** Like setTimeout, but tracked; a no-op handle once disposed. */
  setTimeout(fn, ms) {
    if (this.disposed) return undefined;
    const entry = {};
    entry.timer = setTimeout(() => {
      this.pending.delete(entry);
      fn();
    }, ms);
    this.pending.add(entry);
    return entry;
  }

  /** Clear a handle returned by `setTimeout`. */
  clearTimeout(entry) {
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(entry);
    if (entry.wake) entry.wake();
  }

  /** Resolves after `ms`, or at once when disposed (callers re-check `disposed` after awaiting). */
  sleep(ms) {
    return new Promise((resolve) => {
      const entry = this.setTimeout(resolve, ms);
      if (entry) entry.wake = resolve;
      else resolve();
    });
  }

  /** Clear every armed timer, release every sleeper and abort `signal`. O(n) time, n = armed timers plus listeners of `signal`. */
  dispose() {
    this.disposed = true;
    this.controller.abort();
    for (const entry of [...this.pending]) this.clearTimeout(entry);
  }
}

/**
 * A repeating task that never overlaps itself: the next run is armed only after the current one ends, and a trigger
 * that arrives mid-run queues exactly one more run. `nextDelayMs()` returns the wait before the next run, or
 * undefined to stay idle until the next `trigger()`.
 * Time per run is the task's; the loop adds O(1) time and space.
 */
class Loop {
  constructor(life, task, nextDelayMs) {
    this.life = life;
    this.task = task;
    this.nextDelayMs = nextDelayMs;
    this.running = false;
    this.again = false;
    this.timer = undefined;
    this.current = Promise.resolve();
  }

  /** Run now, or right after the current run; resolves when the run it started or joined ends. */
  trigger() {
    if (this.life.disposed) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.current;
    }
    this.life.clearTimeout(this.timer);
    this.timer = undefined;
    this.running = true;
    this.current = this.execute();
    return this.current;
  }

  /** Run now, or once more after the current run; resolves when that later run ends, never with the current one. */
  triggerNext() {
    if (!this.running || this.life.disposed) return this.trigger();
    this.again = true;
    // The current run's end starts the queued one (afterRun) before its promise settles, so `current` is then the queued run.
    return this.current.then(() => this.current);
  }

  async execute() {
    try {
      await this.task();
    } finally {
      this.running = false;
      this.afterRun();
    }
  }

  afterRun() {
    if (this.life.disposed) return;
    if (this.again) {
      this.again = false;
      this.trigger().catch(NOOP);
      return;
    }
    this.arm();
  }

  /** (Re)arm the timer from `nextDelayMs()` unless a run is in progress. */
  arm() {
    if (this.running || this.life.disposed) return;
    this.life.clearTimeout(this.timer);
    this.timer = undefined;
    const ms = this.nextDelayMs();
    if (ms !== undefined) this.timer = this.life.setTimeout(() => this.trigger().catch(NOOP), ms);
  }

  stop() {
    this.again = false;
    this.life.clearTimeout(this.timer);
    this.timer = undefined;
  }
}

module.exports = { Lifecycle, Loop, NOOP };
