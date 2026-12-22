'use strict';
// The separate diagram panel's own page in a real browser (src/core/diagram-viewer.js with dist/webview/diagram-viewer.js): the drawing in an
// image, zoom by buttons, keys and Ctrl+wheel, Fit and 100%, pan by dragging, Show source, Copy, a bad address, and a drawing that carries a script.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const browser = require('./browser');
const { viewerHtml, URL_PREFIX } = require('../../src/core/diagram-viewer');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const NONCE = 'abcdef0123456789abcdef0123456789';
const MIME = { '.js': 'text/javascript', '.css': 'text/css' };
let chrome;
let server;

/** A server of the viewer page and its two files, like the webview's own resources. */
function startViewerServer() {
  let origin;
  const http_ = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(viewerHtml({ cspSource: origin, nonce: NONCE, scriptUri: `${origin}/dist/webview/diagram-viewer.js`, styleUri: `${origin}/media/panel/diagram-viewer.css` }));
      return;
    }
    const file = { '/dist/webview/diagram-viewer.js': 'dist/webview/diagram-viewer.js', '/media/panel/diagram-viewer.css': 'media/panel/diagram-viewer.css' }[url.pathname];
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

const svgUrl = (inner = '<rect width="200" height="100" fill="red"/>', box = '0 0 200 100') => URL_PREFIX + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${inner}</svg>`);
const SOURCE = 'graph TD; A-->B;';

async function openViewer({ width = 900, height = 700 } = {}) {
  const posted = [];
  const page = await browser.openPage(chrome, server, { width, height, theme: 'vscode-dark' });
  page.onMessage = (m) => posted.push(m);
  await page.send('Page.navigate', { url: `${server.origin}/` });
  await page.waitFor('document.querySelector(".dgv-stage")', { what: 'the viewer page' });
  await page.waitFor('true');
  const show = (url = svgUrl(), source = SOURCE) => page.evaluate(`window.postMessage(${JSON.stringify({ type: 'show', url, source })}, '*'), true`).then(() => page.frames());
  return { page, posted, show };
}

const level = (page) => page.evaluate("document.querySelector('.dgv-level').textContent");
const widthOf = (page) => page.evaluate("document.querySelector('.dgv-stage img').getBoundingClientRect().width");
const press = (page, selector) => page.evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(selector)}).click(), true`);

test('the page tells the host it is ready, shows the drawing in an image fitted to the stage, and runs no script of its own beyond the nonce', { skip }, async () => {
  const { page, posted, show } = await openViewer();
  try {
    assert.deepEqual(posted, [{ type: 'ready' }]);
    await show();
    assert.match(await page.evaluate("document.querySelector('.dgv-stage img').src"), /^data:image\/svg\+xml/);
    const fit = await widthOf(page);
    assert.ok(Math.abs(fit - (await page.evaluate("document.querySelector('.dgv-stage').clientWidth - 32"))) <= 2, `fitted: ${fit}`);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
    assert.deepEqual(await page.evaluate('window.__csp'), []);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.dgv-bar button')].map((b) => b.textContent)"), ['Zoom out', 'Zoom in', 'Fit', '100%', 'Show source', 'Copy source']);
  } finally {
    await page.close();
  }
});

test('zoom: the buttons, the plus, minus, 0 and 1 keys and Ctrl with the wheel; 100% is the natural size; Fit returns; a plain wheel does not zoom', { skip }, async () => {
  const { page, show } = await openViewer();
  try {
    await show();
    await press(page, '100%');
    assert.equal(await level(page), '100%');
    assert.equal(await widthOf(page), 200);
    await press(page, 'Zoom in');
    assert.equal(await widthOf(page), 250);
    await press(page, 'Zoom out');
    await press(page, 'Zoom out');
    assert.equal(await widthOf(page), 160);
    const key = (k) => page.evaluate(`document.querySelector('.dgv-stage').dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true })), true`);
    await key('1');
    assert.equal(await widthOf(page), 200);
    await key('+');
    assert.equal(await widthOf(page), 250);
    await key('-');
    await key('-');
    assert.equal(await widthOf(page), 160);
    await key('0');
    assert.ok((await widthOf(page)) > 200, 'Fit fills the stage');
    const wheel = (deltaY, ctrlKey) => page.evaluate(`document.querySelector('.dgv-stage').dispatchEvent(new WheelEvent('wheel', { deltaY: ${deltaY}, ctrlKey: ${ctrlKey}, bubbles: true, cancelable: true, clientX: 300, clientY: 200 })), true`);
    await press(page, '100%');
    await wheel(-100, false);
    assert.equal(await widthOf(page), 200, 'a plain wheel scrolls, it does not zoom');
    await wheel(-100, true);
    assert.equal(await widthOf(page), 250);
    await wheel(100, true);
    assert.equal(await widthOf(page), 200);
    for (let i = 0; i < 40; i += 1) await press(page, 'Zoom in');
    assert.equal(await level(page), '3200%', 'the technical upper bound');
    for (let i = 0; i < 80; i += 1) await press(page, 'Zoom out');
    assert.equal(await level(page), '5%', 'the technical lower bound');
  } finally {
    await page.close();
  }
});

