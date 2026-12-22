'use strict';
// LC-234, the proof of the code size rule (owner decision OD-7, DV-P7): in the real page, the ink box of the letter x on every code surface
// is 0.83 to 0.92 of the ink box of the letter x in body text, whatever the editor's monospace font, at device pixel ratios 1 and 2; and the
// rows of a diff snippet and the lines of a command block are 15 to 17 px high and at most 0.80 of the body line pitch. The heights are read
// from pixels: the glyph is drawn on a canvas with the computed font of each surface (family and size, in device pixels) and the rows that
// carry ink are counted. The font table of LC-233 is never an oracle. Skipped, with the reason, when no browser is found.
// Surfaces that later epics draw (the permission card diff and the verbatim input block, E5; the bookmark detail, E7) take their size from the
// same token, so they are covered by this test once they exist; today the page has: inline code, code blocks, diff snippets (edit and write
// rows) and command blocks with their output.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { MIN_RATIO, MAX_RATIO } = require('../../src/webview/code-size');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

const CANDIDATES = [
  'DejaVu Sans Mono', 'Liberation Mono', 'Noto Mono', 'Ubuntu Mono', 'Nimbus Mono PS', 'Menlo', 'Monaco', 'Courier', 'Consolas', 'Courier New', 'Lucida Console', 'Cascadia Mono',
];
const SURFACES = Object.freeze({
  'inline code': '.md p code.inline',
  'code block': 'figure.code code',
  'diff snippet': '.diff-row code',
  'command line': '.cmd-line code',
  'command output': '.cmd .out',
  'shell command': '.shell-box code',
  'shell output': '.shell-part .out',
});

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

function transcript() {
  const t = new Transcript();
  t.user('Show every code surface');
  const e = t.tool('Edit', { file_path: '/w/repo/a.js', old_string: 'let a = 1;\nlet b = 2;', new_string: 'let a = 3;\nlet b = 4;' });
  t.result(e.id, 'ok', { extra: { toolUseResult: { structuredPatch: [{ oldStart: 3, newStart: 3, lines: [' keep one', '-let a = 1;', '-let b = 2;', '+let a = 3;', '+let b = 4;', ' keep two'] }] } } });
  const w = t.tool('Write', { file_path: '/w/repo/new.js', content: Array.from({ length: 10 }, (_, i) => `const line${i} = ${i};`).join('\n') });
  t.result(w.id, 'ok');
  const c = t.tool('Bash', { command: 'npm run build --silent', description: 'Build' });
  t.result(c.id, Array.from({ length: 6 }, (_, i) => `output line ${i}`).join('\n'));
  t.add('user', { message: { role: 'user', content: '<bash-input> git status</bash-input>' } });
  t.add('user', { message: { role: 'user', content: '<bash-stdout>On branch main\nnothing to commit</bash-stdout><bash-stderr></bash-stderr>' } });
  t.text('Prose with `inline code` in it, then a block:\n\n```js\nconst a = 1;\nconst b = 2;\nconst c = 3;\n```\n');
  return t;
}

/** The page of the transcript with the group and the command row open, at the device pixel ratio `dpr` and a panel `width` px wide. */
async function openAt(dpr, width = 1000) {
  const file = path.join(tempDir('test-glyph-'), 's.jsonl');
  fs.writeFileSync(file, transcript().text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width, height: 900, dpr });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelector('.group-head')", { what: 'the group' });
  await page.evaluate("document.querySelector('.group-head').click(), true");
  await page.waitFor("document.querySelectorAll('.row .chev').length === 3", { what: 'the rows' });
  await page.evaluate("document.querySelectorAll('.row .chev')[2].click(), true");
  await page.evaluate("document.querySelectorAll('.row .chev')[1].click(), true");
  await page.evaluate("document.querySelector('.shell-part button.shell-label').click(), true");
  await page.waitFor("document.querySelector('.cmd .out') && document.querySelectorAll('.block.diff').length === 2 && document.querySelector('.shell-part .out')", { what: 'every surface' });
  await page.waitFor("document.querySelector('figure.code code.hljs')", { what: 'the coloured block' });
  await page.frames();
  return page;
}

