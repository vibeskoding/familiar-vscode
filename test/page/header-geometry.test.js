'use strict';
// The header, the column and the waiting strip against the measured values (LC-241, LC-246, LC-274 to LC-277, LC-245, LC-150, Q-21) in a real browser at
// 320, 400, 600, 900 and 1190 px: the folder (14 px, name 600) on the column's left edge; one column of at most 767 shared by header, transcript and composer; header
// 35 high with the 1 px divider; pill 23 high, signs on both figures, added and edge colours; the pill first (it drops at 400 px and below), then the add-folder
// button and the approvals button (pill right edge 18 to the add-folder glyph centre, then the 30 pitch), every vendor control on its place (bookmark, history
// and new session on the 30 pitch, last glyph centre 6 inside); the waiting strip's glyph and spacing (now only the bypass words).
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');
const { DARK } = require('./dark-theme');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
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
});

const DIFF = { added: '+589', removed: '−77', aria: 'a', tip: 't' };

const WATCHING = { type: 'card.approvals', state: 'watching', route: 'hook', keys: true };

async function open(width, { diff = DIFF, notice = 'none', approvals = WATCHING } = {}) {
  const page = await browser.openPage(chrome, server, { width, height: 700, theme: 'vscode-dark' });
  page.onMessage = () => undefined;
  await browser.load(page);
  await page.evaluate(`Object.entries(${JSON.stringify(DARK)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.post({ type: 'init', state: { title: 'Fix parser crash' }, diff, controls: { addDir: 'enabled', newChat: 'enabled' } });
  await page.post({ type: 'header.dir', dir: { parent: '~/Developer/vibeskoding/', name: 'familiar-vscode', full: '/home/u/Developer/vibeskoding/familiar-vscode' } });
  await page.post({ type: 'card.init', notice });
  if (approvals) await page.post(approvals);
  await page.frames();
  return page;
}

const rect = (page, selector) => page.evaluate(`(() => { const n = document.querySelector(${JSON.stringify(selector)}); if (!n) return null; const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, cx: r.left + r.width / 2 }; })()`);
const near = (actual, expected, tolerance, what) => assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual} is not within ${tolerance} of ${expected}`);

