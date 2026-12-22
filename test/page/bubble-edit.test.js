'use strict';
// Edit and resend in the composer (FC-TRN-20): the message text goes into the box with focus and nothing is sent; an error notice from the host
// (the rewind was refused) gives the box back as it was; typing makes the new text the user's own, so a later notice changes nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');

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

async function open() {
  const page = await browser.openPage(chrome, server, { width: 600, height: 300 });
  const sent = [];
  page.onMessage = (m) => sent.push(m);
  await browser.load(page);
  await page.waitFor("document.getElementById('cmp-text') && window.familiarComposer", { what: 'the composer' });
  return { page, sent };
}

const value = (page) => page.evaluate("document.getElementById('cmp-text').value");
const notice = (page, tone) => page.post({ type: 'composer.notice', text: 'Stop the turn first', tone });

test('beginEdit replaces the draft, focuses the box and sends nothing; an error notice restores the draft', { skip }, async () => {
  const { page, sent } = await open();
  try {
    await page.evaluate("(() => { const t = document.getElementById('cmp-text'); t.value = 'my draft'; window.familiarComposer.beginEdit('the old message'); return true; })()");
    assert.equal(await value(page), 'the old message');
    assert.equal(await page.evaluate("document.activeElement.id"), 'cmp-text');
    assert.equal(sent.filter((m) => m.type === 'composer.send').length, 0);
    await notice(page, 'error');
    assert.equal(await value(page), 'my draft');
    await notice(page, 'error');
    assert.equal(await value(page), 'my draft', 'a second notice changes nothing');
  } finally {
    await page.close();
  }
});

test('an info notice keeps the edit, and typing makes the text the user\'s own so a later error does not undo it', { skip }, async () => {
  const { page } = await open();
  try {
    await page.evaluate("window.familiarComposer.beginEdit('first'), true");
    await notice(page, 'info');
    assert.equal(await value(page), 'first');
    await page.evaluate("(() => { const t = document.getElementById('cmp-text'); t.value += ' more'; t.dispatchEvent(new Event('input')); return true; })()");
    await notice(page, 'error');
    assert.equal(await value(page), 'first more');
  } finally {
    await page.close();
  }
});
