'use strict';
// Contract 0.4 spacing and typography of the transcript (LC-002, 003, 030, 031, 032, 033, 039, 040, 044, 047, 045): computed styles and box
// measurements in the real page at 900 px, tolerance 2 px for the must-match rows. The harness defines no theme, so the test sets a dark
// palette of theme variables itself, takes the screenshots of the page in that palette, and proves the body font comes from the chat font
// variables of the host. Skipped, with the reason, when no browser is found.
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
const SHOTS = path.resolve(browser.REPO, '.cache', '20261222_polish');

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
  'First paragraph with `inline` code, a [link](https://example.test/x) and **bold** words that stay in the line.',
  '',
  'Second paragraph.',
  '',
  '**A bold lead-in line**',
  '',
  'Paragraph after the lead-in.',
  '',
  '# Heading one',
  '',
  '## Heading two',
  '',
  '### Heading three',
  '',
  '- first item',
  '- second item',
  '  - nested item',
  '',
  '> a quoted line',
  '',
  '| name | value |',
  '|---|---|',
  '| one | `1` |',
  '| two | 2 |',
  '',
  '```js',
  'const x = 1;',
  'const y = 2;',
  '```',
].join('\n');

async function open() {
  const t = new Transcript();
  t.user('ok');
  t.text('Short answer.');
  t.user('A long request that wraps over more than two lines so that the bubble is clamped and shows its chevron. '.repeat(4));
  t.text(REPLY);
  const file = path.join(tempDir('test-type-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file, scroll: null, working: null, bookmarks: [] });
  const page = await browser.openPage(chrome, server, { width: WIDTH, height: 1500 });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 3", { what: 'the items' });
  await page.evaluate(`(() => { for (const [k, v] of Object.entries(${JSON.stringify(DARK)})) document.documentElement.style.setProperty(k, v); return true; })()`);
  await page.frames();
  return page;
}

/** The numbers of the reply, read in one call: boxes relative to the page, and computed styles. */
const MEASURE = `(() => {
  const q = (s, r = document) => r.querySelector(s);
  const box = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const cs = (e, p) => getComputedStyle(e)[p];
  const md = [...document.querySelectorAll('.md')].pop();
  const ps = [...md.querySelectorAll(':scope > p')];
  const bubbles = [...document.querySelectorAll('.tx-item.user .bubble')];
  const table = q('.table table', md);
  const th = q('th', table);
  const td = q('tbody td', table);
  const inline = q('p code.inline', md);
  const link = q('a.link', md);
  const quote = q('blockquote', md);
  const fig = q('figure.code', md);
  const ul = q('ul', md);
  const li = [...ul.querySelectorAll(':scope > li')];
  const item = md.closest('.tx-item');
  return {
    viewport: document.getElementById('tx-scroller').clientWidth,
    item: box(item),
    md: { family: cs(md, 'fontFamily'), size: cs(md, 'fontSize'), line: cs(md, 'lineHeight') },
    gapP1P2: box(ps[1]).top - box(ps[0]).bottom,
    gapLeadIn: box(ps[2]).top - box(ps[1]).bottom,
    gapAfterLeadIn: box(ps[3]).top - box(ps[2]).bottom,
    leadIn: { weight: cs(q('strong', ps[2]), 'fontWeight') },
    h: ['h1', 'h2', 'h3'].map((n) => parseFloat(cs(q(n, md), 'fontSize'))),
    hWeight: cs(q('h1', md), 'fontWeight'),
    hGap: box(q('h2', md)).top - box(q('h1', md)).bottom,
    bubbles: bubbles.map((b) => ({ ...box(b), radius: cs(b, 'borderTopLeftRadius'), bg: cs(b, 'backgroundColor'), chev: Boolean(q('.bubble-chev', b)), padX: cs(b, 'paddingLeft'), padY: cs(b, 'paddingTop') })),
    table: { radius: cs(table, 'borderTopLeftRadius'), border: cs(table, 'borderTopWidth'), thWeight: cs(th, 'fontWeight'), thPad: [cs(th, 'paddingTop'), cs(th, 'paddingBottom')], tdPad: [cs(td, 'paddingTop'), cs(td, 'paddingBottom'), cs(td, 'paddingLeft')], rowH: box(td.parentElement).height, headH: box(th).height, wide: box(table).width, col: box(item).width },
    inline: { bg: cs(inline, 'backgroundColor'), radius: cs(inline, 'borderTopLeftRadius'), padX: cs(inline, 'paddingLeft'), height: box(inline).height, family: cs(inline, 'fontFamily') },
    link: { color: cs(link, 'color'), deco: cs(link, 'textDecorationLine') },
    quote: { bar: cs(quote, 'borderLeftWidth'), pad: cs(quote, 'paddingLeft'), barColor: cs(quote, 'borderLeftColor'), color: cs(quote, 'color') },
    code: { radius: cs(fig, 'borderTopLeftRadius'), border: cs(fig, 'borderTopWidth'), bg: cs(fig, 'backgroundColor'), line: cs(q('code', fig), 'lineHeight'), padX: cs(q('.code-body', fig), 'paddingLeft') },
    list: { style: cs(ul, 'listStyleType'), indent: cs(ul, 'paddingLeft'), gap: box(li[1]).top - box(li[0]).bottom, nested: cs(q('ul ul', md), 'listStyleType'), pos: cs(ul, 'listStylePosition') },
  };
})()`;

const near = (actual, expected, message, tolerance = TOLERANCE) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} against ${expected} (+/- ${tolerance})`);
const px = (value) => parseFloat(value);

test('LC-002, 003, 031: the column is capped at 775 and centred; paragraphs are 9 apart and 14 before a bold lead-in line', { skip }, async () => {
  const page = await open();
  try {
    const m = await page.evaluate(MEASURE);
    near(m.item.width, 775, 'column width');
    near((m.item.left + m.item.right) / 2, m.viewport / 2, 'column centre');
    near(m.gapP1P2, 9, 'paragraph gap');
    near(m.gapLeadIn, 14, 'gap before the bold lead-in');
    near(m.gapAfterLeadIn, 9, 'gap after the bold lead-in');
    assert.ok(Number(m.leadIn.weight) >= 600, 'the lead-in is bold');
  } finally {
    await page.close();
  }
});

test('the body font and size come from the chat font variables of the host, with the editor font as the fallback', { skip }, async () => {
  const page = await open();
  try {
    const before = (await page.evaluate(MEASURE)).md;
    assert.equal(before.size, '13px');
    assert.equal(before.line, '21px');
    await page.evaluate("document.documentElement.style.setProperty('--vscode-chat-font-size', '15px'), document.documentElement.style.setProperty('--vscode-chat-font-family', 'Georgia, serif'), true");
    const after = (await page.evaluate(MEASURE)).md;
    assert.equal(after.size, '15px');
    assert.match(after.family, /Georgia/);
    assert.equal(after.line, '21px', 'the line pitch stays the contract value');
  } finally {
    await page.close();
  }
});

test('LC-033, 045: the user bubble hugs its text on the right edge of the column, rounded 10 to 12, 35 high for one line, with a chevron when clamped', { skip }, async () => {
  const page = await open();
  try {
    const m = await page.evaluate(MEASURE);
    const [short, long] = m.bubbles;
    near(short.right, m.item.right, 'right edge on the column edge');
    assert.ok(short.width < 100, `a short answer hugs its text: ${short.width}`);
    near(short.height, 35, 'one-line height');
    near(px(short.radius), 11, 'radius', 1);
    near(px(short.padX), 12, 'horizontal padding', 1);
    assert.notEqual(short.bg, 'rgba(0, 0, 0, 0)');
    assert.equal(short.chev, false);
    assert.equal(long.chev, true);
    near(long.right, m.item.right, 'right edge of the long bubble');
    near(long.height, 57, 'clamped height (LC-045)');
  } finally {
    await page.close();
  }
});

test('LC-039: a table has a rounded 1 px border, a bold header row and 4 to 5 px vertical cell padding', { skip }, async () => {
  const page = await open();
  try {
    const { table } = await page.evaluate(MEASURE);
    near(px(table.radius), 9, 'radius', 1);
    assert.equal(table.border, '1px');
    assert.ok(Number(table.thWeight) >= 600);
    for (const pad of [...table.thPad, ...table.tdPad.slice(0, 2)]) assert.ok(px(pad) >= 4 && px(pad) <= 5, `vertical padding ${pad}`);
    near(px(table.tdPad[2]), 11, 'horizontal padding', 1);
    near(table.rowH, 30, 'one-line row height', 2);
    near(table.wide, table.col, 'full column width');
  } finally {
    await page.close();
  }
});

test('LC-040, 044, 032, 047: inline code is a filled chip, a code block a bordered rounded box, lists indent 25, a quote has a left bar', { skip }, async () => {
  const page = await open();
  try {
    const m = await page.evaluate(MEASURE);
    assert.notEqual(m.inline.bg, 'rgba(0, 0, 0, 0)');
    near(px(m.inline.radius), 3.5, 'chip radius', 0.5);
    near(px(m.inline.padX), 4, 'chip padding', 0.5);
    near(m.inline.height, 17, 'chip height');
    assert.match(m.inline.family, /DejaVu Sans Mono/);
    near(px(m.code.radius), 8, 'code block radius', 1);
    assert.equal(m.code.border, '1px');
    assert.notEqual(m.code.bg, 'rgba(0, 0, 0, 0)');
    assert.equal(m.code.line, '16px');
    near(px(m.code.padX), 12, 'code block padding', 0.5);
    assert.equal(m.list.style, 'disc');
    assert.equal(m.list.nested, 'circle');
    assert.equal(m.list.pos, 'outside');
    near(px(m.list.indent), 25, 'list indent', 0.5);
    near(m.list.gap, 4, 'list item gap');
    near(px(m.quote.bar), 2.5, 'quote bar', 0.5);
    near(px(m.quote.pad), 12, 'quote indent', 0.5);
  } finally {
    await page.close();
  }
});

test('headings step down in size from the first to the third and stay above the body; links are link-coloured and underlined', { skip }, async () => {
  const page = await open();
  try {
    const m = await page.evaluate(MEASURE);
    const [h1, h2, h3] = m.h;
    assert.ok(h1 > h2 && h2 > h3 && h3 > px(m.md.size), `scale ${m.h} over ${m.md.size}`);
    assert.ok(Number(m.hWeight) >= 600);
    near(m.hGap, 14, 'gap before a heading');
    assert.equal(m.link.deco, 'underline');
    assert.equal(m.link.color, 'rgb(77, 170, 252)');
  } finally {
    await page.close();
  }
});

test('screenshots: the dark transcript at 900 px', { skip }, async () => {
  const page = await open();
  try {
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.evaluate("document.body.classList.remove('vscode-light'), document.body.classList.add('vscode-dark'), document.body.style.background = 'var(--vscode-editor-background)', true");
    await page.frames();
    const top = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, 'type-transcript-900.png'), Buffer.from(top.data, 'base64'));
    await page.evaluate("document.getElementById('tx-scroller').scrollTop = 99999, true");
    await page.frames();
    const end = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, 'type-transcript-900-end.png'), Buffer.from(end.data, 'base64'));
  } finally {
    await page.close();
  }
});
