'use strict';
// A change the host makes (the working line, a page of rows) is no act of the reader: the view at the end stays there while the turn streams,
// and what the reader unfolded stays unfolded when only the token count changes. Real page.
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

async function open(t) {
  const file = path.join(tempDir('test-working-'), 's.jsonl');
  const save = () => fs.writeFileSync(file, t.text_());
  save();
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width: 900, height: 600 });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0");
  await page.frames();
  const working = async (tokens) => {
    await page.post(protocol.message('transcript.working', { working: { since: 1, phase: 'run', tokens }, live: true }));
    await page.frames();
    await page.frames();
  };
  return { page, stand, save, working, done: () => page.close() };
}

const FROM_END = "(() => { const s = document.getElementById('tx-scroller'); return Math.round(s.scrollHeight - s.scrollTop - s.clientHeight); })()";

test('the view at the end stays there when the working line appears over a tool group and the reply streams', { skip }, async () => {
  const t = new Transcript();
  for (let i = 0; i < 12; i += 1) {
    t.user(`Question ${i}`);
    const c = t.tool('Bash', { command: `echo ${i}` });
    t.result(c.id, 'out');
    t.text(`Answer ${i}. ${'Some more text. '.repeat(10)}`);
  }
  t.user('last');
  const call = t.tool('Bash', { command: 'ls' });
  t.result(call.id, 'x');
  const { page, stand, save, working, done } = await open(t);
  try {
    await working(1);
    assert.ok((await page.evaluate(FROM_END)) <= 1, 'the working line left the view at the end');
    for (let k = 0; k < 3; k += 1) {
      const c = t.tool('Bash', { command: `echo stream ${k}` });
      t.result(c.id, 'ok');
      t.text(`Short reply ${k}`);
      save();
      await stand.grew();
      await working(100 + k);
      assert.ok((await page.evaluate(FROM_END)) <= 1, `step ${k}: the view follows`);
    }
    assert.equal(await page.evaluate("document.getElementById('tx-latest').hidden"), true);
  } finally {
    await done();
  }
});

test('"N more lines" stays unfolded and the output box is not drawn again on a token update, and after a phase change it is still unfolded', { skip }, async () => {
  const t = new Transcript();
  t.user('last');
  const call = t.tool('Bash', { command: 'seq 100' });
  t.result(call.id, Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n'));
  const { page, working, done } = await open(t);
  const click = async (selector) => {
    await page.evaluate(`(() => { const n = document.querySelector('${selector}'); if (n && n.getAttribute('aria-expanded') !== 'true') n.click(); return true; })()`);
    await page.frames();
    await page.frames();
  };
  const state = () => page.evaluate("({ clipped: document.querySelectorAll('pre.out.clipped').length, outs: document.querySelectorAll('pre.out').length, same: document.querySelector('pre.out') === window.kept })");
  try {
    await working(1);
    await click('.tx-item.group .group-head');
    await click('.tx-item.group [data-act=row]');
    assert.equal((await state()).clipped, 1);
    await page.evaluate("document.querySelector('[data-act=more-out]').click(), window.kept = document.querySelector('pre.out'), true");
    await page.frames();
    await working(2);
    assert.deepEqual(await state(), { clipped: 0, outs: 1, same: true });
    await page.post(protocol.message('transcript.working', { working: { since: 1, phase: 'think', tokens: 3 }, live: true }));
    await page.frames();
    await page.frames();
    assert.equal((await state()).clipped, 0);
  } finally {
    await done();
  }
});

test('the working line follows the host at once: the token count as the CLI wrote it, and the elapsed time of the turn it names', { skip }, async () => {
  const t = new Transcript();
  t.user('Question');
  const { page, done } = await open(t);
  const line = () => page.evaluate("['.elapsed', '.tokens'].map((c) => document.querySelector('.working ' + c).textContent)");
  const post = async (working) => {
    await page.post(protocol.message('transcript.working', { working: { phase: 'think', ...working }, live: true }));
    await page.frames();
  };
  try {
    await post({ since: Date.now() - 90000 });
    assert.deepEqual(await line(), ['1m 30s', '']);
    await post({ since: Date.now() - 90000, tokens: 3400, shown: '3.4k' });
    assert.equal((await line())[1], '↓ 3.4k tokens');
    await post({ since: Date.now() - 90000, tokens: 5217 });
    assert.equal((await line())[1], '↓ 5,217 tokens');
    // The next turn begins while the line stands (a queued message): the time is that turn's.
    await post({ since: Date.now() - 5000 });
    assert.deepEqual(await line(), ['5s', '']);
  } finally {
    await done();
  }
});
