'use strict';
// Reply content in the real page: the copy button of a code block (LC-044), task lists, footnotes, loose lists and images (FC-TRN-19).
// Skipped, with the reason, when no browser is found.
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
const TOLERANCE = 2;
const WIDTH = 900;
const SHOTS = process.env.FAMILIAR_SHOT_DIR ? path.resolve(process.env.FAMILIAR_SHOT_DIR) : undefined;

const DARK = {
  '--vscode-foreground': '#cccccc',
  '--vscode-descriptionForeground': '#9d9d9d',
  '--vscode-editor-background': '#1f1f1f',
  '--vscode-editorWidget-background': '#202020',
  '--vscode-editorWidget-border': '#454545',
  '--vscode-panel-border': '#2b2b2b',
  '--vscode-textCodeBlock-background': '#2b2b2b',
  '--vscode-textLink-foreground': '#4daafc',
  '--vscode-textBlockQuote-border': '#616161',
  '--vscode-font-family': 'system-ui, sans-serif',
  '--vscode-font-size': '13px',
  '--vscode-editor-font-family': '"DejaVu Sans Mono", monospace',
  '--vscode-icon-foreground': '#cccccc',
  '--vscode-toolbar-hoverBackground': '#5a5d5e50',
  '--vscode-toolbar-activeBackground': '#63666750',
  '--vscode-focusBorder': '#0078d4',
  '--vscode-gitDecoration-addedResourceForeground': '#81b88b',
  '--vscode-gitDecoration-deletedResourceForeground': '#c74e39',
  '--vscode-input-background': '#313131',
  '--vscode-input-foreground': '#cccccc',
  '--vscode-input-border': '#3c3c3c',
  '--vscode-input-placeholderForeground': '#989898',
  '--vscode-button-background': '#0078d4',
  '--vscode-errorForeground': '#f85149',
  '--vscode-inputValidation-errorBorder': '#be1100',
  '--vscode-editorWarning-foreground': '#cca700',
  '--vscode-progressBar-background': '#0e70c0',
  '--vscode-charts-green': '#89d185',
  '--vscode-list-hoverBackground': '#2a2d2e',
};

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


const REPLY = [
  '- [x] done item',
  '- [ ] open item',
  '',
  'Fact[^1] and more.',
  '',
  '- loose one',
  '',
  '- loose two',
  '',
  '![the chart](https://example.test/c.png)',
  '',
  '```js',
  'const wide = "' + 'x'.repeat(400) + '";',
  '```',
  '',
  '',
  '1. one',
  '   1. nested',
  '2. two',
  '',
  '---',
  '',
  '```ts',
  '// comment',
  'export function f(a: number): string { return `n${a}` + "s"; }',
  '```',
  '',
  '[^1]: The note.',
].join('\n');

