'use strict';
// The History popover in a real browser (layout contract LC-105 to LC-107): about 92 % of the panel wide under the title row,
// a 41 px search row with a glyph and a divider, 35 px session rows with the title, the folder and the age. Skipped, with the
// reason, when no Chrome or Chromium is found. Set FAMILIAR_SHOTS=<folder> to also write a screenshot per width.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const protocol = require('../../src/core/panel-protocol');
const browser = require('./browser');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const SHOTS = process.env.FAMILIAR_SHOTS;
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
});

const ROWS = [
  { n: 0, label: 'Docs sweep', folder: 'familiar-vscode', time: '2m ago' },
  { n: 1, label: 'A very long session title that has to be cut on one line so that the folder and the age stay readable', folder: 'a-folder-with-a-long-name', time: '3h ago' },
  { n: 2, label: 'Parser fix', folder: 'familiar-mobile', time: '2d ago' },
];

const THEME = {
  '--vscode-foreground': '#cccccc', '--vscode-descriptionForeground': '#9d9d9d', '--vscode-editor-background': '#1f1f1f', '--vscode-panel-border': '#2b2b2b',
  '--vscode-focusBorder': '#0078d4', '--vscode-toolbar-hoverBackground': '#2a2d2e', '--vscode-icon-foreground': '#c5c5c5', '--vscode-editorWidget-border': '#454545',
  '--vscode-editorWidget-background': '#202020', '--vscode-input-foreground': '#cccccc', '--vscode-list-hoverBackground': '#2a2d2e', '--vscode-list-activeSelectionBackground': '#04395e',
  '--vscode-font-family': 'sans-serif', '--vscode-font-size': '13px',
};

async function openPopover(width) {
  const page = await browser.openPage(chrome, server, { width, height: 600 });
  page.onMessage = (message) => {
    if (message.type === 'ready') page.post(protocol.message('init', { state: { v: 2, sessionId: null, title: 'Docs sweep', bookmarksOpen: false, scroll: null }, diff: null, controls: { addDir: 'soon', newChat: 'soon' } })).catch(() => undefined);
  };
  await browser.load(page);
  await page.waitFor("document.getElementById('title').textContent === 'Docs sweep'", { what: 'init' });
  await page.evaluate("document.getElementById('history').click(), true");
  await page.evaluate(`Object.entries(${JSON.stringify(THEME)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  const query = await page.evaluate("document.getElementById('history-search').value");
  await page.post(protocol.message('history', { query, state: 'ready', total: ROWS.length, rows: ROWS }));
  await page.waitFor("document.querySelectorAll('.history-option').length === 3", { what: 'the rows' });
  return page;
}

async function shot(page, name) {
  if (!SHOTS) return;
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
}

test('popover layout: 92 % of the panel, search row 41, session rows 35, title and folder cut before the age', { skip }, async () => {
  const page = await openPopover(1000);
  try {
    const m = await page.evaluate(`(() => {
      const box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, w: r.width, h: r.height, top: r.top, right: r.right }; };
      const options = [...document.querySelectorAll('.history-option')];
      return {
        pop: box('.history'), search: box('.history-search-row'), glyph: box('.history-search-row svg'), rows: options.map((o) => o.getBoundingClientRect().height),
        radius: getComputedStyle(document.querySelector('.history')).borderTopLeftRadius,
        header: box('.header'),
        ends: options.map((o) => ({ time: o.querySelector('.history-time').getBoundingClientRect().right - o.getBoundingClientRect().right, over: o.scrollWidth > o.clientWidth })),
      };
    })()`);
    assert.ok(Math.abs(m.pop.w / 1000 - 0.92) < 0.01, `width ${m.pop.w}`);
    assert.ok(Math.abs(m.pop.x - 40) < 1 && Math.abs(1000 - m.pop.right - 40) < 1, 'about 4 % margin on each side');
    assert.ok(Math.abs(m.pop.top - (m.header.top + m.header.h)) <= 1, 'under the title row (the divider is the 1 px)');
    assert.equal(m.radius, '9px');
    assert.equal(m.search.h, 41);
    assert.ok(m.glyph.x < m.search.x + 20, 'the glyph is at the left of the search row');
    assert.deepEqual(m.rows, [35, 35, 35]);
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.history-option[aria-selected=true]')).backgroundColor"), 'rgb(42, 45, 46)', 'the selected row has the neutral hover fill, not the accent');
    assert.equal(await page.evaluate("getComputedStyle(document.getElementById('history-search')).outlineStyle"), 'none', 'no ring on the search field (LC-105)');
    assert.ok(m.ends.every((e) => e.time < 0 && !e.over), 'the age is right-aligned inside its row; nothing overflows');
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.history-option')].map((o) => [...o.children].map((c) => c.className))"), ROWS.map(() => ['history-label', 'history-folder', 'history-time']));
    assert.deepEqual(await page.evaluate('window.__errors'), []);
    await shot(page, 'hist-1000');
  } finally {
    await page.close();
  }
});

test('narrow panel (320 px): the popover keeps 92 % and no row overflows sideways', { skip }, async () => {
  const page = await openPopover(320);
  try {
    const m = await page.evaluate(`({ pop: document.querySelector('.history').getBoundingClientRect().width, doc: document.documentElement.scrollWidth,
      over: [...document.querySelectorAll('.history-option')].some((o) => o.scrollWidth > o.clientWidth) })`);
    assert.ok(Math.abs(m.pop / 320 - 0.92) < 0.01);
    assert.ok(m.doc <= 320 && !m.over);
    await shot(page, 'hist-320');
  } finally {
    await page.close();
  }
});
