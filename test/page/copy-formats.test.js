'use strict';
// Copying in a real browser (owner, 2026-12-23): a document card for rich text (preview by default, Source on request), the reply and table Copy as
// formatted text with a menu for the other formats, and a check mark, or "Copy failed", on every copy button. The clipboard is read back.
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

const EMAIL = 'Subject: Your refund\n\nHi Dana,\n\nWe **approved** your refund.\n\n- first\n- second\n\nBest regards,\nSupport';
const TABLE = '| Plan | Price |\n|---|---:|\n| Free | 0 |\n| =SUM(A1) | 1,200 |';
const REPLY = `## Result\n\nThe **fix** is in [the guide](https://example.test/g).\n\n\`\`\`js\nconst a = 1;\n\`\`\`\n\n${TABLE}`;

async function open(markdown, { width = 900, states = {} } = {}) {
  const t = new Transcript();
  t.user('show me');
  t.text(markdown);
  const file = path.join(tempDir('test-copyfmt-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file, states });
  const page = await browser.openPage(chrome, server, { width, height: 900, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
  await page.waitFor("document.querySelector('.tx-item.reply .md')", { what: 'the reply' });
  await page.frames();
  return { page, stand, done: () => page.close() };
}

async function enter(page) {
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
}

/** A real Enter on `selector`: the clipboard asks for a user gesture. */
async function press(page, selector) {
  await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).focus(), true`);
  await enter(page);
}

const key = async (page, name, vk) => {
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name, windowsVirtualKeyCode: vk });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: vk });
};

/** Open the menu of `trigger` and choose the item named `label`. */
async function choose(page, trigger, label) {
  await press(page, trigger);
  await page.waitFor("document.querySelector('[role=\"menu\"]')", { what: 'the menu' });
  await page.evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find((e) => e.textContent === ${JSON.stringify(label)}).focus(), true`);
  await enter(page);
}

const clipboard = (page) => page.evaluate(`navigator.clipboard.read().then(async (items) => { const out = {}; for (const item of items) for (const type of item.types) out[type] = await (await item.getType(type)).text(); return out; })`);
const clipboardText = (page, test_) => page.waitFor(`navigator.clipboard.readText().then((v) => ${test_})`, { what: 'the clipboard' });
const ok = (page, selector) => page.waitFor(`document.querySelector(${JSON.stringify(selector)}).dataset.state === 'ok'`, { what: `the check on ${selector}` });
const REPLY_COPY = '.tx-item.reply .actions-row [data-act="copy"]';
const REPLY_MORE = '.tx-item.reply .actions-row [data-act="copy-menu"]';

for (const width of [320, 900]) {
  test(`${width} px: an email fence is a card with a rendered preview in the body font; Source and Wrap; the page never scrolls sideways`, { skip }, async () => {
    const { page, done } = await open(`Here:\n\n\`\`\`email\n${EMAIL}\n\`\`\``, { width });
    try {
      const look = `(() => { const f = document.querySelector('figure.doc'); const p = f.querySelector('.doc-preview'); const s = document.getElementById('tx-scroller'); const shown = (e) => Boolean(e) && e.checkVisibility();
        return { view: f.dataset.view, preview: shown(p), source: shown(f.querySelector('.doc-source')), font: getComputedStyle(p).fontFamily === getComputedStyle(document.querySelector('.md')).fontFamily,
          strong: Boolean(p.querySelector('strong')), lines: p.querySelectorAll('br').length > 0, wrap: shown(f.querySelector('[data-code="wrap"]')), sideways: s.scrollWidth > s.clientWidth, toggle: f.querySelector('[data-code="view"]').textContent }; })()`;
      assert.deepEqual(await page.evaluate(look), { view: 'preview', preview: true, source: false, font: true, strong: true, lines: true, wrap: false, sideways: false, toggle: 'Show source' });
      await press(page, 'figure.doc [data-code="view"]');
      assert.deepEqual(await page.evaluate(look), { view: 'source', preview: false, source: true, font: true, strong: true, lines: true, wrap: true, sideways: false, toggle: 'Show preview' });
      assert.equal(await page.evaluate("document.querySelector('.doc-source code').textContent"), EMAIL);
      await press(page, 'figure.doc [data-code="wrap"]');
      assert.equal(await page.evaluate("document.querySelector('figure.doc [data-code=\"wrap\"]').getAttribute('aria-pressed')"), 'false');
    } finally {
      await done();
    }
  });
}

test('the card Copy writes formatted text with a check; the menu gives the Markdown or the plain text', { skip }, async () => {
  const { page, done } = await open(`\`\`\`email\n${EMAIL}\n\`\`\``);
  try {
    await press(page, 'figure.doc [data-act="doc-copy"]');
    await ok(page, 'figure.doc [data-act="doc-copy"]');
    const rich = await clipboard(page);
    assert.match(rich['text/html'], /<strong>approved<\/strong>/);
    assert.match(rich['text/html'], /<li>first<\/li>/);
    assert.doesNotMatch(rich['text/html'], /class=|data-|<button/);
    assert.equal(rich['text/plain'], 'Subject: Your refund\n\nHi Dana,\n\nWe approved your refund.\n\n- first\n- second\n\nBest regards,\nSupport');
    await choose(page, 'figure.doc [data-act="copy-menu"]', 'Copy as Markdown');
    await clipboardText(page, "v.includes('**approved**')");
    assert.equal((await clipboard(page))['text/plain'], EMAIL);
    await choose(page, 'figure.doc [data-act="copy-menu"]', 'Copy plain text');
    await clipboardText(page, "!v.includes('**')");
    assert.equal((await clipboard(page))['text/html'], undefined);
  } finally {
    await done();
  }
});

test('the reply Copy gives formatted text (headings, bold, links, code, tables) and the Markdown as plain text; the menu gives each alone', { skip }, async () => {
  const { page, stand, done } = await open(REPLY);
  try {
    await press(page, REPLY_COPY);
    await ok(page, REPLY_COPY);
    const rich = await clipboard(page);
    for (const part of [/<h2>Result<\/h2>/, /<strong>fix<\/strong>/, /<a href="https:\/\/example\.test\/g">the guide<\/a>/, /<pre[^>]*><code[^>]*>const a = 1;\n?<\/code><\/pre>/, /<table[^>]*>.*<th[^>]*>Plan<\/th>/s, /<td[^>]*>Free<\/td>/]) assert.match(rich['text/html'], part);
    assert.equal(rich['text/plain'], REPLY);
    assert.equal(stand.calls.copies.length, 0, 'the page wrote it');
    assert.match(rich['text/html'], /<td[^>]* style="border: 1px solid/, 'the table keeps its lines when pasted');
    assert.deepEqual(await page.evaluate('window.__csp'), [], 'building the clipboard stays inside the style policy');
    await choose(page, REPLY_MORE, 'Copy plain text');
    await clipboardText(page, "v.startsWith('Result')");
    assert.match((await clipboard(page))['text/plain'], /^Result\n\nThe fix is in the guide\.\n\nconst a = 1;\n\nPlan\tPrice\nFree\t0\n/);
    await choose(page, REPLY_MORE, 'Copy as Markdown');
    await clipboardText(page, "v.startsWith('## ')");
    assert.equal((await clipboard(page))['text/html'], undefined);
  } finally {
    await done();
  }
});

test('a table Copy gives a real table and TSV, the menu Markdown or CSV; a cell that would run as a formula is made text', { skip }, async () => {
  const { page, done } = await open(`x\n\n${TABLE}`);
  try {
    await press(page, '.table [data-act="table-copy"]');
    await ok(page, '.table [data-act="table-copy"]');
    const rich = await clipboard(page);
    assert.match(rich['text/html'], /<table[^>]*><thead><tr><th[^>]*>Plan<\/th>/);
    assert.equal(rich['text/plain'], "Plan\tPrice\nFree\t0\n'=SUM(A1)\t1,200");
    await choose(page, '.table [data-act="copy-menu"]', 'Copy as CSV');
    await clipboardText(page, "v.startsWith('Plan,')");
    assert.equal((await clipboard(page))['text/plain'], 'Plan,Price\nFree,0\n\'=SUM(A1),"1,200"');
    await choose(page, '.table [data-act="copy-menu"]', 'Copy as Markdown');
    await clipboardText(page, "v.startsWith('|')");
    assert.equal((await clipboard(page))['text/plain'], TABLE);
  } finally {
    await done();
  }
});

/** Cells a spreadsheet would run, however they start, and plain numbers that must stay numbers. A code span keeps a leading blank in its cell. */
const RISKY = [
  '| start | cell |', '|---|---|',
  '| -2+3+cmd | +1+1 |', '| @SUM(A1) | `\t=1+1` |', '| -+SUM(A1) | ` =2` |', '| "=3" | - 5 |',
  '| -5 | -1,200 |', '| +3.5 | -12% |', '| -1.200,50 | 2026-12-23 |',
  '| - | + |', '| = | `\t@ ` |', '| -- | =+ |',
].join('\n');
const NEUTRALISED = [
  ['start', 'cell'], ["'-2+3+cmd", "'+1+1"], ["'@SUM(A1)", "'=1+1"], ["'-+SUM(A1)", "'=2"], ["'\"=3\"", "'-5"], ['-5', '-1,200'], ['+3.5', '-12%'], ['-1.200,50', '2026-12-23'],
  // A sign with nothing else runs nothing.
  ['-', '+'], ['=', '@'], ["'--", "'=+"],
];
const squeezed = (rows) => rows.map((row) => row.map((cell) => cell.replace(/\s/g, '')));
const htmlCells = (page, html) => page.evaluate(`[...new DOMParser().parseFromString(${JSON.stringify(html)}, 'text/html').querySelectorAll('tr')].map((r) => [...r.children].map((c) => c.textContent))`);

for (const [what, button] of [['table', '.table [data-act="table-copy"]'], ['reply', REPLY_COPY]]) {
  test(`${what} Copy: every cell that starts like a formula is made text, in the HTML and in the plain text, once; plain numbers stay`, { skip }, async () => {
    const { page, done } = await open(`x\n\n${RISKY}`);
    try {
      await press(page, button);
      await ok(page, button);
      const rich = await clipboard(page);
      assert.deepEqual(squeezed(await htmlCells(page, rich['text/html'])), NEUTRALISED, 'the HTML table');
      if (what === 'table') assert.deepEqual(squeezed(rich['text/plain'].split('\n').map((line) => line.split('\t'))), NEUTRALISED, 'TSV');
      else {
        await choose(page, REPLY_MORE, 'Copy plain text');
        await clipboardText(page, "v.startsWith('x')");
        assert.deepEqual(squeezed((await clipboard(page))['text/plain'].split('\n').slice(2).map((line) => line.split('\t'))), NEUTRALISED, 'plain text');
      }
    } finally {
      await done();
    }
  });
}

for (const width of [320, 900]) {
  test(`${width} px: a table's Copy and its options stand side by side on the header row, beside the table and inside the message`, { skip }, async () => {
    const { page, done } = await open(`x\n\n${TABLE}\n\ny`, { width });
    try {
      const m = await page.evaluate(`(() => { const box = document.querySelector('.tx-item.reply .md .table'); const r = (e) => e.getBoundingClientRect();
        const copy = r(box.querySelector('[data-act="table-copy"]')); const more = r(box.querySelector('[data-act="copy-menu"]')); const table = r(box.querySelector('table')); const head = r(box.querySelector('thead')); const md = r(box.closest('.md')); const s = document.getElementById('tx-scroller');
        return { level: Math.abs(copy.top - more.top), after: more.left - copy.right, beside: copy.left - table.right, onHead: more.bottom <= head.bottom + 1.5, inside: more.right <= md.right + 0.5, size: Math.min(copy.width, copy.height, more.width, more.height), sideways: s.scrollWidth - s.clientWidth }; })()`);
      assert.ok(m.level <= 0.5 && m.after >= -0.5 && m.after <= 1, `side by side, one pair: ${JSON.stringify(m)}`);
      assert.ok(m.beside >= -0.5 && m.onHead && m.inside, `on the header row, off the cells: ${JSON.stringify(m)}`);
      assert.ok(m.size >= 24 && m.sideways <= 0, JSON.stringify(m));
    } finally {
      await done();
    }
  });
}

test('320 px: a table that takes the whole message gets its two buttons above it, side by side, and keeps the width', { skip }, async () => {
  const wide = `| Session | What it does now | State |\n|---|---|---|\n| familiar-vscode | ${'reads every transcript of the project '.repeat(2)} | working |`;
  const { page, done } = await open(`x\n\n${wide}\n\ny`, { width: 320 });
  try {
    const measure = `(() => { const box = document.querySelector('.tx-item.reply .md .table'); const r = (e) => e.getBoundingClientRect();
      const copy = r(box.querySelector('[data-act="table-copy"]')); const more = r(box.querySelector('[data-act="copy-menu"]')); const table = r(box.querySelector('.table-scroll')); const md = r(box.closest('.md'));
      return { above: table.top - more.bottom, level: Math.abs(copy.top - more.top), end: more.right - table.right, spare: md.width - table.width }; })()`;
    await page.waitFor("document.querySelector('.md .table.tools-above')", { what: 'the pair above' });
    await page.frames();
    const m = await page.evaluate(measure);
    assert.ok(m.above >= -0.5 && m.level <= 0.5 && Math.abs(m.end) <= 1, JSON.stringify(m));
    assert.ok(m.spare <= 4, `the table has the whole message: ${JSON.stringify(m)}`);
  } finally {
    await done();
  }
});

test('the copy menu works by keyboard: it opens on its first item, arrows move, Escape closes and the focus returns', { skip }, async () => {
  const { page, done } = await open(REPLY);
  try {
    await press(page, REPLY_MORE);
    await page.waitFor("document.activeElement.getAttribute('role') === 'menuitem'", { what: 'the first item focused' });
    assert.equal(await page.evaluate(`document.querySelector('${REPLY_MORE}').getAttribute('aria-expanded')`), 'true');
    assert.equal(await page.evaluate('document.activeElement.textContent'), 'Copy as Markdown');
    await key(page, 'ArrowDown', 40);
    assert.equal(await page.evaluate('document.activeElement.textContent'), 'Copy plain text');
    await key(page, 'ArrowDown', 40);
    assert.equal(await page.evaluate('document.activeElement.textContent'), 'Copy as Markdown', 'wraps round');
    await key(page, 'Escape', 27);
    assert.deepEqual(await page.evaluate(`[document.querySelector('[role="menu"].copy-menu') === null, document.activeElement.matches('${REPLY_MORE}'), document.querySelector('${REPLY_MORE}').getAttribute('aria-expanded')]`), [true, true, 'false']);
  } finally {
    await done();
  }
});

test('code and source copy show a check once the host holds the text, and say when it failed', { skip }, async () => {
  const { page, stand, done } = await open('```js\nconst a = 1;\n```\n\n```csv\na,b\n1,2\n```');
  try {
    for (const button of ['figure.code [data-act="code-copy"]', 'figure.rnd [data-act="render-copy"]']) {
      await page.evaluate(`document.querySelector('${button}').click(), true`);
      await ok(page, button);
      assert.equal(await page.evaluate(`document.querySelector('${button}').getAttribute('aria-label')`), 'Copied');
      assert.equal(await page.evaluate("document.querySelector('.sr-only[role=\"status\"]').textContent"), 'Copied');
    }
    stand.clipFails = true;
    await page.waitFor("!document.querySelector('figure.code [data-act=\"code-copy\"]').dataset.state", { what: 'the check gone', ms: 5000 });
    await page.evaluate("document.querySelector('figure.code [data-act=\"code-copy\"]').click(), true");
    await page.waitFor("document.querySelector('figure.code [data-act=\"code-copy\"]').dataset.state === 'fail'", { what: 'the failure' });
    assert.equal(await page.evaluate("document.querySelector('figure.code [data-act=\"code-copy\"]').getAttribute('aria-label')"), 'Copy failed');
  } finally {
    await done();
  }
});
