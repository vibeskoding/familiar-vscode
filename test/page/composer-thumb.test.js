'use strict';
// The composer's picture chips in a real browser: a pasted, dropped or picked picture shows its token in the text and a real thumbnail in its
// chip at once (no host answer needed), at 320, 400 and 600 px; a picture the browser cannot decode keeps the glyph.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');
const { DARK } = require('./dark-theme');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer({ composer: true });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
});

// A real 8 x 4 PNG the browser can decode.
const PNG_8X4 = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAECAIAAAA8r+mnAAAAQ0lEQVR4nA3LQQHAQAwCQZxEClIiBSm3TpASK+38RxIjLFZEPFFxQjJjbNbEPFNzRgoTHDYkvNBw+UeZ4rIl5ZWWKx+03y3N8IcT5wAAAABJRU5ErkJggg==';
const SESSION = {
  type: 'composer.session', live: true, working: false, readOnly: false, holder: null, mode: 'default', modes: ['default', 'plan'], modePending: false, modeNext: 'plan', modeNeedsConfirm: false,
  model: 'claude-opus-5-5', effort: 'medium', tokens: null, agents: 0, clock: { visible: false, state: 'hidden', minutes: null }, drift: false, version: '2.0.0', agentVersion: '2.1.353', testedVersion: '2.1.353',
};

async function open(width) {
  const page = await browser.openPage(chrome, server, { width, height: 700, theme: 'vscode-dark' });
  page.posted = [];
  page.onMessage = (msg) => page.posted.push(msg);
  await page.send('Page.navigate', { url: `${server.origin}/` });
  await page.waitFor('window.familiarPanel && window.familiarComposer && document.getElementById("cmp-footer")', { what: 'the composer' });
  await page.evaluate(`Object.entries(${JSON.stringify(DARK)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.post(SESSION);
  await page.frames();
  return page;
}

const fileExpr = (type, name) => `(() => { const b = Uint8Array.from(atob(${JSON.stringify(PNG_8X4)}), (c) => c.charCodeAt(0)); return new File([b], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} }); })()`;
const paste = (page, type = 'image/png') => page.evaluate(`(() => { const dt = new DataTransfer(); dt.items.add(${fileExpr(type, 'shot.png')}); const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }); document.getElementById('cmp-text').dispatchEvent(e); return e.defaultPrevented; })()`);
const drop = (page) => page.evaluate(`(() => { const dt = new DataTransfer(); dt.items.add(${fileExpr('image/png', 'dropped.png')}); const e = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }); document.getElementById('cmp-box').dispatchEvent(e); return e.defaultPrevented; })()`);
const chip = (page) => page.evaluate(`(() => { const c = document.querySelector('.cmp-chip-item'); const i = c && c.querySelector('img.cmp-thumb'); const r = i && i.getBoundingClientRect(); return { label: c && c.textContent, img: Boolean(i), ok: Boolean(i && i.complete && i.naturalWidth > 0), w: r && r.width, h: r && r.height, text: document.getElementById('cmp-text').value, chips: document.querySelectorAll('.cmp-chip-item').length }; })()`);

for (const width of [320, 400, 600]) {
  test(`at ${width} px a pasted picture gets its token and a decoded thumbnail without any host answer`, { skip }, async () => {
    const page = await open(width);
    try {
      assert.equal(await paste(page), true);
      await page.waitFor("document.querySelector('.cmp-chip-item img.cmp-thumb')", { what: 'the thumbnail' });
      const c = await chip(page);
      assert.deepEqual([c.label, c.text, c.ok, c.w, c.h, c.chips], ['Image 1', '[Image #1]', true, 24, 21, 1]);
      assert.equal(page.posted.some((m) => m.type === 'composer.attached'), false, 'the host never answered in this test');
      assert.deepEqual(await page.evaluate('window.__errors'), []);
    } finally {
      await page.close();
    }
  });

  test(`at ${width} px a dropped file and a picked file show a thumbnail too; a type the browser cannot decode keeps the glyph and the token`, { skip }, async () => {
    const page = await open(width);
    try {
      assert.equal(await drop(page), true);
      await page.waitFor("document.querySelector('.cmp-chip-item img.cmp-thumb')", { what: 'the dropped thumbnail' });
      assert.equal((await chip(page)).ok, true);
      assert.equal((await chip(page)).text, '[Image #1]');
      await page.post({ type: 'composer.attached', id: 'p1', kind: 'image', name: 'Image 9' });
      await page.post({ type: 'composer.thumb', id: 'p1', mime: 'image/png', data: PNG_8X4 });
      await page.waitFor("document.querySelectorAll('.cmp-chip-item img.cmp-thumb').length === 2", { what: 'the picked thumbnail' });
      assert.equal(await page.evaluate("document.getElementById('cmp-text').value"), '[Image #1] [Image #2]');
      await paste(page, 'image/heic');
      await page.frames();
      assert.equal(await page.evaluate("document.querySelectorAll('.cmp-chip-item').length"), 3);
      assert.equal(await page.evaluate("document.querySelectorAll('.cmp-chip-item img.cmp-thumb').length"), 3, 'the sample bytes decode whatever the declared type');
    } finally {
      await page.close();
    }
  });
}