/** The functions of the measurement, installed in the page: ink height of "x" from pixels, and the fonts that exist. */
const PROBE = `
  window.__ink = (family, sizePx, dpr) => {
    const size = Math.round(sizePx * dpr * 10) / 10;
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(size * 3); canvas.height = Math.ceil(size * 3);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.font = size + 'px ' + family; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = '#000';
    ctx.fillText('x', size, size * 2);
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let top = -1, bottom = -1;
    for (let y = 0; y < height; y += 1) { for (let x = 0; x < width; x += 1) { if (data[(y * width + x) * 4 + 3] >= 128) { if (top < 0) top = y; bottom = y; break; } } }
    return top < 0 ? 0 : (bottom - top + 1) / dpr;
  };
  window.__exists = (font) => { const c = document.createElement('canvas').getContext('2d'); const probe = 'mmmmmmmmmmWWWWiiii';
    c.font = '40px "' + font + '", serif'; const a = c.measureText(probe).width; c.font = '40px serif'; const b = c.measureText(probe).width;
    c.font = '40px "' + font + '", sans-serif'; const d = c.measureText(probe).width; c.font = '40px sans-serif'; const e = c.measureText(probe).width;
    return a !== b || d !== e; };
  window.__surface = (selector) => { const el = document.querySelector(selector); const s = getComputedStyle(el);
    return { family: s.fontFamily, size: parseFloat(s.fontSize), lineHeight: s.lineHeight, rows: el.getBoundingClientRect().height }; };
  true;
`;

/** The fonts of CANDIDATES that this machine has and whose x-heights differ, plus the default monospace, as CSS values. */
async function usableFonts(page) {
  await page.evaluate(PROBE);
  const fonts = [{ name: 'the default monospace', css: '' }];
  const seen = new Set([Math.round((await page.evaluate("window.__ink('monospace', 100, 1)")) * 100)]);
  for (const name of CANDIDATES) {
    if (!(await page.evaluate(`window.__exists(${JSON.stringify(name)})`))) continue;
    const key = Math.round((await page.evaluate(`window.__ink('"${name}", monospace', 100, 1)`)) * 100);
    if (seen.has(key)) continue;
    seen.add(key);
    fonts.push({ name, css: `"${name}", monospace` });
  }
  return fonts;
}

for (const dpr of [1, 2]) {
  test(`LC-234 at device pixel ratio ${dpr}: the ink height of x on every code surface is 0.83 to 0.92 of body text, on the default monospace and every other font here with a different x-height`, { skip }, async () => {
    const page = await openAt(dpr);
    try {
      const fonts = await usableFonts(page);
      assert.ok(fonts.length >= 3, `the test needs the default monospace and at least two more fonts with different x-heights; found ${fonts.map((f) => f.name).join(', ')}`);
      const report = [];
      for (const font of fonts) {
        await page.evaluate(`(() => { document.documentElement.style.setProperty('--vscode-editor-font-family', ${JSON.stringify(font.css)}); if (!${JSON.stringify(font.css)}) document.documentElement.style.removeProperty('--vscode-editor-font-family'); document.body.classList.toggle('font-probe'); return true; })()`);
        await page.waitFor('true');
        await page.frames();
        await new Promise((r) => setTimeout(r, 150));
        await page.frames();
        const body = await page.evaluate("window.__surface('.md p')");
        const bodyInk = await page.evaluate(`window.__ink(${JSON.stringify(body.family)}, ${body.size}, ${dpr})`);
        assert.ok(bodyInk > 0, 'the body x has ink');
        for (const [label, selector] of Object.entries(SURFACES)) {
          const surface = await page.evaluate(`window.__surface(${JSON.stringify(selector)})`);
          const ink = await page.evaluate(`window.__ink(${JSON.stringify(surface.family)}, ${surface.size}, ${dpr})`);
          const ratio = ink / bodyInk;
          report.push(`${font.name} / ${label}: ${ratio.toFixed(3)} (${ink} px / ${bodyInk} px at ${surface.size} px)`);
          assert.ok(ratio >= MIN_RATIO && ratio <= MAX_RATIO, `${font.name}, ${label}, ratio ${ratio.toFixed(3)} (code ${ink} px at ${surface.size} px, body ${bodyInk} px at ${body.size} px), dpr ${dpr}`);
        }
      }
      console.log(`# glyph boxes dpr ${dpr}: ${report.join('; ')}`);
    } finally {
      await page.close();
    }
  });
}

