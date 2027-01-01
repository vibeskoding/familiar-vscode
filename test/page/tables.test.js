'use strict';
// Tables in the real page (owner, 2026-12-23): long text wraps before the box scrolls sideways, a short value stays on one line and a table that
// does not fit shows which side has more and takes the keyboard (owner, 2027-01-02), chips and paths wrap inside their rows,
// the table starts at the left with the text, columns are aligned by their content, and the copy button covers nothing. Skipped, with the reason, when no
// browser is found. FAMILIAR_SHOTS_DIR=<folder> also writes a screenshot per width.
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

const row = (...cells) => `| ${cells.join(' | ')} |`;
const SESSIONS = [
  ['c6e0b4f4', 'acme/ap', 'acme/prompting/ops_region', 'bg', 'idle / **blocked**'],
  ['fb4c5565', 'acme/planning: core pillar', 'acme/prompting/ops_region', 'bg', 'idle / **blocked**'],
  ['67575186', 'dev/acme/dokumentasi: 2', 'acme/shared/dokumentasi', 'bg', 'idle / done'],
  ['b7ef3e4c', 'sec/acme/watchtower', 'acme-new/acme-security/ai-watchtower', 'bg', 'idle / **blocked**'],
  ['2c15d282', 'dev/vk/familiar-vscode', 'vibeskoding', 'bg', 'busy / working'],
  ['— (pid 3427493)', 'dev/vk/familiar-mobile-happy-kettle', 'vibeskoding/familiar-mobile/.cache/20261221_spikes/projects/s4x-fork', 'interactive', 'busy'],
  ['e9f6747c', 'spk12-bash', 'vibeskoding/familiar-mobile/.cache/20261221_spikes/projects/spk12', 'bg', 'idle / done'],
];
const OWNER = [row('#', 'id', 'name', 'cwd (relatif `~/Developer/`)', 'kind', 'state'), row('---', '---', '---', '---', '---', '---'),
  ...SESSIONS.map(([id, name, cwd, kind, state], i) => row(i + 1, id, name, `\`${cwd}\``, kind, state))].join('\n');
const MANY = 14;
const columns = (make) => row(...Array.from({ length: MANY }, (_, i) => make(i)));
const WIDE = [columns((i) => `column${i}`), columns(() => '---'), columns((i) => `value-${i}-abcdefgh`)].join('\n');
const SMALL = [row('item', 'cost'), row('---', '---'), row('disk', '12,345.67 USD'), row('cpu', '(3.00) USD')].join('\n');

const VARS = { '--vscode-foreground': '#cccccc', '--vscode-editor-background': '#1f1f1f', '--vscode-sideBar-background': '#181818', '--vscode-widget-border': '#454545', '--vscode-textPreformat-background': '#3c3c3c', '--vscode-textPreformat-foreground': '#f2f2f2' };

