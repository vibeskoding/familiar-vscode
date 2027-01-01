'use strict';
// The plugin panel (what plugins of the CLI draw above its input box), as the chat panel shows it in a real browser: at 320 and 760 px, in dark and light, above the
// message box and under a card that waits, folded and open, by keyboard, without moving a reader of the transcript.
// Set FAMILIAR_SHOTS_DIR to also write screenshots.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { composerSession } = require('../support/composer-session');
const { tempDir, cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');
const { understand } = require('../../src/core/plugin-panel');
const { BANDS } = require('../support/plugin-bands');
const { DARK } = require('./dark-theme');
const browser = require('./browser');
const { StandIn } = require('./stand-in');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);

const LIGHT = {
  '--vscode-font-family': 'system-ui, sans-serif', '--vscode-font-size': '13px', '--vscode-editor-font-family': 'monospace',
  '--vscode-foreground': '#3b3b3b', '--vscode-descriptionForeground': '#3b3b3bb3', '--vscode-editor-background': '#ffffff',
  '--vscode-editorWidget-background': '#f8f8f8', '--vscode-editorWidget-border': '#e5e5e5', '--vscode-widget-border': '#e5e5e5',
  '--vscode-panel-border': '#e5e5e5', '--vscode-input-background': '#ffffff', '--vscode-input-foreground': '#3b3b3b', '--vscode-input-border': '#cecece',
  '--vscode-focusBorder': '#005fb8', '--vscode-button-background': '#005fb8', '--vscode-button-foreground': '#ffffff',
};
const THEMES = { dark: ['vscode-dark', DARK, '#1f1f1f'], light: ['vscode-light', LIGHT, '#ffffff'] };
const WIDTHS = [320, 760];
const plain = (text) => text.replace(/\u001b\[[0-9;]*m/g, '');
/** The blocks the host sends for the rows of a band. */
const blocksOf = (rows) => understand(rows.map((row) => ({ text: plain(row), ansi: row, bold: /^\u001b\[1m[^\u001b]*\u001b\[22m$/.test(row) })));
const banded = (name) => blocksOf(BANDS.find(([n]) => n === name)[1]);
const STEPS = ['Read the config', 'Write the parser', 'Update the docs', 'Run the tests', 'Review, Release (2)'];
const TABLE = { kind: 'table', head: ['#', 'Step', 'Left', 'End', 'Status'], rows: [...STEPS.map((step, i) => [String(i + 1), step, `~${i + 2}m/${i + 3}m`, `13:0${i}`, '⏳']), ['', '✅ 1 · 🔄 2 · ⏳ 3 · 16%', '~15m/16m', '13:05', '🔄']] };
const SUMMARY = '✅ 1 · 🔄 2 · ⏳ 3 · 16% · ~15m/16m · 13:05 · 🔄';
const HOSTILE = { kind: 'drawn', text: '<img src=x onerror=window.__pwned=1> **not bold** [x](https://example.com)' };
const LINKED = { kind: 'table', head: ['a'], rows: [['<a href="https://example.com/x">here</a>']] };
const ROWS = { kind: 'drawn', text: Array.from({ length: 40 }, (_, i) => `⏳ step ${i + 1}     ~1m`).join('\n') };
const CARD = {
  id: '17660000000000000001-1', kind: 'permission', toolName: 'Edit', state: 'pending', t: 1766000000000, subject: 'parser.js', terminalOnly: false,
  title: 'Make a change to parser.js?', input: '/work/app/src/parser.js', canOpen: true, risks: [], meta: { file: 'parser.js', folder: '/work/app/src', added: '+2' },
  preview: { rows: [{ k: '+', text: 'const depth = 2;' }], more: 0 }, options: [{ key: 'once', label: 'Allow once' }, { key: 'no', label: 'Deny' }], fields: [],
};

let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer({ composer: true, cards: true });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

async function open(width, { theme = 'dark', height = 800 } = {}) {
  const [kind, variables, background] = THEMES[theme];
  const transcript = new Transcript();
  for (let i = 0; i < 20; i += 1) {
    transcript.user(`Question ${i}`);
    transcript.text(`Answer ${i}. ${'A line of the reply that is long enough to wrap on a narrow panel. '.repeat(3)}`);
  }
  const file = path.join(tempDir('test-page-'), 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const page = await browser.openPage(chrome, server, { width, height, theme: kind });
  const posted = [];
  const answer = new StandIn({ file }).attach(page);
  page.onMessage = (message) => { posted.push(message); return answer(message); };
  page.posted = posted;
  await browser.load(page);
  await page.evaluate(`(() => { const v = ${JSON.stringify(variables)}; for (const k in v) document.documentElement.style.setProperty(k, v[k]); document.body.style.background = '${background}'; return true; })()`);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  await page.waitFor('window.familiarComposer', { what: 'the composer' });
  await page.post({ type: 'composer.session', ...composerSession({ working: true }) });
  await page.post({ type: 'card.init', notice: 'none' });
  await page.evaluate('window.familiarTranscript.scrollToEnd(), true');
  await page.frames();
  return page;
}

const band = async (page, blocks, { summary = SUMMARY, folded = false } = {}) => {
  await page.post(protocol.message('transcript.pluginPanel', { blocks, summary, folded }));
  await page.frames();
};

async function shot(page, name) {
  const dir = process.env.FAMILIAR_SHOTS_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(data, 'base64'));
}

const MEASURE = `(() => {
  const box = (e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height, left: r.left, right: r.right }; };
  const q = (s) => document.querySelector(s);
  const body = q('#plugin-body');
  const deny = [...document.querySelectorAll('.crd-card button')].find((b) => b.textContent.includes('Deny'));
  return { band: box(q('#plugin-panel')), composer: box(q('#composer-region')), text: box(q('#cmp-text')), panel: box(q('#panel')),
    head: box(q('.plugin-head')), card: q('.crd-card') ? box(q('.crd-card')) : null, deny: deny ? box(deny) : null,
    table: Boolean(q('#plugin-panel table')), scrolls: body.scrollHeight > body.clientHeight + 1,
    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth };
})()`;

const shown = "(() => ({ folded: document.getElementById('plugin-body').hidden, expanded: document.querySelector('.plugin-head').getAttribute('aria-expanded') }))()";

for (const theme of Object.keys(THEMES)) {
  for (const width of WIDTHS) {
    test(`a panel with a table stands above the message box, and is its one line under a card, ${width} px, ${theme}`, { skip }, async () => {
      const page = await open(width, { theme });
      await band(page, [TABLE]);
      const seen = await page.evaluate(MEASURE);
      assert.ok(seen.table && !seen.overflow, JSON.stringify(seen));
      assert.ok(seen.band.bottom <= seen.composer.top + 1 && seen.text.bottom <= seen.panel.bottom, JSON.stringify(seen));
      assert.ok(seen.band.height <= seen.panel.height / 3 + 1, JSON.stringify(seen));
      await shot(page, `${theme}-${width}-open`);
      await band(page, [TABLE], { folded: true });
      await shot(page, `${theme}-${width}-folded`);
      await band(page, [TABLE]);
      await page.post({ type: 'card.upsert', card: CARD });
      await page.frames();
      assert.deepEqual(await page.evaluate(shown), { folded: true, expanded: 'false' });
      const both = await page.evaluate(MEASURE);
      assert.ok(both.card.bottom <= both.band.top + 1 && both.deny.bottom <= both.band.top + 1 && both.deny.top >= 0, JSON.stringify(both));
      await shot(page, `${theme}-${width}-card`);
      await page.close();
    });
  }
}

test('under a card the user can still open the panel, which is not the choice that is kept; the choice comes back when the card is answered', { skip }, async () => {
  const page = await open(760);
  await band(page, [TABLE]);
  await page.post({ type: 'card.upsert', card: CARD });
  await page.frames();
  await page.evaluate("document.querySelector('.plugin-head').click(), true");
  assert.deepEqual(await page.evaluate(shown), { folded: false, expanded: 'true' });
  await page.post({ type: 'card.upsert', card: { ...CARD, state: 'allowed', readOnly: true } });
  await page.post({ type: 'card.remove', id: CARD.id });
  await page.frames();
  assert.deepEqual(await page.evaluate(shown), { folded: false, expanded: 'true' });
  assert.deepEqual(page.posted.filter((m) => m.type === 'plugin.fold'), []);
  await page.close();
});

for (const theme of ['light']) {
  test(`the track of a progress bar is quiet, ${theme}`, { skip }, async () => {
    const page = await open(760, { theme });
    await band(page, banded('pomodoro'));
    await shot(page, `shape-pomodoro-${theme}`);
    await page.close();
  });
}

for (const name of ['progress-table', 'music-player', 'ci-status', 'git-status', 'pomodoro', 'token-graph', 'kanban']) {
  test(`${name} is drawn without a sideways scroll bar on the page, 760 px dark`, { skip }, async () => {
    const page = await open(760);
    await band(page, banded(name));
    const seen = await page.evaluate(MEASURE);
    assert.ok(!seen.overflow && seen.band.height <= seen.panel.height / 3 + 1, JSON.stringify(seen));
    await shot(page, `shape-${name}`);
    await page.close();
  });
}

test('forty rows take a third of the panel at most and scroll inside; a short and narrow panel keeps the header line and the card\'s choices', { skip }, async () => {
  const page = await open(320, { height: 500 });
  await band(page, [ROWS]);
  const tall = await page.evaluate(MEASURE);
  assert.ok(tall.scrolls && tall.band.height <= tall.panel.height / 3 + 1 && !tall.overflow, JSON.stringify(tall));
  await shot(page, 'dark-320-forty-rows');
  await page.post({ type: 'card.upsert', card: CARD });
  await page.frames();
  await page.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 420, deviceScaleFactor: 1, mobile: false });
  await page.frames();
  const short = await page.evaluate(MEASURE);
  assert.ok(short.head.height > 0 && short.band.height >= short.head.height - 1 && short.text.bottom <= short.panel.bottom + 1, JSON.stringify(short));
  await shot(page, 'dark-320-short-with-card');
  await page.close();
});

test('the header folds the panel by keyboard and says so, the fold and the terminal are asked of the host, and nothing is a live region', { skip }, async () => {
  const page = await open(760);
  await band(page, [TABLE]);
  await page.evaluate("document.querySelector('.plugin-open').click(), document.querySelector('.plugin-head').focus(), true");
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await page.frames();
  const folded = await page.evaluate(`(() => { const head = document.querySelector('.plugin-head'); const root = document.getElementById('plugin-panel'); return { expanded: head.getAttribute('aria-expanded'), hidden: document.getElementById('plugin-body').hidden,
    name: head.textContent.trim(), live: Boolean(root.closest('[aria-live], [role="status"], [role="log"]') || root.querySelector('[aria-live], [role="status"]')) }; })()`);
  assert.deepEqual(folded, { expanded: 'false', hidden: true, name: `Plugin panel: ${SUMMARY}`, live: false });
  assert.deepEqual(page.posted.filter((m) => m.type.startsWith('plugin.')).map((m) => [m.type, m.folded]), [['plugin.terminal', undefined], ['plugin.fold', true]]);
  await page.close();
});

test('the same rows are not drawn again, nothing to show takes the panel away and the focus goes to the message box', { skip }, async () => {
  const page = await open(760);
  await band(page, [TABLE]);
  await page.evaluate("window.__table = document.querySelector('#plugin-panel table'), true");
  await band(page, [TABLE]);
  assert.equal(await page.evaluate("window.__table === document.querySelector('#plugin-panel table')"), true);
  await page.evaluate("document.querySelector('.plugin-head').focus(), true");
  await band(page, [], { summary: '' });
  assert.deepEqual(await page.evaluate("[document.getElementById('plugin-panel').hidden, document.activeElement.id]"), [true, 'cmp-text']);
  await page.close();
});

test('the columns of a check list stand one under another, every block has the body\'s line height, and no proportional text has a run of blanks', { skip }, async () => {
  const page = await open(760);
  await band(page, [...banded('ci-status'), ...banded('music-player')]);
  const seen = await page.evaluate(`(() => { const body = document.getElementById('plugin-body');
    const left = [...body.querySelectorAll('.plugin-columns tr td:nth-child(2)')].map((cell) => Math.round(cell.getBoundingClientRect().left));
    const lines = [...new Set([...body.querySelectorAll('td, dd, li, p, h3, pre')].map((node) => getComputedStyle(node).lineHeight))];
    const spaced = [...body.querySelectorAll('td, dt, dd, li, p, h3, span')].filter((node) => !node.closest('pre') && /\\s{2}/.test(node.textContent) && !node.querySelector('*')).length;
    const edges = [...body.querySelectorAll('.plugin-columns td, .plugin-columns table')].filter((node) => getComputedStyle(node).borderTopWidth !== '0px').length;
    const rows = [...new Set([...body.querySelectorAll('.plugin-columns tr')].map((row) => Math.round(row.getBoundingClientRect().height)))];
    return { left, lines, spaced, edges, rows }; })()`);
  assert.ok(seen.left.length === 3 && new Set(seen.left).size === 1, JSON.stringify(seen));
  assert.deepEqual([seen.lines, seen.spaced, seen.edges, seen.rows], [['20px'], 0, 0, [20]]);
  await page.close();
});

test('the words are text: no element, link or button is made of them', { skip }, async () => {
  const page = await open(760);
  await band(page, [HOSTILE, LINKED]);
  const seen = await page.evaluate(`({ images: document.querySelectorAll('#plugin-body img').length, links: document.querySelectorAll('#plugin-body a').length, buttons: document.querySelectorAll('#plugin-body button').length,
    text: document.querySelector('#plugin-body .plugin-drawn').textContent, cell: document.querySelector('#plugin-body td').textContent, ran: Boolean(window.__pwned) })`);
  assert.deepEqual(seen, { images: 0, links: 0, buttons: 0, text: HOSTILE.text, cell: LINKED.rows[0][0], ran: false });
  await page.close();
});

test('a reader at the end stays at the end, and one who scrolled up is not moved, as the panel comes, changes and goes', { skip }, async () => {
  const page = await open(760);
  const below = "(() => { const s = document.getElementById('tx-scroller'); return Math.round(s.scrollHeight - s.clientHeight - s.scrollTop); })()";
  // Where the first wholly shown item stands: what the reader sees, whatever the list measures above it.
  const place = "(() => { const top = document.getElementById('tx-scroller').getBoundingClientRect().top; const node = [...document.querySelectorAll('.tx-item[data-filled]')].find((n) => n.getBoundingClientRect().top >= top); return [node.dataset.i, Math.round(node.getBoundingClientRect().top)]; })()";
  await band(page, [TABLE]);
  await page.frames();
  assert.ok((await page.evaluate(below)) <= 1);
  await page.evaluate("(() => { const s = document.getElementById('tx-scroller'); s.scrollTop -= 400; s.dispatchEvent(new Event('scroll')); return true; })()");
  await page.frames();
  await page.frames();
  const before = await page.evaluate(place);
  for (const blocks of [[TABLE, HOSTILE], [], [TABLE]]) await band(page, blocks);
  assert.deepEqual(await page.evaluate(place), before);
  await page.close();
});