test('LC-231: the rows of a diff snippet and the lines of a command block are 15 to 17 px high and at most 0.80 of the body line pitch, at both pixel ratios and on another font', { skip }, async () => {
  for (const dpr of [1, 2]) {
    const page = await openAt(dpr);
    try {
      await page.evaluate("document.documentElement.style.setProperty('--vscode-editor-font-family', '\"Liberation Mono\", monospace'), document.body.classList.toggle('font-probe'), true");
      await page.frames();
      const bodyPitch = await page.evaluate("parseFloat(getComputedStyle(document.querySelector('.md p')).lineHeight)");
      const rows = await page.evaluate("[...document.querySelectorAll('.diff-row')].filter((r) => !r.querySelector('.diff-more')).map((r) => r.getBoundingClientRect().height)");
      assert.ok(rows.length >= 10, `diff rows found: ${rows.length}`);
      for (const height of rows) {
        assert.ok(height >= 15 && height <= 17, `a diff row is ${height} px`);
        assert.ok(height <= 0.8 * bodyPitch + 1e-9, `${height} px against body pitch ${bodyPitch}`);
      }
      const out = await page.evaluate("(() => { const el = document.querySelector('.cmd .out'); return { height: el.getBoundingClientRect().height, lines: el.textContent.split('\\n').length }; })()");
      const pitch = out.height / out.lines;
      assert.ok(pitch >= 15 && pitch <= 17 && pitch <= 0.8 * bodyPitch + 1e-9, `a command output line is ${pitch} px (${out.lines} lines, body pitch ${bodyPitch})`);
      // CODE-B: a diff snippet of 10 rows is 160 px of rows, not 210.
      const write = await page.evaluate("(() => { const block = [...document.querySelectorAll('.block.diff')][1]; return block.getBoundingClientRect().height; })()");
      assert.ok(write <= 10 * 17 + 2, `a snippet of 10 rows is ${write} px`);
    } finally {
      await page.close();
    }
  }
});

// E9-B7: the webview of the host gives every `code` a padding of 1px 3px; a diff row (a flex row around one `code`) came out 18 px high
// there although it is one 16 px code line. The page of this test has no host stylesheet, so the host's rule is added to it.
test('E9-B7: with the host stylesheet\'s padding on `code`, a diff row is still one code line (15 to 17 px) at 320, 400 and 600 px', { skip }, async () => {
  for (const width of [320, 400, 600]) {
    const page = await openAt(1, width);
    try {
      // A constructable sheet: the page's content security policy refuses an inline style element.
      await page.evaluate("(() => { const sheet = new CSSStyleSheet(); sheet.replaceSync('code { padding: 1px 3px; border-radius: 4px; }'); document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]; })(), true");
      await page.frames();
      const rows = await page.evaluate("[...document.querySelectorAll('.diff-row')].filter((r) => !r.querySelector('.diff-more')).map((r) => r.getBoundingClientRect().height)");
      assert.ok(rows.length >= 10, `diff rows found at ${width} px: ${rows.length}`);
      for (const height of rows) assert.ok(height >= 15 && height <= 17, `a diff row is ${height} px at ${width} px`);
    } finally {
      await page.close();
    }
  }
});