async function open(width, markdown) {
  const t = new Transcript();
  t.user('list');
  t.text(`Sessions:\n\n${markdown}\n\nText after the table.`);
  t.user('y');
  const file = path.join(tempDir('test-tables-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file, scroll: null, working: null, bookmarks: [] });
  const page = await browser.openPage(chrome, server, { width, height: 1600 });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.evaluate(`document.body.className = 'vscode-dark'; for (const [k, v] of Object.entries(${JSON.stringify(VARS)})) document.documentElement.style.setProperty(k, v); true`);
  await page.waitFor("document.querySelector('.md .table table')", { what: 'the table' });
  await page.evaluate('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))))');
  return page;
}

const MEASURE = `(() => {
  const wrapper = document.querySelector('.md .table');
  const box = wrapper.querySelector('.table-scroll');
  const table = box.querySelector('table');
  const md = wrapper.closest('.md').getBoundingClientRect();
  const t = table.getBoundingClientRect();
  const scroller = document.querySelector('.tx-scroller');
  const escaped = [];
  for (const cell of table.querySelectorAll('th, td')) {
    const c = cell.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(cell);
    // Text and chip fills alike stay inside their own cell: nothing crosses a row or column border.
    const drawn = [...range.getClientRects(), ...[...cell.querySelectorAll('code')].flatMap((e) => [...e.getClientRects()])];
    if (drawn.some((r) => r.top < c.top - 0.5 || r.bottom > c.bottom + 0.5 || r.left < c.left - 0.5 || r.right > c.right + 0.5)) escaped.push(cell.textContent.slice(0, 30));
  }
  const copy = wrapper.querySelector('.table-copy').getBoundingClientRect();
  return { scrollBy: box.scrollWidth - box.clientWidth, pageScrollBy: scroller.scrollWidth - scroller.clientWidth, narrowed: wrapper.classList.contains('narrow'), split: (() => { const out = []; const walk = document.createTreeWalker(table, NodeFilter.SHOW_TEXT); while (walk.nextNode()) for (const w of walk.currentNode.data.matchAll(/[\\p{L}\\p{N}.,]+/gu)) { if (w[0].length > 12) continue; const r = document.createRange(); r.setStart(walk.currentNode, w.index); r.setEnd(walk.currentNode, w.index + w[0].length); if (new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size > 1) out.push(w[0]); } return out; })(),
    left: t.left - md.left, right: md.right - t.right, escaped, copyBeside: copy.left - Math.min(t.right, box.getBoundingClientRect().right), moreRight: wrapper.querySelector('.copy-more').getBoundingClientRect().right - t.right, copyTop: copy.top - t.top, above: t.top - wrapper.getBoundingClientRect().top,
    heads: [...table.tHead.rows[0].cells].map((c) => getComputedStyle(c).textAlign), aligns: [...table.tBodies[0].rows[0].cells].map((c) => getComputedStyle(c).textAlign),
    narrowest: Math.min(...[...table.rows[0].cells].map((c) => c.getBoundingClientRect().width)), numeric: getComputedStyle(table).fontVariantNumeric,
    idLines: (() => { const r = document.createRange(); r.selectNodeContents(table.tBodies[0].rows[0].cells[1]); return r.getClientRects().length; })() };
})()`;

async function shot(page, name) {
  const dir = process.env.FAMILIAR_SHOTS_DIR;
  if (!dir) return;
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(data, 'base64'));
}

for (const width of [320, 600, 900]) {
  test(`the owner's session table ${width < 900 ? 'scrolls in its box' : 'fits the message'} at ${width} px, at the left, with its columns aligned and the copy button off the cells`, { skip }, async () => {
    const page = await open(width, OWNER);
    try {
      const m = await page.evaluate(MEASURE);
      await shot(page, `owner-${width}`);
      // Its short values stay on one line, so at 600 px the rest does not fit any more and the box scrolls.
      assert.equal(m.scrollBy > 0, width < 900, `sideways scroll in the table box (${m.scrollBy})`);
      assert.deepEqual(m.split, [], 'no word is broken in the middle');
      assert.ok(m.pageScrollBy <= 0, 'no sideways scroll in the transcript');
      assert.deepEqual(m.escaped, [], 'text and chips stay inside their cells');
      assert.ok(Math.abs(m.left) <= 1, `at the left edge of the message (${m.left})`);
      if (width >= 900) assert.ok(m.right >= -0.5, 'and inside the message');
      // Where a narrow message has no room beside it, the copy buttons stand above the table's right end; else beside its top corner.
      if (width === 320) assert.ok(m.copyTop <= -24 && m.moreRight <= 1, `above the right end of the box (${m.copyTop}, ${m.moreRight})`);
      else {
        assert.ok(m.copyBeside >= -0.5, `the copy button is beside the table, off its cells (${m.copyBeside})`);
        assert.ok(Math.abs(m.copyTop) <= 1.5, `at its top corner (${m.copyTop})`);
        assert.ok(Math.abs(m.above) <= 0.5, `nothing above the table takes room (${m.above})`);
      }
      assert.deepEqual(m.heads, Array(6).fill('center'));
      assert.deepEqual(m.aligns, ['end', 'center', 'start', 'start', 'center', 'center']);
      assert.equal(m.numeric, 'tabular-nums');
      if (width >= 600) assert.equal(m.idLines, 1, 'a short id stays whole when there is room');
    } finally {
      await page.close();
    }
  });
}

for (const width of [320, 1190]) {
  test(`${MANY} columns at ${width} px scroll inside their box with every word whole`, { skip }, async () => {
    const page = await open(width, WIDE);
    try {
      const m = await page.evaluate(MEASURE);
      await shot(page, `wide-${width}`);
      assert.deepEqual(m.split, [], 'no word is broken in the middle');
      assert.ok(m.scrollBy > 0, `box scroll ${m.scrollBy}`);
      assert.ok(m.pageScrollBy <= 0, 'no sideways scroll in the transcript');
      assert.ok(m.narrowest >= 20, `narrowest column ${m.narrowest}`);
    } finally {
      await page.close();
    }
  });
}

test('a no-break word in a cell carries no spacing of its own (it once took the notebook preview\'s box)', { skip }, async () => {
  const page = await open(900, OWNER);
  try {
    const gaps = await page.evaluate("[...document.querySelectorAll('.md .table .nb')].map((e) => { const s = getComputedStyle(e); return parseFloat(s.paddingLeft) + parseFloat(s.paddingRight) + parseFloat(s.marginLeft) + parseFloat(s.marginRight); })");
    assert.ok(gaps.length > 0, 'the table has no-break words');
    assert.equal(Math.max(...gaps), 0);
  } finally {
    await page.close();
  }
});

test('a small table is as wide as its content, at the left with the button next to it, and amounts end aligned', { skip }, async () => {
  const page = await open(900, SMALL);
  try {
    const m = await page.evaluate(MEASURE);
    await shot(page, 'small-900');
    assert.equal(m.narrowed, false);
    assert.ok(Math.abs(m.left) <= 1 && m.right > 100, `at the left with room after it (${m.left}, ${m.right})`);
    assert.ok(m.copyBeside >= -0.5 && m.copyBeside <= 8, `the button is next to the table, not at the far edge (${m.copyBeside})`);
    assert.deepEqual(m.aligns, ['start', 'end']);
  } finally {
    await page.close();
  }
});

test('a narrowed table is measured again when the panel widens', { skip }, async () => {
  const page = await open(320, OWNER);
  try {
    assert.equal((await page.evaluate(MEASURE)).narrowed, true, 'six columns at 320 need the last step');
    await page.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 1600, deviceScaleFactor: 1, mobile: false });
    await page.waitFor("!document.querySelector('.md .table').classList.contains('narrow')", { what: 'the table to relax' });
  } finally {
    await page.close();
  }
});

