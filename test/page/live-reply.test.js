'use strict';
// The reply being written in the real page: drawn as text above the working line, replaced by its record in one step (never both, never
// neither, recorded after every DOM change and every frame), the view follows the end unless the reader scrolled up, and no sideways scroll
// at 320 px.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { Transcript } = require('../core/transcript-fixture');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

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

/** Count the visible copies of the reply (`zebra`) after every batch of DOM changes and in every frame; `seen` keeps each distinct count. */
const RECORD = `(() => {
  const count = () => [...document.querySelectorAll('.tx-live, .tx-item.reply')].filter((n) => n.textContent.includes('zebra') && n.getClientRects().length).length;
  window.seen = [];
  const note = () => { const c = count(); if (window.seen[window.seen.length - 1] !== c) window.seen.push(c); };
  note();
  new MutationObserver(note).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  const tick = () => { note(); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  return true;
})()`;

async function open(width = 400) {
  const t = new Transcript();
  for (let i = 0; i < 8; i += 1) {
    t.user(`Question ${i}`);
    t.text(`Answer ${i} with enough words to take a line or two of a narrow panel.`);
  }
  t.user('Now the long one');
  const file = path.join(tempDir('test-live-'), 's.jsonl');
  const save = () => fs.writeFileSync(file, t.text_());
  save();
  const page = await browser.openPage(chrome, server, { width, height: 500 });
  const stand = new StandIn({ file, working: { since: Date.now(), phase: 'think' }, live: true });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelector('.tx-item[data-filled]') && document.querySelector('.working')");
  await page.frames();
  const preview = async (text) => {
    await page.post(protocol.message('transcript.preview', { text }));
    await page.frames();
  };
  /** The record lands: the host reads it and sends the append with the preview it leaves. */
  const record = async (text, left = '') => {
    t.text(text);
    save();
    const result = await stand.session.refresh();
    stand.seq += 1;
    const body = await stand.session.appendPayload(result.from, stand.seq);
    await page.post(protocol.message('transcript.append', { ...body, preview: left }));
    await page.frames();
  };
  return { page, preview, record };
}

const STATE = `(() => {
  const live = document.querySelector('.tx-live');
  const scroller = document.querySelector('.tx-scroll') || document.querySelector('.tx-tail').parentElement;
  return {
    text: live && live.textContent, before: Boolean(live && live.compareDocumentPosition(document.querySelector('.working')) & 4), bold: live ? live.querySelectorAll('*').length : 0,
    atEnd: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 2, top: scroller.scrollTop, sideways: scroller.scrollWidth > scroller.clientWidth, name: live && live.getAttribute('aria-label'),
  };
})()`;

test('the preview is plain text above the working line, grows, and the view follows the end', { skip }, async () => {
  const { page, preview } = await open();
  try {
    await preview('The zebra <b>reply</b>');
    await preview('The zebra <b>reply</b>\n\n- **first** item');
    const s = await page.evaluate(STATE);
    assert.equal(s.text, 'The zebra <b>reply</b>\n\n- **first** item');
    assert.deepEqual([s.before, s.bold, s.atEnd, s.name], [true, 0, true, 'Reply being written']);
    await preview('');
    assert.equal((await page.evaluate(STATE)).text, null);
  } finally {
    await page.close();
  }
});

test('when the record lands the reply is shown exactly once in every frame', { skip }, async () => {
  const { page, preview, record } = await open();
  try {
    await preview('The zebra crosses');
    await page.evaluate(RECORD);
    await preview('The zebra crosses the river.');
    await record('The **zebra** crosses the river.');
    assert.deepEqual(await page.evaluate('window.seen'), [1]);
    assert.equal((await page.evaluate(STATE)).text, null);
  } finally {
    await page.close();
  }
});

test('a reader who scrolled up is not moved, and a preview never scrolls sideways at 320 px', { skip }, async () => {
  const { page, preview } = await open(320);
  try {
    await page.evaluate("(() => { const s = document.querySelector('.tx-tail').parentElement; s.scrollTop = 0; s.dispatchEvent(new Event('scroll')); return true; })()");
    await page.frames();
    const before = await page.evaluate(STATE);
    await preview(`zebra ${'x'.repeat(600)}\n${'line\n'.repeat(30)}end`);
    const after = await page.evaluate(STATE);
    assert.equal(after.top, before.top);
    assert.equal(after.sideways, false);
  } finally {
    await page.close();
  }
});
