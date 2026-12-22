'use strict';
// The owner's rule (2026-12-22): inline code must never look bigger than the text around it, whatever the editor font. In the real page, at the device pixel
// ratios of the owner's screens (1, 1.5, 1.8 = 1.5 with window zoom 1) and 2: (1) the ink height of the lowercase letters inside a chip is at most that of
// the same letters outside it (the fit aims at 0.87; whole-pixel rows allow 0.8 to 1, a very small x-height stops at 0.87em); (2) the chip box is no taller than the line's text box and its
// horizontal padding is at most 2 px; (3) the paragraph's line pitch is the same with and without chips. The same size in em and the same box hold in a
// heading, a table cell and the decisions popover. Heights of letters are read from the pixels of a screenshot. Skipped when no browser is found.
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
const protocol = require('../../src/core/panel-protocol');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

/** The editor fonts: Visual Studio Code's Linux default (what the owner has), then three faces with other x-heights. */
const EDITOR_FONTS = [
  { name: 'VS Code Linux default', css: "'Droid Sans Mono', 'monospace', monospace" },
  { name: 'Liberation Mono', css: '"Liberation Mono", monospace' },
  { name: 'Latin Modern Mono', css: '"Latin Modern Mono", monospace' },
  { name: 'Nimbus Mono PS', css: '"Nimbus Mono PS", monospace' },
];
const LOWERCASE = 'acemnorsuvwxz'; // letters with no ascender, descender or dot: their ink is the x-height
const OWNER_SENTENCE = (code) => `punya argumen ${code('workingClock')} dan ${code('digestBlock')} rusak, dan satu case lagi yang cukup panjang untuk pindah ke baris kedua di panel.`;
const MIN_INK_SHARE = 0.8;
const MAX_PAD_X = 2;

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

