'use strict';
// Error and recovery rows in a real browser: the waiting strip above the composer (FC-SND-10, LC-245, G-12: one muted 12 px line, a 12 glyph 6
// before the text, the terminal step as a link, never the danger colour), and the muted "Interrupted" row for a stop marker.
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
let plain;
let withComposer;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  plain = await browser.startServer();
  withComposer = await browser.startServer({ composer: true });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (plain) await plain.close();
  if (withComposer) await withComposer.close();
  cleanup();
});

const COLOURS = { '--vscode-descriptionForeground': '#9d9d9d', '--vscode-errorForeground': '#f85149', '--vscode-foreground': '#cccccc', '--vscode-font-family': 'sans-serif', '--vscode-font-size': '13px' };
/** The colour the muted token resolves to on this page (the FIXED table decides it, not the theme variable). */
const muted = (page) => page.evaluate("(() => { const p = document.createElement('span'); p.style.color = 'var(--familiar-muted)'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; })()");
const paint = (page) => page.evaluate(`Object.entries(${JSON.stringify(COLOURS)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);

test('the waiting strip is muted, 12 px, 12 glyph, with the terminal step; a plain error note keeps the danger colour', { skip }, async () => {
  const page = await browser.openPage(chrome, withComposer, { width: 600, height: 300, theme: 'vscode-dark' });
  const posted = [];
  page.onMessage = (msg) => posted.push(msg.type);
  await browser.load(page);
  await page.waitFor("document.getElementById('cmp-box') && window.familiarComposerLogic", { what: 'the composer' });
  await paint(page);
  try {
    await page.post({ type: 'composer.notice', text: 'The session is waiting for an answer. Answer it in the terminal first', tone: 'wait', action: 'terminal' });
    await page.frames();
    const m = JSON.parse(await page.evaluate(`JSON.stringify((() => {
      const n = document.getElementById('cmp-notice');
      const s = getComputedStyle(n);
      const icon = n.querySelector('.icon').getBoundingClientRect();
      return { hidden: n.hidden, size: s.fontSize, color: s.color, glyph: [icon.width, icon.height], action: n.querySelector('.link-button').textContent,
        gap: document.getElementById('cmp-box').getBoundingClientRect().top - n.getBoundingClientRect().bottom, text: n.querySelector('.cmp-notice-text').textContent };
    })())`));
    assert.equal(m.hidden, false);
    assert.equal(m.size, '12px');
    assert.equal(m.color, await muted(page), 'muted, not the danger colour');
    assert.deepEqual(m.glyph, [12, 12]);
    assert.equal(m.gap, 6);
    assert.equal(m.action, 'Open terminal');
    assert.match(m.text, /waiting for an answer/);
    await page.evaluate("document.querySelector('#cmp-notice .link-button').click(), true");
    await page.frames();
    assert.ok(posted.includes('composer.terminal'), 'the link asks the host for the terminal');
    await page.post({ type: 'composer.notice', text: 'The message could not be sent', tone: 'error' });
    await page.frames();
    assert.equal(await page.evaluate("getComputedStyle(document.getElementById('cmp-notice')).color"), 'rgb(248, 81, 73)');
    assert.equal(await page.evaluate("document.querySelectorAll('#cmp-notice .link-button').length"), 0, 'no stale action');
  } finally {
    await page.close();
  }
});

test('a stop marker draws a muted Interrupted row, not a prompt bubble', { skip }, async () => {
  const t = new Transcript();
  t.user('Run the build');
  t.text('Running it now.');
  t.user('[Request interrupted by user]');
  const file = path.join(tempDir('test-page-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, plain, { width: 600, height: 500, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the items' });
  await paint(page);
  try {
    await page.frames();
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.tx-item.note.interrupted .note-text')].map((e) => e.textContent)"), ['Interrupted']);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.tx-item.user .bubble-text')].map((e) => e.textContent)"), ['Run the build']);
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.tx-item.note.interrupted .glyph')).color"), await muted(page), 'muted, not the error colour');
  } finally {
    await page.close();
  }
});
