'use strict';
// draw.io and Excalidraw in the preview tab (full view and referenced files): drawn under its policy, zoom, the page picker, and a
// .drawio.svg export. Skipped when no Chrome or Chromium is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');
const { startPreviewServer, openPreview } = require('./canvas-samples');
const drawio = require('../webview/renderers/drawio/sample');
const { SCENE } = require('../webview/renderers/excalidraw/sample');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await startPreviewServer();
  chrome = await browser.launchBrowser(executable);
});
test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
});

const escaped = drawio.PAGES.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const CASES = [
  ['a .drawio file with two pages', { lang: '', name: 'a.drawio', source: drawio.PAGES }],
  ['an .excalidraw file', { lang: '', name: 'b.excalidraw', source: SCENE }],
  ['a .drawio.svg export', { lang: 'drawio', name: 'a.drawio.svg', source: `<svg xmlns="http://www.w3.org/2000/svg" content="${escaped}"/>` }],
];

for (const [title, message] of CASES) {
  test(`${title} is drawn and zooms, under the policy`, { skip }, async () => {
    const page = await openPreview(chrome, server, message);
    try {
      const width = () => page.evaluate('document.querySelector(".dgv-stage img").getBoundingClientRect().width');
      const before = await width();
      await page.evaluate('[...document.querySelectorAll(".dgv-button")].find((b) => b.textContent === "+" || /zoom in/i.test(b.textContent)).click(), true');
      await page.frames();
      assert.ok(await width() > before, 'zoomed in');
      assert.deepEqual(await page.evaluate('window.__csp.concat(window.__errors)'), []);
    } finally {
      await page.close();
    }
  });
}

test('the page picker changes the page in the preview tab', { skip }, async () => {
  const page = await openPreview(chrome, server, CASES[0][1]);
  try {
    await page.evaluate('(() => { const s = document.querySelector(".rnd-pages"); s.value = "1"; s.dispatchEvent(new Event("change")); return true; })()');
    await page.waitFor('decodeURIComponent(document.querySelector(".dgv-stage img").src).includes("retries")', { what: 'the second page' });
    assert.deepEqual(await page.evaluate('window.__csp.concat(window.__errors)'), []);
  } finally {
    await page.close();
  }
});
