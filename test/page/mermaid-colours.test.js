'use strict';
// The chart palette through the real chat page (computed token values, the page's cache and its theme-change redraw): a gantt chart carries the measured
// dark colours, switching to a light theme draws it again with the light kind's, and the box around it is unchanged.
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

const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const GANTT = `gantt\n  title Plan\n  dateFormat YYYY-MM-DD\n  todayMarker on\n  section Build\n  Design :done, d1, ${day(-6)}, 5d\n  Code :active, c1, after d1, 6d\n  Ship :crit, s1, after c1, 3d`;

test('a gantt chart is drawn with the measured dark colours, again with the light colours after a theme change, and its box keeps its layout', { skip }, async () => {
  const t = new Transcript();
  t.user('plan');
  t.text(`\`\`\`mermaid\n${GANTT}\n\`\`\``);
  const file = path.join(tempDir('test-colours-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width: 700, height: 900, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  try {
    await browser.load(page);
    await page.waitFor("document.querySelector('figure.diagram .diagram-box img')", { what: 'the gantt chart', ms: 30000 });
    const svgOf = () => page.evaluate("decodeURIComponent(document.querySelector('figure.diagram .diagram-box img').src.split(',')[1])");
    const dark = await svgOf();
    for (const colour of ['#2D455F', '#57A3F8', '#EF8773', '#262729', '#503733']) assert.ok(dark.toUpperCase().includes(colour), `${colour} in the dark drawing`);
    assert.doesNotMatch(dark, /#ECECFF|#9370DB|#FF0000/i, 'no library default');
    const box = await page.evaluate("(() => { const cs = getComputedStyle(document.querySelector('figure.diagram')); return [cs.paddingTop, cs.paddingBottom, cs.borderTopLeftRadius]; })()");
    assert.deepEqual(box, ['30px', '21px', '7px'], 'the box is unchanged');
    const before = await page.evaluate("document.querySelector('figure.diagram .diagram-box img').src");
    await page.evaluate("(() => { document.body.classList.remove('vscode-dark'); document.body.classList.add('vscode-light'); return true; })()");
    await page.waitFor(`document.querySelector('figure.diagram .diagram-box img').src !== ${JSON.stringify(before)}`, { what: 'a new drawing after the theme change', ms: 30000 });
    const light = await svgOf();
    assert.ok(light.toUpperCase().includes('#005FB8'), 'the light kind\'s bar border');
    assert.ok(!light.toUpperCase().includes('#57A3F8'), 'the dark border is gone');
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});
