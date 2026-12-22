'use strict';
// The render budgets of SPK-P5 (render spike report, section 1) held in a test, in a real browser, through the real index and windows:
//   1. a 10,000-turn transcript opens to the last screen in at most 1 s (every show of a tab pays this, decision D-1);
//   2. a live append costs at most 16 ms of main-thread work per turn;
//   3. no long task (over 50 ms) while opening, scrolling the whole list and appending;
//   4. the page's JS heap stays at or below 150 MB.
// The numbers go to the test output. Heavy (a 27 MB file, a browser): run under `nice`. Skipped, with the reason, without a browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { writeSynthetic } = require('./synthetic');
const { Transcript } = require('../core/transcript-fixture');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
// FAMILIAR_BUDGET_FACTOR (for a shared runner) scales the time limits only; the canary bounds below catch a regression of 10 times that the limits would hide.
const FACTOR = Number(process.env.FAMILIAR_BUDGET_FACTOR) || 1;
const BUDGET = Object.freeze({ openMs: 1000 * FACTOR, appendMs: 16 * FACTOR, longTaskMs: 50, heapMb: 150 });
const CANARY = Object.freeze({ heapMb: 30, domNodes: 600 });
const APPENDS = 150;
let chrome;
let server;
let file;
let info;
const results = {};

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer();
  chrome = await browser.launchBrowser(executable);
  file = path.join(tempDir('test-budget-'), 's.jsonl');
  info = writeSynthetic(file, { records: 10000 });
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
  if (Object.keys(results).length) console.log(`# render budgets ${JSON.stringify({ budget: BUDGET, results })}`);
});

const metrics = async (page) => Object.fromEntries((await page.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));

/** Open the page on the file and wait until the last screen is drawn and painted. Resolves `{ page, stand, ms }`. */
async function openLast(label) {
  const stand = new StandIn({ file, cwd: '/w/repo' });
  const page = await browser.openPage(chrome, server, { width: 1000, height: 800 });
  page.onMessage = stand.attach(page);
  const started = performance.now();
  await page.send('Page.navigate', { url: `${server.origin}/` });
  while (!stand.session.size) await new Promise((r) => setTimeout(r, 2));
  const n = stand.session.size;
  await page.waitFor(`(() => {
    const rows = [...document.querySelectorAll('#tx-rows > .tx-item')];
    const s = document.getElementById('tx-scroller');
    return rows.length > 0 && rows.slice(-3).every((r) => r.dataset.filled) && Number(rows[rows.length - 1].dataset.i) === ${n - 1} && s.scrollHeight - s.scrollTop - s.clientHeight <= 8;
  })()`, { what: `${label}: the last screen`, ms: 20000 });
  await page.frames();
  const ms = performance.now() - started;
  await stand.idle();
  return { page, stand, ms };
}

test('the synthetic transcript is the size of the spike file: 10,000 records, about 27 MB', { skip }, () => {
  assert.equal(info.records, 10000);
  assert.ok(info.bytes > 20e6 && info.bytes < 40e6, `bytes ${info.bytes}`);
  results.file = { records: info.records, megabytes: Math.round(info.bytes / 1e5) / 10 };
});

test('budget 1: a 10,000-turn transcript opens to the last screen in at most 1 s, three times over (every show of the tab)', { skip }, async () => {
  const opens = [];
  for (let k = 0; k < 3; k += 1) {
    const { page, stand, ms } = await openLast(`open ${k + 1}`);
    opens.push(Math.round(ms));
    results.indexMs = stand.indexMs;
    results.entries = stand.session.size;
    await page.close();
  }
  results.openMs = opens;
  assert.ok(Math.max(...opens) <= BUDGET.openMs, `opens ${opens.join(', ')} ms against ${BUDGET.openMs}`);
});

