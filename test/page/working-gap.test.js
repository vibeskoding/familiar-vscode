'use strict';
// The working and compacting lines stand off the block above them by the gap between transcript blocks, whatever that block is (owner bug,
// 2026-12-23: the line sat against the user's bubble). Skipped, with the reason, when no Chrome or Chromium is found.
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
/** `--familiar-tx-block-gap`, and how far a text line's own leading may add to it (or the reply's room under its action row). */
const GAP = 10;
const EXTRA = 8;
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

const CASES = [
  { name: 'at chat start', build: () => {}, above: undefined },
  { name: 'under a user bubble', build: (t) => t.user('hello there'), above: '.tx-rows .bubble' },
  { name: 'under a bubble that follows a reply', build: (t) => { t.user('one'); t.text('two'); t.user('three'); }, above: '.tx-rows .tx-item:last-child .bubble' },
  { name: 'under a tool group', build: (t) => { t.user('go'); const c = t.tool('Read', { file_path: '/w/repo/a.js' }); t.result(c.id, 'x'); }, above: '.tx-rows .group-head' },
  { name: 'under a reply with its action row', build: (t) => { t.user('go'); t.text('An answer.'); }, above: '.actions-row.always' },
  { name: 'under a reply without an action row', build: (t) => { t.user('go'); t.text('An answer.'); }, above: '.tx-rows .md p', strip: true },
];

const measure = (line, above) => `(() => {
  const text = document.querySelector('${line}');
  const from = ${above ? `document.querySelector('${above}')` : "document.querySelector('.tx-tail')"};
  return { pad: parseFloat(getComputedStyle(text.parentElement).paddingTop), gap: text.getBoundingClientRect().top - from.getBoundingClientRect().${above ? 'bottom' : 'top'} };
})()`;

for (const { name, build, above, strip } of CASES) {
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
      const { gap } = await page.evaluate(measure('.working .verb', above));
      assert.ok(gap >= GAP && gap <= GAP + EXTRA, `${gap} px above the line`);
      await page.post({ type: 'composer.session', ...require('../support/composer-session').composerSession({ live: true, working: true, compacting: true }) });
      await page.waitFor("document.querySelector('.compacting-row .label')", { what: 'the compacting row' });
      await page.frames();
      const compact = await page.evaluate(measure('.compacting-row .label', above));
      assert.ok(compact.gap >= GAP && compact.gap <= GAP + EXTRA, `${compact.gap} px above the compacting row`);
      assert.deepEqual(await page.evaluate('window.__errors'), []);
    } finally {
      await page.close();
    }
  });
}
