'use strict';
// Spacing around user bubbles and the waiting ones (owner report "too much space"): a bubble after a bubble is 16 below (the row of the first one, owner 2026-12-23, and the note gap), a waiting message's caption sits 4
// under its bubble, a hidden caption takes no room, and a picture chip has its thumbnail and label side by side
// (in a sent bubble and in a queued one, whose [Image #N] token is a chip with the thumbnail the box held). At 320, 400 and 600 px.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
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

// A real 8 x 4 PNG the browser can decode.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAECAIAAAA8r+mnAAAAQ0lEQVR4nA3LQQHAQAwCQZxEClIiBSm3TpASK+38RxIjLFZEPFFxQjJjbNbEPFNzRgoTHDYkvNBw+UeZ4rIl5ZWWKx+03y3N8IcT5wAAAABJRU5ErkJggg==';

function story() {
  const t = new Transcript({ start: Date.parse('2026-12-01T13:03:59.000Z') });
  t.add('user', { message: { role: 'user', content: [{ type: 'text', text: '[Image #1] icon muter2 ini tidak sebanding dg bulat penuh/donat' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] } });
  t.user('jenis font jg samain');
  return t;
}

async function open(width) {
  const file = path.join(tempDir('test-spacing-'), 's.jsonl');
  fs.writeFileSync(file, story().text_());
  const page = await browser.openPage(chrome, server, { width, height: 700, theme: 'vscode-dark' });
  page.onMessage = new StandIn({ file }).attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 1", { what: 'the items' });
  await page.frames();
  return page;
}

const q = (page, expression) => page.evaluate(expression);
const rect = (selector, index = 0) => `(() => { const r = document.querySelectorAll(${JSON.stringify(selector)})[${index}].getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height }; })()`;

for (const width of [320, 400, 600]) {
  test(`${width} px: bubble to bubble 16, caption 4 under its bubble, and no caption room when it is empty`, { skip }, async () => {
    const page = await open(width);
    try {
      const sent = [await q(page, rect('.tx-item.user .bubble', 0)), await q(page, rect('.tx-item.user .bubble', 1))];
      assert.equal(Math.round(sent[1].top - sent[0].bottom), 16, 'a bubble after a bubble: the room of the first one\'s row (12) and the note gap, the turn-end gap');
      await q(page, `window.familiarTranscript.setDelivery('c1', 'queued', 'second waiting'), window.familiarTranscript.setDelivery('c2', 'queued', '[Image #1] third waiting', { 1: ${JSON.stringify(PNG)} }), true`);
      await page.frames();
      // A waiting bubble rises into its place: measure where it lands, not a frame of the way there.
      await q(page, "document.querySelectorAll('.pending').forEach((e) => e.getAnimations().forEach((a) => a.finish())), true");
      await page.frames();
      const bubbles = [await q(page, rect('.pending .bubble', 0)), await q(page, rect('.pending .bubble', 1))];
      const captions = [await q(page, rect('.pending .delivery', 0)), await q(page, rect('.pending .delivery', 1))];
      assert.equal(Math.round(captions[0].top - bubbles[0].bottom), 4, 'caption tucked under its bubble');
      assert.equal(Math.round(captions[0].h), 14);
      assert.equal(Math.round(bubbles[1].top - captions[0].bottom), 7, 'next bubble 7 under the caption');
      const last = await q(page, rect('.tx-item.user .bubble', 1));
      assert.equal(Math.round(bubbles[0].top - last.bottom), 16, 'the first waiting message right after the row of a sent bubble');
      await q(page, "document.querySelectorAll('.pending .delivery')[0].replaceChildren(), true");
      await page.frames();
      assert.equal(await q(page, "getComputedStyle(document.querySelectorAll('.pending .delivery')[0]).display"), 'none', 'an empty caption reserves nothing');
    } finally {
      await page.close();
    }
  });
}

test('the thumbnail and the label of a chip sit side by side with a gap, never overlapping, in a sent bubble and in a queued one', { skip }, async () => {
  const page = await open(320);
  try {
    await q(page, `window.familiarTranscript.setDelivery('c9', 'queued', '[Image #1] icon muter2 ini tidak sebanding dg bulat penuh/donat', { 1: ${JSON.stringify(PNG)} }), true`);
    await page.frames();
    assert.equal(await q(page, "document.querySelectorAll('.pending .chip').length"), 1, 'the token of a queued message is a chip');
    assert.equal(await q(page, "document.querySelectorAll('.pending .chip .thumb-img').length"), 1, 'with the thumbnail the box held');
    assert.equal(await q(page, "document.querySelector('.pending .bubble-text').textContent.includes('[Image')"), false, 'no raw token');
    const boxes = await q(page, `[...document.querySelectorAll('.chip')].map((chip) => { const t = chip.querySelector('.thumb').getBoundingClientRect(); const l = chip.lastElementChild.getBoundingClientRect(); const c = chip.getBoundingClientRect(); return { thumbRight: t.right, labelLeft: l.left, labelRight: l.right, chipLeft: c.left, chipRight: c.right, thumbLeft: t.left, chipW: c.width, thumbW: t.width }; })`);
    assert.ok(boxes.length >= 2, 'a sent chip and a queued one');
    for (const b of boxes) {
      assert.ok(b.labelLeft - b.thumbRight >= 4, `the label starts at least 4 after the thumbnail: ${JSON.stringify(b)}`);
      assert.ok(b.thumbLeft - b.chipLeft >= 3 - 0.5, 'the picture sits inside the chip fill');
      assert.equal(Math.round(b.thumbW), 25, 'the thumbnail is not cut');
      assert.ok(b.chipRight >= b.labelRight - 0.5 && b.chipLeft <= b.thumbLeft + 0.5, 'the chip holds both');
    }
  } finally {
    await page.close();
  }
});
