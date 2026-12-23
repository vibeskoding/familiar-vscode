'use strict';
// The first paint of the panel in a real browser, with the stylesheets and scripts held back or failing: the app is never on screen
// unstyled, one bar and one line stand until it is revealed once, and a file that does not arrive gives a sentence with Reload panel.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');
const protocol = require('../../src/core/panel-protocol');
const panelCopy = require('../../src/core/panel-copy');
const { composerSession } = require('../support/composer-session');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer({ composer: true, extra: { reserveApprovals: true } });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Put the panel's page into `page` the way Visual Studio Code puts it into a webview: written into a document that already loaded. Its
 * stylesheets then do not block the first paint, which is why the bare page could be seen (a navigated page would wait for them).
 */
async function write(page) {
  await page.send('Page.navigate', { url: `${server.origin}/empty` });
  await page.waitFor("document.readyState === 'complete'", { what: 'the empty frame' });
  await page.evaluate(`fetch('/').then((r) => r.text()).then((html) => { setTimeout(() => { document.open(); document.write(html); document.close(); }, 0); return true; })`);
  await page.waitFor("document.getElementById('panel')", { what: 'the page' });
}

/** A page whose requests that match `pattern` wait for `release()` (or `fail()`); `posted` collects what it sends to the host. */
async function held(pattern) {
  const page = await browser.openPage(chrome, server, { width: 600, height: 700, theme: 'vscode-dark' });
  const posted = [];
  page.onMessage = (m) => posted.push(m);
  const waiting = [];
  chrome.cdp.on('Fetch.requestPaused', (params, session) => { if (session === page.sessionId) waiting.push(params.requestId); });
  await page.send('Fetch.enable', { patterns: [{ urlPattern: pattern }] });
  await write(page);
  return {
    page,
    posted,
    // Files are asked for one after another: everything that waits is let through until the page is revealed.
    release: async () => {
      for (const end = Date.now() + 8000; Date.now() < end && !await page.evaluate('Boolean(document.documentElement.dataset.ready)'); await wait(20)) {
        for (const requestId of waiting.splice(0)) await page.send('Fetch.continueRequest', { requestId });
      }
    },
    fail: async () => { for (const requestId of waiting.splice(0)) await page.send('Fetch.failRequest', { requestId, errorReason: 'Failed' }); },
  };
}

/** What a user would see of the app: its opacity, and whether the boot layer is there. */
const look = (page) => page.evaluate(`(() => {
  const shown = (selector) => { const e = document.querySelector(selector); return Boolean(e) && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  return { app: [...document.body.children].filter((e) => e.id !== 'boot').some((e) => getComputedStyle(e).opacity !== '0'), boot: shown('#boot'), bar: shown('.boot-bar'), failed: shown('.boot-failed') };
})()`);

test('with the stylesheets held back no app chrome is painted: only the bar and the line; then the app is revealed once', { skip }, async () => {
  const { page, release } = await held('*.css');
  try {
    await wait(600);
    assert.deepEqual(await look(page), { app: false, boot: true, bar: true, failed: false });
    assert.equal(await page.evaluate("document.querySelector('.boot-line').textContent"), 'Loading this session…');
    assert.equal(await page.evaluate("document.querySelector('.boot-bar').getAttribute('aria-label')"), 'Loading chat');
    await release();
    await page.waitFor('document.documentElement.dataset.ready', { what: 'the reveal' });
    assert.deepEqual(await look(page), { app: true, boot: false, bar: false, failed: false });
  } finally {
    await page.close();
  }
});

test('with the scripts held back the app stays unseen too', { skip }, async () => {
  const { page, release } = await held('*.js');
  try {
    await wait(400);
    assert.equal((await look(page)).app, false);
    await release();
    await page.waitFor('document.documentElement.dataset.ready', { what: 'the reveal' });
  } finally {
    await page.close();
  }
});

test('a stylesheet that fails gives one sentence and Reload panel, never the bare page; the button asks the host', { skip }, async () => {
  const { page, posted, fail } = await held('*/panel.css');
  try {
    await wait(100);
    await fail();
    await page.waitFor('document.documentElement.dataset.failed', { what: 'the failure' });
    await wait(600);
    assert.deepEqual(await look(page), { app: false, boot: true, bar: false, failed: true });
    assert.equal(await page.evaluate("document.querySelector('.boot-failed span').textContent"), panelCopy.copy('st.boot.failed'));
    const box = await page.evaluate("(() => { const r = document.getElementById('boot-reload').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()");
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: box[0], y: box[1], button: 'left', clickCount: 1 });
    await wait(100);
    assert.deepEqual(posted.filter((m) => m.type === 'panel.reload'), [{ v: protocol.PROTOCOL_VERSION, type: 'panel.reload' }]);
  } finally {
    await page.close();
  }
});

test('the reveal waits for the host\'s first facts, and a fast load shows no bar', { skip }, async () => {
  const page = await browser.openPage(chrome, server, { width: 600, height: 700 });
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: "window.__bar = []; addEventListener('familiar:revealed', (e) => window.__bar.push(e.detail.waited));" });
    await page.send('Page.navigate', { url: `${server.origin}/` });
    await page.waitFor('window.familiarPanel && window.familiarTranscript', { what: 'the page scripts' });
    await page.post(protocol.message('transcript.init', { epoch: 1, status: 'empty', n: 0, est: [], from: 0, items: [], copy: panelCopy.transcriptCopy(), bookmarks: [], scroll: null, working: null }));
    await page.post(protocol.message('composer.session', composerSession()));
    await page.waitFor('document.documentElement.dataset.ready');
    assert.equal(await page.evaluate('window.__bar.length'), 1, 'revealed once');
    assert.ok(await page.evaluate('window.__csp.length === 0 && window.__errors.length === 0'));
  } finally {
    await page.close();
  }
});

test('the facts reveal the page at once, also while the editor slows the timers of a tab it just showed', { skip }, async () => {
  const page = await browser.openPage(chrome, server, { width: 600, height: 700 });
  try {
    // A throttled page: every interval fires once in ten seconds.
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: 'const every = window.setInterval.bind(window); window.setInterval = (fn, ms) => every(fn, Math.max(ms, 10000));' });
    await page.send('Page.navigate', { url: `${server.origin}/` });
    await page.waitFor('window.familiarPanel && window.familiarTranscript', { what: 'the page scripts' });
    assert.equal(await page.evaluate("'ready' in document.documentElement.dataset"), false, 'no facts yet');
    await page.post(protocol.message('transcript.init', { epoch: 1, status: 'empty', n: 0, est: [], from: 0, items: [], copy: panelCopy.transcriptCopy(), bookmarks: [], scroll: null, working: null }));
    await page.post(protocol.message('composer.session', composerSession()));
    await page.waitFor('document.documentElement.dataset.ready', { ms: 2000, what: 'the reveal' });
    assert.ok(await page.evaluate('window.__errors.length === 0'));
  } finally {
    await page.close();
  }
});
