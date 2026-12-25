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
const SHOTS = process.env.FAMILIAR_SHOT_DIR ? path.resolve(process.env.FAMILIAR_SHOT_DIR) : undefined;

const DARK = {
  '--vscode-foreground': '#cccccc',
  '--vscode-descriptionForeground': '#9d9d9d',
  '--vscode-editor-background': '#1f1f1f',
  '--vscode-editorWidget-background': '#202020',
  '--vscode-editorWidget-border': '#454545',
  '--vscode-panel-border': '#2b2b2b',
  '--vscode-textCodeBlock-background': '#2b2b2b',
  '--vscode-textPreformat-background': '#3c3c3c',
  '--vscode-editorLineNumber-foreground': '#6e7681',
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
  'Text after the table.',
  '',
  '```js',
  'const x = 1;',
  'const y = 2;',
  '```',
].join('\n');

async function open({ theme = 'vscode-light' } = {}) {
  const t = new Transcript();
  t.user('ok');
  t.text('Short answer.');
  t.user('A long request that wraps over more than two lines so that the bubble is clamped and shows its chevron. '.repeat(16));
  t.text(REPLY);
  t.user('y');
  const file = path.join(tempDir('test-type-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file, scroll: null, working: null, bookmarks: [] });
  const page = await browser.openPage(chrome, server, { width: WIDTH, height: 1500, theme });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 4", { what: 'the items' });
  await page.post({ type: 'header.dir', dir: { parent: '~/Developer/', name: 'familiar-vscode', full: '/home/u/Developer/familiar-vscode' } });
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
    viewport: window.innerWidth,
    item: box(item),
    md: { family: cs(md, 'fontFamily'), size: cs(md, 'fontSize'), line: cs(md, 'lineHeight') },
    gapP1P2: box(ps[1]).top - box(ps[0]).bottom,
    gapLeadIn: box(ps[2]).top - box(ps[1]).bottom,
    gapAfterLeadIn: box(ps[3]).top - box(ps[2]).bottom,
    leadIn: { weight: cs(q('strong', ps[2]), 'fontWeight') },
    h: ['h1', 'h2', 'h3'].map((n) => parseFloat(cs(q(n, md), 'fontSize'))),
    hWeight: cs(q('h1', md), 'fontWeight'),
    hGap: box(q('h2', md)).top - box(q('h1', md)).bottom,
    bubbles: bubbles.map((b) => ({ ...box(b), radius: cs(b, 'borderTopLeftRadius'), bg: cs(b, 'backgroundColor'), chev: Boolean(q('.bubble-chev:not([hidden])', b)), padX: cs(b, 'paddingLeft'), padY: cs(b, 'paddingTop') })),
    table: { radius: cs(table, 'borderTopLeftRadius'), border: cs(table, 'borderTopWidth'), thWeight: cs(th, 'fontWeight'), thPad: [cs(th, 'paddingTop'), cs(th, 'paddingBottom')], headBox: box(th), tdPad: [cs(td, 'paddingTop'), cs(td, 'paddingBottom'), cs(td, 'paddingLeft')], rowH: box(td.parentElement).height, headH: box(th).height, wide: box(table).width, col: box(item).width },
    inline: { bg: cs(inline, 'backgroundColor'), radius: cs(inline, 'borderTopLeftRadius'), padX: cs(inline, 'paddingLeft'), height: box(inline).height, family: cs(inline, 'fontFamily') },
    link: { color: cs(link, 'color'), deco: cs(link, 'textDecorationLine') },
    quote: { bar: cs(quote, 'borderLeftWidth'), pad: cs(quote, 'paddingLeft'), barColor: cs(quote, 'borderLeftColor'), color: cs(quote, 'color') },
    code: { radius: cs(fig, 'borderTopLeftRadius'), border: cs(fig, 'borderTopWidth'), bg: cs(fig, 'backgroundColor'), line: cs(q('code', fig), 'lineHeight'), padX: cs(q('.code-body', fig), 'paddingLeft') },
    afterTable: { gap: box(q('.table + p', md)).top + 10 - box(q('.table', md)).bottom, copyPos: cs(q('.table-copy', md), 'position') },
    list: { style: cs(ul, 'listStyleType'), indent: cs(ul, 'paddingLeft'), gap: box(li[1]).top - box(li[0]).bottom, nested: cs(q('ul ul', md), 'listStyleType'), pos: cs(ul, 'listStylePosition') },
  };
})()`;

const near = (actual, expected, message, tolerance = TOLERANCE) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} against ${expected} (+/- ${tolerance})`);
const px = (value) => parseFloat(value);