const DATED_HEAD = ['Team', 'Owner', 'Started', 'Due date', 'Budget', 'Spent', 'Share', 'Latency', 'Build id', 'Region', 'Status', 'Last check'];
const DATED_ROW = ['Team A', 'Ana Dewi', '2027-01-08', '2027-02-28', '12,500 USD', '9,120 USD', '72.9%', '120 ms', 'ab12-cd34', 'North hub', 'On plan', '2027-01-08 17:08'];
const DATED = [row(...DATED_HEAD), row(...DATED_HEAD.map(() => '---')), row(...DATED_ROW), row(...DATED_ROW)].join('\n');
const PROSE = 'The weekly stock check compares what the shelves hold with what the orders ask for and notes every gap it finds.';
const LONG = [row('What happened', 'Why it happened', 'What changes'), row('---', '---', '---'), row(PROSE, PROSE, PROSE)].join('\n');

const EDGE = `(() => {
  const wrapper = document.querySelector('.md .table');
  const box = wrapper.querySelector('.table-scroll');
  const lines = (cell) => { const r = document.createRange(); r.selectNodeContents(cell); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size; };
  const drawn = (which) => getComputedStyle(wrapper, which).content !== 'none';
  return { scrollBy: box.scrollWidth - box.clientWidth, left: box.scrollLeft, start: drawn('::before'), end: drawn('::after'),
    tab: box.getAttribute('tabindex'), role: box.getAttribute('role'), name: box.getAttribute('aria-label'),
    lines: Math.max(...[...wrapper.querySelectorAll('th, td')].map(lines)), narrowest: Math.min(...[...wrapper.querySelectorAll('tbody tr:first-child td')].map((c) => c.getBoundingClientRect().width)),
    page: document.querySelector('.tx-scroller').scrollWidth - document.querySelector('.tx-scroller').clientWidth };
})()`;
const settle = (page) => page.evaluate('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))))');
const resize = async (page, width) => {
  await page.send('Emulation.setDeviceMetricsOverride', { width, height: 1600, deviceScaleFactor: 1, mobile: false });
  await settle(page);
  await settle(page);
};

