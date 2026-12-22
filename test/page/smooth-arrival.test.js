'use strict';
// A block that arrives live while the reader is at the end is revealed with a short ease (opacity and a small rise, final layout from the first
// frame, at most `mo-reveal-max`); a loaded transcript, a burst, the reader's own prompt and reduced motion are not animated; a block taller than
// the view is read from its first line. Real browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { Transcript } = require('../core/transcript-fixture');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const REVEAL_MAX_MS = 250;
const SETTLE_WAIT_MS = 1000;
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

function base(turns = 12) {
  const t = new Transcript();
  for (let i = 0; i < turns; i += 1) {
    t.user(`Question ${i}`);
    t.text(`Answer ${i}\n\n${'Some more text of the answer. '.repeat(4)}`);
  }
  return t;
}

async function open({ reduced = false, wait = true } = {}) {
  const t = base();
  const file = path.join(tempDir('test-arrival-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width: 800, height: 600 });
  if (reduced) await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0");
  await page.waitFor("(() => { const s = document.getElementById('tx-scroller'); return s.scrollHeight - s.scrollTop - s.clientHeight <= 1; })()", { what: 'the end' });
  if (wait) await new Promise((r) => setTimeout(r, SETTLE_WAIT_MS));
  const tail = new Transcript({ start: Date.parse('2026-12-03T00:00:00Z') });
  tail.leaf = stand.session.index.uuid[stand.session.index.chain[stand.session.index.chain.length - 1]];
  const arrive = async (build) => {
    tail.lines = [];
    build(tail);
    fs.appendFileSync(file, tail.text_());
    await stand.grew();
  };
  return { page, arrive, done: () => page.close() };
}

/** The reveal of the last drawn item: its class, its animations' durations, and its layout size (the rise moves it, it never resizes it) now. */
const LAST = `(() => {
  const el = [...document.querySelectorAll('#tx-rows > .tx-item')].pop();
  const a = el.getAnimations().map((x) => x.effect.getComputedTiming().duration);
  return { cls: el.className, text: el.textContent.slice(0, 20), durations: a, box: [el.offsetHeight, el.offsetLeft, el.offsetWidth] };
})()`;

test('a reply that arrives live is revealed, in at most 250 ms, and a longer one takes longer up to the cap', { skip }, async () => {
  const { page, arrive, done } = await open();
  try {
    await arrive((t) => t.text('Short live reply'));
    await page.waitFor("[...document.querySelectorAll('#tx-rows > .tx-item')].pop().textContent.includes('Short live reply')", { what: 'the reply' });
    const short = await page.evaluate(LAST);
    assert.match(short.cls, /mo-enter/);
    assert.ok(short.durations.length > 0 && Math.max(...short.durations) <= REVEAL_MAX_MS, `short: ${JSON.stringify(short.durations)}`);
    await arrive((t) => t.text(`Long live reply ${'x'.repeat(300)}`));
    await page.waitFor("[...document.querySelectorAll('#tx-rows > .tx-item')].pop().textContent.includes('Long live reply')", { what: 'the long reply' });
    const long = await page.evaluate(LAST);
    assert.ok(Math.max(...long.durations) > Math.max(...short.durations), `longer takes longer: ${JSON.stringify([short.durations, long.durations])}`);
    await arrive((t) => t.text(`Huge live reply ${'x'.repeat(2000)}`));
    await page.waitFor("[...document.querySelectorAll('#tx-rows > .tx-item')].pop().textContent.includes('Huge live reply')", { what: 'the huge reply' });
    const huge = await page.evaluate(LAST);
    assert.ok(Math.max(...huge.durations) <= REVEAL_MAX_MS, `capped: ${JSON.stringify(huge.durations)}`);
    await page.waitFor('[...document.querySelectorAll("#tx-rows > .tx-item")].pop().getAnimations().length === 0', { what: 'the reveal done', ms: 1000 });
  } finally {
    await done();
  }
});

test('the layout size is the same at frame 0 and when the reveal is over (no height animation)', { skip }, async () => {
  const { page, arrive, done } = await open();
  try {
    await arrive((t) => t.text(`Box reply ${'word '.repeat(40)}`));
    await page.waitFor("[...document.querySelectorAll('#tx-rows > .tx-item')].pop().textContent.includes('Box reply')", { what: 'the reply' });
    const first = await page.evaluate(LAST);
    await page.waitFor('[...document.querySelectorAll("#tx-rows > .tx-item")].pop().getAnimations().length === 0', { what: 'the reveal done', ms: 1000 });
    const last = await page.evaluate(LAST);
    assert.deepEqual(first.box, last.box, JSON.stringify([first, last]));
  } finally {
    await done();
  }
});

test('a burst of records is not animated, and neither is anything right after the page loaded', { skip }, async () => {
  const burst = await open();
  try {
    await burst.arrive((t) => { for (let i = 0; i < 10; i += 1) t.text(`Burst ${i}`); });
    await burst.page.waitFor("document.body.textContent.includes('Burst 9')", { what: 'the burst' });
    assert.equal(await burst.page.evaluate("document.querySelectorAll('.mo-enter').length"), 0);
  } finally {
    await burst.done();
  }
  const early = await open({ wait: false });
  try {
    await early.arrive((t) => t.text('Early reply'));
    await early.page.waitFor("document.body.textContent.includes('Early reply')", { what: 'the reply' });
    assert.equal(await early.page.evaluate("document.querySelectorAll('.mo-enter').length"), 0);
  } finally {
    await early.done();
  }
});

test('the reader\'s own prompt arriving from the host does not animate', { skip }, async () => {
  const { page, arrive, done } = await open();
  try {
    await arrive((t) => t.user('My own prompt'));
    await page.waitFor("document.body.textContent.includes('My own prompt')", { what: 'the prompt' });
    assert.equal(await page.evaluate("document.querySelectorAll('.mo-enter').length"), 0);
  } finally {
    await done();
  }
});

test('reduced motion: the reveal is instant', { skip }, async () => {
  const { page, arrive, done } = await open({ reduced: true });
  try {
    await arrive((t) => t.text('Reduced reply'));
    await page.waitFor("document.body.textContent.includes('Reduced reply')", { what: 'the reply' });
    const r = await page.evaluate(LAST);
    assert.ok(r.durations.every((d) => d === 0), JSON.stringify(r.durations));
  } finally {
    await done();
  }
});

test('a block taller than the view is read from its first line; a short one keeps the view at the end', { skip }, async () => {
  const { page, arrive, done } = await open();
  try {
    const dist = "(() => { const s = document.getElementById('tx-scroller'); return s.scrollHeight - s.scrollTop - s.clientHeight; })()";
    await arrive((t) => t.text('Short follow reply'));
    await page.waitFor("document.body.textContent.includes('Short follow reply')", { what: 'the reply' });
    await page.frames();
    assert.ok(Math.abs(await page.evaluate(dist)) <= 1, 'a short block keeps the end');
    await arrive((t) => t.text(`Tall reply starts here\n\n${'A long paragraph of the tall reply. '.repeat(400)}`));
    await page.waitFor("document.body.textContent.includes('Tall reply starts here')", { what: 'the tall reply' });
    await page.frames();
    await new Promise((r) => setTimeout(r, 300));
    const where = await page.evaluate(`(() => {
      const el = [...document.querySelectorAll('#tx-rows > .tx-item')].find((e) => e.textContent.includes('Tall reply starts here'));
      const v = document.getElementById('tx-scroller').getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return { top: r.top - v.top, height: r.height, view: v.height, latest: !document.getElementById('tx-latest').hidden };
    })()`);
    assert.ok(where.height > where.view, `the block is taller than the view: ${JSON.stringify(where)}`);
    assert.ok(where.top >= -1 && where.top < where.view / 2, `its first line is in view: ${JSON.stringify(where)}`);
    assert.equal(where.latest, true, 'the jump-to-latest button offers the end');
  } finally {
    await done();
  }
});