async function open(dpr, reply) {
  const t = new Transcript();
  t.user('ok');
  t.text(reply ?? [`${LOWERCASE} \`${LOWERCASE}\` ${LOWERCASE}`, '', OWNER_SENTENCE((s) => `\`${s}\``), '', OWNER_SENTENCE((s) => s)].join('\n'));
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
    word: wordBox, chip: chipBox, border, padX: parseFloat(getComputedStyle(chip).paddingLeft),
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

for (const dpr of [1, 1.5, 1.8, 2]) {
  for (const font of EDITOR_FONTS) {
    test(`chip size, ${font.name}, device pixel ratio ${dpr}: letters no taller than the body text, box within the text box, line pitch unchanged`, { skip }, async (t) => {
      const page = await open(dpr);
      try {
        await useEditorFont(page, font.css);
        const m = await measure(page, dpr);
        const label = `${font.name} at ${dpr}: body ink ${m.body.toFixed(2)}, chip ink ${m.chip.toFixed(2)}, chip size ${m.g.chipSize} against body ${m.g.bodySize}, box ${m.g.chip.h} against text box ${m.g.word.h}`;
        t.diagnostic(label);
        assert.ok(m.body > 4, `the body letters have ink: ${label}`);
        assert.ok(m.chip <= m.body + 1e-9, `never taller than the body text: ${label}`);
        // A face with a very small x-height stops at the size cap instead.
        assert.ok(m.chip >= MIN_INK_SHARE * m.body || m.g.chipSize >= 0.87 * m.g.bodySize - 0.25, `still readable beside it: ${label}`);
        assert.ok(m.g.chipSize <= 0.87 * m.g.bodySize + 1e-9, `the chip font is at most 0.87 of the body font: ${label}`);
        // An inline chip is as high as its font's content area (owner, 2026-12-23: it flows as text); a face with a tall one may stand 1 px over.
        assert.ok(m.g.chip.h <= m.g.word.h + 1, `the chip box is taller than the text box: ${label}`);
        assert.ok(m.g.padX <= MAX_PAD_X, `horizontal padding ${m.g.padX}`);
        assert.equal(m.g.pitchWith, m.g.pitchPlain, `a paragraph with chips and the same one without have the same height: ${m.g.pitchWith} against ${m.g.pitchPlain}`);
        assert.equal(m.g.lineHeight, 21);
      } finally {
        await page.close();
      }
    });
  }
}

/** For each chip under `selector`: its font size in em of the text it sits in, its box height, the text box of that text, and its family. */
const chipsOf = (selector) => `[...document.querySelectorAll(${JSON.stringify(selector)})].map((c) => {
  const around = getComputedStyle(c.parentElement);
  const probe = c.parentElement.appendChild(document.createElement('span'));
  probe.textContent = 'x';
  const textBox = probe.getBoundingClientRect().height;
  probe.remove();
  const s = getComputedStyle(c);
  return { em: parseFloat(s.fontSize) / parseFloat(around.fontSize), box: c.getBoundingClientRect().height, textBox, family: s.fontFamily };
})`;

function assertFitted(chips, where) {
  assert.ok(chips.length > 0, `${where}: a chip is drawn`);
  for (const c of chips) {
    assert.ok(c.em <= 0.87 + 1e-3, `${where}: ${c.em} em`);
    assert.ok(c.box <= c.textBox + 1, `${where}: box ${c.box} against text box ${c.textBox}`);
    assert.match(c.family, /Droid Sans Mono/, `${where}: the editor font`);
  }
}

test('chip size: the same fit in a heading, a table cell and the decisions popover', { skip }, async () => {
  const page = await open(1.8, '# Heading `code` here\n\n| a | b |\n|---|---|\n| `cell` | x |');
  try {
    await useEditorFont(page, EDITOR_FONTS[0].css);
    assertFitted(await page.evaluate(chipsOf('.md h1 code.inline')), 'heading');
    assertFitted(await page.evaluate(chipsOf('.md td code.inline')), 'table cell');
    await page.evaluate("document.getElementById('decisions').hidden = false, document.getElementById('decisions').click(), true");
    await page.waitFor("document.querySelector('.dgs-pop') && !document.querySelector('.dgs-pop').hidden", { what: 'the popover' });
    const row = { key: 'd:1', kind: 'decision', n: 1, text: 'Use `fix-overlap` now', choice: 'the `em` size', evidence: 'CLAUDE.md:42', undoable: true, section: 'decided', state: 'open', at: Date.now(), rev: 'a0.1', msg: 'a0', canSend: true };
    await page.post(protocol.message('digest.items', { rows: [row], scanning: false }));
    await page.waitFor("document.querySelector('.dgs-pop code.inline')", { what: 'the row' });
    assertFitted(await page.evaluate(chipsOf('.dgs-pop code.inline')), 'decisions popover');
  } finally {
    await page.close();
  }
});

// The owner's screenshot of 2026-12-23: chips that pass for equal in lowercase still look large by their digits and ascenders. So each shape is read
// from the pixels, with the chip's fill removed so that only letters are ink, on the editor font he has and on the page's own stack.
const SHAPES = { lowercase: LOWERCASE, digits: '0123456789', ascenders: 'bdfhklbdfhkl' };
const SHAPE_FONTS = [{ name: 'DejaVu Sans Mono', css: '"DejaVu Sans Mono", monospace' }, { name: 'the default stack', css: '' }];
const SHAPE_REPLY = Object.values(SHAPES).map((text) => `${text} \`${text}\``).join('\n\n');

for (const dpr of [1, 1.25, 1.5, 2]) {
  for (const font of SHAPE_FONTS) {
    test(`glyph heights, ${font.name}, device pixel ratio ${dpr}: lowercase, digits and ascenders of a chip are never taller than the body's`, { skip }, async (t) => {
      const page = await open(dpr, SHAPE_REPLY);
      try {
        if (font.css) await useEditorFont(page, font.css);
        await page.evaluate("(() => { for (const c of document.querySelectorAll('.md code.inline')) { c.style.background = 'transparent'; } document.querySelector('.tx-scroller').scrollTop = 0; return true; })()");
        await page.frames();
        const boxes = await page.evaluate(`[...[...document.querySelectorAll('.md')].pop().querySelectorAll(':scope > p')].map((p) => {
          const range = document.createRange(); range.setStart(p.firstChild, 0); range.setEnd(p.firstChild, p.firstChild.data.trimEnd().length);
          const box = (r) => ({ x: r.left, y: r.top, w: r.width, h: r.height });
          return { word: box(range.getBoundingClientRect()), chip: box(p.querySelector('code.inline').getBoundingClientRect()) };
        })`);
        const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
        const img = decodePng(Buffer.from(data, 'base64'));
        const ink = (r, inset) => inkHeight(img, { x: Math.round((r.x + inset) * dpr), y: Math.round((r.y - 1) * dpr), w: Math.round((r.w - 2 * inset) * dpr), h: Math.round((r.h + 2) * dpr) });
        Object.keys(SHAPES).forEach((shape, i) => {
          const [body, chip] = [ink(boxes[i].word, 0.5), ink(boxes[i].chip, 2)];
          t.diagnostic(`${shape}: chip ${chip} against body ${body} device px`);
          assert.ok(chip <= body && chip >= 0.75 * body, `${shape}: chip ${chip} against body ${body} device px`);
        });
      } finally {
        await page.close();
      }
    });
  }
}
