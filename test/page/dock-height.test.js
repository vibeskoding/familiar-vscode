'use strict';
// The ceiling of the dock (gap N-40, orchestrator decision 2026-12-22) in a real browser at 320, 400, 600, 900 and 1190 px wide and 300, 500 and 1000 px high,
// with two pending cards, a task list, a waiting strip and a five-line box (the case that took 81 % of a 1000 px panel). Rules, reusable by the mobile app:
//   D1  the dock is never higher than the larger of its floor (the box and one card's choices) and the smaller of 60 % of the panel and what leaves the
//       transcript 120 px under the header; what is above the box scrolls inside itself, so nothing is removed;
//   D2  a pending card's choices are never out of reach: for each card, scrolled into view, each of its choices lies inside the card region and takes the pointer;
//   D3  the transcript strip keeps 120 px unless the floor wins (then the floor is stated), the last line stays above the dock, the dock height equals the
//       padding, no horizontal overflow; the box keeps its cap (40 % of the panel) and scrolls inside itself.
// Set FAMILIAR_SHOTS_DIR to also write screenshots.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { composerSession } = require('../support/composer-session');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const tokens = require('../../src/core/panel-tokens');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const WIDTHS = [320, 400, 600, 900, 1190];
const HEIGHTS = [300, 500, 1000];
const FIRST = 'FIRSTLINEMARK';
const LAST = 'LASTLINEMARK';
const DARK = {
  '--vscode-font-family': 'system-ui, sans-serif', '--vscode-font-size': '13px', '--vscode-editor-font-family': 'monospace',
  '--vscode-foreground': '#cccccc', '--vscode-editor-background': '#1f1f1f', '--vscode-descriptionForeground': '#9d9d9d',
  '--vscode-icon-foreground': '#c5c5c5', '--vscode-panel-border': '#2b2b2b', '--vscode-editorWidget-background': '#202020',
  '--vscode-editorWidget-border': '#454545', '--vscode-errorForeground': '#f85149', '--vscode-focusBorder': '#0078d4',
  '--vscode-input-background': '#313131', '--vscode-input-border': '#3c3c3c', '--vscode-input-foreground': '#cccccc',
  '--vscode-textLink-foreground': '#4daafc', '--vscode-toolbar-hoverBackground': '#5a5d5e50', '--vscode-scrollbarSlider-background': '#79797966', '--vscode-scrollbarSlider-hoverBackground': '#646464b3',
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


const px = (name) => parseFloat(tokens.ALL[name]);
const OPTIONS = [{ key: 'once', label: 'Allow once' }, { key: 'session', label: 'Allow and edit freely for this session' }, { key: 'no', label: 'Deny' }, { key: 'tell', label: 'Deny and say what to do instead…' }];
const card = (n, extra) => ({ id: `17660000000000000${String(n).padStart(3, '0')}-${n}`, kind: 'permission', toolName: 'Edit', state: 'pending', t: 1766000000000, subject: 'parser.js', terminalOnly: false, title: `Make change ${n} to parser.js?`, input: '/work/app/src/parser.js', canOpen: true, risks: ['Outside the project'], meta: { file: 'parser.js', folder: '/work/app/src', added: '+2' }, preview: { rows: [{ k: '-', text: 'const depth = 1;' }, { k: '+', text: 'const depth = 2;' }, { k: '+', text: 'const limit = depth * 8;' }], more: 0 }, options: OPTIONS, fields: [], ...extra });
const todo = (content, status, activeForm = '') => ({ content, status, activeForm });

function transcript() {
  const t = new Transcript();
  t.user(FIRST);
  for (let i = 0; i < 20; i += 1) {
    t.text(`Answer ${i}. ${'A line of the reply that is long enough to wrap on a narrow panel. '.repeat(3)}`);
    t.user(`Question ${i + 1}`);
  }
  const call = t.tool('TodoWrite', { todos: Array.from({ length: 6 }, (_, i) => todo(`Task ${i + 1}`, i < 2 ? 'completed' : i === 2 ? 'in_progress' : 'pending', `Doing task ${i + 1}`)) });
  t.result(call.id, 'ok');
  t.text(`Final answer ${LAST}`);
  return t;
}

async function open(width, height, { cards = 2, lines = 5 } = {}) {
  const file = path.join(tempDir('test-page-'), 's.jsonl');
  fs.writeFileSync(file, transcript().text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width, height, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.evaluate(`(() => { const v = ${JSON.stringify(DARK)}; for (const k in v) document.documentElement.style.setProperty(k, v[k]); document.body.style.background = '#1f1f1f'; return true; })()`);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  await page.waitFor('window.familiarComposer', { what: 'the composer' });
  await page.post({ type: 'composer.session', ...composerSession({ working: true }) });
  await page.post({ type: 'card.init', notice: 'none' });
  for (let n = 1; n <= cards; n += 1) await page.post({ type: 'card.upsert', card: card(n) });
  await page.post({ type: 'composer.notice', text: 'Waiting for the session to answer', tone: 'wait' });
  await page.evaluate(`(() => { const t = document.getElementById('cmp-text'); t.value = Array.from({ length: ${lines} }, (_, i) => 'line ' + i).join('\\n'); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await page.evaluate('window.familiarTranscript.scrollToEnd(), true');
  await page.frames();
  return page;
}

const MEASURE = `(() => {
  const r = (e) => { const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, height: b.height, left: b.left, right: b.right }; };
  const text = document.getElementById('cmp-text');
  const walker = document.createTreeWalker(document.getElementById('tx-rows'), NodeFilter.SHOW_TEXT);
  let last = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const at = n.data.indexOf(${JSON.stringify(LAST)});
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(n, at);
    range.setEnd(n, at + 1);
    last = range.getBoundingClientRect().bottom;
  }
  const list = document.getElementById('crd-list');
  const box = document.getElementById('cmp-box');
  return {
    header: r(document.querySelector('.header')), dock: r(document.getElementById('dock')), list: r(list), box: r(box), text: { ...r(text), scrollHeight: text.scrollHeight, clientHeight: text.clientHeight, minHeight: parseFloat(getComputedStyle(text).minHeight) },
    footer: r(document.getElementById('cmp-footer')), todo: r(document.getElementById('tx-todo')), todoHidden: document.getElementById('tx-todo').hidden,
    bar: !document.getElementById('crd-bar').hidden, padBottom: parseFloat(getComputedStyle(document.getElementById('tx-scroller')).paddingBottom), last, innerHeight, overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
})()`;
const measure = async (page) => { await page.frames(); return page.evaluate(MEASURE); };

/** The ceiling the rule gives for a panel `height` high: the larger of the floor and the smaller of the share and what leaves the transcript its strip. */
const ceiling = (height, header, { cards = true, todo = true, bar = false } = {}) => Math.min(height - header, Math.max(Math.min(height * 0.6, height - header - px('dock-tx-min')), px('dock-floor') + (cards ? px('crd-min-height') + px('crd-gap') : 0) + (bar && height > 330 ? px('crd-bar-height') + px('crd-gap') : 0) + (todo && height > 330 ? px('tx-todo-head') + 1 : 0)));

/** For card `n` (0 based): scrolled into view, its first choice lies inside the card list and takes the pointer. Returns the problem, or ''. */
const reachable = (page, n) => page.evaluate(`(() => {
  const list = document.getElementById('crd-list');
  const card = list.querySelectorAll('.crd-card')[${n}];
  card.scrollIntoView({ block: 'nearest' });
  const l = list.getBoundingClientRect();
  for (const choice of card.querySelectorAll('.crd-option')) {
    const c = choice.getBoundingClientRect();
    if (c.top < l.top - 0.5 || c.bottom > l.bottom + 0.5) return 'a choice of card ${n} is outside the card list: ' + JSON.stringify({ c: [c.top, c.bottom], l: [l.top, l.bottom] });
    const hit = document.elementFromPoint((c.left + c.right) / 2, (c.top + c.bottom) / 2);
    if (!hit || hit.closest('.crd-option') !== choice) return 'a choice of card ${n} does not take the pointer';
  }
  return '';
})()`);

async function shot(page, name) {
  const dir = process.env.FAMILIAR_SHOTS_DIR;
  if (!dir) return;
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(data, 'base64'));
}

for (const height of HEIGHTS) {
  for (const width of WIDTHS) {
    test(`${width} x ${height}: two pending cards, a task list, a waiting strip and a five-line box: the dock stays under its ceiling, every card's choices are reachable, the last line is above the dock`, { skip }, async () => {
      const page = await open(width, height);
      try {
        const m = await measure(page);
        const header = m.header.bottom;
        const max = ceiling(height, header, { bar: m.bar });
        assert.ok(m.dock.height <= max + 0.5, `the dock (${m.dock.height}) is within its ceiling ${max}`);
        assert.equal(m.dock.bottom, height, 'the dock sits on the bottom edge');
        assert.ok(Math.abs(m.padBottom - m.dock.height) <= 0.5, `the padding ${m.padBottom} equals the dock height ${m.dock.height}`);
        const strip = m.dock.top - header;
        const floor = px('dock-floor') + px('crd-min-height') + px('crd-gap') + (m.bar && height > 330 ? px('crd-bar-height') + px('crd-gap') : 0) + (height > 330 ? px('tx-todo-head') + 1 : 0);
        assert.ok(strip >= Math.min(px('dock-tx-min'), height - header - floor) - 0.5, `the transcript strip (${strip}) keeps its minimum, or what the floor leaves`);
        if (height >= 500) assert.ok(strip >= px('dock-tx-min') - 0.5, `the transcript strip (${strip}) keeps its 120 at 500 and 1000 high`);
        if (height === 1000) assert.ok(m.dock.height <= height * 0.6 + 0.5, `at most 60 % of the panel (${m.dock.height})`);
        assert.ok(m.last !== null && m.last <= m.dock.top + 0.5, `the last line (${m.last}) is above the dock (${m.dock.top})`);
        assert.ok(m.box.top >= m.dock.top - 0.5 && m.box.bottom <= m.dock.bottom + 0.5, `the box is inside the dock ${JSON.stringify([m.box, m.dock])}`);
        assert.ok(m.footer.bottom <= m.dock.bottom + 0.5 && m.footer.top >= m.text.bottom - 0.5, `the footer of the box is whole inside the panel ${JSON.stringify([m.footer, m.text])}`);
        assert.ok(m.text.clientHeight >= m.text.minHeight - 0.5, `the text area keeps at least its line (${m.text.clientHeight})`);
        assert.ok(m.text.height <= height * 0.4 + 0.5, `the text area keeps its cap of 40 % (${m.text.height})`);
        assert.equal(m.overflowX, 0, 'no horizontal overflow');
        assert.equal(await reachable(page, 0), '');
        assert.equal(await reachable(page, 1), '');
        await shot(page, `dockmax-${width}x${height}`);
      } finally {
        await page.close();
      }
    });
  }
}

