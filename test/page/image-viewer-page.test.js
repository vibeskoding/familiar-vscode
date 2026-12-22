'use strict';
// The image viewer's own page in a real browser (viewerHtml of core/diagram-viewer.js with dist/webview/image-viewer.js): the picture in an image fitted to the
// stage, loading and missing states, zoom by buttons, keys and Ctrl+wheel, Fit and 100%, pan by dragging, Previous and Next, Escape, and the policy (data: images only).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const browser = require('./browser');
const { viewerHtml } = require('../../src/core/diagram-viewer');
const { imageViewerCopy } = require('../../src/core/panel-copy');
const { pngUrl } = require('../support/png');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const NONCE = 'abcdef0123456789abcdef0123456789';
const MIME = { '.js': 'text/javascript', '.css': 'text/css' };
let chrome;
let server;

function startViewerServer() {
  let origin;
  const http_ = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(viewerHtml({ cspSource: origin, nonce: NONCE, scriptUri: `${origin}/dist/webview/image-viewer.js`, styleUri: `${origin}/media/panel/diagram-viewer.css`, copy: imageViewerCopy() }));
      return;
    }
    const file = { '/dist/webview/image-viewer.js': 'dist/webview/image-viewer.js', '/media/panel/diagram-viewer.css': 'media/panel/diagram-viewer.css' }[url.pathname];
    if (!file) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] });
    fs.createReadStream(path.join(browser.REPO, file)).pipe(res);
  });
  return new Promise((resolve) => http_.listen(0, '127.0.0.1', () => {
    origin = `http://127.0.0.1:${http_.address().port}`;
    resolve({ origin, close: () => new Promise((done) => { http_.closeAllConnections?.(); http_.close(done); }) });
  }));
}

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await startViewerServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
});

async function openViewer({ width = 900, height = 700 } = {}) {
  const posted = [];
  const page = await browser.openPage(chrome, server, { width, height, theme: 'vscode-dark' });
  page.onMessage = (m) => posted.push(m);
  await page.send('Page.navigate', { url: `${server.origin}/` });
  await page.waitFor('document.querySelector(".dgv-stage")', { what: 'the viewer page' });
  const send = (message) => page.evaluate(`window.postMessage(${JSON.stringify(message)}, '*'), true`).then(() => page.frames());
  const show = async (message = {}) => {
    await send({ type: 'show', n: 1, count: 1, url: pngUrl(400, 200), ...message });
    if (message.missing || message.url === 'bad') return;
    await page.waitFor('document.querySelector(".dgv-stage img").naturalWidth > 0 && document.querySelector(".dgv-level").textContent', { what: 'the picture' });
  };
  return { page, posted, send, show };
}

const level = (page) => page.evaluate("document.querySelector('.dgv-level').textContent");
const imgWidth = (page) => page.evaluate("document.querySelector('.dgv-stage img').getBoundingClientRect().width");
const press = (page, text) => page.evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(text)}).click(), true`);
const key = (page, k) => page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true })), true`);

test('the page tells the host it is ready, and shows a picture in an img of a data URL, fitted to the stage, with no script error and no policy violation', { skip }, async () => {
  const { page, posted, show } = await openViewer();
  try {
    assert.deepEqual(posted, [{ type: 'ready' }]);
    await show();
    assert.match(await page.evaluate("document.querySelector('.dgv-stage img').src"), /^data:image\/png;base64,/);
    assert.equal(await page.evaluate("document.querySelector('.dgv-note').textContent"), '');
    const stage = await page.evaluate("document.querySelector('.dgv-stage').clientWidth");
    const fit = await imgWidth(page);
    assert.ok(Math.abs(fit - (stage - 32)) <= 2, `fitted ${fit} in ${stage}`);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
    assert.deepEqual(await page.evaluate('window.__csp'), []);
    assert.equal(await page.evaluate("document.querySelector('.dgv-bar .dgv-group[hidden]') !== null"), true, 'one picture: no Previous and Next');
  } finally {
    await page.close();
  }
});

test('zoom: the buttons, the plus and minus keys and Ctrl+wheel change the level; Fit follows the window; 100% shows the natural size; the level is announced', { skip }, async () => {
  const { page, show } = await openViewer();
  try {
    await show();
    await press(page, '100%');
    assert.equal(await level(page), '100%');
    assert.equal(Math.round(await imgWidth(page)), 400);
    await press(page, 'Zoom in');
    assert.equal(await level(page), '125%');
    await key(page, '-');
    await key(page, '-');
    assert.equal(await level(page), '80%');
    await key(page, '+');
    assert.equal(await level(page), '100%');
    await page.evaluate("document.querySelector('.dgv-stage').dispatchEvent(new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true })), true");
    assert.equal(await level(page), '125%');
    await page.evaluate("document.querySelector('.dgv-stage').dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true })), true");
    assert.equal(await level(page), '125%', 'a wheel without Ctrl or Cmd does not zoom');
    await press(page, 'Fit');
    const stage = await page.evaluate("document.querySelector('.dgv-stage').clientWidth");
    assert.ok(Math.abs((await imgWidth(page)) - (stage - 32)) <= 2);
    await key(page, '1');
    assert.equal(await level(page), '100%');
    await key(page, '0');
    assert.notEqual(await level(page), '100%');
    assert.equal(await page.evaluate("document.querySelector('.dgv-level').getAttribute('role')"), 'status');
  } finally {
    await page.close();
  }
});

