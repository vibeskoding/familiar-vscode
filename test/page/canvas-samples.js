'use strict';
// A reply holding draw.io and Excalidraw fences, opened in the built page under the panel's policy.
const fs = require('fs');
const http = require('http');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { viewerHtml } = require('../../src/core/diagram-viewer');
const { previewCopy } = require('../../src/core/panel-copy');
const { renderCsp } = require('../../src/core/render-csp');

const MIME = { '.js': 'text/javascript', '.css': 'text/css' };

const fence = (lang, text) => `\`\`\`${lang}\n${text}\n\`\`\``;

/** Open a page whose one reply is `fences` (`[lang, text]`). Resolves `{ page, posted, done }`. */
async function openReply(chrome, server, fences, { width = 600, height = 900, theme = 'vscode-dark', tail = '' } = {}) {
  const t = new Transcript();
  t.user('draw');
  t.text(fences.map(([lang, text]) => fence(lang, text)).join('\n\n') + tail);
  const file = path.join(tempDir('test-canvas-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width, height, theme });
  const posted = [];
  const answer = stand.attach(page);
  page.onMessage = (message) => {
    posted.push(message);
    return answer(message);
  };
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  await page.frames();
  return { page, posted, done: () => page.close() };
}

/** Wait until `n` previews of `format` show a loaded image. */
const drawn = (page, format, n = 1) => page.waitFor(
  `[...document.querySelectorAll('figure[data-format="${format}"] .rnd-box img')].filter((i) => i.complete && i.naturalWidth > 0).length >= ${n}`,
  { what: `${n} drawn ${format}`, ms: 30000 },
);

/** A server of the preview tab's page (as the host builds it) and the built files. */
function startPreviewServer() {
  let origin;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(viewerHtml({
        cspSource: origin, nonce: 'abcdef0123456789abcdef0123456789', copy: previewCopy(), csp: renderCsp(), scriptUri: `${origin}/dist/webview/preview.js`,
        styleUri: `${origin}/media/panel/diagram-viewer.css`, extraStyleUris: [`${origin}/dist/webview/renderers.css`], assetBase: `${origin}/dist/webview`,
      }));
      return;
    }
    const m = /^\/(dist\/webview|media\/panel)\/([A-Za-z0-9_.-]+)$/.exec(url.pathname);
    const file = m && path.join(browser.REPO, m[1], m[2]);
    if (!file || !fs.existsSync(file)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    origin = `http://127.0.0.1:${server.address().port}`;
    resolve({ origin, close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(done); }) });
  }));
}

/** Open the preview tab's page and give it `message` as the host does. */
async function openPreview(chrome, server, message, { width = 900, height = 700, theme = 'vscode-dark' } = {}) {
  const page = await browser.openPage(chrome, server, { width, height, theme });
  await page.send('Page.navigate', { url: `${server.origin}/` });
  await page.waitFor('document.querySelector(".dgv-stage")', { what: 'the preview page' });
  await page.evaluate(`window.postMessage(${JSON.stringify({ type: 'show', id: 'a', name: '', title: 't', ...message })}, '*'), true`);
  await page.waitFor('[...document.querySelectorAll(".dgv-stage img")].some((i) => i.complete && i.naturalWidth > 0)', { what: 'the drawing', ms: 30000 });
  await page.frames();
  return page;
}

module.exports = { openReply, drawn, startPreviewServer, openPreview };
