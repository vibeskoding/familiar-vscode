'use strict';
// Opening a session in a real browser: one bar and one line while it loads, nothing when it loads fast, one error with Retry when it fails, a
// message typed before the session is ready, the latest page kept in place when the older history arrives, reduced motion and narrow widths.
// The page is the real built script; the host is played with the real protocol messages.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');
const panelCopy = require('../../src/core/panel-copy');
const protocol = require('../../src/core/panel-protocol');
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
const item = (i) => ({ i, k: 'user', id: `id${i}`, md: `message ${i}`, t: 0, images: 0 });
const initMessage = (status, n = 0, extra = {}) => protocol.message('transcript.init', {
  epoch: extra.epoch || 1, status, n, est: Array(n).fill(40), from: 0, items: extra.items || [], copy: panelCopy.transcriptCopy(), bookmarks: [], scroll: null, working: null, ...(extra.history === undefined ? {} : { history: extra.history }),
});

/** A page with the composer; `posted` collects what it sends; `seen` records whether the bar was ever shown. */
async function open({ width = 600, media, early = false } = {}) {
  const posted = [];
  const page = await browser.openPage(chrome, server, { width, height: 700, theme: 'vscode-dark' });
  if (media) await page.send('Emulation.setEmulatedMedia', { features: media });
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: "addEventListener('DOMContentLoaded', () => { window.__barShown = false; const bar = document.getElementById('load-bar'); new MutationObserver(() => { if (!bar.hidden) window.__barShown = true; }).observe(bar, { attributes: true }); });" });
  page.onMessage = (m) => posted.push(m);
  // `early`: the host's words arrive as soon as the scripts listen, without waiting for the reveal.
  if (early) await page.send('Page.navigate', { url: `${server.origin}/` });
  else await browser.load(page);
  await page.waitFor('window.familiarComposerLogic && window.familiarTranscript', { what: 'the page scripts' });
  // The host focuses the box of a tab the user just opened.
  await page.post(protocol.message('composer.focus'));
  return { page, posted };
}

