'use strict';
// The icon sprite holds the icons the markup uses; `ensureIcon` of panel.js adds the symbol of another one when a script first draws it.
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

test('ensureIcon adds the symbol of an icon the page did not carry, once, and ignores a name it does not know', { skip }, async () => {
  const { page } = await open();
  try {
    const name = await page.evaluate("(() => { const spare = JSON.parse(document.querySelector('svg.sprite').getAttribute('data-spare')); return Object.keys(spare)[0]; })()");
    assert.ok(name, 'the sprite carries data for the icons it does not draw');
    assert.equal(await page.evaluate(`document.getElementById('ci-${name}')`), null);
    await page.evaluate(`window.familiarPanel.ensureIcon('${name}'), window.familiarPanel.ensureIcon('${name}'), window.familiarPanel.ensureIcon('no-such-icon'), true`);
    assert.equal(await page.evaluate(`document.querySelectorAll('#ci-${name}').length`), 1);
    assert.equal(await page.evaluate(`document.querySelector('#ci-${name} path').getAttribute('d').length > 10`), true);
    assert.equal(await page.evaluate("document.getElementById('ci-no-such-icon')"), null);
  } finally {
    await page.close();
  }
});
