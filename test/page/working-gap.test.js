'use strict';
// The working and compacting lines stand off the block above them, whatever that block is (owner bug, 2026-12-23: the line sat against the user's
// bubble). Since 2026-12-25 (owner: "treat it as a quiet row like any other") they are quiet rows: the space seen from the last ink above to their text
// is that of a tool row: the paragraph space after text, the turn-end gap after a bubble, the row pitch after another quiet row.
// Skipped, with the reason, when no Chrome or Chromium is found.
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
/** Text ink differs from its content area by a pixel or two. */
const TOLERANCE = 2.5;
let chrome;
let server;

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

// `gap`: the space seen from the last ink above (a text line's content area, a glyph, a bubble's edge; at chat start the top of the tail) to the text of the line.
const CASES = [
  { name: 'at chat start', build: () => {}, gap: 10.5 },
  { name: 'under a user bubble', build: (t) => t.user('hello there'), gap: 16 },
  { name: 'under a bubble that follows a reply', build: (t) => { t.user('one'); t.text('two'); t.user('three'); }, gap: 16 },
  { name: 'under a tool group', build: (t) => { t.user('go'); const c = t.tool('Read', { file_path: '/w/repo/a.js' }); t.result(c.id, 'x'); }, gap: 9 },
  { name: 'under a reply with its action row', build: (t) => { t.user('go'); t.text('An answer.'); }, gap: 18 },
  { name: 'under a reply without an action row', build: (t) => { t.user('go'); t.text('An answer.'); }, gap: 12.5, strip: true },
];

const measure = (line) => `(() => {
  const own = document.querySelector('${line}');
  const lineRect = (node) => { const r = document.createRange(); r.selectNodeContents(node); return [...r.getClientRects()].filter((x) => x.height > 0)[0]; };
  const top = lineRect(own).top;
  const ink = [];
  const walker = document.createTreeWalker(document.getElementById('tx-rows'), NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.data.trim() || n.parentElement.closest('.msg-time, .user-tools, [hidden], .sr-only')) continue;
    const r = document.createRange(); r.selectNodeContents(n);
    for (const x of r.getClientRects()) if (x.height > 0 && x.bottom <= top + 0.5) ink.push(x.bottom);
  }
  for (const e of document.querySelectorAll('#tx-rows .bubble, #tx-rows .actions-row svg, #tx-rows .group-head svg')) {
    const r = e.getBoundingClientRect();
    if (r.height > 0 && r.bottom <= top + 0.5) ink.push(r.bottom);
  }
  // Nothing above (chat start): the top of the tail.
  if (!ink.length) ink.push(document.querySelector('.tx-tail').getBoundingClientRect().top);
  return { gap: +(top - Math.max(...ink)).toFixed(1) };
})()`;

for (const { name, build, gap: expected, strip } of CASES) {
  test(`the working line ${name}`, { skip }, async () => {
    const t = new Transcript();
    build(t);
    const file = path.join(tempDir('test-gap-'), 's.jsonl');
    fs.writeFileSync(file, t.text_());
    const stand = new StandIn({ file, working: { since: Date.now(), phase: 'think' }, live: true });
    const page = await browser.openPage(chrome, server, { width: 600, height: 700 });
    page.onMessage = stand.attach(page);
    try {
      await browser.load(page);
      await page.waitFor("document.querySelector('.working')", { what: 'the working line' });
      await page.frames();
      if (strip) await page.evaluate("document.querySelector('.actions-row').remove(), true");
      await page.frames();
      const { gap } = await page.evaluate(measure('.working .verb'));
      assert.ok(Math.abs(gap - expected) <= TOLERANCE, `${gap} px above the line, ${expected} expected`);
      await page.post({ type: 'composer.session', ...require('../support/composer-session').composerSession({ live: true, working: true, compacting: true }) });
      await page.waitFor("document.querySelector('.compacting-row .label')", { what: 'the compacting row' });
      await page.frames();
      const compact = await page.evaluate(measure('.compacting-row .label'));
      assert.ok(Math.abs(compact.gap - expected) <= TOLERANCE + 1, `${compact.gap} px above the compacting row, ${expected} expected`);
      assert.deepEqual(await page.evaluate('window.__errors'), []);
    } finally {
      await page.close();
    }
  });
}