test('budgets 2, 3 and 4: scrolling the whole list and 150 live appends cost at most 16 ms a turn, no long task, heap at most 150 MB', { skip }, async () => {
  const { page, stand } = await openLast('scroll and append');
  try {
    // Scroll through the list from the end to the top in screens, waiting for each screen to be drawn.
    const steps = 80;
    const range = await page.evaluate("document.getElementById('tx-scroller').scrollHeight");
    for (let k = steps; k >= 0; k -= 1) {
      await page.evaluate(`(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = Math.floor((s.scrollHeight - s.clientHeight) * ${k / steps}); return true; })()`);
      await page.waitFor("[...document.querySelectorAll('#tx-rows > .tx-item')].every((e) => e.dataset.filled)", { what: `screen ${k}`, ms: 15000 });
    }
    results.scrolledPx = range;
    // Back to the end, then append turns one by one the way the tail does (a write, a read, one message).
    await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = s.scrollHeight; return true; })()");
    const last = stand.session.size - 1;
    await page.waitFor(`(() => { const s = document.getElementById('tx-scroller'); const rows = document.querySelectorAll('#tx-rows > .tx-item'); return s.scrollHeight - s.scrollTop - s.clientHeight <= 8 && Number(rows[rows.length - 1].dataset.i) === ${last}; })()`, { what: 'the end again' });
    const tail = new Transcript({ start: Date.parse('2026-12-03T00:00:00Z') });
    tail.leaf = stand.session.index.uuid[stand.session.index.chain[stand.session.index.chain.length - 1]];
    const before = await metrics(page);
    const hostMs = [];
    for (let k = 0; k < APPENDS; k += 1) {
      tail.lines = [];
      tail.user(`Live question ${k}`);
      tail.text(`Live answer ${k}: ${'words '.repeat(20 + (k % 30))}`);
      fs.appendFileSync(file, tail.text_());
      const t0 = performance.now();
      await stand.grew();
      hostMs.push(performance.now() - t0);
      await new Promise((r) => setTimeout(r, 25));
    }
    await page.frames();
    await stand.idle();
    const after = await metrics(page);
    const taskMs = (after.TaskDuration - before.TaskDuration) * 1000;
    const scriptMs = (after.ScriptDuration - before.ScriptDuration) * 1000;
    // The wait of 25 ms between turns is idle time, not task time: TaskDuration is the main thread's busy time.
    const perTurn = taskMs / APPENDS;
    results.appendMsPerTurn = Math.round(perTurn * 100) / 100;
    results.appendScriptMsPerTurn = Math.round((scriptMs / APPENDS) * 100) / 100;
    results.hostMsPerAppend = { p50: Math.round(hostMs.sort((a, b) => a - b)[APPENDS >> 1] * 10) / 10, max: Math.round(hostMs[APPENDS - 1] * 10) / 10 };
    const shown = await page.evaluate(`(() => { const s = document.getElementById('tx-scroller'); return { top: s.scrollTop, height: s.scrollHeight, view: s.clientHeight, last: [...document.querySelectorAll('#tx-rows > .tx-item')].slice(-3).map((r) => r.dataset.i + ':' + (r.dataset.filled ? 'F' : 'P') + ':' + r.textContent.slice(0, 30)) }; })()`);
    assert.ok(shown.last.some((row) => row.includes(`Live answer ${APPENDS - 1}:`)), `the last live turn is on screen: ${JSON.stringify(shown)}`);
    assert.ok(perTurn <= BUDGET.appendMs, `${perTurn.toFixed(2)} ms of main-thread work per appended turn against ${BUDGET.appendMs}`);
    const long = await page.evaluate('window.__long');
    results.longTasks = long.length;
    results.longestTaskMs = long.length ? Math.round(Math.max(...long)) : 0;
    assert.deepEqual(long.filter((d) => d > BUDGET.longTaskMs), [], 'long tasks over 50 ms while opening, scrolling the whole list and appending');
    await page.send('HeapProfiler.collectGarbage');
    const { usedSize } = await page.send('Runtime.getHeapUsage');
    results.heapMb = Math.round(usedSize / 1e5) / 10;
    assert.ok(usedSize <= BUDGET.heapMb * 1e6, `heap ${results.heapMb} MB against ${BUDGET.heapMb}`);
    assert.ok(usedSize <= CANARY.heapMb * 1e6, `canary: heap ${results.heapMb} MB, over ${CANARY.heapMb} MB means something grew with the list`);
    results.domNodes = await page.evaluate('document.getElementsByTagName("*").length');
    assert.ok(results.domNodes < CANARY.domNodes, `the DOM stays bounded: ${results.domNodes} elements, canary ${CANARY.domNodes}`);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});
