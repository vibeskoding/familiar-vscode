'use strict';
// `browser.load` itself: a stylesheet the browser did not get leaves the panel on its "could not load" sentence for good, which a test used
// to report only as "timed out waiting for the reveal of the page" (CI run 52127036148 on Windows, the first page of a fresh browser).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const browser = require('./browser');
const { cleanup } = require('../core/helpers');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
const LOST = 'motion.css';

let chrome;
let server;
browser.requireBrowser(test, executable);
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

/** A page whose first `times` requests for the stylesheet end in a network error. */
async function pageLosing(times) {
  const page = await browser.openPage(chrome, server);
  let lost = 0;
  chrome.cdp.on('Fetch.requestPaused', ({ requestId }, session) => {
    if (session !== page.sessionId) return;
    const fail = lost < times;
    if (fail) lost += 1;
    page.send(fail ? 'Fetch.failRequest' : 'Fetch.continueRequest', { requestId, ...(fail ? { errorReason: 'ConnectionAborted' } : {}) }).catch(() => undefined);
  });
  await page.send('Fetch.enable', { patterns: [{ urlPattern: `*${LOST}` }] });
  return { page, lost: () => lost };
}

test('a stylesheet lost once: the page is reloaded and revealed', { skip }, async () => {
  const { page, lost } = await pageLosing(1);
  try {
    await browser.load(page);
    assert.equal(lost(), 1);
    assert.equal(await page.evaluate('Boolean(document.documentElement.dataset.ready)'), true);
    assert.equal(await page.evaluate('Boolean(document.documentElement.dataset.failed)'), false);
  } finally {
    await page.close();
  }
});

test('a stylesheet lost every time: the load fails and names it', { skip }, async () => {
  const { page } = await pageLosing(Infinity);
  try {
    await assert.rejects(browser.load(page), (err) => err.message.includes('did not load') && err.message.includes(LOST));
  } finally {
    await page.close();
  }
});

/** How long the slow server holds the body back after the headers. */
const LATE_BODY_MS = 300;

test('a document whose body has not arrived, so it has no root element yet, is waited for', { skip }, async () => {
  const html = '<!DOCTYPE html><html data-ready="true"><script>window.familiarPanel = window.familiarTranscript = true;</script></html>';
  const slow = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.flushHeaders();
    setTimeout(() => res.end(html), LATE_BODY_MS);
  });
  await new Promise((resolve) => slow.listen(0, '127.0.0.1', resolve));
  const page = await browser.openPage(chrome, { origin: `http://127.0.0.1:${slow.address().port}` });
  try {
    await browser.load(page);
  } finally {
    await page.close();
    slow.closeAllConnections();
    await new Promise((resolve) => slow.close(resolve));
  }
});