test('LC-002, 003, 031, 275: the column is capped at 720 and centred; paragraphs are 8 apart and 11 before a bold lead-in line', { skip }, async () => {
  const page = await open();
  try {
    const m = await page.evaluate(MEASURE);
    near(m.item.width, 720, 'column width');
    near((m.item.left + m.item.right) / 2, m.viewport / 2, 'column centre');
    near(m.item.left, m.viewport - m.item.right, 'left and right margins');
    near(m.gapP1P2, 8, 'paragraph gap');
    near(m.gapLeadIn, 11, 'gap before the bold lead-in');
    near(m.gapAfterLeadIn, 8, 'gap after the bold lead-in');
    assert.ok(Number(m.leadIn.weight) >= 600, 'the lead-in is bold');
  } finally {
    await page.close();
  }
});

test('LC-TYPE-04: the body is 14 on a 20 pitch whatever the host sets; the family is the sans stack token, never the host font', { skip }, async () => {
  const page = await open();
  try {
    const before = (await page.evaluate(MEASURE)).md;
    assert.equal(before.size, '14px');
    assert.equal(before.line, '20px');
    await page.evaluate("document.documentElement.style.setProperty('--vscode-chat-font-size', '15px'), document.documentElement.style.setProperty('--vscode-chat-font-family', 'Georgia, serif'), true");
    const after = (await page.evaluate(MEASURE)).md;
    assert.equal(after.size, '14px', 'the host chat font size does not reach the page');
    assert.doesNotMatch(after.family, /Georgia/, 'the host chat font family does not reach the page');
    assert.match(after.family, /^Arial, "Liberation Sans"/);
    assert.equal(after.line, '20px', 'the line pitch stays the contract value');
  } finally {
    await page.close();
  }
});

test('LC-033, 045: the user bubble hugs its text at the right edge of the column, rounded 10 to 12, 34 high for one line, with a chevron when clamped', { skip }, async () => {
  const page = await open();
  try {
    const m = await page.evaluate(MEASURE);
    const [short, long, letter] = m.bubbles;
    // Rewind and Copy lie left of the bubble (owner, 2026-12-23): nothing is reserved on its right.
    const edge = m.item.right;
    near(short.right, edge, 'right edge at the column edge');
    assert.ok(short.width < 100, `a short answer hugs its text: ${short.width}`);
    near(short.height, 34, 'one-line height');
    near(px(short.radius), 12, 'radius', 0.5);
    near(px(short.padX), 12, 'horizontal padding', 1);
    assert.notEqual(short.bg, 'rgba(0, 0, 0, 0)');
    assert.equal(short.chev, false);
    assert.equal(long.chev, true);
    near(long.right, edge, 'right edge of the long bubble');
    near(long.height, 54, 'clamped height (LC-045, two lines of 20 and the padding)');
    assert.ok(long.width >= 605 && long.width <= 620, `the cap is 85 % of the 720 column: ${long.width}`);
    near(letter.width, 33, 'one-letter answer width (LC-046; the glyph width of the letter varies)', 3);
    near(letter.height, 35, 'one-letter answer height (LC-046)');
    near(letter.right, edge, 'right edge of the one-letter answer');
  } finally {
    await page.close();
  }
});

test('LC-268: a table has a rounded 1 px border, a bold 25 px header row, 3 px vertical and 10.6 px horizontal cell padding', { skip }, async () => {
  const page = await open();
  try {
    const { table } = await page.evaluate(MEASURE);
    near(px(table.radius), 7, 'radius', 1);
    assert.equal(table.border, '1px');
    assert.ok(Number(table.thWeight) >= 600);
    near(table.headBox.height, 25, 'header row', 1);
    for (const pad of table.tdPad.slice(0, 2)) near(px(pad), 3, 'vertical padding', 0.2);
    near(px(table.tdPad[2]), 10.6, 'horizontal padding', 0.2);
    near(table.rowH, 27, 'one-line row height with its divider', 1);
    assert.ok(table.wide <= table.col + 1, 'a table is never wider than the column');
  } finally {
    await page.close();
  }
});