test('pan: scrollbars exist when zoomed and a drag moves the drawing', { skip }, async () => {
  const { page, show } = await openViewer({ width: 600, height: 500 });
  try {
    await show();
    await press(page, '100%');
    for (let i = 0; i < 8; i += 1) await press(page, 'Zoom in');
    const overflow = await page.evaluate("(() => { const s = document.querySelector('.dgv-stage'); return [s.scrollWidth > s.clientWidth, s.scrollHeight > s.clientHeight]; })()");
    assert.deepEqual(overflow, [true, true]);
    const before = await page.evaluate("[document.querySelector('.dgv-stage').scrollLeft, document.querySelector('.dgv-stage').scrollTop]");
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 300, y: 300, button: 'left', clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 240, y: 270, button: 'left' });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 240, y: 270, button: 'left', clickCount: 1 });
    const after = await page.evaluate("[document.querySelector('.dgv-stage').scrollLeft, document.querySelector('.dgv-stage').scrollTop]");
    assert.ok(after[0] - before[0] >= 50 && after[1] - before[1] >= 25, `dragged by ${after[0] - before[0]}, ${after[1] - before[1]}`);
  } finally {
    await page.close();
  }
});

test('Show source toggles the drawing and the source text, disables the zoom controls and renames itself; Copy source asks the host and says Copied', { skip }, async () => {
  const { page, posted, show } = await openViewer();
  try {
    await show();
    await press(page, 'Show source');
    assert.equal(await page.evaluate("document.querySelector('.dgv-stage').hidden"), true);
    assert.equal(await page.evaluate("document.querySelector('.dgv-source').textContent"), SOURCE);
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.dgv-source')).display !== 'none'"), true);
    assert.equal(await page.evaluate("[...document.querySelectorAll('.dgv-bar button')].slice(0, 4).every((b) => b.disabled)"), true);
    await press(page, 'Show diagram');
    assert.equal(await page.evaluate("document.querySelector('.dgv-stage').hidden"), false);
    await press(page, 'Copy source');
    assert.deepEqual(posted.filter((m) => m.type === 'copy'), [{ type: 'copy' }], 'no text from the page');
    assert.equal(await page.evaluate("[...document.querySelectorAll('button')].some((b) => b.textContent === 'Copied')"), true);
  } finally {
    await page.close();
  }
});

test('a new diagram replaces the old one and fits again; a bad address shows one line and the source instead', { skip }, async () => {
  const { page, show } = await openViewer();
  try {
    await show();
    await press(page, '100%');
    await show(svgUrl('<rect width="40" height="400"/>', '0 0 40 400'), 'graph LR');
    assert.equal(await page.evaluate("document.querySelector('.dgv-source').textContent"), 'graph LR');
    assert.ok((await page.evaluate("document.querySelector('.dgv-stage img').getBoundingClientRect().height")) <= (await page.evaluate("document.querySelector('.dgv-stage').clientHeight")), 'fitted, not at the old zoom');
    await show('https://evil.test/x.svg', 'graph TD; Z');
    assert.equal(await page.evaluate("document.querySelector('.dgv-note').textContent"), 'The diagram could not be shown.');
    assert.equal(await page.evaluate("document.querySelector('.dgv-source').textContent"), 'graph TD; Z');
    assert.equal(await page.evaluate("document.querySelector('.dgv-source').hidden"), false);
    assert.equal(await page.evaluate("document.querySelector('.dgv-stage img').hasAttribute('src')"), false, 'the bad address was not loaded');
    assert.deepEqual((await page.evaluate('window.__csp')), []);
  } finally {
    await page.close();
  }
});

test('a drawing that carries a script, a link and a remote picture shows as an image only: nothing runs and nothing is fetched', { skip }, async () => {
  const { page, show } = await openViewer();
  try {
    await show(svgUrl('<script>window.__xss=1</script><a href="javascript:window.__xss=2"><rect width="200" height="100" onclick="window.__xss=3"/></a><image href="https://evil.test/p.png" width="10" height="10"/>'));
    await page.evaluate("document.querySelector('.dgv-stage img').click(), true");
    assert.equal(await page.evaluate("Object.keys(window).filter((k) => k.startsWith('__xss')).length"), 0);
    assert.equal(await page.evaluate("document.querySelectorAll('.dgv-stage script, .dgv-stage a, .dgv-stage svg').length"), 0, 'no element of the drawing is in the page');
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});

test('a fitted drawing follows the window size; a zoom the reader chose stays', { skip }, async () => {
  const { page, show } = await openViewer({ width: 900, height: 700 });
  try {
    await show();
    const wide = await widthOf(page);
    await page.send('Emulation.setDeviceMetricsOverride', { width: 500, height: 700, deviceScaleFactor: 1, mobile: false });
    await page.waitFor("document.querySelector('.dgv-stage img').getBoundingClientRect().width < " + wide, { what: 'a smaller fit' });
    await press(page, '100%');
    await page.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 700, deviceScaleFactor: 1, mobile: false });
    await page.frames();
    assert.equal(await widthOf(page), 200);
  } finally {
    await page.close();
  }
});
