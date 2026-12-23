'use strict';
// The bubble of a sent message in a real browser: the host has already taken the attached paths out of the text, so the page draws it as given.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');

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

test('a mention that stays in the text is drawn: the paths are not taken out of a message twice', { skip }, async () => {
  const t = new Transcript();
  t.user('compare with\n@/etc/hosts\n\n@/w/repo/shot.png');
  t.text('seen');
  const file = path.join(tempDir('test-view-text-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width: 600, height: 500 });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item.user[data-filled]').length > 0", { what: 'the message' });
  await page.frames();
  const bubble = await page.evaluate("document.querySelector('.tx-item.user .bubble').textContent");
  assert.match(bubble, /compare with/);
  assert.match(bubble, /hosts/);
  await page.close();
});

test('a document sent with text keeps the bubble and says under it that one item is not shown', { skip }, async () => {
  const t = new Transcript();
  t.user([{ type: 'document', source: {} }, { type: 'text', text: 'see the file' }]);
  t.text('seen');
  const file = path.join(tempDir('test-view-text-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width: 600, height: 500 });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item.user[data-filled]').length > 0", { what: 'the message' });
  await page.frames();
  const drawn = await page.evaluate("JSON.stringify([document.querySelector('.tx-item.user .bubble').textContent, document.querySelector('.tx-item.user .user-unread').textContent])");
  assert.deepEqual(JSON.parse(drawn), ['see the file', 'Unsupported item: document']);
  await page.close();
});
