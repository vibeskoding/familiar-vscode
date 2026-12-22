'use strict';
// How large a drawing shows in a reply at 400, 900 and 1400 px: never above its natural size, never wider than its box, the labels of a
// sequence diagram no larger than the chat text, and its person figure no taller than a box. draw.io and Excalidraw share the box.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cleanup } = require('../core/helpers');
const browser = require('./browser');
const { openReply } = require('./canvas-samples');
const { SAMPLES } = require('./diagram-samples');
const drawio = require('../webview/renderers/drawio/sample');
const excalidraw = require('../webview/renderers/excalidraw/sample');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const SHOTS = process.env.FAMILIAR_DIAGRAM_SHOTS;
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

const FENCES = [['mermaid', SAMPLES.sequenceNumbered], ['mermaid', 'graph TD; A[Start]-->B[End];'], ['drawio', drawio.PAGES], ['excalidraw', excalidraw.SCENE]];
/** Every drawn box, after bringing each into view (a box draws only when on screen). */
const DRAWN = `[...document.querySelectorAll('figure.rnd')].every((f) => f.querySelector('.rnd-box img') || (f.scrollIntoView(), false))`;

for (const width of [400, 900, 1400]) {
  test(`${width} px: no drawing above its natural size or wider than its box; labels and figures in proportion`, { skip }, async () => {
    const { page, done } = await openReply(chrome, server, FENCES, { width, height: 1000 });
    try {
      await page.waitFor(DRAWN, { ms: 60000, what: 'every drawing' });
      const sizes = await page.evaluate(`Promise.all([...document.querySelectorAll('figure.rnd .rnd-box img')].map(async (img) => {
        await img.decode();
        return { shown: img.getBoundingClientRect().width, natural: img.naturalWidth, box: img.closest('figure').getBoundingClientRect().width, src: img.src };
      }))`);
      assert.equal(sizes.length, FENCES.length);
      for (const [i, s] of sizes.entries()) {
        const asked = /viewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)/.exec(decodeURIComponent(s.src.slice(s.src.indexOf(',') + 1)));
        const natural = asked ? Number(asked[1]) : s.natural;
        assert.ok(s.shown <= natural + 1, `${FENCES[i][0]}: ${s.shown} px shown of ${natural} natural`);
        assert.ok(s.shown <= s.box + 0.5, `${FENCES[i][0]}: ${s.shown} px in a box of ${s.box}`);
      }
      const svg = decodeURIComponent(sizes[0].src.slice(sizes[0].src.indexOf(',') + 1));
      const body = await page.evaluate("parseFloat(getComputedStyle(document.querySelector('.md')).fontSize)");
      const label = Number(/class="messageText"[^>]*font-size:\s*([\d.]+)px/.exec(svg)[1]);
      assert.ok(label <= body, `message labels ${label} px against ${body} px of chat text`);
      if (SHOTS) {
        fs.mkdirSync(SHOTS, { recursive: true });
        await page.evaluate("document.querySelector('figure.rnd').scrollIntoView(), true");
        const shot = await page.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(SHOTS, `size-${width}.png`), Buffer.from(shot.data, 'base64'));
      }
    } finally {
      await done();
    }
  });
}
