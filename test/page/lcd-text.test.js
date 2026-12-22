'use strict';
// Subpixel (LCD) text in the transcript (N-86). Chrome draws LCD text in a scrolling layer only when the layer is opaque; the transcript scroller had no fill, so
// all its text was greyscale (0 of 13,892 ink pixels with a colour fringe at DPR 2) while the header and the composer were LCD. Rule, reusable by the mobile app:
// body text and bubble text in the transcript are drawn as the rest of the panel is: at least 0.4 of the ink pixels of a line carry a colour fringe (a plain page
// gives about 0.54), at device pixel ratios 1 and 2.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { decodePng, fringeShare } = require('./png-pixels');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const MIN_SHARE = 0.4;
const DARK = {
  '--vscode-font-family': 'system-ui, sans-serif', '--vscode-font-size': '13px', '--vscode-editor-font-family': 'monospace',
  '--vscode-foreground': '#cccccc', '--vscode-editor-background': '#1f1f1f', '--vscode-descriptionForeground': '#9d9d9d',
  '--vscode-icon-foreground': '#c5c5c5', '--vscode-panel-border': '#2b2b2b', '--vscode-editorWidget-background': '#202020', '--vscode-input-background': '#313131',
};
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer({ composer: true, cards: true });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

async function open(dpr) {
  const t = new Transcript();
  // Long enough to scroll: a list that fits the view is not a scrolling layer, and the problem only shows where it is one.
  for (let i = 0; i < 20; i += 1) {
    t.user('A question that is long enough to fill a line of the bubble with plain words.');
    t.text('The quick brown fox jumps over the lazy dog while the transcript text is measured. '.repeat(3));
  }
  const file = path.join(tempDir('test-page-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width: 900, height: 700, dpr, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.evaluate(`(() => { const v = ${JSON.stringify(DARK)}; for (const k in v) document.documentElement.style.setProperty(k, v[k]); document.body.style.background = '#1f1f1f'; return true; })()`);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 1", { what: 'the items' });
  await page.waitFor('window.familiarComposer', { what: 'the composer' });
  await page.post({ type: 'header.dir', dir: { parent: '~/Developer/', name: 'familiar-vscode', full: '/home/u/Developer/familiar-vscode' } });
  await page.evaluate('document.getElementById("tx-scroller").scrollTop = 1200, true');
  await page.waitFor('document.getAnimations().length === 0', { what: 'the enter animations to end' });
  await page.frames();
  return page;
}

/**
 * The fringe share of a line on a page that holds nothing else. Subpixel text is a setting of the operating system's font rasteriser: macOS
 * has none, and a hosted Windows or Linux runner may draw greyscale only. There is then nothing to compare the panel with.
 */
async function plainShare(dpr) {
  const page = await browser.openPage(chrome, server, { width: 900, height: 700, dpr, theme: 'vscode-dark' });
  try {
    await browser.load(page);
    await page.evaluate(`(() => { const e = document.createElement('div'); e.id = 'lcd-probe'; e.textContent = 'The quick brown fox jumps over the lazy dog. '.repeat(3); Object.assign(e.style, { color: '#cccccc', font: '13px sans-serif', whiteSpace: 'nowrap' }); document.body.replaceChildren(e); document.body.style.background = '#1f1f1f'; return true; })()`);
    await page.frames();
    return await share(page, '#lcd-probe');
  } finally {
    await page.close();
  }
}

/** The fringe share of a strip of the first text line of `selector`'s element. */
async function share(page, selector) {
  const r = JSON.parse(await page.evaluate(`JSON.stringify((() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((n) => { const b = n.getBoundingClientRect(); return b.top > 100 && b.bottom < 560; }) || document.querySelector(${JSON.stringify(selector)}); const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, width: Math.min(b.width, 400), height: Math.min(b.height, 20) }; })())`));
  const { data } = await page.send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1 } });
  return fringeShare(decodePng(Buffer.from(data, 'base64')));
}

for (const dpr of [1, 2]) {
  test(`DPR ${dpr}: transcript body text and bubble text carry subpixel colour fringes, like the header`, { skip }, async (t) => {
    const plain = await plainShare(dpr);
    if (plain.share < MIN_SHARE * 0.5) return t.skip(`this ${process.platform} machine renders greyscale text only (plain line: ${JSON.stringify(plain)})`);
    const page = await open(dpr);
    try {
      const header = await share(page, '#dir-name');
      const body = await share(page, '.tx-item:not(.user) p');
      const bubble = await share(page, '.tx-item.user .bubble-text');
      assert.ok(header.share >= MIN_SHARE * 0.5 && header.ink > 100, `the header is the reference: ${JSON.stringify(header)}`);
      assert.ok(body.ink > 500 && body.share >= MIN_SHARE, `body text: ${JSON.stringify(body)}`);
      assert.ok(bubble.ink > 100 && bubble.share >= MIN_SHARE, `bubble text: ${JSON.stringify(bubble)}`);
    } finally {
      await page.close();
    }
  });
}
