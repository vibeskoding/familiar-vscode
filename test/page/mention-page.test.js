'use strict';
// The `@` popup in the real page (FC-CMP-02): each entry is its file or folder glyph, its name and its folder relative to the session's, nothing
// empty above the first row, and words for "no match" and "still reading". Screenshots in both themes are written when FAMILIAR_SHOTS_DIR is set.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const browser = require('./browser');
const { composerSession } = require('../support/composer-session');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer({ composer: true });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
});

const THEMES = {
  dark: { body: 'vscode-dark', vars: { '--vscode-foreground': '#bfbfbf', '--vscode-descriptionForeground': '#a1a2a2', '--vscode-editor-background': '#1d1e1f', '--vscode-quickInput-background': '#202122', '--vscode-widget-border': '#373839', '--vscode-list-hoverBackground': '#2a2b2c', '--vscode-input-background': '#242526', '--vscode-font-family': 'Arial, sans-serif', '--vscode-font-size': '13px' } },
  light: { body: 'vscode-light', vars: { '--vscode-foreground': '#3b3b3b', '--vscode-descriptionForeground': '#616161', '--vscode-editor-background': '#ffffff', '--vscode-quickInput-background': '#f8f8f8', '--vscode-widget-border': '#e5e5e5', '--vscode-list-hoverBackground': '#f2f2f2', '--vscode-input-background': '#ffffff', '--vscode-font-family': 'Arial, sans-serif', '--vscode-font-size': '13px' } },
};

const ITEMS = [
  { path: 'src/vscode/panel.js', dir: false, name: 'panel.js', hint: 'src/vscode' },
  { path: 'docs', dir: true, name: 'docs', hint: '' },
  { path: 'media/icon.png', dir: false, name: 'icon.png', hint: 'media' },
  { path: '/work/shared/lib/util.js', dir: false, name: 'util.js', hint: 'shared/lib' },
];

async function open(theme = 'dark', width = 600) {
  const page = await browser.openPage(chrome, server, { width, height: 700, theme: THEMES[theme].body });
  page.posted = [];
  page.onMessage = (message) => page.posted.push(message);
  await browser.load(page);
  await page.waitFor("document.getElementById('cmp-text')", { what: 'the composer' });
  await page.evaluate(`Object.entries(${JSON.stringify(THEMES[theme].vars)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), document.body.style.background = '${THEMES[theme].vars['--vscode-editor-background']}', true`);
  await page.post({ type: 'composer.session', ...composerSession() });
  await page.frames();
  return page;
}

/** Type `text` into the box and answer the question it raises with `answer`. */
async function mention(page, text, answer) {
  await page.evaluate(`(() => { const box = document.getElementById('cmp-text'); box.focus(); box.value = ${JSON.stringify(text)}; box.setSelectionRange(box.value.length, box.value.length); box.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await page.frames();
  const asked = page.posted.filter((m) => m.type === 'composer.mention').at(-1);
  await page.post({ type: 'composer.mentions', seq: asked.seq, ...answer });
  await page.frames();
}

const ROWS = `[...document.querySelectorAll('#cmp-pop .cmp-row')].map((r) => { const svg = r.querySelector('svg'); const box = svg && svg.getBoundingClientRect(); return { icon: svg ? svg.querySelector('use').getAttribute('href') : null, drawn: Boolean(box) && box.width >= 14 && box.height >= 14 && Boolean(document.querySelector('symbol' + svg.querySelector('use').getAttribute('href'))), name: r.querySelector('.cmp-row-label').textContent, hint: r.querySelector('.cmp-row-hint').textContent, iconLeft: box ? Math.round(box.left) : null, labelLeft: Math.round(r.querySelector('.cmp-row-label').getBoundingClientRect().left) }; })`;

async function shot(page, name) {
  const dir = process.env.FAMILIAR_SHOTS_DIR;
  if (!dir) return;
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(data, 'base64'));
}

for (const theme of Object.keys(THEMES)) {
  test(`${theme}: each entry has its glyph, its name and its short folder, and the first row is at the top of the popup`, { skip }, async () => {
    const page = await open(theme);
    try {
      await mention(page, '@', { items: ITEMS });
      const rows = await page.evaluate(ROWS);
      await shot(page, `mention-${theme}`);
      assert.deepEqual(rows.map((r) => [r.icon, r.name, r.hint]), [['#ci-file', 'panel.js', 'src/vscode'], ['#ci-folder', 'docs', ''], ['#ci-file-media', 'icon.png', 'media'], ['#ci-file', 'util.js', 'shared/lib']]);
      assert.deepEqual(rows.map((r) => r.drawn), [true, true, true, true], 'every glyph is drawn');
      assert.ok(rows.every((r) => r.iconLeft < r.labelLeft), 'the glyph is before the name');
      const top = await page.evaluate("document.querySelector('#cmp-pop .cmp-row').getBoundingClientRect().top - document.getElementById('cmp-pop').getBoundingClientRect().top");
      // The border and the list's own inset, no empty row.
      assert.ok(top >= 0 && top <= 8, `nothing empty above the first row: ${top} px`);
      assert.equal(await page.evaluate("document.querySelector('#cmp-pop [aria-selected=\"true\"] .cmp-row-label').textContent"), 'panel.js');
    } finally {
      await page.close();
    }
  });
}

test('no match says so, a folder still being read says that, and an entry without a name draws no row', { skip }, async () => {
  const page = await open();
  try {
    const words = () => page.evaluate("[...document.querySelectorAll('#cmp-pop li')].map((n) => n.textContent)");
    await mention(page, '@zz', { items: [] });
    assert.deepEqual(await words(), ['No matching files']);
    await mention(page, '@zzz', { items: [], pending: true });
    assert.deepEqual(await words(), ['Reading the folder…']);
    await mention(page, '@', { items: [{ path: '', dir: true, name: '', hint: '' }, ITEMS[0]] });
    assert.equal(await page.evaluate("document.querySelectorAll('#cmp-pop .cmp-row').length"), 1);
  } finally {
    await page.close();
  }
});

test('the keys are as before: arrows move, Enter writes the path of the entry, Escape closes', { skip }, async () => {
  const page = await open();
  const press = (key) => page.evaluate(`document.getElementById('cmp-text').dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', bubbles: true, cancelable: true })), true`);
  try {
    await mention(page, 'see @', { items: ITEMS });
    for (const key of ['ArrowDown', 'ArrowDown', 'ArrowDown']) await press(key);
    await press('Enter');
    assert.equal(await page.evaluate("document.getElementById('cmp-text').value"), 'see @/work/shared/lib/util.js ');
    await mention(page, '@pan', { items: ITEMS });
    await press('Escape');
    assert.equal(await page.evaluate("document.getElementById('cmp-pop').hidden"), true);
  } finally {
    await page.close();
  }
});