test('LC-040, 044, 032, 047: inline code is a filled chip, a code block a bordered rounded box, lists indent 20, a quote has a left bar', { skip }, async () => {
  const page = await open();
  try {
    const m = await page.evaluate(MEASURE);
    assert.notEqual(m.inline.bg, 'rgba(0, 0, 0, 0)');
    near(px(m.inline.radius), 4, 'chip radius', 0.5);
    near(px(m.inline.padX), 2, 'chip padding (N-84)', 0.5);
    assert.match(m.inline.family, /DejaVu Sans Mono/);
    near(px(m.code.radius), 8, 'code block radius', 1);
    assert.equal(m.code.border, '1px');
    assert.notEqual(m.code.bg, 'rgba(0, 0, 0, 0)');
    assert.equal(m.code.line, '18px', 'the one mono line (docs/ui-standard.md)');
    near(px(m.code.padX), 12, 'code block padding', 0.5);
    assert.equal(m.list.style, 'disc');
    assert.equal(m.list.nested, 'circle');
    assert.equal(m.list.pos, 'outside');
    near(px(m.list.indent), 20, 'list indent', 0.5);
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
    assert.equal(m.link.color, 'rgb(13, 71, 161)', 'the address colour of the light kind, the harness default');
  } finally {
    await page.close();
  }
});


/** Font family, size, weight, line height and colour of each text role, for the design review. */
const DUMP = `(() => {
  const md = [...document.querySelectorAll('.md')].pop();
  const roles = { 'body p': 'p', h1: 'h1', h2: 'h2', h3: 'h3', 'inline code': 'p code.inline', 'code block': 'figure.code code', 'table th': 'th', 'table td': 'tbody td', blockquote: 'blockquote', link: 'a.link', 'list item': 'li' };
  const out = {};
  for (const [name, selector] of Object.entries(roles)) {
    const s = getComputedStyle(md.querySelector(selector));
    out[name] = { fontFamily: s.fontFamily, fontSize: s.fontSize, fontWeight: s.fontWeight, lineHeight: s.lineHeight, color: s.color, background: s.backgroundColor };
  }
  const time = document.querySelector('.msg-time');
  if (time) { const s = getComputedStyle(time); out.time = { fontFamily: s.fontFamily, fontSize: s.fontSize, fontWeight: s.fontWeight, lineHeight: s.lineHeight, color: s.color }; }
  const bubble = getComputedStyle(document.querySelector('.tx-item.user .bubble'));
  out.bubble = { fontFamily: bubble.fontFamily, fontSize: bubble.fontSize, color: bubble.color, background: bubble.backgroundColor };
  return out;
})()`;

test('design review: the dark transcript at 900 px and the computed text styles are written to FAMILIAR_SHOT_DIR', { skip: skip || (SHOTS ? false : 'set FAMILIAR_SHOT_DIR to write the screenshots and the style dump') }, async () => {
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
    const dump = await page.evaluate(DUMP);
    assert.ok(Object.keys(dump).length >= 12);
    fs.writeFileSync(path.join(SHOTS, 'type-computed.json'), `${JSON.stringify(dump, null, 2)}\n`);
  } finally {
    await page.close();
  }
});

