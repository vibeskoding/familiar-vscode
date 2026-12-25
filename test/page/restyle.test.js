'use strict';
// A live append restyles what it adds, not the whole panel (2.0.1 perf fix, 2026-12-25). A `:has()` on the panel for the header's fade
// (`.panel:has(#tx-pinned:not([hidden])) .header::after`) made every row the list added or removed restyle every element of the panel: on
// this file 623 elements per append of 602 (1.04), against 79 (0.13) without it. The page now marks the header itself (code-block.js
// `watchStuck`). The counts come from the browser's own trace (`UpdateLayoutTree` element counts), so a busy machine does not move them.
// Heavy (a browser): run under `nice`. Skipped, with the reason, without a browser.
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
const APPENDS = 12;
/** Elements restyled per appended turn, as a share of the page's elements: 1.04 with the panel-wide restyle, 0.13 without it. */
const MAX_RESTYLED_SHARE = 0.25;
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const AT_END = `(() => { const s = document.getElementById('tx-scroller'); const rows = [...document.querySelectorAll('#tx-rows > .tx-item')];
  return rows.length > 0 && rows.slice(-3).every((r) => r.dataset.filled) && s.scrollHeight - s.scrollTop - s.clientHeight <= 8; })()`;
const FADE = "getComputedStyle(document.getElementById('header'), '::after').content";

/** Open the page on `file` and wait for its last screen. */
async function openAtEnd(file) {
  const stand = new StandIn({ file, cwd: '/w/repo' });
  const page = await browser.openPage(chrome, server, { width: 1000, height: 800 });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor(AT_END, { what: 'the last screen', ms: 20000 });
  await page.frames();
  await stand.idle();
  return { page, stand, file };
}

/** Append `count` live turns the way the tail does (a write, a read, one message) while the browser traces; resolves the trace events. */
async function appendTraced(page, stand, file, count) {
  const tail = new Transcript({ start: Date.parse('2026-12-03T00:00:00Z') });
  tail.leaf = stand.session.index.uuid[stand.session.index.chain[stand.session.index.chain.length - 1]];
  const events = [];
  chrome.cdp.on('Tracing.dataCollected', (p) => events.push(...p.value));
  await chrome.cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline'] } });
  for (let k = 0; k < count; k += 1) {
    tail.lines = [];
    tail.user(`Live question ${k}`);
    tail.text(`Live answer ${k}: ${'words '.repeat(20 + k)}`);
    fs.appendFileSync(file, tail.text_());
    await stand.grew();
    await sleep(25);
  }
  await page.frames();
  await stand.idle();
  const done = new Promise((resolve) => chrome.cdp.on('Tracing.tracingComplete', resolve));
  await chrome.cdp.send('Tracing.end');
  await done;
  return events;
}

test('a live append restyles a bounded share of the page, not the whole panel', { skip }, async () => {
  const file = path.join(tempDir('test-restyle-'), 's.jsonl');
  writeSynthetic(file, { records: 600 });
  const { page, stand } = await openAtEnd(file);
  try {
    const events = await appendTraced(page, stand, file, APPENDS);
    const restyled = events.filter((e) => e.name === 'UpdateLayoutTree' && e.ph === 'X').reduce((n, e) => n + ((e.args && e.args.elementCount) || 0), 0);
    const elements = await page.evaluate('document.getElementsByTagName("*").length');
    const share = restyled / APPENDS / elements;
    assert.ok(restyled > 0, 'the trace holds the style recalculations');
    assert.ok(share <= MAX_RESTYLED_SHARE, `${Math.round(restyled / APPENDS)} elements restyled per append of ${elements} (${share.toFixed(2)}, limit ${MAX_RESTYLED_SHARE})`);
    assert.ok(await page.evaluate(`document.body.innerText.includes('Live answer ${APPENDS - 1}:')`), 'the last live turn is drawn');
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});

test('the header drops its fade while the pinned prompt shows and gets it back when the prompt goes', { skip }, async () => {
  // One prompt and a long reply, as in page.test.js: at the end of the list the prompt is above the view and pinned; at the top it is in view.
  const t = new Transcript();
  t.user('Pinned question about the parser');
  t.text(Array.from({ length: 60 }, (_, n) => `Paragraph ${n} of a very long reply.`).join('\n\n'));
  const file = path.join(tempDir('test-restyle-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const { page } = await openAtEnd(file);
  const covered = "document.getElementById('header').hasAttribute('data-covered')";
  const scrollTo = (top) => page.evaluate(`(() => { document.getElementById('tx-scroller').scrollTop = ${top}; return true; })()`);
  try {
    await page.waitFor("!document.getElementById('tx-pinned').hidden", { what: 'the pinned prompt at the end' });
    await page.frames();
    assert.deepEqual([await page.evaluate(covered), await page.evaluate(FADE)], [true, 'none'], 'no fade over the pinned prompt');
    await scrollTo(0);
    await page.waitFor("document.getElementById('tx-pinned').hidden", { what: 'the pin hidden at the top' });
    await page.frames();
    assert.equal(await page.evaluate(covered), false);
    assert.notEqual(await page.evaluate(FADE), 'none', 'the fade is back');
    await scrollTo(600);
    await page.waitFor("!document.getElementById('tx-pinned').hidden", { what: 'the pinned prompt again' });
    await page.frames();
    assert.deepEqual([await page.evaluate(covered), await page.evaluate(FADE)], [true, 'none'], 'no fade over the pinned prompt again');
  } finally {
    await page.close();
  }
});
