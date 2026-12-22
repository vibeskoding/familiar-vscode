'use strict';
// Sending snaps the view to the end at once (FC-TRN-21): the moment a message is sent (a new Sending or Queued bubble, or Send now) the list is at
// its end in the same task, with no animation and even when the reader had scrolled up, the bubble fully above the bottom padding (the composer's
// room); the next frame keeps it there; a reply that streams in afterwards does not pull a reader who scrolled away. Real browser, every frame recorded.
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
const WIDTHS = [320, 400, 600];
const TOLERANCE_PX = 1;
const FRAMES = 12;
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

function transcript(turns) {
  const t = new Transcript();
  for (let i = 0; i < turns; i += 1) {
    t.user(`Question ${i}`);
    t.text(`Answer ${i}\n\n${'Some more text of the answer. '.repeat(20)}`);
  }
  return t;
}

async function open(t, width) {
  const file = path.join(tempDir('test-snap-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width, height: 600 });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0");
  await page.waitFor("(() => { const s = document.getElementById('tx-scroller'); return s.scrollHeight - s.scrollTop - s.clientHeight <= 1; })()", { what: 'the end' });
  await page.frames();
  return { page, stand, file, done: () => page.close() };
}

/** In the page: how far the view is from the end, and whether the pending bubble `id` is wholly in view above the bottom padding. */
const STATE = (id) => `(() => {
  const s = document.getElementById('tx-scroller');
  const b = document.querySelector('.tx-item.pending[data-client="${id}"]');
  const v = s.getBoundingClientRect();
  const room = parseFloat(getComputedStyle(s).paddingBottom) || 0;
  const r = b && b.getBoundingClientRect();
  return { end: s.scrollHeight - s.scrollTop - s.clientHeight, visible: !!r && r.top >= v.top - 1 && r.bottom <= v.bottom - room + 1 };
})()`;

const scrollToMiddle = async (page) => {
  await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop = s.scrollHeight * 0.5; return true; })()");
  await page.waitFor("(() => { const s = document.getElementById('tx-scroller'); return s.scrollHeight - s.scrollTop - s.clientHeight > 600; })()", { what: 'the middle' });
  await page.frames();
  await new Promise((r) => setTimeout(r, 300));
};

for (const width of WIDTHS) {
  for (const state of ['sending', 'queued']) {
    test(`at ${width} px a ${state} bubble snaps the view to the end in the same task, scrolled up or not, and stays there in the frames after`, { skip }, async () => {
      const { page, done } = await open(transcript(40), width);
      try {
        await scrollToMiddle(page);
        const same = await page.evaluate(`(() => { window.familiarTranscript.setDelivery('c1', '${state}', 'Hello there'); return ${STATE('c1')}; })()`);
        assert.ok(Math.abs(same.end) <= TOLERANCE_PX, `the same task: ${same.end} px from the end`);
        assert.equal(same.visible, true, 'the same task: the bubble is wholly in view');
        const frames = await page.evaluate(`new Promise((done) => { const out = []; let k = 0; const tick = () => { out.push(${STATE('c1')}); k += 1; if (k < ${FRAMES}) requestAnimationFrame(tick); else done(out); }; requestAnimationFrame(tick); })`);
        for (const [k, f] of frames.entries()) {
          assert.ok(Math.abs(f.end) <= TOLERANCE_PX, `frame ${k}: ${f.end} px from the end`);
          assert.equal(f.visible, true, `frame ${k}: the bubble is wholly in view`);
        }
      } finally {
        await done();
      }
    });
  }
}

test('a second message and Send now (a bubble that turns Sending) snap a reader who scrolled up again', { skip }, async () => {
  const { page, done } = await open(transcript(40), 400);
  try {
    await page.evaluate("window.familiarTranscript.setDelivery('c1', 'queued', 'First'), true");
    await scrollToMiddle(page);
    const again = await page.evaluate(`(() => { window.familiarTranscript.setDelivery('c1', 'sending', 'First'); return ${STATE('c1')}; })()`);
    assert.ok(Math.abs(again.end) <= TOLERANCE_PX && again.visible, `Send now: ${JSON.stringify(again)}`);
    await scrollToMiddle(page);
    const second = await page.evaluate(`(() => { window.familiarTranscript.setDelivery('c2', 'sending', 'Second'); return ${STATE('c2')}; })()`);
    assert.ok(Math.abs(second.end) <= TOLERANCE_PX && second.visible, `second message: ${JSON.stringify(second)}`);
  } finally {
    await done();
  }
});

test('after the snap a reply that streams in keeps the view at the end, and a reader who scrolls up is not pulled back', { skip }, async () => {
  const { page, stand, file, done } = await open(transcript(40), 400);
  try {
    await scrollToMiddle(page);
    await page.evaluate("window.familiarTranscript.setDelivery('c1', 'sending', 'Hello'), true");
    await page.frames();
    const tail = new Transcript({ start: Date.parse('2026-12-03T00:00:00Z') });
    tail.leaf = stand.session.index.uuid[stand.session.index.chain[stand.session.index.chain.length - 1]];
    const append = async (label) => {
      tail.lines = [];
      tail.text(`${label} ${'streamed words '.repeat(30)}`);
      fs.appendFileSync(file, tail.text_());
      await stand.grew();
      await page.frames();
    };
    const distance = () => page.evaluate("(() => { const s = document.getElementById('tx-scroller'); return s.scrollHeight - s.scrollTop - s.clientHeight; })()");
    await append('reply one');
    assert.ok(Math.abs(await distance()) <= TOLERANCE_PX, 'the reply starting keeps the view at the end');
    await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop -= 400; return true; })()");
    await page.waitFor("!document.getElementById('tx-latest').hidden", { what: 'the reader has left the end' });
    const before = await page.evaluate("document.getElementById('tx-scroller').scrollTop");
    await append('reply two');
    await append('reply three');
    const after = await page.evaluate("document.getElementById('tx-scroller').scrollTop");
    assert.ok(Math.abs(after - before) <= TOLERANCE_PX, `streaming moved a reader who scrolled up: ${before} to ${after}`);
  } finally {
    await done();
  }
});
