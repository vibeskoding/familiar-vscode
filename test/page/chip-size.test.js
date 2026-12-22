'use strict';
// The owner's rule (2026-12-22): "by eye it must be the same, whatever the font": inline code is the same size as the text around it, for any editor font, and its
// chip is not a lump. In the real page, at device pixel ratios 1 and 2, with the body sans and four editor fonts: (1) the ink height of the lowercase letters inside a
// chip equals the ink height of the same letters outside it, within 0.5 CSS px (a font whose x-height needs more than the body size is held to the body size and is never
// taller); (2) the chip box is at most 1.25 x the body font size high; (3) the paragraph's line pitch is the same with and without chips. The heights are read from the
// pixels of a screenshot. Skipped, with the reason, when no browser is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { decodePng, inkHeight } = require('./png');
const { DARK } = require('./dark-theme');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

/** The editor fonts: the machine's stock monospace, then three faces with different x-heights; `fits` is false where the body size caps the chip. */
const EDITOR_FONTS = [
  { name: 'DejaVu Sans Mono', css: '"DejaVu Sans Mono", monospace', fits: true },
  { name: 'Liberation Mono', css: '"Liberation Mono", monospace', fits: true },
  { name: 'Latin Modern Mono', css: '"Latin Modern Mono", monospace', fits: false },
  { name: 'Nimbus Mono PS', css: '"Nimbus Mono PS", monospace', fits: false },
];
const LOWERCASE = 'acemnorsuvwxz'; // letters with no ascender, descender or dot: their ink is the x-height
const OWNER_SENTENCE = (code) => `punya argumen ${code('workingClock')} dan ${code('digestBlock')} rusak, dan satu case lagi yang cukup panjang untuk pindah ke baris kedua di panel.`;
const TOLERANCE = 0.5;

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

async function open(dpr) {
  const t = new Transcript();
  t.user('ok');
  t.text([`${LOWERCASE} \`${LOWERCASE}\` ${LOWERCASE}`, '', OWNER_SENTENCE((s) => `\`${s}\``), '', OWNER_SENTENCE((s) => s)].join('\n'));
  t.user('y');
  const file = path.join(tempDir('test-chip-size-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file, scroll: null, working: null, bookmarks: [] });
  const page = await browser.openPage(chrome, server, { width: 600, height: 700, dpr, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 2", { what: 'the items' });
  await page.evaluate(`(() => { for (const [k, v] of Object.entries(${JSON.stringify(DARK)})) document.documentElement.style.setProperty(k, v); return true; })()`);
  await page.frames();
  return page;
}

async function useEditorFont(page, css) {
  await page.evaluate(`document.documentElement.style.setProperty('--vscode-editor-font-family', ${JSON.stringify(css)}), true`);
  await page.frames();
  await new Promise((r) => setTimeout(r, 250));
  await page.frames();
}

/** The boxes of the first paragraph (word, chip) in CSS px, and the numbers of the other two paragraphs. */
const GEOMETRY = `(() => {
  const md = [...document.querySelectorAll('.md')].pop();
  const [first, withChips, plain] = [...md.querySelectorAll(':scope > p')];
  const chip = first.querySelector('code.inline');
  const range = document.createRange();
  const word = first.firstChild;
  range.setStart(word, 0);
  range.setEnd(word, ${LOWERCASE.length});
  const box = (r) => ({ x: r.left, y: r.top, w: r.width, h: r.height });
  const border = parseFloat(getComputedStyle(chip).borderTopWidth);
  const wordBox = box(range.getBoundingClientRect());
  const chipBox = box(chip.getBoundingClientRect());
  return {
    word: wordBox, chip: chipBox, border,
    bodySize: parseFloat(getComputedStyle(first).fontSize), chipSize: parseFloat(getComputedStyle(chip).fontSize),
    pitchWith: withChips.getBoundingClientRect().height, pitchPlain: plain.getBoundingClientRect().height,
    lineHeight: parseFloat(getComputedStyle(first).lineHeight),
  };
})()`;

async function measure(page, dpr) {
  await page.evaluate("document.querySelector('.tx-scroller').scrollTop = 0, true");
  await page.frames();
  const g = await page.evaluate(GEOMETRY);
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  const img = decodePng(Buffer.from(data, 'base64'));
  const dev = (v) => Math.round(v * dpr);
  // The ink of the body word: its own box, a little taller than the line content so the letters are never cut. The chip: inside its border and a corner's radius.
  const wordRect = { x: dev(g.word.x) + 1, y: dev(g.word.y) - dev(2), w: Math.max(1, dev(g.word.w) - 2), h: dev(g.word.h) + dev(4) };
  const inset = dev(g.border + 3);
  const chipRect = { x: dev(g.chip.x) + inset, y: dev(g.chip.y) + dev(g.border) + 1, w: Math.max(1, dev(g.chip.w) - 2 * inset), h: Math.max(1, dev(g.chip.h) - 2 * dev(g.border) - 2) };
  return { g, body: inkHeight(img, wordRect) / dpr, chip: inkHeight(img, chipRect) / dpr };
}

for (const dpr of [1, 2]) {
  for (const font of EDITOR_FONTS) {
    test(`chip size, ${font.name}, device pixel ratio ${dpr}: the lowercase ink inside the chip equals the ink outside; the box is at most 1.25 x the body size; the line pitch does not change`, { skip }, async (t) => {
      const page = await open(dpr);
      try {
        await useEditorFont(page, font.css);
        const m = await measure(page, dpr);
        const label = `${font.name} at ${dpr}: body ink ${m.body.toFixed(2)}, chip ink ${m.chip.toFixed(2)}, chip size ${m.g.chipSize} against body ${m.g.bodySize}`;
        t.diagnostic(label);
        assert.ok(m.body > 4, `the body letters have ink: ${label}`);
        if (font.fits) assert.ok(Math.abs(m.chip - m.body) <= TOLERANCE, `same ink height within ${TOLERANCE}: ${label}`);
        else assert.ok(m.chip <= m.body + TOLERANCE, `never taller than the body text: ${label}`);
        assert.ok(m.g.chipSize <= m.g.bodySize + 1e-9, `the chip font is not larger than the body font: ${label}`);
        assert.ok(m.g.chip.h <= m.g.bodySize * 1.25 + 1e-9, `the chip box is ${m.g.chip.h} high, over 1.25 x ${m.g.bodySize}`);
        assert.equal(m.g.pitchWith, m.g.pitchPlain, `a paragraph with chips and the same one without have the same height: ${m.g.pitchWith} against ${m.g.pitchPlain}`);
        assert.equal(m.g.lineHeight, 21);
      } finally {
        await page.close();
      }
    });
  }
}