async function open(width = 900, theme = 'vscode-light') {
  const t = new Transcript();
  t.user('ok');
  t.text(REPLY);
  t.user('y');
  const file = path.join(tempDir('test-md-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file, scroll: null, working: null, bookmarks: [] });
  const page = await browser.openPage(chrome, server, { width, height: 1200, theme });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 2", { what: 'the items' });
  await page.evaluate(`(() => { for (const [k, v] of Object.entries(${JSON.stringify(DARK)})) document.documentElement.style.setProperty(k, v); return true; })()`);
  return page;
}

const MD = "[...document.querySelectorAll('.md')].pop()";

test('a code block shows its copy button on hover or focus only, and its body scrolls sideways and is reachable by keyboard', { skip }, async () => {
  const page = await open();
  try {
    // Headless Chrome has no pointer, so the page matches (hover: none) and the button stays shown; the rules for a hover device are read from the sheet.
    const rules = await page.evaluate(`(() => { const out = []; const walk = (list, inHover) => { for (const r of list) { if (r.cssRules && r.media) walk(r.cssRules, r.media.mediaText.includes('hover: none')); else if (r.selectorText && r.selectorText.includes('.code-copy')) out.push({ sel: r.selectorText, opacity: r.style.opacity, inHover }); } }; for (const sheet of document.styleSheets) walk(sheet.cssRules, false); return out; })()`);
    assert.ok(rules.some((r) => r.sel === '.code-copy' && r.opacity === '0' && !r.inHover), 'hidden at rest on a hover device');
    assert.ok(rules.some((r) => r.sel.includes('figure.code:hover .code-copy') && r.opacity === '1'), 'shown on hover');
    assert.ok(rules.some((r) => r.sel.includes('figure.code:focus-within .code-copy') && r.opacity === '1'), 'shown on focus');
    assert.ok(rules.some((r) => r.inHover && r.opacity === '1'), 'shown where there is no hover');
    const body = await page.evaluate(`(() => { const b = ${MD}.querySelector('.code-body'); return { scrolls: b.scrollWidth > b.clientWidth, overflow: getComputedStyle(b).overflowX, tab: b.tabIndex, column: ${MD}.getBoundingClientRect().width, fig: ${MD}.querySelector('figure.code').getBoundingClientRect().width }; })()`);
    assert.equal(body.overflow, 'auto');
    assert.ok(body.scrolls, 'a long line scrolls inside the block');
    assert.equal(body.tab, 0);
    assert.ok(body.fig <= body.column + 1, 'the block never widens the column');
  } finally {
    await page.close();
  }
});

test('a task item shows a disabled checkbox and no bullet; a loose list keeps the list gap, not the paragraph gap', { skip }, async () => {
  const page = await open();
  try {
    const m = await page.evaluate(`(() => {
      const md = ${MD};
      const boxes = [...md.querySelectorAll('input.task-box')];
      const lists = [...md.querySelectorAll(':scope > ul')];
      const loose = [...lists[1].querySelectorAll(':scope > li')];
      return { n: boxes.length, checked: boxes.map((b) => b.checked), disabled: boxes.every((b) => b.disabled), bullet: getComputedStyle(md.querySelector('li.task')).listStyleType,
        gap: loose[1].getBoundingClientRect().top - loose[0].getBoundingClientRect().bottom, boxLeft: boxes[0].getBoundingClientRect().left, itemLeft: md.querySelector('li.task').getBoundingClientRect().left };
    })()`);
    assert.deepEqual(m.checked, [true, false]);
    assert.ok(m.disabled);
    assert.equal(m.bullet, 'none');
    assert.ok(m.gap <= 5, `loose list gap ${m.gap}`);
    assert.ok(m.boxLeft < m.itemLeft, 'the box hangs in the marker column');
  } finally {
    await page.close();
  }
});

test('a footnote reference jumps to its note, the note jumps back, and an image is only its alt text', { skip }, async () => {
  const page = await open();
  try {
    await page.evaluate(`${MD}.querySelector('a[data-fn]').click(), true`);
    assert.equal(await page.evaluate('document.activeElement.dataset.fnId'), '1');
    await page.evaluate(`${MD}.querySelector('a[data-fn-back]').click(), true`);
    assert.equal(await page.evaluate('document.activeElement.dataset.fn'), '1');
    const image = await page.evaluate(`(() => { const a = ${MD}.querySelector('.image-alt'); return { text: a.textContent, imgs: ${MD}.querySelectorAll('img').length, links: ${MD}.querySelectorAll('a.image-link, .image-alt a').length }; })()`);
    assert.equal(image.text, 'the chart');
    assert.equal(image.imgs, 0);
    assert.equal(image.links, 0);
  } finally {
    await page.close();
  }
});

test('screenshots of the reply content per width and theme kind (only when FAMILIAR_SHOTS_DIR names a folder)', { skip: skip || !process.env.FAMILIAR_SHOTS_DIR }, async () => {
  for (const [width, theme] of [[320, 'vscode-dark'], [900, 'vscode-dark'], [900, 'vscode-light']]) {
    const page = await open(width, theme);
    try {
      await page.evaluate("document.querySelector('.tx-scroller').scrollTo(0, 0), true");
      const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(process.env.FAMILIAR_SHOTS_DIR, { recursive: true });
      fs.writeFileSync(path.join(process.env.FAMILIAR_SHOTS_DIR, `markdown-${theme.slice(7)}-${width}.png`), Buffer.from(data, 'base64'));
    } finally {
      await page.close();
    }
  }
});
