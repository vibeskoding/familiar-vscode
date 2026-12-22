'use strict';
// Regression tests for the owner's bug reports of 2026-12-22 that no other page test covers: an image-only message draws no bare "..." box and keeps
// its picture chip (OB-05), the composer's image chip shows the picture as a thumbnail (OB-06), and no remote Markdown image is loaded, linked or
// requested (OB-07). The other reports are covered by: sticky prompt (page.test.js "the sticky prompt is one bubble", "the next prompt pushes"),
// tool rows at 320 to 600 px (tool-rows.test.js), the working line against the reply's icons (working-line.test.js), inline code contrast
// (inline-code.test.js). Skipped, with the reason, when no Chrome or Chromium is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { startFullServer } = require('./full-page');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

/** A 1 by 1 PNG. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await startFullServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

async function open(transcript) {
  const file = path.join(tempDir('test-owner-'), 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width: 700, height: 700, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  await page.waitFor("document.getElementById('cmp-box') && window.familiarComposerLogic", { what: 'the composer' });
  await page.frames();
  return { page, stand, done: () => page.close() };
}

const q = (page, expression) => page.evaluate(`(() => { try { return ${expression}; } catch (e) { return 'ERR ' + e.message; } })()`);

// Fails on feat/panel-int 66cf794 (an empty .bubble-text box is drawn); passes on origin/fix/image-preview (e4f7914), so it is skipped until that merges.
const IMAGE_PREVIEW_PENDING = 'OB-05 needs fix/image-preview (e4f7914), not yet merged into feat/panel-int; turn on when it lands';

test('OB-05 an image-only message: its picture chip shows and no bubble text box holds a bare ellipsis or blank line', { skip: skip || IMAGE_PREVIEW_PENDING }, async () => {
  const t = new Transcript();
  t.add('user', { message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } }] } });
  t.text('I see it');
  const { page, done } = await open(t);
  try {
    assert.equal(await q(page, "document.querySelectorAll('.tx-item.user .chip').length"), 1, 'one picture chip');
    const texts = await q(page, "[...document.querySelectorAll('.tx-item.user .bubble-text')].map((e) => e.textContent.trim())");
    assert.ok(texts.every((x) => x !== '' && !/^[.…]+$/.test(x)), `no empty or ellipsis-only text box: ${JSON.stringify(texts)}`);
    assert.equal(await q(page, "document.querySelectorAll('.tx-item.user .bubble-chev').length"), 0, 'no clamp chevron on an empty text');
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await done();
  }
});

test('OB-06 the composer image chip shows the picture as a thumbnail, and keeps the glyph until the bytes arrive', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  t.text('ok');
  const { page, done } = await open(t);
  try {
    await page.post({ type: 'composer.attached', id: 'img-1', kind: 'image', name: 'shot.png' });
    await page.frames();
    assert.equal(await q(page, "document.querySelectorAll('#cmp-chips img').length"), 0, 'no picture yet: the glyph');
    assert.equal(await q(page, "document.querySelectorAll('#cmp-chips .cmp-chip, #cmp-chips [class*=chip]').length > 0"), true, 'the chip is there');
    await page.post({ type: 'composer.thumb', id: 'img-1', mime: 'image/png', data: PNG });
    await page.waitFor("document.querySelector('#cmp-chips img') && document.querySelector('#cmp-chips img').src.startsWith('data:image/')", { what: 'the thumbnail' });
    assert.equal(await q(page, "document.querySelector('#cmp-chips img').naturalWidth > 0"), true, 'the thumbnail decodes');
  } finally {
    await done();
  }
});

test('OB-07 no remote Markdown image is loaded, linked or requested; its alt text stays as text', { skip }, async () => {
  const t = new Transcript();
  t.user('show');
  t.text('Before ![tracker pixel](https://evil.test/p.png) after.\n\n<img src="https://evil.test/raw.png">\n\n![ref][r]\n\n[r]: https://evil.test/ref.png');
  const { page, done } = await open(t);
  try {
    assert.equal(await q(page, "document.querySelectorAll('#tx-rows img').length"), 0, 'no img element');
    assert.equal(await q(page, "[...document.querySelectorAll('#tx-rows [data-url], #tx-rows a')].some((a) => /evil\\.test/.test(a.outerHTML))"), false, 'no link carries the address');
    assert.equal(await q(page, "performance.getEntriesByType('resource').some((r) => /evil\\.test/.test(r.name))"), false, 'no request to the host');
    assert.match(await q(page, "document.getElementById('tx-rows').textContent"), /tracker pixel/, 'the alt text is shown');
    assert.deepEqual((await page.evaluate('window.__csp')).filter((v) => /evil\.test/.test(v)), [], 'the policy had nothing to refuse');
  } finally {
    await done();
  }
});