const visible = (page, selector) => page.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); return Boolean(e) && !e.hidden && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden'; })()`);
const rect = (page, selector) => page.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; })()`);
const type = async (page, textValue) => {
  await page.send('Input.insertText', { text: textValue });
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
};

test('new session: the box is focused from the first paint, one bar with an accessible name and one line, no other placeholder', { skip }, async () => {
  const { page } = await open();
  try {
    assert.equal(await page.evaluate('document.activeElement.id'), 'cmp-text');
    await page.post(initMessage('starting'));
    await page.waitFor("!document.getElementById('load-bar').hidden");
    const bar = await page.evaluate("(() => { const b = document.getElementById('load-bar'); return [b.getAttribute('role'), b.getAttribute('aria-label'), b.getAttribute('aria-valuenow'), Math.round(b.getBoundingClientRect().height)]; })()");
    assert.deepEqual(bar, ['progressbar', 'Loading chat', null, 2]);
    assert.ok(Math.abs(await page.evaluate("document.getElementById('load-bar').getBoundingClientRect().top - document.getElementById('header').getBoundingClientRect().bottom")) <= 1, 'directly under the header');
    assert.equal(await page.evaluate("document.querySelectorAll('#tx-status > *').length + document.querySelectorAll('.tx-item').length"), 1);
  } finally {
    await page.close();
  }
});

test('the focus of a new tab waits for the page to have the focus, and never takes it from a control the user reached first', { skip }, async () => {
  const active = 'document.activeElement === document.body ? "body" : document.activeElement.id';
  // A page without the focus (a quick pick is open): the box is left alone until the page gets it.
  const background = async (page) => {
    await page.evaluate("(() => { document.activeElement.blur(); document.hasFocus = () => false; })()");
    await page.post(protocol.message('composer.focus', { onOpen: true }));
    await wait(100);
  };
  const back = async (page) => {
    await page.evaluate("window.dispatchEvent(new Event('focus'))");
    await wait(100);
  };
  const waited = await open();
  try {
    await background(waited.page);
    assert.equal(await waited.page.evaluate(active), 'body');
    await back(waited.page);
    assert.equal(await waited.page.evaluate(active), 'cmp-text');
  } finally {
    await waited.page.close();
  }
  const used = await open();
  try {
    await background(used.page);
    await used.page.evaluate("document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))");
    await back(used.page);
    assert.equal(await used.page.evaluate(active), 'body');
  } finally {
    await used.page.close();
  }
});

test('the focus of a new tab that comes late never takes it from a control the user pressed, so its menu stays', { skip }, async () => {
  const used = await open();
  try {
    await used.page.evaluate('(() => { document.activeElement.blur(); document.body.click(); return true; })()');
    await used.page.post(protocol.message('composer.focus', { onOpen: true }));
    await wait(100);
    assert.equal(await used.page.evaluate('document.activeElement === document.body'), true);
  } finally {
    await used.page.close();
  }
});

test('a load that ends within 150 ms never shows the bar (and a slower one does)', { skip }, async () => {
  const fast = await open({ early: true });
  try {
    await fast.page.post(initMessage('ready', 2, { items: [item(0), item(1)] }));
    await wait(400);
    assert.equal(await fast.page.evaluate('window.__barShown'), false);
  } finally {
    await fast.page.close();
  }
  const slow = await open();
  try {
    await wait(400);
    assert.equal(await slow.page.evaluate('window.__barShown'), true);
  } finally {
    await slow.page.close();
  }
});

test('a message typed while the session starts is posted once, the box empties, no bubble is drawn (the host holds it)', { skip }, async () => {
  const { page, posted } = await open();
  try {
    await page.post(initMessage('starting'));
    await page.post(protocol.message('composer.session', composerSession({ live: false, draft: true })));
    await type(page, 'hello early');
    await wait(100);
    const sends = posted.filter((m) => m.type === 'composer.send');
    assert.equal(sends.length, 1);
    assert.equal(sends[0].text, 'hello early');
    assert.equal(await page.evaluate("document.getElementById('cmp-text').value"), '');
    assert.equal(await page.evaluate("document.querySelectorAll('.tx-item.pending').length"), 0);
    await page.post(protocol.message('queue.items', { items: [{ id: sends[0].clientId, text: 'hello early', files: [] }] }));
    await page.waitFor("document.querySelector('.qi')", { what: 'the queued item' });
  } finally {
    await page.close();
  }
});

test('failure: the bar gives way to one error with Retry, the typed text stays, Retry asks the host', { skip }, async () => {
  for (const [status, note, sentence] of [['startFailed', 'The session could not start: nope', 'The session could not start: nope'], ['error', undefined, 'The transcript could not be read']]) {
    const { page, posted } = await open();
    try {
      await page.post(initMessage(status === 'error' ? 'loading' : 'starting'));
      await page.send('Input.insertText', { text: 'kept text' });
      await wait(300);
      await page.post(protocol.message('transcript.status', { epoch: 1, status, ...(note ? { note } : {}) }));
      await page.waitFor("document.querySelector('.ses-retry')");
      assert.equal(await visible(page, '#load-bar'), false);
      assert.equal(await page.evaluate("document.querySelector('#tx-status .status-body').textContent"), sentence);
      assert.equal(await page.evaluate("document.getElementById('cmp-text').value"), 'kept text');
      await page.evaluate("document.querySelector('.ses-retry').click(), true");
      await wait(50);
      assert.equal(posted.filter((m) => m.type === 'transcript.retry').length, 1);
    } finally {
      await page.close();
    }
  }
});

test('the older history arrives behind the latest page: the same message stays at the same place, at the end and scrolled up', { skip }, async () => {
  for (const up of [false, true]) {
    const { page } = await open();
    try {
      const items = Array.from({ length: 40 }, (_, i) => item(i));
      await page.post(initMessage('ready', 40, { items }));
      await page.frames();
      if (up) await page.evaluate("(document.getElementById('tx-scroller').scrollTop -= 300), true");
      await page.frames();
      const probe = "(() => { const s = document.getElementById('tx-scroller').getBoundingClientRect(); const row = [...document.querySelectorAll('.tx-item[data-i]')].find((n) => n.getBoundingClientRect().top >= s.top + 60); return [row.textContent.trim(), Math.round(row.getBoundingClientRect().top)]; })()";
      const before = await page.evaluate(probe);
      const older = Array.from({ length: 40 }, (_, i) => ({ ...item(i + 100), i: i + 100 }));
      await page.post(initMessage('ready', 140, { epoch: 2, history: 100, items: [] }));
      await page.post(protocol.message('transcript.items', { epoch: 2, from: 100, items: items.map((it, i) => ({ ...it, i: i + 100 })) }));
      await page.frames();
      const after = await page.evaluate(probe);
      assert.equal(older.length, 40);
      assert.deepEqual(after[0], before[0], up ? 'scrolled up' : 'at the end');
      assert.ok(Math.abs(after[1] - before[1]) <= 8, `moved ${after[1] - before[1]} px`);
    } finally {
      await page.close();
    }
  }
});

test('reduced motion: the bar is still and full width', { skip }, async () => {
  const { page } = await open({ media: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  try {
    await page.post(initMessage('loading'));
    await page.waitFor("!document.getElementById('load-bar').hidden");
    assert.equal(await page.evaluate("getComputedStyle(document.getElementById('load-bar'), '::before').animationName"), 'none');
    assert.equal(await page.evaluate("Math.round(parseFloat(getComputedStyle(document.getElementById('load-bar'), '::before').width))"), 600);
  } finally {
    await page.close();
  }
});

test('320 and 600 px: the bar spans the panel, nothing overflows, and the box and header do not move when the data arrives', { skip }, async () => {
  for (const width of [320, 600]) {
    const { page } = await open({ width });
    try {
      await page.post(initMessage('starting'));
      await page.waitFor("!document.getElementById('load-bar').hidden");
      assert.equal((await rect(page, '#load-bar'))[2], width);
      const before = [await rect(page, '#header'), await rect(page, '#cmp-box')];
      await page.post(protocol.message('composer.session', composerSession({ agents: 2 })));
      await page.post(protocol.message('header.git', { branch: { name: 'feat/a-long-branch-name', detached: false }, tree: null, pr: null }));
      await page.post(initMessage('ready', 2, { items: [item(0), item(1)] }));
      await page.frames();
      assert.deepEqual([await rect(page, '#header'), await rect(page, '#cmp-box')], before);
      assert.equal(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
    } finally {
      await page.close();
    }
  }
});
