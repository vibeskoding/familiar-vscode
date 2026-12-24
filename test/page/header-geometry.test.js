'use strict';
// The header, the column and the waiting strip against the measured values (LC-241, LC-246, LC-274 to LC-277, LC-245, LC-150, Q-21) in a real browser at
// 320, 400, 600, 900 and 1190 px: the folder (14 px, name 600) on the column's left edge; one column of at most 720 shared by header, transcript and composer; header
// 35 high with the 1 px divider; the pill in the left group, 23 high, signs on both figures, added and edge colours; the pill first (it drops at 400 px and below), then the approvals
// button (pill right edge 18 to its glyph centre, then the 30 pitch), every vendor control on its place (bookmark, history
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
  test(`${width} px: the folder 14 / 600 on the column's left edge; the header, the composer and the cards share one column of at most 720; the header is 35 high`, { skip }, async () => {
    const page = await open(width);
    try {
      const title = await page.evaluate("(() => { const s = getComputedStyle(document.getElementById('dir')); const n = getComputedStyle(document.getElementById('dir-name')); return { size: s.fontSize, weight: n.fontWeight }; })()");
      assert.deepEqual(title, { size: '14px', weight: '600' });
      const expected = Math.min(720, width - 50);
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
      // The transcript scrolls in its own box and gives up that box's scrollbar gutters out of its margins, so its column is as wide as the others at every width.
      const tail = await page.evaluate("(() => { const n = document.querySelector('.tx-tail, .tx-spacer'); const s = document.getElementById('tx-scroller'); if (!n || !s) return null; const r = n.getBoundingClientRect(); return { left: r.left, width: r.width, bar: s.offsetWidth - s.clientWidth }; })()");
      if (tail && tail.width > 0) {
        near(tail.width, expected, 0.5, 'transcript column width');
        near(tail.left, header.left, 0.5, 'transcript and header left edges');
      }
      assert.deepEqual(await page.evaluate('window.__errors'), []);
    } finally {
      await page.close();
    }
  });

  test(`${width} px: the diff pill is in the left group (23 high, a sign on each figure); the right group keeps the 30 pitch (26 touching when every button must fit a phone-narrow panel), the last glyph centre inside the column`, { skip }, async () => {
    const page = await open(width);
    try {
      const pill = await rect(page, '#pill');
      const [bookmark, history, approvals, newChat, menu] = [await rect(page, '#bookmark'), await rect(page, '#history'), await rect(page, '#approvals'), await rect(page, '#new-chat'), await rect(page, '#session-menu-button')];
      const header = await rect(page, '.header-inner');
      const tight = await page.evaluate("document.getElementById('header').hasAttribute('data-tight')");
      if (width >= 400) assert.equal(tight, false, 'the narrow steps are not taken when the row fits');
      const pitch = tight ? 26 : 30;
      for (const [from, to, what] of [[bookmark, history, 'bookmark to history'], [history, approvals, 'history to approvals'], [approvals, newChat, 'approvals to new session'], [newChat, menu, 'new session to menu']]) near(to.cx - from.cx, pitch, 0.1, what);
      near(header.right - menu.cx, tight ? 5 : 6, 0.6, 'last glyph centre inside the column right edge');
      assert.equal(await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), true, 'the header does not overflow');
      near(pill.height, 23, 0.1, 'pill height');
      const dir = await rect(page, '#dir');
      assert.ok(dir.right <= pill.left + 0.5 && pill.right <= bookmark.left + 0.5, 'order: folder, pill, buttons');
      const figures = await page.evaluate("(() => { const a = document.getElementById('pill-added'); const r = document.getElementById('pill-removed'); const p = getComputedStyle(document.getElementById('pill')); return { added: a.textContent, removed: r.textContent, minus: r.textContent.codePointAt(0), addedColour: getComputedStyle(a).color, edge: p.borderTopColor, radius: p.borderTopLeftRadius }; })()");
      assert.equal(figures.added, '+589');
      assert.equal(figures.minus, 0x2212, 'a true minus, not a hyphen');
      assert.equal(figures.addedColour, 'rgb(134, 198, 157)');
      assert.equal(figures.edge, 'rgba(0, 0, 0, 0)', 'the figures have no box (UI overhaul)');
      assert.equal(figures.radius, '5px');
    } finally {
      await page.close();
    }
  });
}

for (const width of [400, 600, 900]) {
  test(`${width} px: while the approvals button is not shown it takes no room; shown, it sits after history and new session keeps its place`, { skip }, async () => {
    const page = await open(width, { approvals: null });
    try {
      assert.equal(await page.evaluate("getComputedStyle(document.getElementById('approvals')).display"), 'none');
      const [history, newChat, menu] = [await rect(page, '#history'), await rect(page, '#new-chat'), await rect(page, '#session-menu-button')];
      near(newChat.cx - history.cx, 30, 0.1, 'history to new session with no approvals button');
      await page.post(WATCHING);
      await page.frames();
      const after = { history: await rect(page, '#history'), approvals: await rect(page, '#approvals'), newChat: await rect(page, '#new-chat'), menu: await rect(page, '#session-menu-button') };
      near(after.approvals.cx - after.history.cx, 30, 0.1, 'history to approvals');
      near(after.newChat.cx - after.approvals.cx, 30, 0.1, 'approvals to new session');
      for (const [was, now] of [[newChat, after.newChat], [menu, after.menu]]) near(now.cx, was.cx, 0.1, 'the buttons to its right stay');
    } finally {
      await page.close();
    }
  });
}

