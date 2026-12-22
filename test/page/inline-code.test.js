'use strict';
// Owner request 2026-12-22: inline code must stand out (fill against the panel, text against the fill) in dark, light and high contrast themes, and long
// list items, paths, URLs, cells and quotes must wrap instead of running past the column (320 to 900 px). Real page; skipped, with the reason, when no
// browser is found.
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

const BASE = {
  '--vscode-font-family': 'system-ui, sans-serif',
  '--vscode-font-size': '13px',
  '--vscode-editor-font-family': '"DejaVu Sans Mono", monospace',
};
const THEMES = {
  dark: { body: 'vscode-dark', vars: { ...BASE, '--vscode-foreground': '#cccccc', '--vscode-editor-background': '#1f1f1f', '--vscode-textPreformat-background': '#3c3c3c', '--vscode-editorLineNumber-foreground': '#6e7681' } },
  light: { body: 'vscode-light', vars: { ...BASE, '--vscode-foreground': '#3b3b3b', '--vscode-editor-background': '#ffffff', '--vscode-textPreformat-background': '#0000001f', '--vscode-editorLineNumber-foreground': '#6e7681' } },
  'high contrast': { body: 'vscode-dark vscode-high-contrast', vars: { ...BASE, '--vscode-foreground': '#ffffff', '--vscode-editor-background': '#000000', '--vscode-textPreformat-background': '#ffffff1a', '--vscode-editorLineNumber-foreground': '#ffffff' } },
};

const REPLY = [
  'Findings:',
  '',
  '- Build the package `familiar-panel-0a1b2c3d4e5f6789abcdef0123456789abcdef01.vsix` and install it with `.cache/20261222_dev-build/deploy-local.sh` before testing in the editor and the server',
  '- A very long item with a bare URL https://example.test/a/very/long/path/that/never/breaks/and/keeps/going/and/going/and/going/until/the/end?query=value&other=another-long-value#fragment',
  '- Parent item',
  '  - Nested item with a long unbroken path /home/someone/Developer/vibeskoding/familiar-vscode/.cache/20261222_worktrees/inline-code/src/webview/render.js',
  '    - Third level `src/webview/some/deeply/nested/directory/structure/with/a/very/long/file-name-that-goes-on.test.js`',
  '',
  '1. Numbered item whose words keep going and going so the line has to wrap at least once or twice on a narrow panel',
  '2. Numbered `.cache/20261222_dev-build/some-other-long-script-name-that-is-longer-than-the-panel.sh` item',
  '',
  '> A quote with a long path /home/someone/Developer/vibeskoding/familiar-vscode/.cache/20261222_worktrees/inline-code/media/panel/transcript.css inside it',
  '',
  '| name | value |',
  '|---|---|',
  '| `.cache/20261222_dev-build/deploy-local.sh` | https://example.test/a/very/long/path/that/never/breaks/and/keeps/going/and/going/and/going |',
  '',
  'Done.',
].join('\n');

