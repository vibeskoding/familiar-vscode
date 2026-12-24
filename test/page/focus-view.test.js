'use strict';
// Focus view (FC-TRN-10) in the real page: tool calls and thoughts are never hidden, only collapsed. Each group keeps its one-line header and opens
// on request, what arrives while it is on arrives closed (a running group too), and turning it off brings back what was open or closed before.
// Skipped, with the reason, when no browser is found.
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

const call = (t, command) => {
  const tool = t.tool('Bash', { command, description: command });
  t.result(tool.id, 'out');
};

async function open({ working = null } = {}) {
  const t = new Transcript({ start: Date.now() - 600000 });
  t.user('One.');
  call(t, 'first call');
  t.text('Between.');
  t.thinking('hm');
  t.text('Thought.');
  t.user('Two.');
  call(t, 'second call');
  t.text('Done.');
  const file = path.join(tempDir('test-focus-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file, scroll: null, working, bookmarks: [], live: true });
  const page = await browser.openPage(chrome, server, { width: 320, height: 900, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.group-head').length === 3", { what: 'three groups' });
  return { page, stand, t, file };
}

const heads = (page) => page.evaluate("[...document.querySelectorAll('.group-head')].map((h) => h.getAttribute('aria-expanded') === 'true' && h.offsetParent !== null)");
const visibleHeads = (page) => page.evaluate("[...document.querySelectorAll('.group-head')].filter((h) => h.getBoundingClientRect().height > 0).length");
const rowsOpen = (page) => page.evaluate("[...document.querySelectorAll('.row-line [aria-expanded]')].map((b) => b.getAttribute('aria-expanded'))");
const focusView = async (page, on) => {
  await page.evaluate(`(document.body.dataset.focus = '${on}', window.familiarTranscript.setFocus(${on}), true)`);
  await page.frames();
};
const clickHead = async (page, n) => {
  await page.evaluate(`document.querySelectorAll('.group-head')[${n}].click(), true`);
  await page.frames();
};

test('focus view collapses every group and row, hides none, lets each open, and off restores what was there before', { skip }, async () => {
  const { page } = await open();
  try {
    await clickHead(page, 0);
    await page.evaluate("document.querySelector('.row-line [aria-expanded]').click(), true");
    await page.frames();
    assert.deepEqual([await heads(page), await rowsOpen(page)], [[true, false, false], ['true']]);

    await focusView(page, true);
    assert.deepEqual(await heads(page), [false, false, false]);
    assert.equal(await visibleHeads(page), 3, 'tool calls and thoughts keep their header line');

    await clickHead(page, 0);
    assert.deepEqual([await heads(page), await rowsOpen(page)], [[true, false, false], ['false']], 'a group opens, its rows stay closed');
    await clickHead(page, 2);

    await focusView(page, false);
    assert.deepEqual([await heads(page), await rowsOpen(page)], [[true, false, false], ['true']]);
  } finally {
    await page.close();
  }
});

test('focus view shows no row of a running agent under its closed header', { skip }, async () => {
  const { page, stand, t, file } = await open({ working: { since: Date.now() - 5000, phase: 'run' } });
  try {
    await focusView(page, true);
    t.user('Three.');
    t.tool('Agent', { description: 'still running', prompt: 'work' });
    fs.writeFileSync(file, t.text_());
    await stand.grew();
    await page.waitFor("document.querySelectorAll('.group-head').length === 4", { what: 'the new group' });
    await page.frames();
    assert.equal(await page.evaluate("document.querySelectorAll('.group-rows').length"), 0);
  } finally {
    await page.close();
  }
});

test('focus view applies live: a running group that arrives stays closed with its header, and opens on request', { skip }, async () => {
  const { page, stand, t, file } = await open({ working: { since: Date.now() - 5000, phase: 'run' } });
  try {
    await focusView(page, true);
    t.user('Three.');
    t.tool('Bash', { command: 'still running', description: 'still running' });
    fs.writeFileSync(file, t.text_());
    await stand.grew();
    await page.waitFor("document.querySelectorAll('.group-head').length === 4", { what: 'the new group' });
    await page.frames();
    assert.deepEqual(await heads(page), [false, false, false, false]);
    assert.equal(await visibleHeads(page), 4);
    await clickHead(page, 3);
    assert.equal((await heads(page))[3], true);
    await focusView(page, false);
    assert.equal((await heads(page))[3], true, 'off: a running group is open by itself again');
  } finally {
    await page.close();
  }
});