for (const width of [320, 400, 600, 900, 1190]) {
  test(`${width} px: the folder 14 / 600 on the column's left edge; the header, the composer and the cards share one column of at most 767; the header is 35 high`, { skip }, async () => {
    const page = await open(width);
    try {
      const title = await page.evaluate("(() => { const s = getComputedStyle(document.getElementById('dir')); const n = getComputedStyle(document.getElementById('dir-name')); return { size: s.fontSize, weight: n.fontWeight }; })()");
      assert.deepEqual(title, { size: '14px', weight: '600' });
      const expected = Math.min(767, width - 50);
      const header = await rect(page, '.header-inner');
      const composer = await rect(page, '#composer-region');
      const titleBox = await rect(page, '#dir');
      near(header.width, expected, 0.5, 'header column width');
      near(composer.width, expected, 0.5, 'composer column width');
      near(composer.left, header.left, 0.5, 'composer and header left edges');
      near(titleBox.left, header.left, 0.5, 'the folder on the column left edge');
      near(header.left + header.width / 2, width / 2, 3, 'column centred (LC-241)');
      const block = await rect(page, '.header');
      near(block.height, 35, 0.1, 'header block height (divider included)');
      const divider = await page.evaluate("(() => { const s = getComputedStyle(document.querySelector('.header')); return { width: s.borderBottomWidth, colour: s.borderBottomColor }; })()");
      assert.deepEqual(divider, { width: '1px', colour: 'rgb(37, 37, 38)' });
      // The transcript scrolls in its own box, so below the cap its column is narrower by that box's scrollbar; at the cap the columns are the same width.
      const tail = await page.evaluate("(() => { const n = document.querySelector('.tx-tail, .tx-spacer'); const s = document.getElementById('tx-scroller'); if (!n || !s) return null; const r = n.getBoundingClientRect(); return { left: r.left, width: r.width, bar: s.offsetWidth - s.clientWidth }; })()");
      if (tail && tail.width > 0) {
        near(tail.width, Math.min(767, width - tail.bar - 50), 0.5, 'transcript column width (its scrollbar is outside the column)');
        near(tail.left, header.left, tail.bar / 2 + 0.5, 'transcript and header left edges');
      }
      assert.deepEqual(await page.evaluate('window.__errors'), []);
    } finally {
      await page.close();
    }
  });

  test(`${width} px: the pill is before the add-folder button (23 high, a sign on each figure, 18 to the add-folder centre) and drops at 400 px and below; the buttons after it are on the 30 pitch, the last glyph centre 6 inside the column`, { skip }, async () => {
    const page = await open(width);
    try {
      const pill = await rect(page, '#pill');
      const add = await rect(page, '#add-dir');
      const approvals = await rect(page, '#approvals');
      const [bookmark, history, newChat] = [await rect(page, '#bookmark'), await rect(page, '#history'), await rect(page, '#new-chat')];
      const header = await rect(page, '.header-inner');
      near(approvals.width, 28, 0.1, 'the approvals button has the box of the other header buttons');
      near(approvals.cx - add.cx, 30, 0.1, 'add-folder to approvals pitch');
      near(bookmark.cx - approvals.cx, 30, 0.1, 'approvals to bookmark pitch');
      near(history.cx - bookmark.cx, 30, 0.1, 'bookmark to history pitch');
      near(newChat.cx - history.cx, 30, 0.1, 'history to new session pitch');
      near(header.right - newChat.cx, 6, 0.6, 'last glyph centre inside the column right edge');
      assert.equal(await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth && document.getElementById('header').scrollWidth <= window.innerWidth"), true, 'the header does not overflow');
      const title = await rect(page, '#dir');
      if (width <= 400) {
        assert.equal(pill.width, 0, 'the diff pill drops at 400 px and below (display none)');
        assert.ok(title.right <= add.left + 0.5 && title.width >= 0, 'the title gives way (it truncates) before any button does');
        return;
      }
      near(pill.height, 23, 0.1, 'pill height');
      near(add.cx - pill.right, 18, 0.6, 'pill right edge to the add-folder centre');
      assert.ok(title.right <= pill.left + 0.5 && pill.right <= add.left, 'order: folder, pill, add-folder');
      const figures = await page.evaluate("(() => { const a = document.getElementById('pill-added'); const r = document.getElementById('pill-removed'); const p = getComputedStyle(document.getElementById('pill')); return { added: a.textContent, removed: r.textContent, minus: r.textContent.codePointAt(0), addedColour: getComputedStyle(a).color, edge: p.borderTopColor, radius: p.borderTopLeftRadius }; })()");
      assert.equal(figures.added, '+589');
      assert.equal(figures.minus, 0x2212, 'a true minus, not a hyphen');
      assert.equal(figures.addedColour, 'rgb(134, 198, 157)');
      assert.equal(figures.edge, 'rgb(37, 37, 38)');
      assert.equal(figures.radius, '4px');
    } finally {
      await page.close();
    }
  });
}

for (const width of [320, 400, 600, 900]) {
  test(`${width} px: while the approvals button is not shown it takes no room (add-folder to bookmark 30); shown, it sits between them and the vendor buttons do not move`, { skip }, async () => {
    const page = await open(width, { approvals: null });
    try {
      assert.equal(await page.evaluate("getComputedStyle(document.getElementById('approvals')).display"), 'none');
      const add = await rect(page, '#add-dir');
      const bookmark = await rect(page, '#bookmark');
      const history = await rect(page, '#history');
      const newChat = await rect(page, '#new-chat');
      near(bookmark.cx - add.cx, 30, 0.1, 'add-folder to bookmark pitch with no approvals button');
      await page.post(WATCHING);
      await page.frames();
      const after = { add: await rect(page, '#add-dir'), approvals: await rect(page, '#approvals'), bookmark: await rect(page, '#bookmark'), history: await rect(page, '#history'), newChat: await rect(page, '#new-chat') };
      near(after.approvals.cx - after.add.cx, 30, 0.1, 'add-folder to approvals');
      near(after.bookmark.cx - after.approvals.cx, 30, 0.1, 'approvals to bookmark');
      for (const [was, now] of [[bookmark, after.bookmark], [history, after.history], [newChat, after.newChat]]) near(now.cx, was.cx, 0.1, 'a vendor button stays anchored to the right edge');
    } finally {
      await page.close();
    }
  });
}

test('the add-folder button keeps the 30 pitch to the approvals button when the pill is hidden; the focus order is folder, pill, add folder, approvals, decisions, bookmark, history, new session', { skip }, async () => {
  const page = await open(600, { diff: null });
  try {
    const add = await rect(page, '#add-dir');
    const approvals = await rect(page, '#approvals');
    near(approvals.cx - add.cx, 30, 0.1, 'add-folder to approvals pitch without the pill');
    await page.post({ type: 'diff', diff: DIFF });
    await page.frames();
    const shown = await rect(page, '#add-dir');
    near(shown.cx, add.cx, 0.1, 'the buttons do not move when the pill shows (it takes the title\'s room)');
    await page.post({ type: 'digest.counts', v: 1, waiting: 2, decided: 5, scanning: false, enabled: true });
    await page.frames();
    const order = await page.evaluate("[...document.querySelectorAll('.header button')].filter((b) => !b.hidden && getComputedStyle(b).display !== 'none').map((b) => b.id)");
    assert.deepEqual(order.slice(0, 8), ['dir', 'pill', 'add-dir', 'approvals', 'decisions', 'bookmark', 'history', 'new-chat'], 'the folder first (its tags are buttons too when a repository is shown)');
    assert.equal(await page.evaluate("document.querySelectorAll('.header [tabindex]').length"), 0, 'no positive tabindex reorders them');
  } finally {
    await page.close();
  }
});

for (const width of [320, 400, 600]) {
  test(`${width} px: the waiting strip is 12 px text with a 12 glyph 6 before it, the glyph 12 inside the box's left edge, its bottom edge 6 above the composer box`, { skip }, async () => {
    const page = await open(width, { notice: 'bypass' });
    try {
      const m = await page.evaluate(`(() => {
        const n = document.getElementById('crd-notice'); const g = n.querySelector('.crd-notice-glyph'); const t = n.querySelector('.crd-notice-text'); const box = document.getElementById('cmp-box').getBoundingClientRect();
        const gr = g.getBoundingClientRect(); const tr = t.getBoundingClientRect(); const nr = n.getBoundingClientRect();
        return { hidden: n.hidden, size: getComputedStyle(t).fontSize, glyphW: gr.width, glyphH: gr.height, gap: tr.left - gr.right, glyphLeft: gr.left - box.left, bottom: box.top - nr.bottom, height: nr.height, colour: getComputedStyle(n).color, text: t.textContent.length > 0, aria: g.getAttribute('aria-hidden') };
      })()`);
      assert.equal(m.hidden, false);
      assert.equal(m.size, '12px');
      near(m.glyphW, 12, 0.1, 'glyph width');
      near(m.glyphH, 12, 0.1, 'glyph height');
      near(m.gap, 6, 0.5, 'glyph to text');
      near(m.glyphLeft, 12, 0.5, 'glyph left edge inside the box left edge');
      near(m.bottom, 6, 0.5, 'strip bottom edge above the composer box');
      assert.ok(m.height >= 16 && m.height <= 18 || m.height >= 32, `one line is 16 to 18 high (two lines at 320 px are 32): ${m.height}`);
      assert.equal(m.aria, 'true');
      assert.equal(m.text, true);
      await page.post({ type: 'card.notice', notice: 'none' });
      await page.frames();
      assert.equal(await page.evaluate("document.querySelectorAll('#crd-notice *').length"), 0, 'nothing of the strip stays in the page when it is gone');
    } finally {
      await page.close();
    }
  });
}