test('dates, amounts, ids and two-word names stay on one line; the box scrolls, shows which side has more, and is reachable by keyboard', { skip }, async () => {
  const page = await open(600, DATED);
  try {
    let m = await page.evaluate(EDGE);
    await shot(page, 'dated-600');
    assert.equal(m.lines, 1, 'every value on one line, the headers too');
    assert.ok(m.scrollBy > 0 && m.page <= 0, `the box scrolls, not the transcript (${m.scrollBy}, ${m.page})`);
    assert.deepEqual([m.start, m.end, m.tab, m.role, m.name], [false, true, '0', 'region', 'Table, scrolls sideways']);
    // The fade ends where the scrollbar begins.
    assert.equal(await page.evaluate("(() => { const w = document.querySelector('.md .table'); const b = w.querySelector('.table-scroll'); return parseFloat(getComputedStyle(w, '::after').marginBottom) - (b.offsetHeight - b.clientHeight); })()"), 0);
    await page.evaluate("document.querySelector('.table-scroll').focus(), true");
    const arrow = { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 };
    await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...arrow });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...arrow });
    await page.waitFor("document.querySelector('.table-scroll').scrollLeft > 0", { what: 'the arrow key to scroll the box' });
    await settle(page);
    m = await page.evaluate(EDGE);
    assert.deepEqual([m.start, m.end], [true, true], 'more on both sides');
    await page.evaluate("document.querySelector('.table-scroll').scrollLeft = 1e6, true");
    await settle(page);
    m = await page.evaluate(EDGE);
    assert.deepEqual([m.start, m.end], [true, false], 'at the end');
    await resize(page, 1900);
    await page.evaluate("document.documentElement.dataset.width = 'full', true");
    await settle(page);
    await settle(page);
    m = await page.evaluate(EDGE);
    assert.ok(m.scrollBy <= 0, `everything in view (${m.scrollBy})`);
    assert.deepEqual([m.start, m.end, m.tab, m.role, m.name], [false, false, null, null, null], 'no shadow and no stop for the keyboard');
  } finally {
    await page.close();
  }
});

test('Shift and the wheel move the table sideways; the wheel alone scrolls the chat', { skip }, async () => {
  const page = await open(600, `${DATED}\n\n${Array(60).fill(PROSE).join('\n\n')}`);
  try {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 600, height: 500, deviceScaleFactor: 1, mobile: false });
    await settle(page);
    await page.evaluate("document.querySelector('.tx-scroller').scrollTop = 0, true");
    await settle(page);
    const at = await page.evaluate("(() => { const r = document.querySelector('.table-scroll').getBoundingClientRect(); return { x: r.x + 40, y: r.y + r.height / 2 }; })()");
    const wheel = (extra) => page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...at, deltaX: 0, deltaY: 0, ...extra });
    const where = "[document.querySelector('.tx-scroller').scrollTop, document.querySelector('.table-scroll').scrollLeft]";
    // The browser turns Shift and a wheel into a sideways delta before the page sees it.
    await wheel({ deltaX: 100, modifiers: 8 });
    await page.waitFor("document.querySelector('.table-scroll').scrollLeft > 0", { what: 'the box to scroll' });
    const [top, left] = await page.evaluate(where);
    await wheel({ deltaY: 120 });
    await page.waitFor(`document.querySelector('.tx-scroller').scrollTop > ${top}`, { what: 'the chat to scroll' });
    assert.equal(await page.evaluate("document.querySelector('.table-scroll').scrollLeft"), left);
  } finally {
    await page.close();
  }
});

test('three columns of long text still wrap at normal widths, none below about 16 characters, and scroll only when narrow', { skip }, async () => {
  const page = await open(900, LONG);
  try {
    let m = await page.evaluate(EDGE);
    await shot(page, 'long-900');
    assert.ok(m.scrollBy <= 0 && m.lines > 1, `wraps without scrolling (${m.scrollBy}, ${m.lines} lines)`);
    assert.deepEqual([m.start, m.end, m.tab], [false, false, null]);
    await resize(page, 320);
    m = await page.evaluate(EDGE);
    assert.ok(m.scrollBy > 0 && m.narrowest >= 100, `columns keep a readable width and the box scrolls (${m.scrollBy}, ${m.narrowest})`);
    assert.deepEqual([m.end, m.tab], [true, '0']);
  } finally {
    await page.close();
  }
});

test('the fade has a line in a high contrast theme', { skip }, async () => {
  const page = await open(600, DATED);
  try {
    const border = "(() => { const s = getComputedStyle(document.querySelector('.md .table'), '::after'); return [s.borderRightStyle, s.borderRightColor]; })()";
    assert.equal((await page.evaluate(border))[0], 'none');
    await page.evaluate("document.documentElement.style.setProperty('--vscode-contrastBorder', '#6fc3df'), true");
    assert.deepEqual(await page.evaluate(border), ['solid', 'rgb(111, 195, 223)']);
  } finally {
    await page.close();
  }
});