test('a twelve-line box keeps its cap and scrolls inside itself; the last line of the text is in view at the caret', { skip }, async () => {
  for (const height of HEIGHTS) {
    const page = await open(600, height, { cards: 0, lines: 12 });
    try {
      const m = await measure(page);
      assert.ok(m.text.height <= height * 0.4 + 0.5, `${height}: the text area (${m.text.height}) is within 40 %`);
      assert.ok(m.dock.height <= ceiling(height, m.header.bottom, { cards: false }) + 0.5, `${height}: the dock (${m.dock.height}) is within its ceiling`);
      await page.evaluate('(() => { const t = document.getElementById("cmp-text"); t.focus(); t.setSelectionRange(t.value.length, t.value.length); t.scrollTop = t.scrollHeight; return true; })()');
      const end = await page.evaluate('(() => { const t = document.getElementById("cmp-text"); return t.scrollTop + t.clientHeight >= t.scrollHeight - 1; })()');
      assert.equal(end, true, `${height}: the end of the text can be shown`);
      assert.ok(m.last <= m.dock.top + 0.5, `${height}: the last transcript line is above the dock`);
    } finally {
      await page.close();
    }
  }
});

test('without cards the dock is the box alone, as before: no empty card region', { skip }, async () => {
  const page = await open(600, 500, { cards: 0, lines: 1 });
  try {
    const m = await page.evaluate(`(() => ({ crd: document.getElementById('crd').getBoundingClientRect().height, hidden: document.getElementById('crd').hidden }))()`);
    assert.ok(m.hidden || m.crd < px('crd-min-height'), `the card region takes no room without a card (${m.crd})`);
  } finally {
    await page.close();
  }
});

test('N-71: the card list draws no scroll thumb at rest (it would sit on a card edge); the stylesheet shows it while the pointer is over the list or focus is in it', { skip }, async () => {
  const page = await open(600, 500);
  try {
    assert.equal(await page.evaluate("document.getElementById('crd-list').scrollHeight > document.getElementById('crd-list').clientHeight"), true, 'the list scrolls');
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
    await page.frames();
    assert.equal(await page.evaluate("getComputedStyle(document.getElementById('crd-list'), '::-webkit-scrollbar-thumb').backgroundColor"), 'rgba(0, 0, 0, 0)', 'transparent at rest');
    // The reveal is a rule on the same thumb, so a pointer over the list or focus inside it draws it again (a scrollbar pseudo-element cannot be probed reliably while hovered, so the rule is read).
    const css = fs.readFileSync(path.join(browser.REPO, 'media', 'panel', 'cards.css'), 'utf8');
    assert.match(css, /\.crd-list:not\(:hover\):not\(:focus-within\)::-webkit-scrollbar-thumb\s*\{\s*background: transparent;/);
  } finally {
    await page.close();
  }
});
