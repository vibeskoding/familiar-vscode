#!/usr/bin/env node
'use strict';
// Scroll benchmark of the chat panel: a long transcript (tool rows, tables, code blocks, pictures) in the real page, in a real
// headless Chrome, scrolled by wheel ticks and by scrollbar-drag jumps, with and without streaming updates arriving from the host.
//
//   nice -n 10 node tools/bench/scroll.js [--records 6000] [--json-out file]
//
// Per scenario it reports: frame deltas from requestAnimationFrame (p50, p95, max, and the count over 16.7 ms and over 33.4 ms), the
// long tasks (over 50 ms), and the Chrome counters of the run through CDP `Performance.getMetrics` (layout count, style recalculation
// count, their durations, script and task time). The 1-minute load average and the core count are printed beside the numbers: a busy
// machine inflates every time, the counts do not move. Time O(records) to build the fixture, then O(ticks) per scenario.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseArgs } = require('util');
const browser = require('../../test/page/browser');
const { StandIn } = require('../../test/page/stand-in');
const { writeSynthetic } = require('../../test/page/synthetic');
const { Transcript } = require('../../test/core/transcript-fixture');
const { tempDir, cleanup } = require('../../test/core/helpers');

const VIEW = Object.freeze({ width: 1000, height: 800 });
const FRAME_MS = 1000 / 60;
const SLOW_FRAME_MS = FRAME_MS;
const JANK_FRAME_MS = 2 * FRAME_MS;
const WHEEL_TICKS = 150;
const WHEEL_DELTA = 120;
const WHEEL_GAP_MS = 16;
const BLINK_DELTAS = [40, 120, 400];
const DRAG_FRAMES = 150;
const STREAM_GAP_MS = 100;
const SETTLE_MS = 400;
const TOP_EVENTS = Number(process.env.FAMILIAR_BENCH_TOP) || 25;
const COUNTERS = ['LayoutCount', 'RecalcStyleCount', 'LayoutDuration', 'RecalcStyleDuration', 'ScriptDuration', 'TaskDuration'];
const round = (n, k = 10) => Math.round(n * k) / k;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const percentile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];

/** The recorder the page runs during a scenario: one entry per animation frame. */
const RECORDER = `(() => {
  window.__frames = []; window.__recording = true;
  let last = performance.now();
  const tick = (t) => { window.__frames.push(t - last); last = t; if (window.__recording) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  return true;
})()`;

async function counters(page) {
  const { metrics } = await page.send('Performance.getMetrics');
  return Object.fromEntries(metrics.filter((m) => COUNTERS.includes(m.name)).map((m) => [m.name, m.value]));
}

/** Trace summary: total duration by event name, over the events of the renderer and the compositor/raster threads, longest first. */
function summarise(events) {
  const totals = new Map();
  for (const e of events) {
    if (e.ph !== 'X' || !e.dur) continue;
    const t = totals.get(e.name) || { ms: 0, n: 0, max: 0 };
    t.ms += e.dur / 1000;
    t.n += 1;
    t.max = Math.max(t.max, e.dur / 1000);
    totals.set(e.name, t);
  }
  const main = events.filter((e) => e.ph === 'X' && e.name === 'ProxyMain::BeginMainFrame').map((e) => e.dur / 1000).sort((a, b) => a - b);
  const summary = main.length ? [{ name: 'BeginMainFrame p50/p95/max', ms: round(percentile(main, 0.5)), n: round(percentile(main, 0.95)), maxMs: round(main[main.length - 1]) }] : [];
  return summary.concat([...totals].sort((a, b) => b[1].ms - a[1].ms).slice(0, TOP_EVENTS).map(([name, t]) => ({ name, ms: round(t.ms), n: t.n, maxMs: round(t.max) })));
}

/** Record a Chrome trace while `fn` runs; resolves the event list. */
async function traced(chrome, fn) {
  const events = [];
  chrome.cdp.on('Tracing.dataCollected', (p) => events.push(...p.value));
  await chrome.cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'cc', 'gpu', 'viz', 'blink', 'v8'] } });
  await fn();
  const done = new Promise((resolve) => chrome.cdp.on('Tracing.tracingComplete', resolve));
  await chrome.cdp.send('Tracing.end');
  await done;
  return events;
}

/** Frame statistics of the recorded deltas. */
function frameStats(deltas) {
  const sorted = [...deltas].sort((a, b) => a - b);
  return {
    frames: sorted.length,
    p50: round(percentile(sorted, 0.5)),
    p95: round(percentile(sorted, 0.95)),
    max: round(sorted[sorted.length - 1]),
    over16: sorted.filter((d) => d > SLOW_FRAME_MS + 1).length,
    over33: sorted.filter((d) => d > JANK_FRAME_MS + 1).length,
  };
}

