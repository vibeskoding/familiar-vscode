'use strict';
// Excalidraw previews in a real browser, under the panel's policy: drawn at 320 px in each theme with the bundled fonts, a scene in a
// json fence, full view and Show source, and a hostile scene that makes no request. Skipped when no Chrome or Chromium is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanup } = require('../core/helpers');
const browser = require('./browser');
const { openReply, drawn } = require('./canvas-samples');
const s = require('../webview/renderers/excalidraw/sample');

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

const clean = async (page) => {
  assert.deepEqual(await page.evaluate('window.__csp'), []);
  assert.deepEqual(await page.evaluate('window.__errors'), []);
};
const source = (page) => page.evaluate("decodeURIComponent(document.querySelector('figure[data-format=excalidraw] .rnd-box img').src.split(',')[1])");

for (const theme of ['vscode-light', 'vscode-dark', 'vscode-high-contrast']) {
  test(`scene at 320 px, ${theme}: drawn under the policy with its fonts, no horizontal scroll`, { skip }, async () => {
    const { page, done } = await openReply(chrome, server, [['excalidraw', s.SCENE]], { width: 320, theme });
    try {
      await drawn(page, 'excalidraw');
      const svg = await source(page);
      assert.equal(svg.includes('url(#dark)'), theme !== 'vscode-light');
      assert.match(svg, /font-family:"Excalifont";src:url\(data:font\/woff2;base64,/);
      assert.ok(await page.evaluate("document.getElementById('tx-scroller').scrollWidth - document.getElementById('tx-scroller').clientWidth") <= 0);
      await clean(page);
    } finally {
      await done();
    }
  });
}

test('a scene in a json fence, full view and Show source', { skip }, async () => {
  const { page, posted, done } = await openReply(chrome, server, [['json', s.SCENE]]);
  try {
    await drawn(page, 'excalidraw');
    await page.evaluate("document.querySelector('figure[data-format=excalidraw] [aria-label=\"Open full view\"]').click(), true");
    await page.frames();
    const opened = posted.find((m) => m.type === 'preview.open');
    assert.ok(opened, 'the preview panel is asked to show the block');
    assert.equal(opened.lang, 'json');
    await page.evaluate("document.querySelector('figure[data-format=excalidraw] .link-button').click(), true");
    assert.equal(await page.evaluate("document.querySelector('figure[data-format=excalidraw]').dataset.view"), 'source');
    await clean(page);
  } finally {
    await done();
  }
});

test('broken and hostile scenes: an error with the source, and no request or script', { skip }, async () => {
  const hostile = JSON.stringify({
    type: 'excalidraw',
    elements: [s.words('t', '<img src=x onerror="window.__pwned=1">', 0, 0, 200), s.base('i', 'image', 0, 40, 40, 40, { fileId: 'x' }), s.base('e', 'embeddable', 0, 100, 60, 40, { link: 'https://example.invalid/' })],
    files: { x: { dataURL: 'https://example.invalid/a.png' } },
  });
  const { page, done } = await openReply(chrome, server, [['excalidraw', hostile], ['excalidraw', '{"type":"excalidraw"']]);
  try {
    await drawn(page, 'excalidraw');
    await page.waitFor("document.querySelector('figure[data-format=excalidraw] .rnd-status[data-state=error]')");
    assert.equal(await page.evaluate('window.__pwned || 0'), 0);
    assert.deepEqual(await page.evaluate("performance.getEntriesByType('resource').map((r) => r.name).filter((n) => !n.startsWith(location.origin) && !n.startsWith('data:'))"), []);
    await clean(page);
  } finally {
    await done();
  }
});

test('a picture defined once is painted wherever it is used, under the policy', { skip }, async () => {
  const red = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="#f00"/></svg>').toString('base64')}`;
  const scene = JSON.stringify({
    type: 'excalidraw', elements: [s.base('a', 'image', 0, 0, 100, 100, { fileId: 'f' }), s.base('b', 'image', 200, 0, 100, 100, { fileId: 'f' })], files: { f: { dataURL: red } },
  });
  const { page, done } = await openReply(chrome, server, [['excalidraw', scene]], { theme: 'vscode-light' });
  try {
    await drawn(page, 'excalidraw');
    // Pixels at the middle of each picture and between them, in the drawing's own size.
    const pixels = await page.evaluate(`(() => {
      const img = document.querySelector('figure[data-format=excalidraw] .rnd-box img');
      const canvas = Object.assign(document.createElement('canvas'), { width: 332, height: 132 });
      const g = canvas.getContext('2d');
      g.drawImage(img, 0, 0, 332, 132);
      return [66, 166, 266].map((x) => [...g.getImageData(x, 66, 1, 1).data].slice(0, 3));
    })()`);
    assert.deepEqual(pixels, [[255, 0, 0], [255, 255, 255], [255, 0, 0]]);
    await clean(page);
  } finally {
    await done();
  }
});
