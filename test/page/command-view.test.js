'use strict';
// The view of a slash command in the real page: typed alone the command goes to the host and no message is sent; the view the host posts
// is drawn as text, a click posts its number back, and Esc closes it.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');
const { composerSession } = require('../support/composer-session');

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

const VIEW = {
  type: 'command.view', seq: 7, title: '/permissions', note: 'Read only',
  sections: [{ heading: 'Allow', rows: [{ label: '<img src=x>', value: 'User settings' }, { label: 'Read', hint: 'a file', action: 0 }] }],
  buttons: [{ label: 'Open user settings file', action: 1 }],
};

async function open() {
  const page = await browser.openPage(chrome, server, { width: 700, height: 700 });
  const sent = [];
  page.onMessage = (m) => sent.push(m);
  await browser.load(page);
  await page.waitFor("document.getElementById('cmp-text')", { what: 'the composer' });
  await page.post({ type: 'composer.session', ...composerSession({ model: 'Opus' }) });
  await page.frames();
  return { page, sent };
}

async function enter(page, text) {
  await page.evaluate("document.getElementById('cmp-text').focus(), true");
  await page.send('Input.insertText', { text });
  await page.frames();
  // The command list opens on a leading slash: Esc leaves the text and closes it, then Enter sends.
  for (const key of [['Escape', 27], ['Enter', 13]]) {
    for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: key[0], code: key[0], windowsVirtualKeyCode: key[1], text: key[0] === 'Enter' && type === 'keyDown' ? '\r' : undefined });
    await page.frames();
  }
}

test('a command the host answers, typed alone, asks the host and sends no message', { skip }, async () => {
  const { page, sent } = await open();
  await enter(page, '/permissions');
  assert.deepEqual(sent.filter((m) => m.type === 'command.run').map((m) => m.name), ['permissions']);
  assert.equal(sent.filter((m) => m.type === 'composer.send').length, 0);
  assert.equal(await page.evaluate("document.getElementById('cmp-text').value"), '');
  await page.close();
});

test('the view is drawn as text; a click posts the number of the action and closes it; Esc closes it', { skip }, async () => {
  const { page, sent } = await open();
  await page.post(VIEW);
  await page.waitFor("document.querySelector('.cv-layer') && !document.querySelector('.cv-layer').hidden", { what: 'the view' });
  assert.equal(await page.evaluate("document.querySelectorAll('.cv-layer img').length"), 0);
  assert.equal(await page.evaluate("document.getElementById('cv-title').textContent"), '/permissions');
  await page.evaluate("document.querySelector('.cv-pick').click(), true");
  await page.frames();
  assert.deepEqual(sent.filter((m) => m.type === 'command.act').map((m) => [m.seq, m.id]), [[7, 0]]);
  assert.equal(await page.evaluate("document.querySelector('.cv-layer').hidden"), true);
  await page.post(VIEW);
  await page.frames();
  for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.frames();
  assert.equal(await page.evaluate("document.querySelector('.cv-layer').hidden"), true);
  await page.close();
});

test('in a new chat that is still starting the command asks the host too, and is not held as a message', { skip }, async () => {
  const { page, sent } = await open();
  await page.post({ type: 'composer.session', ...composerSession({ live: false }), draft: true });
  await page.frames();
  await enter(page, '/rewind');
  await enter(page, '/export');
  assert.deepEqual(sent.filter((m) => m.type === 'command.run').map((m) => m.name), ['rewind', 'export']);
  assert.equal(sent.filter((m) => m.type === 'composer.send').length, 0);
  await page.close();
});
