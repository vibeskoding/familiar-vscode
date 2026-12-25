'use strict';
// Time budgets that stay true on a loaded machine. A wall-clock budget also counts the time the test waits for a CPU, and a shared CI
// runner (or a developer machine with other builds running) stretches that many times over: hostile-input and size budgets failed so
// on 2026-12-25 with no change in the code under test. These helpers measure the CPU time the work itself takes instead.
//   cpuMs(fn)       the CPU time (user + system, this process) of one synchronous call, in ms;
//   bestCpuMs(fn)   the least of up to `runs` such calls: a pathological (super-linear) input is slow in every run, a busy neighbour only in some.
// The budget keeps its number: on an idle machine the CPU time of a synchronous call equals its wall time; under load only the wall time
// grows (the call waits for a CPU), and that is the noise removed. Work of the garbage collector's threads counts too, so nothing is hidden.

/** CPU time of `fn()` in ms (user + system of this process; a synchronous call keeps the other threads idle). O(1) besides `fn`. */
function cpuMs(fn, usage = process.cpuUsage) {
  const start = usage();
  fn();
  const { user, system } = usage(start);
  return (user + system) / 1000;
}

/**
 * The CPU time of one call of `fn`, in ms, averaged over as many calls as add up to `atLeastMs`. On Windows the process CPU clock moves in
 * ticks of about 15.6 ms, so one call of 20 ms reads as 15.6 or 31.2 and a ratio of two such readings is noise (2026-12-25: a linear input read
 * 16 -> 62 ms on the Windows runner); over many ticks one tick is a small share. `usage` is a seam for the clock. O(calls).
 */
function averageCpuMs(fn, { atLeastMs = 100, maxCalls = 1000, usage = process.cpuUsage } = {}) {
  let total = 0;
  let calls = 0;
  while (total < atLeastMs && calls < maxCalls) {
    total += cpuMs(fn, usage);
    calls += 1;
  }
  return total / calls;
}

/**
 * The least CPU time of up to `runs` calls of `fn`, in ms. It stops at the first call that takes at most `enough` ms: the verdict of a
 * budget is the same as after every run, and a passing check costs one call.
 */
function bestCpuMs(fn, { runs = 3, enough = 0 } = {}) {
  let best = Infinity;
  for (let i = 0; i < runs && best > enough; i += 1) best = Math.min(best, cpuMs(fn));
  return best;
}

module.exports = { cpuMs, bestCpuMs, averageCpuMs };
