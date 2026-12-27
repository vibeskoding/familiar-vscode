'use strict';
// A local server for the whole panel page for the browser tests that need the composer and the cards as well as the transcript: the same
// HTML the host builds (buildHtml) with every script and style, and the built files under /media/panel and /dist/webview. `close()` stops it.
const fs = require('fs');
const http = require('http');
const path = require('path');
const { buildHtml } = require('../../src/core/panel-html');
const browser = require('./browser');

const NONCE = 'abcdef0123456789abcdef0123456789';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css' };

/** Start the server; resolves `{ origin, close }`. `client()` gives what the page needs to open its own copies (client-store.js) at each load; without it a page has no store. */
async function startFullServer({ client = () => undefined } = {}) {
  let origin;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const m = (name) => `${origin}/media/panel/${name}`;
    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(buildHtml({
        cspSource: origin, nonce: NONCE, title: 'Session', scriptUri: m('panel.js'), styleUri: m('panel.css'), historyUri: m('history.js'), motionUri: m('motion.css'), agentsStyleUri: m('agents.css'), sqStyleUri: m('sq.css'), csp: { 'img-src': ['data:'] },
        cardUris: { logic: m('card-logic.js'), script: m('cards.js'), style: m('cards.css') },
        composerUris: { logic: m('composer-logic.js'), recall: m('composer-recall.js'), outbox: m('composer-outbox.js'), script: m('composer.js'), style: m('composer.css') },
        transcript: { scriptUri: `${origin}/dist/webview/transcript.js`, styleUri: m('transcript.css'), assetBase: `${origin}/dist/webview` }, client: client(),
      }));
      return;
    }
    const hit = /^\/(media\/panel|dist\/webview)\/([A-Za-z0-9_./-]+)$/.exec(url.pathname);
    const file = hit && path.join(browser.REPO, hit[1], hit[2]);
    if (!file || hit[2].includes('..') || !fs.existsSync(file)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(done); }) };
}

module.exports = { startFullServer };