/** Scroll by wheel ticks, from the end of the list upwards. */
async function wheel(page, delta = WHEEL_DELTA) {
  for (let k = 0; k < WHEEL_TICKS; k += 1) {
    await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 500, y: 400, deltaX: 0, deltaY: -delta });
    await sleep(WHEEL_GAP_MS);
  }
}

/**
 * The blink recorder: after every frame it checks what the user would see. A frame is blank when the rows layer does not cover the view
 * (a gap above or below, not past the first or last item) or a row inside the view is still a placeholder; a jump is a frame where a row that stayed in
 * the view moved on screen by something other than whole wheel ticks (the list moved under the user, a layout shift that shows); a reinsertion is a row taken out of the rows layer and
 * put back in the same pass (it loses its layout and its paint).
 */
const BLINK_RECORDER = `(() => {
  const s = document.getElementById('tx-scroller'); const rows = document.getElementById('tx-rows');
  const out = window.__blink = { frames: 0, blank: 0, gap: 0, placeholder: 0, jumps: 0, shifts: [], reinserted: 0, added: 0, removed: 0, running: true };
  new MutationObserver((records) => { const added = new Set(); const removed = new Set(); for (const r of records) { r.addedNodes.forEach((n) => added.add(n)); r.removedNodes.forEach((n) => removed.add(n)); } out.added += added.size; out.removed += removed.size; added.forEach((n) => { if (removed.has(n)) out.reinserted += 1; }); }).observe(rows, { childList: true });
  let last = s.scrollTop; let seen = new Map();
  const check = () => {
    const v = s.getBoundingClientRect(); const r = rows.getBoundingClientRect();
    const atEnd = rows.lastElementChild && Number(rows.lastElementChild.dataset.i) >= window.__lastIndex; const atStart = rows.firstElementChild && Number(rows.firstElementChild.dataset.i) === 0;
    const gap = (r.top > v.top + 1 && !atStart) || (r.bottom < v.bottom - 1 && !atEnd);
    const placeholder = [...rows.children].some((e) => !e.dataset.filled && e.getBoundingClientRect().bottom > v.top && e.getBoundingClientRect().top < v.bottom);
    out.frames += 1; if (gap) out.gap += 1; if (placeholder) out.placeholder += 1; if (gap || placeholder) out.blank += 1;
    const d = s.scrollTop - last; last = s.scrollTop;
    const now = new Map(); let moved = false;
    for (const e of rows.children) { const b = e.getBoundingClientRect(); if (b.bottom > v.top && b.top < v.bottom) { now.set(e.dataset.i, b.top); const was = seen.get(e.dataset.i); if (was !== undefined) { const step = b.top - was; const off = Math.abs(step - Math.round(step / window.__wheelDelta) * window.__wheelDelta); if (off > 1.5) { moved = true; if (out.shifts.length < 30) out.shifts.push([e.dataset.i, Math.round(step), Math.round(d)]); } } } }
    seen = now; if (moved) out.jumps += 1;
  };
  const tick = () => { setTimeout(check, 0); if (out.running) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  return true;
})()`;

/** Scrollbar drag: one jump of the scroll position per animation frame, across the whole list. */
function drag(page) {
  return page.evaluate(`new Promise((done) => {
    const s = document.getElementById('tx-scroller');
    const range = s.scrollHeight - s.clientHeight;
    let k = 0;
    const step = () => { s.scrollTop = range * (1 - k / ${DRAG_FRAMES}); k += 1; if (k <= ${DRAG_FRAMES}) requestAnimationFrame(step); else done(true); };
    requestAnimationFrame(step);
  })`);
}

/** One streaming reply: the file grows by a line of text every STREAM_GAP_MS until `stop()`. Returns the stop function. */
function startStream(file, stand, last) {
  const tail = new Transcript({ start: Date.parse('2026-12-03T00:00:00Z') });
  tail.leaf = stand.session.index.uuid[stand.session.index.chain[stand.session.index.chain.length - 1]];
  let running = true;
  const loop = (async () => {
    for (let k = 0; running; k += 1) {
      tail.lines = [];
      tail.text(`Streaming ${last + k}: ${'word '.repeat(12)}`);
      fs.appendFileSync(file, tail.text_());
      await stand.grew();
      await sleep(STREAM_GAP_MS);
    }
  })();
  return async () => { running = false; await loop; await stand.idle(); };
}

async function toEnd(page, stand) {
  const last = stand.session.size - 1;
  await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = s.scrollHeight; return true; })()");
  await page.waitFor(`(() => { const s = document.getElementById('tx-scroller'); const rows = document.querySelectorAll('#tx-rows > .tx-item'); return rows.length > 0 && s.scrollHeight - s.scrollTop - s.clientHeight <= 8 && Number(rows[rows.length - 1].dataset.i) >= ${last} && [...rows].every((r) => r.dataset.filled); })()`, { what: 'the end of the list', ms: 30000 });
}