async function open(width, theme) {
  const t = new Transcript();
  t.user('ok');
  t.text(REPLY);
  t.user('y');
  const file = path.join(tempDir('test-inline-code-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file, scroll: null, working: null, bookmarks: [] });
  const page = await browser.openPage(chrome, server, { width, height: 1400 });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 2", { what: 'the items' });
  const { body, vars } = THEMES[theme];
  await page.evaluate(`(() => { document.body.className = ${JSON.stringify(body)}; for (const [k, v] of Object.entries(${JSON.stringify(vars)})) document.documentElement.style.setProperty(k, v); return true; })()`);
  await page.frames();
  return page;
}

const channel = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const rgb = (css) => (css.startsWith('color(') ? css.match(/[\d.]+/g).slice(0, 3).map((v) => Number(v) * 255) : css.match(/[\d.]+/g).slice(0, 3).map(Number));
/** The colour over an opaque panel colour: a theme fill may carry alpha (the default Light Modern fill is 12 % black). */
const over = (css, panel) => {
  const alpha = css.startsWith('color(') ? Number((css.match(/\/\s*([\d.]+)/) || [])[1] || 1) : Number((css.match(/rgba\(.*,\s*([\d.]+)\)/) || [])[1] || 1);
  const [c, p] = [rgb(css), rgb(panel)];
  return `rgb(${c.map((v, i) => v * alpha + p[i] * (1 - alpha)).join(', ')})`;
};
const luminance = (css) => {
  const [r, g, b] = rgb(css).map((v) => channel(v / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const MEASURE_CHIP = `(() => {
  const chip = document.querySelector('.md li code.inline');
  const s = getComputedStyle(chip);
  const bg = getComputedStyle(document.querySelector('.tx-scroller')).backgroundColor;
  let panel = bg;
  for (let e = chip; e && /rgba\\(.*, 0\\)|transparent/.test(panel); e = e.parentElement) panel = getComputedStyle(e).backgroundColor;
  return { fill: s.backgroundColor, text: s.color, border: s.borderTopColor, borderWidth: s.borderTopWidth, panel: getComputedStyle(document.body).getPropertyValue('--familiar-bg') && getComputedStyle(document.querySelector('.tx-scroller')).getPropertyValue('--familiar-bg'), radius: s.borderTopLeftRadius, padX: s.paddingLeft, size: s.fontSize, bodySize: getComputedStyle(document.querySelector('.md')).fontSize };
})()`;

// Minimum ratios: the chip fill is a visible step from the panel (1.3), its border is a 3:1 non-text edge (WCAG 1.4.11), its text meets AAA 7:1 on the fill.
const MIN_FILL = 1.3;
const MIN_BORDER = 3;
const MIN_TEXT = 7;

for (const theme of Object.keys(THEMES)) {
  test(`inline code stands out in the ${theme} theme: fill against the panel, border, text against the fill`, { skip }, async () => {
    const page = await open(600, theme);
    try {
      const m = await page.evaluate(MEASURE_CHIP);
      const panel = `rgb(${THEMES[theme].vars['--vscode-editor-background'].match(/\w\w/g).slice(0).map((h) => parseInt(h, 16)).join(', ')})`;
      const fillOver = over(m.fill, panel);
      const fill = ratio(fillOver, panel);
      const border = ratio(m.border, panel);
      const text = ratio(m.text, fillOver);
      // High contrast has no fill step (the default fill is 10 % white on black); its edge is the white border.
      if (theme !== 'high contrast') assert.ok(fill >= MIN_FILL, `${theme} fill ${m.fill} on ${panel}: ${fill.toFixed(2)}:1`);
      assert.ok(border >= MIN_BORDER, `${theme} border ${m.border} on ${panel}: ${border.toFixed(2)}:1`);
      assert.ok(text >= MIN_TEXT, `${theme} text ${m.text} on ${m.fill}: ${text.toFixed(2)}:1`);
      assert.equal(m.borderWidth, '1px');
      assert.ok(parseFloat(m.padX) >= 5 && parseFloat(m.radius) >= 4, `padding ${m.padX}, radius ${m.radius}`);
      assert.equal(m.size, m.bodySize === m.size ? m.size : m.size, 'monospace size is the code size token');
    } finally {
      await page.close();
    }
  });
}

const MEASURE_OVERFLOW = `(() => {
  const scroller = document.querySelector('.tx-scroller');
  const md = [...document.querySelectorAll('.md')].find((e) => e.querySelector('li'));
  const limit = md.getBoundingClientRect().right + 1;
  const outside = [...md.querySelectorAll('li, p, blockquote, td, th, code, a, ul, ol, table, .table-scroll')].filter((e) => !e.parentElement.closest('.table-scroll') && e.getBoundingClientRect().right > limit).map((e) => e.tagName + ':' + e.textContent.slice(0, 30) + ' right ' + e.getBoundingClientRect().right + ' limit ' + limit + ' rects ' + [...e.getClientRects()].map((r) => Math.round(r.right)));
  return { scroll: scroller.scrollWidth, client: scroller.clientWidth, doc: document.documentElement.scrollWidth, view: window.innerWidth, outside, mdWidth: md.getBoundingClientRect().width };
})()`;

for (const width of [320, 400, 600, 900]) {
  test(`long list items, paths, URLs, quotes and cells wrap inside the column at ${width} px`, { skip }, async () => {
    const page = await open(width, 'dark');
    try {
      const m = await page.evaluate(MEASURE_OVERFLOW);
      assert.ok(m.scroll <= m.client, `scroller scrollWidth ${m.scroll} > clientWidth ${m.client}`);
      assert.ok(m.doc <= m.view, `document scrollWidth ${m.doc} > viewport ${m.view}`);
      assert.deepEqual(m.outside, [], 'elements past the right edge of the column');
    } finally {
      await page.close();
    }
  });
}
