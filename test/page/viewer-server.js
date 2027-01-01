'use strict';
// The viewer tab of the extension served as the host builds it: `viewerHtml` with the built page script, the same policy and style
// sheets. Used by the page tests that look at it.
const fs = require('fs');
const http = require('http');
const path = require('path');
const browser = require('./browser');
const { viewerHtml } = require('../../src/core/diagram-viewer');
const { previewCopy } = require('../../src/core/panel-copy');
const { renderCsp } = require('../../src/core/render-csp');

const NONCE = 'abcdef0123456789abcdef0123456789';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css' };

const pageOf = (origin) => viewerHtml({
  cspSource: origin, nonce: NONCE, copy: previewCopy(), csp: renderCsp(), scriptUri: `${origin}/dist/webview/preview.js`, styleUri: `${origin}/media/panel/diagram-viewer.css`,
  extraStyleUris: [`${origin}/dist/webview/renderers.css`, `${origin}/media/panel/transcript.css`], assetBase: `${origin}/dist/webview`,
});

/** `/preview` is the tab; `requests` lists every path asked of the server. */
function startViewers() {
  let origin;
  const requests = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    requests.push(url.pathname);
    if (url.pathname === '/preview') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(pageOf(origin));
      return;
    }
    const m = /^\/(dist\/webview|dist\/webview\/lang|media\/panel)\/([A-Za-z0-9_.-]+)$/.exec(url.pathname);
    const file = m && path.join(browser.REPO, m[1], m[2]);
    if (!file || !fs.existsSync(file)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    origin = `http://127.0.0.1:${server.address().port}`;
    resolve({ origin, requests, close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(done); }) });
  }));
}

/** Open the tab; `posted` is what the page told the host, `send(message)` plays a host message. */
async function openViewer(chrome, server, { width = 900, height = 700, dpr = 1, theme = 'vscode-dark' } = {}) {
  const posted = [];
  const page = await browser.openPage(chrome, server, { width, height, dpr, theme });
  page.onMessage = (m) => posted.push(m);
  await page.send('Page.navigate', { url: `${server.origin}/preview` });
  await page.waitFor('document.querySelector(".dgv-stage")', { what: 'the viewer tab' });
  const send = (message) => page.evaluate(`window.postMessage(${JSON.stringify(message)}, '*'), true`).then(() => page.frames());
  return { page, posted, send };
}

module.exports = { startViewers, openViewer };