/** Run one scenario: `scroll(page)` while the recorder runs, with `stream` true a reply streams in at the same time. */
async function scenario(page, stand, file, { name, scroll, stream }) {
  await toEnd(page, stand);
  await page.frames();
  await sleep(SETTLE_MS);
  await page.evaluate('window.__long.length = 0; true');
  const stop = stream ? startStream(file, stand, stand.session.size) : undefined;
  const before = await counters(page);
  const load = os.loadavg()[0];
  await page.evaluate(RECORDER);
  await scroll(page);
  await page.evaluate('window.__recording = false; true');
  await page.frames();
  const after = await counters(page);
  if (stop) await stop();
  const frames = await page.evaluate('window.__frames.slice(1)');
  const long = await page.evaluate('window.__long.slice()');
  const delta = Object.fromEntries(COUNTERS.map((c) => [c, after[c] - before[c]]));
  const dom = await page.evaluate('document.getElementsByTagName("*").length');
  return {
    name,
    load1: round(load, 100),
    frame: frameStats(frames),
    longTasks: long.length,
    longestMs: long.length ? round(Math.max(...long)) : 0,
    layouts: delta.LayoutCount,
    recalcs: delta.RecalcStyleCount,
    layoutMs: round(delta.LayoutDuration * 1000),
    recalcMs: round(delta.RecalcStyleDuration * 1000),
    scriptMs: round(delta.ScriptDuration * 1000),
    taskMs: round(delta.TaskDuration * 1000),
    domNodes: dom,
  };
}

/** Scroll upwards by wheel ticks of `delta` px with the blink recorder on. Resolves its counters. */
async function blink(page, stand, delta) {
  await toEnd(page, stand);
  await page.frames();
  await sleep(SETTLE_MS);
  await page.evaluate(`window.__wheelDelta = ${delta}; window.__lastIndex = ${stand.session.size - 1}; true`);
  await page.evaluate(BLINK_RECORDER);
  await wheel(page, delta);
  await sleep(SETTLE_MS);
  await page.evaluate('window.__blink.running = false; true');
  const { running, ...counts } = await page.evaluate('window.__blink');
  return { name: `blink wheel ${delta}px`, ...counts };
}

/** Build the fixture, open the page, run the four scenarios. Resolves `{ machine, records, results }`. */
async function run({ records = 6000, trace = false, prelude } = {}) {
  const executable = browser.findBrowser();
  if (!executable) throw new Error('no Chrome or Chromium found (set FAMILIAR_BROWSER)');
  browser.ensureBuilt();
  const server = await browser.startServer();
  const chrome = await browser.launchBrowser(executable, { ttlMs: 900000 });
  try {
    const file = path.join(tempDir('bench-scroll-'), 's.jsonl');
    writeSynthetic(file, { records, rich: true });
    const stand = new StandIn({ file, cwd: '/w/repo' });
    const page = await browser.openPage(chrome, server, VIEW);
    page.onMessage = stand.attach(page);
    if (prelude) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: prelude });
    await page.send('Page.navigate', { url: `${server.origin}/` });
    while (!stand.session.size) await sleep(5);
    await toEnd(page, stand);
    const results = [];
    let top;
    if (trace) {
      await toEnd(page, stand);
      await sleep(SETTLE_MS);
      top = summarise(await traced(chrome, () => wheel(page)));
    }
    for (const [name, scroll, stream] of [['wheel', wheel, false], ['wheel+stream', wheel, true], ['drag', drag, false], ['drag+stream', drag, true]]) {
      results.push(await scenario(page, stand, file, { name, scroll, stream }));
    }
    const probe = prelude ? await page.evaluate('window.__probe || null') : undefined;
    const blinks = [];
    for (const delta of BLINK_DELTAS) blinks.push(await blink(page, stand, delta));
    const errors = await page.evaluate('window.__errors');
    await page.close();
    return { machine: { cores: os.cpus().length, load1: round(os.loadavg()[0], 100) }, records, entries: stand.session.size, errors, results, blinks, ...(probe ? { probe } : {}), ...(top ? { top } : {}) };
  } finally {
    await chrome.close();
    await server.close();
    cleanup();
  }
}

if (require.main === module) {
  const { values } = parseArgs({ options: { records: { type: 'string', default: '6000' }, 'json-out': { type: 'string' }, trace: { type: 'boolean', default: false } } });
  run({ records: Number(values.records), trace: values.trace }).then((out) => {
    const text = JSON.stringify(out, null, 2);
    if (values['json-out']) fs.writeFileSync(values['json-out'], text);
    console.log(text);
  }).catch((err) => { console.error(err); process.exitCode = 1; });
}

module.exports = { run, frameStats, percentile };
