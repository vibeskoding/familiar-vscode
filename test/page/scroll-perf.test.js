'use strict';
// Scrolling a long transcript stays light and steady (tools/bench/scroll.js, in a real browser): wheel and scrollbar-drag scrolling through
// a 600-turn mixed fixture (tool rows, code, tables, pictures), with and without a reply streaming in. The limits are generous: they fail on a
// clear regression, not on a busy machine (FAMILIAR_BUDGET_FACTOR scales the time limits for a shared runner). What must hold exactly:
//   - no frame shows a blank row or a gap at the edge of the rows (the first two wheel speeds; the fastest may meet a row the host has not
//     sent yet, so it gets a small allowance);
//   - the view never jumps under the user (the browser's scroll anchoring and the list's own correction must not both act);
//   - a row that stays in the list is never taken out and put back (that rebuilds its layout and paint).
// Heavy (a browser, 3,000 entries): run under `nice`. Skipped, with the reason, without a browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');
const { run } = require('../../tools/bench/scroll');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const FACTOR = Number(process.env.FAMILIAR_BUDGET_FACTOR) || 1;
// Layouts per frame: the measured range is 2.6 to 3.2 on the fixed list and 2.9 to 3.5 before the fixes (a streamed append and a scroll can each lay out once in a
// frame, and a slow machine puts more of them in one), so this count cannot tell the two apart; the reinserted-rows and main-thread-per-frame checks do. 4 only catches a runaway.
const LIMIT = Object.freeze({ p95FrameMs: 50 * FACTOR, mainMsPerFrame: 8 * FACTOR, longTaskMs: 100 * FACTOR, layoutsPerFrame: 4, fastBlank: 3 });
// Owner, 2026-12-25: on macOS in CI the frame interval, and only that, is not asserted. The hosted runner (3 virtual cores, Apple M1) cannot reach 50 ms
// even for a page of plain text: p95 66.7 ms, idle and scrolled by wheel (run 51621397869). Our own work per frame is still held to its limit there.
const FRAME_INTERVAL_JUDGED = !(process.platform === 'darwin' && process.env.CI === 'true');
let out;

test.before(async () => {
  if (skip) return;
  out = await run({ records: 6000 });
  console.log(`# scroll bench ${JSON.stringify({ machine: out.machine, entries: out.entries, results: out.results.map(({ name, load1, frame, longTasks, layouts, recalcs, domNodes }) => ({ name, load1, frame, longTasks, layouts, recalcs, domNodes })), blinks: out.blinks.map(({ shifts, ...rest }) => rest) })}`);
});

test('the page has no error while scrolling', { skip }, () => {
  assert.deepEqual(out.errors, []);
});

test('frames: p95 of the frame interval and the main-thread work per frame stay within the limits, with and without streaming', { skip }, (t) => {
  if (!FRAME_INTERVAL_JUDGED) {
    t.diagnostic(`NOT asserted on the hosted macOS runner: p95 frame at most ${LIMIT.p95FrameMs} ms (it reaches 66.7 ms there for a page of plain text). Measured: ${out.results.map((r) => `${r.name} ${r.frame.p95} ms`).join(', ')}`);
  }
  for (const r of out.results) {
    const main = (r.layoutMs + r.recalcMs + r.scriptMs) / r.frame.frames;
    if (FRAME_INTERVAL_JUDGED) assert.ok(r.frame.p95 <= LIMIT.p95FrameMs, `${r.name}: p95 frame ${r.frame.p95} ms against ${LIMIT.p95FrameMs} (load ${r.load1})`);
    assert.ok(main <= LIMIT.mainMsPerFrame, `${r.name}: ${main.toFixed(2)} ms of layout, style and script per frame against ${LIMIT.mainMsPerFrame}`);
    assert.ok(r.layouts / r.frame.frames <= LIMIT.layoutsPerFrame, `${r.name}: ${r.layouts} layouts in ${r.frame.frames} frames`);
  }
});

test('no long task (over 100 ms) while scrolling, with and without streaming', { skip }, () => {
  for (const r of out.results) assert.ok(r.longestMs <= LIMIT.longTaskMs, `${r.name}: longest task ${r.longestMs} ms`);
});

test('no blank row and no gap at the edge of the rows while scrolling at 40, 120 and 400 px a tick', { skip }, () => {
  for (const b of out.blinks) {
    const allowed = b.name.includes('400') ? LIMIT.fastBlank : 0;
    assert.ok(b.blank <= allowed, `${b.name}: ${b.blank} blank frames (gap ${b.gap}, placeholder ${b.placeholder}) of ${b.frames}`);
  }
});

test('the view never jumps: rows in view move only by whole wheel ticks', { skip }, () => {
  for (const b of out.blinks) assert.equal(b.jumps, 0, `${b.name}: ${b.jumps} frames moved the view: ${JSON.stringify(b.shifts)}`);
});

test('a row that stays in the list is never taken out and put back', { skip }, () => {
  for (const b of out.blinks) assert.equal(b.reinserted, 0, `${b.name}: ${b.reinserted} rows reinserted of ${b.added} added`);
});
