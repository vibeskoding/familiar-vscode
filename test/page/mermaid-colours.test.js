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
    // A gantt chart is never drawn by itself (mermaid/auto-draw.js): the reader asks for it.
    await page.waitFor("document.querySelector('figure.diagram .diagram-toggle')", { what: 'the block' });
    await page.evaluate("document.querySelector('figure.diagram .diagram-toggle').click(), true");
    await page.waitFor("document.querySelector('figure.diagram .diagram-box img')", { what: 'the gantt chart', ms: 30000 });
    const svgOf = () => page.evaluate("decodeURIComponent(document.querySelector('figure.diagram .diagram-box img').src.split(',')[1])");
    const dark = await svgOf();
    for (const colour of ['#2D455F', '#57A3F8', '#EF8773', '#262729', '#503733']) assert.ok(dark.toUpperCase().includes(colour), `${colour} in the dark drawing`);
    assert.doesNotMatch(dark, /#ECECFF|#9370DB|#FF0000/i, 'no library default');
    const box = await page.evaluate("(() => { const cs = getComputedStyle(document.querySelector('figure.diagram')); return [cs.paddingTop, cs.paddingBottom, cs.borderTopLeftRadius]; })()");
    // docs/ui-standard.md section 7: the box of a fenced block, its actions in a header row instead of a 30 px band (as mermaid-page.test.js).
    assert.deepEqual(box, ['0px', '12px', '8px'], 'the box is unchanged');
    // Drawn at scale 1: the image is as wide as its natural size (the box's inner width less 30 each side), so bars are 21 high on a 26 pitch and text is 14 px, as configured.
    const scale = await page.evaluate("(() => { const img = document.querySelector('figure.diagram .diagram-box img'); const f = document.querySelector('figure.diagram'); return [img.getBoundingClientRect().width, f.clientWidth, Number(/viewBox=\"0 0 ([\\d.]+)/.exec(decodeURIComponent(img.src.split(',')[1]))[1])]; })()");
    assert.ok(Math.abs(scale[0] - scale[2]) < 1 && Math.abs(scale[1] - scale[2] - 60) < 1, `gantt image ${scale[0]} wide = viewBox ${scale[2]} = box ${scale[1]} minus 30 each side`);
    const attr = (tag, name) => Number(new RegExp(`\\s${name}="([\\d.]+)"`).exec(tag)[1]);
    const ys = [...dark.matchAll(/<rect[^>]*>/g)].map((m) => m[0]).filter((tag) => /class="task /.test(tag)).map((tag) => [attr(tag, 'y'), attr(tag, 'height')]);
    assert.ok(ys.length >= 3 && ys.every(([, h]) => h === 21) && ys[1][0] - ys[0][0] === 26, `bars 21 high on a 26 pitch: ${JSON.stringify(ys)}`);
    const firstBar = [...dark.matchAll(/<rect[^>]*>/g)].map((m) => m[0]).filter((tag) => /class="task /.test(tag)).map((tag) => attr(tag, 'x'));
    assert.ok(Math.abs(Math.min(...firstBar) - 69) < 1, `the earliest bar starts at 69: ${firstBar}`);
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