test('the focus order is folder, diff pill, bookmark, history, approvals, new session, menu; the pill showing does not move the buttons', { skip }, async () => {
  const page = await open(600, { diff: null });
  try {
    const bookmark = await rect(page, '#bookmark');
    await page.post({ type: 'diff', diff: DIFF });
    await page.frames();
    near((await rect(page, '#bookmark')).cx, bookmark.cx, 0.1, 'the buttons do not move when the pill shows');
    const order = await page.evaluate("[...document.querySelectorAll('.header button')].filter((b) => !b.hidden && getComputedStyle(b).display !== 'none').map((b) => b.id)");
    assert.deepEqual(order.slice(0, 7), ['dir', 'pill', 'bookmark', 'history', 'approvals', 'new-chat', 'session-menu-button']);
    assert.equal(await page.evaluate("document.querySelectorAll('.header [tabindex]:not([tabindex=\"-1\"])').length"), 0, 'no positive tabindex reorders them');
  } finally {
    await page.close();
  }
});

for (const width of [320, 400, 600]) {
  test(`${width} px: the mode note takes no room above the composer; in the approvals popup it is 12 px text with a 12 glyph 6 before it, at the right of the title line (a warning a full line below), inside the panel`, { skip }, async () => {
    const page = await open(width, { notice: 'bypass' });
    try {
      assert.equal(await page.evaluate("document.getElementById('crd').hidden"), true, 'no card region while there is nothing to answer');
      await page.evaluate("document.getElementById('cmp-log').click(), true");
      await page.frames();
      const m = await page.evaluate(`(() => {
        const n = document.getElementById('crd-notice'); const g = n.querySelector('.crd-notice-glyph'); const t = n.querySelector('.crd-notice-text'); const pop = document.getElementById('crd-log').getBoundingClientRect();
        const gr = g.getBoundingClientRect(); const tr = t.getBoundingClientRect();
        return { hidden: n.hidden, size: getComputedStyle(t).fontSize, glyphW: gr.width, glyphH: gr.height, gap: tr.left - gr.right, left: pop.left, right: pop.right, viewport: window.innerWidth, text: t.textContent.length > 0, aria: g.getAttribute('aria-hidden') };
      })()`);
      assert.equal(m.hidden, false);
      assert.equal(m.size, '12px');
      near(m.glyphW, 12, 0.1, 'glyph width');
      near(m.glyphH, 12, 0.1, 'glyph height');
      near(m.gap, 6, 0.5, 'glyph to text');
      assert.ok(m.left >= 0 && m.right <= m.viewport, `the popup is inside the panel: ${m.left} to ${m.right} of ${m.viewport}`);
      assert.equal(m.aria, 'true');
      assert.equal(m.text, true);
      // Owner 2026-12-24: the short note sits on the title line at the right; on a panel too narrow for both it wraps below, never cut.
      const line = await page.evaluate(`(() => {
        const pop = document.getElementById('crd-log'); const inner = pop.getBoundingClientRect().right - parseFloat(getComputedStyle(pop).paddingRight) - parseFloat(getComputedStyle(pop).borderRightWidth);
        const title = document.querySelector('.crd-log-title').getBoundingClientRect(); const n = document.getElementById('crd-notice'); const r = n.getBoundingClientRect(); const t = n.querySelector('.crd-notice-text');
        return { mid: (r.top + r.bottom) / 2 - (title.top + title.bottom) / 2, below: r.top - title.bottom, right: inner - r.right, cut: t.scrollWidth - t.clientWidth, over: pop.scrollWidth - pop.clientWidth, title: n.title };
      })()`);
      assert.ok(Math.abs(line.mid) <= 1 || line.below >= 0, `${width}: on the title line or wrapped below it (${line.mid}, ${line.below})`);
      if (width >= 400) near(line.mid, 0, 1, 'on the title line');
      near(line.right, 0, 0.5, 'right-aligned with the popup content');
      assert.equal(line.cut, 0, 'the short words are whole');
      assert.equal(line.over, 0, 'nothing scrolls sideways');
      assert.match(line.title, /^Bypass mode: Claude Code rarely asks, but a request can still appear here$/);
      await page.post({ type: 'card.notice', notice: 'nokey' });
      await page.frames();
      const warn = await page.evaluate(`(() => {
        const title = document.querySelector('.crd-log-title').getBoundingClientRect(); const n = document.getElementById('crd-notice'); const r = n.getBoundingClientRect(); const pop = document.getElementById('crd-log');
        return { below: r.top - title.bottom, text: n.textContent, over: pop.scrollWidth - pop.clientWidth, overflow: getComputedStyle(n.querySelector('.crd-notice-text')).textOverflow };
      })()`);
      assert.ok(warn.below >= 0, `${width}: the warning is a full line below the title (${warn.below})`);
      assert.deepEqual([warn.text, warn.over, warn.overflow], ['Approvals are unavailable on this machine: the system key storage did not answer', 0, 'clip'], 'the warning reads in full');
      await page.post({ type: 'card.notice', notice: 'none' });
      await page.frames();
      assert.equal(await page.evaluate("document.querySelectorAll('#crd-notice *').length"), 0, 'nothing of the note stays in the page when it is gone');
    } finally {
      await page.close();
    }
  });
}