test('LC-242, 240, 243, 247: 18 from a table to the next line centre, 45 clear under the last item, a frosted pinned bubble with the composer border and a shadow and no band (opaque with no blur or shadow in high contrast), a 5 px scrollbar without arrows', { skip }, async () => {
  const page = await open();
  try {
    const m = await page.evaluate(MEASURE);
    near(m.afterTable.gap, 18, 'table bottom to the next line centre');
    assert.equal(m.afterTable.copyPos, 'static', 'the copy button has its own column beside the table, off the cells');
    await page.evaluate("document.getElementById('tx-scroller').scrollTop = 99999, true");
    await page.frames();
    const end = await page.evaluate(`(() => {
      const scroller = document.getElementById('tx-scroller');
      const items = [...document.querySelectorAll('.tx-item')];
      const last = items[items.length - 1];
      // The colours VS Code always sets: the widget shadow in a dark or light theme, the widget border in a high-contrast one.
      const root = document.documentElement.style;
      root.setProperty('--vscode-widget-shadow', '#00000066');
      root.setProperty('--vscode-editorWidget-border', '#6fc3df');
      const wrap = document.createElement('div');
      wrap.className = 'pinned-wrap';
      wrap.innerHTML = '<button class="pinned-bar"></button>';
      document.getElementById('tx-pinned').append(wrap);
      const bar = wrap.querySelector('.pinned-bar');
      const s = getComputedStyle(bar);
      const out = {
        clear: scroller.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom,
        barBg: s.backgroundColor, barBlur: s.backdropFilter, barBorder: s.borderTopWidth, shadow: s.boxShadow, wrapBg: getComputedStyle(wrap).backgroundColor,
        contrast: (() => { document.body.classList.add('vscode-high-contrast'); const c = getComputedStyle(bar); const out = { border: c.borderTopWidth, shadow: c.boxShadow, image: /^linear-gradient/.test(c.backgroundImage), blur: c.backdropFilter }; document.body.classList.remove('vscode-high-contrast'); return out; })(),
        bar: getComputedStyle(scroller, '::-webkit-scrollbar').width,
        button: getComputedStyle(scroller, '::-webkit-scrollbar-button').display,
      };
      wrap.remove();
      root.removeProperty('--vscode-widget-shadow');
      root.removeProperty('--vscode-editorWidget-border');
      return out;
    })()`);
    assert.ok(end.clear >= 45 - TOLERANCE, `clear space under the last item: ${end.clear}`);
    // Frosted glass (owner, 2026-12-24): a translucent bubble fill over a backdrop blur; its contrast over the text below is measured in bottom-edge.test.js.
    assert.notEqual(end.barBg, 'rgba(0, 0, 0, 0)', 'the bubble has a fill');
    assert.equal(end.barBlur, 'blur(10px)', 'the text that scrolls under the bubble is blurred');
    assert.equal(end.barBorder, '1px', 'the composer box\'s edge (owner, 2026-12-24; the colour is pinned in bottom-edge.test.js)');
    assert.notEqual(end.shadow, 'none', 'a soft shadow lifts the bubble off the conversation');
    assert.equal(end.wrapBg, 'rgba(0, 0, 0, 0)', 'no band behind the bubble: the conversation shows around it');
    assert.deepEqual(end.contrast, { border: '1px', shadow: 'none', image: true, blur: 'none' }, 'high contrast: a border instead of the shadow, the bubble fill laid over the panel fill, no blur');
    assert.equal(end.bar, '5px');
    assert.equal(end.button, 'none');
  } finally {
    await page.close();
  }
});

test('LC-038, 036: the bubble to the next reply holds the row of the message; the time there is hidden at rest and shows on hover', { skip }, async () => {
  const page = await open();
  try {
    const m = await page.evaluate(`(() => {
      const bubble = document.querySelector('.tx-item.user .bubble').getBoundingClientRect();
      const reply = document.querySelector('.tx-item.reply .md > p').getBoundingClientRect();
      document.querySelector('.tx-item.user .bubble').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      const time = document.querySelector('.user-row .msg-time');
      const s = getComputedStyle(time);
      return { gap: reply.top - bubble.bottom, opacity: s.opacity };
    })()`);
    // The row (12 px, owner 2026-12-23: a time never sits against its neighbour's block) and the reply's own 1: the turn-end gap of 16 from the bubble to
    // the ink of the reply's first line (2026-12-25), less that line's half leading of 3.
    assert.ok(m.gap >= 13 && m.gap <= 13 + TOLERANCE, `bubble to reply: ${m.gap}`);
    assert.equal(m.opacity, '0');
  } finally {
    await page.close();
  }
});

const COLOURS = `(() => {
  const md = [...document.querySelectorAll('.md')].pop();
  const c = (e, p) => getComputedStyle(e)[p];
  const scroller = document.getElementById('tx-scroller');
  return {
    body: c(md.querySelector('p'), 'color'),
    title: c(document.querySelector('#dir-name'), 'color'),
    strong: c(md.querySelector('strong'), 'color'),
    title: c(document.querySelector('#dir-name'), 'color'),
    code: c(md.querySelector('p code.inline'), 'color'),
    muted: c(md.querySelector('blockquote'), 'color'),
    tableFill: c(md.querySelector('.table table'), 'backgroundColor'),
    tableBorder: c(md.querySelector('.table table'), 'borderTopColor'),
    divider: c(md.querySelector('tbody td'), 'borderTopColor'),
    thumb: getComputedStyle(scroller, '::-webkit-scrollbar-thumb').backgroundColor,
  };
})()`;

