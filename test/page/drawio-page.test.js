'use strict';
// draw.io previews in a real browser, under the panel's policy: drawn at 320 px in each theme, the page picker by keyboard, Show source,
// full view, and a hostile file that makes no request and runs nothing. Skipped, with the reason, when no Chrome or Chromium is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanup } = require('../core/helpers');
const browser = require('./browser');
const { openReply, drawn } = require('./canvas-samples');
const s = require('../webview/renderers/drawio/sample');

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
const source = (page) => page.evaluate("decodeURIComponent(document.querySelector('figure[data-format=drawio] .rnd-box img').src.split(',')[1])");

for (const theme of ['vscode-light', 'vscode-dark', 'vscode-high-contrast']) {
  test(`compressed two-page file at 320 px, ${theme}: drawn under the policy, no horizontal scroll`, { skip }, async () => {
    const { page, done } = await openReply(chrome, server, [['drawio', s.PAGES]], { width: 320, theme });
    try {
      await drawn(page, 'drawio');
      assert.equal((await source(page)).includes('url(#dark)'), theme !== 'vscode-light');
      assert.ok(await page.evaluate("document.getElementById('tx-scroller').scrollWidth - document.getElementById('tx-scroller').clientWidth") <= 0);
      await clean(page);
    } finally {
      await done();
    }
  });
}

test('page picker, Show source and full view', { skip }, async () => {
  const { page, posted, done } = await openReply(chrome, server, [['drawio', s.PAGES]]);
  try {
    await drawn(page, 'drawio');
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.rnd-pages option')].map((o) => o.textContent)"), ['Flow', 'Ünïcode 図']);
    assert.equal(await page.evaluate("document.querySelector('.rnd-pages').getAttribute('aria-label')"), 'Page');
    assert.match(await source(page), /Read database/);
    await page.evaluate("document.querySelector('.rnd-pages').focus(), true");
    // Type-ahead picks the second page on every platform; on macOS an arrow key opens the system's list instead of moving the choice.
    for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Ü', text: type === 'keyDown' ? 'Ü' : undefined });
    await page.waitFor("decodeURIComponent(document.querySelector('.rnd-paged img').src).includes('retries')", { what: 'the second page' });
    await page.evaluate("document.querySelector('figure[data-format=drawio] [aria-label=\"Open full view\"]').click(), true");
    await page.waitFor('true');
    await page.frames();
    const opened = posted.find((m) => m.type === 'preview.open');
    assert.ok(opened, 'the preview panel is asked to show the block');
    assert.match(opened.source, /<mxfile/);
    await page.evaluate("document.querySelector('figure[data-format=drawio] .link-button').click(), true");
    assert.equal(await page.evaluate("document.querySelector('figure[data-format=drawio]').dataset.view"), 'source');
    await clean(page);
  } finally {
    await done();
  }
});

test('not a draw.io file: the source and a message stay', { skip }, async () => {
  const { page, done } = await openReply(chrome, server, [['drawio', '<html></html>']]);
  try {
    await page.waitFor("document.querySelector('figure[data-format=drawio] .rnd-status[data-state=error]')");
    assert.match(await page.evaluate("document.querySelector('.rnd-status').textContent"), /not a draw\.io file/);
  } finally {
    await done();
  }
});

test('a hostile file runs nothing, adds no element and asks the network for nothing', { skip }, async () => {
  const bad = s.model([
    s.vertex('a', '&lt;img src=x onerror=&quot;window.__pwned=1&quot;&gt;&lt;script&gt;window.__pwned=1&lt;/script&gt;', 'html=1;', 0, 0, 100, 40),
    s.vertex('b', '', 'shape=image;image=https://example.invalid/a.png;', 120, 0, 40, 40),
  ]);
  const { page, done } = await openReply(chrome, server, [['drawio', bad]]);
  try {
    await drawn(page, 'drawio');
    assert.equal(await page.evaluate('window.__pwned || 0'), 0);
    assert.equal(await page.evaluate("document.querySelectorAll('figure script, figure svg image').length"), 0);
    assert.deepEqual(await page.evaluate("performance.getEntriesByType('resource').map((r) => r.name).filter((n) => !n.startsWith(location.origin) && !n.startsWith('data:'))"), []);
    await clean(page);
  } finally {
    await done();
  }
});