test('pan: a zoomed picture scrolls by dragging', { skip }, async () => {
  const { page, show } = await openViewer({ width: 600, height: 500 });
  try {
    await show({ url: pngUrl(1600, 900) });
    await press(page, '100%');
    await page.evaluate("(() => { const s = document.querySelector('.dgv-stage'); s.scrollLeft = 0; s.scrollTop = 0; return true; })()");
    assert.equal(await page.evaluate("document.querySelector('.dgv-stage').scrollWidth > document.querySelector('.dgv-stage').clientWidth"), true, 'the picture is wider than the stage');
    const box = await page.evaluate("(() => { const r = document.querySelector('.dgv-stage').getBoundingClientRect(); return { x: r.left + 200, y: r.top + 200 }; })()");
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x - 120, y: box.y - 70, button: 'left' });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x - 120, y: box.y - 70, button: 'left', clickCount: 1 });
    const after = await page.evaluate("[document.querySelector('.dgv-stage').scrollLeft, document.querySelector('.dgv-stage').scrollTop]");
    assert.ok(after[0] >= 100 && after[1] >= 60, `scrolled ${after}`);
  } finally {
    await page.close();
  }
});

test('Previous and Next: shown for several pictures with the counter, off at the ends, they ask the host with `go`, the keys do the same; a loading message says so', { skip }, async () => {
  const { page, posted, send, show } = await openViewer();
  try {
    await send({ type: 'loading', n: 1, count: 3 });
    assert.equal(await page.evaluate("document.querySelector('.dgv-note').textContent"), 'Loading the image…');
    await show({ n: 1, count: 3 });
    assert.equal(await page.evaluate("document.querySelector('.dgv-note').textContent"), '');
    assert.equal(await page.evaluate("[...document.querySelectorAll('.dgv-bar .dgv-group')].pop().hidden"), false);
    assert.equal(await page.evaluate("[...document.querySelectorAll('.dgv-level')].pop().textContent"), '1 of 3');
    assert.equal(await page.evaluate("[...document.querySelectorAll('button')].find((b) => b.textContent === 'Previous image').disabled"), true);
    await press(page, 'Next image');
    assert.deepEqual(posted.at(-1), { type: 'go', n: 2 });
    await show({ n: 2, count: 3 });
    assert.equal(await page.evaluate("[...document.querySelectorAll('.dgv-level')].pop().textContent"), '2 of 3');
    await key(page, 'PageUp');
    assert.deepEqual(posted.at(-1), { type: 'go', n: 1 });
    await show({ n: 3, count: 3 });
    assert.equal(await page.evaluate("[...document.querySelectorAll('button')].find((b) => b.textContent === 'Next image').disabled"), true);
    const count = posted.length;
    await press(page, 'Next image');
    assert.equal(posted.length, count, 'no go past the last picture');
  } finally {
    await page.close();
  }
});

test('Escape asks the host to close the tab; the viewer needs no other key', { skip }, async () => {
  const { page, posted, show } = await openViewer();
  try {
    await show();
    await key(page, 'Escape');
    assert.deepEqual(posted.at(-1), { type: 'close' });
  } finally {
    await page.close();
  }
});

test('a picture that is gone (missing) or an address that is not an image gives one clear line, no img, and the zoom controls off; the next picture works again', { skip }, async () => {
  const { page, show } = await openViewer();
  try {
    await show({ missing: true });
    assert.equal(await page.evaluate("document.querySelector('.dgv-note').textContent"), 'This image cannot be shown. Its file could not be read; it may have been deleted or cleaned up.');
    assert.equal(await page.evaluate("document.querySelector('.dgv-stage img').hidden"), true);
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.dgv-stage img')).display"), 'none', 'nothing of the earlier picture is left on the stage');
    assert.equal(await page.evaluate("document.querySelector('.dgv-stage img').hasAttribute('src')"), false);
    assert.equal(await page.evaluate("[...document.querySelectorAll('.dgv-bar button')].filter((b) => ['Zoom in', 'Zoom out', 'Fit', '100%'].includes(b.textContent)).every((b) => b.disabled)"), true);
    await show({ url: 'bad' });
    assert.equal(await page.evaluate("document.querySelector('.dgv-note').textContent"), 'The image could not be shown.');
    await show({ n: 1, count: 1 });
    assert.equal(await page.evaluate("document.querySelector('.dgv-note').textContent"), '');
    assert.equal(await page.evaluate("document.querySelector('.dgv-stage img').hidden"), false);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});

for (const [width, height] of [[320, 600], [400, 600], [600, 600]]) {
  test(`at ${width} px the bar wraps without scrolling the page sideways and the picture still fits`, { skip }, async () => {
    const { page, show } = await openViewer({ width, height });
    try {
      await show({ n: 2, count: 4 });
      assert.equal(await page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true);
      const stage = await page.evaluate("document.querySelector('.dgv-stage').clientWidth");
      assert.ok((await imgWidth(page)) <= stage);
    } finally {
      await page.close();
    }
  });
}