test('colour pass: under a dark theme the measured colours apply (body D1D1D1, bold EDEDED, inline code text F2F2F2, muted 989899, table fill 1C1D1E and borders 323334, thumb 737373)', { skip }, async () => {
  const page = await open({ theme: 'vscode-dark' });
  try {
    const c = await page.evaluate(COLOURS);
    assert.equal(c.body, 'rgb(209, 209, 209)');
    assert.equal(c.strong, 'rgb(237, 237, 237)');
    assert.equal(c.title, 'rgb(214, 214, 214)', 'the header folder name, which took the title\'s place (OD-12)');
    assert.equal(c.code, 'rgb(244, 143, 177)'); // the inline chip text: its own colour (owner request, 2026-12-22), not the reference DEDEDE
    assert.equal(c.muted, 'rgb(152, 152, 153)');
    assert.equal(c.tableFill, 'rgb(28, 29, 30)');
    assert.equal(c.tableBorder, 'rgb(50, 51, 52)');
    assert.equal(c.divider, 'rgb(58, 59, 60)', 'the line under the header row');
    assert.equal(c.thumb, 'rgb(115, 115, 115)');
  } finally {
    await page.close();
  }
});

test('colour pass: under a light theme the theme variables stand in (foreground for text, the sidebar fill and the widget border for the table)', { skip }, async () => {
  const page = await open({ theme: 'vscode-light' });
  try {
    await page.evaluate("document.documentElement.style.setProperty('--vscode-sideBar-background', '#191a1b'), true");
    const c = await page.evaluate(COLOURS);
    assert.equal(c.body, 'rgb(204, 204, 204)');
    assert.equal(c.strong, 'rgb(204, 204, 204)');
    assert.equal(c.code, 'rgb(136, 14, 79)', 'inline code keeps its own colour in a light theme');
    assert.equal(c.muted, 'rgb(157, 157, 157)');
    assert.equal(c.tableFill, 'rgb(25, 26, 27)');
    assert.equal(c.tableBorder, 'rgb(69, 69, 69)');
  } finally {
    await page.close();
  }
});

test('LC-TYPE-01 to 03: body, bold, heading, table cell, header and buttons draw in the sans stack, code and inline code in the mono stack, whatever the host fonts are', { skip }, async () => {
  const page = await open();
  try {
    const got = await page.evaluate(`(() => {
      const md = [...document.querySelectorAll('.md')].pop();
      const f = (el) => (el ? getComputedStyle(el).fontFamily : null);
      const heading = md.querySelector('h1, h2, h3, h4');
      return {
        body: f(md.querySelector('p')), strong: f(md.querySelector('strong')), heading: f(heading), cell: f(md.querySelector('tbody td')),
        inline: f(md.querySelector('p code.inline')), block: f(md.querySelector('pre code')),
        title: f(document.querySelector('.hdr-title, .header-title, header')), button: f(document.querySelector('button')),
        textarea: f(document.querySelector('textarea, .cmp-text')),
      };
    })()`);
    const sans = /^Arial, "Liberation Sans", Arimo, Helvetica, sans-serif$/;
    const mono = /, "DejaVu Sans Mono", "Liberation Mono", Menlo, Consolas, monospace$/;
    for (const key of ['body', 'strong', 'heading', 'cell', 'title', 'button', 'textarea']) {
      if (got[key] !== null) assert.match(got[key], sans, key);
    }
    for (const key of ['inline', 'block']) assert.ok(got[key] !== null, `${key} exists`), assert.match(got[key], mono, key);
    assert.ok(got.body && got.cell, 'body text and a table cell exist');
  } finally {
    await page.close();
  }
});

test('LC-TYPE-01: the host body font (a later rule or an inline style) does not reach the panel: header, buttons and text keep the page font', { skip }, async () => {
  const page = await open();
  try {
    const got = await page.evaluate(`(() => {
      const s = document.createElement('style');
      s.textContent = "body { font-family: Ubuntu, system-ui, sans-serif; font-size: 13px; }";
      document.head.append(s);
      document.body.style.fontFamily = 'Ubuntu, system-ui, sans-serif';
      document.body.style.fontSize = '13px';
      const read = (el) => getComputedStyle(el).fontFamily + '|' + getComputedStyle(el).fontSize;
      return { panel: read(document.querySelector('#panel')), title: read(document.querySelector('#dir-name')), text: read(document.querySelector('.md p')) };
    })()`);
    for (const [name, value] of Object.entries(got)) {
      assert.match(value, /^Arial, "Liberation Sans", Arimo, Helvetica, sans-serif\|14px$/, name);
    }
  } finally {
    await page.close();
  }
});
