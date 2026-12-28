'use strict';
// The chat line height setting in the real page (familiar.chatLineHeight, posted as `panel.lineHeight`): at 1.2, 1.4 and 1.8 the body text keeps its
// 14 px size on the scaled whole-pixel pitch, a clamped bubble, a clamped quote, a clipped command output and the pinned prompt each cut on whole lines,
// quiet rows stay at least one click target high, the list leaves no gap or overlap between items, and a value out of range draws the default.
// Skipped, with the reason, when no Chrome or Chromium is found.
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

function story() {
  const t = new Transcript();
  t.user(`First question about the parser: ${'it keeps crashing on deeply nested lists and I cannot see why. '.repeat(20)}`);
  const c = t.tool('Bash', { command: 'seq 40', description: 'Count' });
  t.result(c.id, Array.from({ length: 40 }, (_, i) => String(i + 1)).join('\n'));
  t.text(Array.from({ length: 30 }, (_, i) => `Paragraph ${i} of a long reply.`).join('\n\n'));
  t.user(`> ${Array.from({ length: 5 }, (_, i) => `quoted line ${i}`).join('\n> ')}\n\nthe reply`);
  t.text('Noted.');
  t.user('Second question');
  t.text('Short.');
  return t;
}

const MEASURE = `(() => {
  const css = (e, p) => parseFloat(getComputedStyle(e)[p]);
  const p = document.querySelector('.tx-item.reply .md p');
  const bubble = document.querySelector('.bubble.clampable:not(.expanded) .bubble-text');
  const quote = document.querySelector('.quote-body');
  const out = document.querySelector('pre.out.clipped');
  const heads = [...document.querySelectorAll('.group-head')].map((e) => e.getBoundingClientRect().height);
  const items = [...document.querySelectorAll('.tx-rows > .tx-item')].map((e) => e.getBoundingClientRect());
  const seams = items.slice(1).map((r, i) => Math.abs(r.top - items[i].bottom));
  return {
    size: getComputedStyle(p).fontSize, line: css(p, 'lineHeight'),
    bubble: bubble ? bubble.getBoundingClientRect().height / css(bubble, 'lineHeight') : null,
    quote: quote ? quote.getBoundingClientRect().height / css(quote, 'lineHeight') : null,
    out: out ? out.clientHeight / css(out, 'lineHeight') : null,
    heads, seam: Math.max(0, ...seams),
  };
})()`;

async function open() {
  const file = path.join(tempDir('test-line-height-'), 's.jsonl');
  fs.writeFileSync(file, story().text_());
  const page = await browser.openPage(chrome, server, { width: 700, height: 900, theme: 'vscode-dark' });
  page.onMessage = new StandIn({ file }).attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 4", { what: 'the items' });
  // The command output: open the group, then its row.
  await page.evaluate("document.querySelector('.group-head').click(), true");
  await page.waitFor("document.querySelector('.row-line > .ui-hit[data-act=row]')", { what: 'the command row' });
  await page.evaluate("document.querySelector('.row-line > .ui-hit[data-act=row]').click(), true");
  await page.waitFor("document.querySelector('pre.out.clipped')", { what: 'the clipped output' });
  return page;
}

const whole = (value, what) => assert.ok(value !== null && Math.abs(value - Math.round(value)) < 0.02, `${what} cuts on a whole line: ${value}`);

for (const [percent, body] of [[120, 17], [140, 20], [180, 25], [250, 20], [0, 20]]) {
  test(`line height ${percent / 100}: the body is 14 on a ${body} pitch; bubble, quote, command output and pinned prompt cut on whole lines; rows are targets`, { skip }, async () => {
    const page = await open();
    try {
      await page.post({ type: 'panel.lineHeight', percent });
      await page.frames();
      await page.evaluate("document.getElementById('tx-scroller').scrollTop = 0, true");
      await page.waitFor("document.querySelector('.bubble.clampable:not(.expanded) .bubble-text') && document.querySelector('pre.out.clipped')", { what: 'the top of the transcript' });
      await page.frames();
      const m = await page.evaluate(MEASURE);
      assert.equal(m.size, '14px', 'the font size never changes');
      assert.equal(m.line, body);
      whole(m.bubble, 'the clamped bubble');
      assert.equal(Math.round(m.bubble), 2);
      whole(m.quote, 'the clamped quote');
      whole(m.out, 'the clipped output');
      assert.equal(Math.round(m.out), 12);
      for (const h of m.heads) assert.ok(h >= 24, `a group header is ${h} high`);
      assert.ok(m.seam <= 1, `the items follow each other with no gap or overlap: ${m.seam}`);
      // The pinned prompt: scroll into the long reply so the first prompt sticks.
      await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); const r = document.querySelector('.tx-item.reply'); s.scrollTop = r.offsetTop + 200; return true; })()");
      await page.waitFor("document.querySelector('#tx-pinned .pinned-bar')", { what: 'the pinned prompt' });
      await page.frames();
      const pinned = await page.evaluate("(() => { const t = document.querySelector('#tx-pinned .pinned-text'); return t.getBoundingClientRect().height / parseFloat(getComputedStyle(t).lineHeight); })()");
      whole(pinned, 'the pinned prompt');
      assert.equal(Math.round(pinned), 1);
    } finally {
      await page.close();
    }
  });
}
