'use strict';
// The context window as text in the header, before the pill, and the background-tasks chip before the agents chip in the footer (owner,
// 2026-12-22), in a real browser at 320, 360, 400 and 600 px. The header text: figures and tones, accessible name in words, hidden when unknown, dropped
// below 480 px with nothing overflowing and the buttons on their places. The tasks chip: hidden at zero, singular and plural, before the agents chip,
// clickable with the word `tasks`, counts only and then the menu when the footer is narrow. Skipped, with the reason, when no Chrome or Chromium is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');
const { DARK } = require('./dark-theme');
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

const USAGE = { tokens: { used: 861000, limit: 1000000 }, ctx: '861k/1M 86%', ctxWords: 'Context: 861 thousand of 1 million tokens used, 86 percent' };
const DIFF = { added: '+589', removed: '−77', aria: 'a', tip: 't' };

async function open(width, session = {}, { diff = DIFF, title = 'Fix parser crash', dir = { parent: '~/Developer/vibeskoding/', name: 'familiar-vscode', full: '/home/u/Developer/vibeskoding/familiar-vscode' } } = {}) {
  const sent = [];
  const page = await browser.openPage(chrome, server, { width, height: 700, theme: 'vscode-dark' });
  page.onMessage = (m) => sent.push(m);
  await page.send('Page.navigate', { url: `${server.origin}/` });
  await page.waitFor('window.familiarPanel && window.familiarComposer && document.getElementById("cmp-footer")', { what: 'the composer' });
  await page.evaluate(`Object.entries(${JSON.stringify(DARK)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.post({ type: 'init', state: { title }, diff, controls: { addDir: 'enabled', newChat: 'enabled' } });
  await page.post({ type: 'header.dir', dir });
  await page.post({ type: 'composer.session', ...composerSession({ effort: 'high', ...session }) });
  await page.frames();
  return { page, sent };
}

const rect = (page, selector) => page.evaluate(`(() => { const n = document.querySelector(${JSON.stringify(selector)}); if (!n) return null; const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, cx: r.left + r.width / 2, hidden: n.hidden || getComputedStyle(n).display === 'none' }; })()`);
const near = (actual, expected, tolerance, what) => assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual} is not within ${tolerance} of ${expected}`);

test('header context at 600 px: the text, 12 px with tabular figures and the warning tone at 86 %, after the folder, before the pill, named in words', { skip }, async () => {
  const { page } = await open(600, USAGE);
  try {
    const ctx = await rect(page, '#hdr-ctx');
    const title = await rect(page, '#dir');
    const pill = await rect(page, '#pill');
    assert.equal(ctx.hidden, false);
    assert.ok(title.right <= ctx.left + 0.5 && ctx.right <= pill.left + 0.5, 'order: folder, context, pill');
    near(pill.left - ctx.right, 8, 0.6, 'context to the pill (its 6 and the pill\'s 2)');
    const s = await page.evaluate(`(() => { const n = document.getElementById('hdr-ctx'); const c = getComputedStyle(n); return { text: n.textContent, size: c.fontSize, colour: c.color, digits: c.fontVariantNumeric, tone: n.dataset.tone, label: n.getAttribute('aria-label'), tip: n.title, role: n.getAttribute('role') }; })()`);
    assert.deepEqual([s.text, s.size, s.digits, s.role, s.tone], ['861k/1M 86%', '12px', 'tabular-nums', null, 'warning']);
    assert.notEqual(s.colour, 'rgb(152, 152, 153)', '86 % is past 80: the warning tone');
    assert.equal(s.label, 'Context: 861 thousand of 1 million tokens used, 86 percent');
    assert.equal(s.tip, s.label);
    // A button: it opens the context popover (with Compact now) at any usage, below the ring's threshold too.
    assert.equal(await page.evaluate("document.getElementById('hdr-ctx').tagName"), 'BUTTON');
    await page.evaluate("document.getElementById('hdr-ctx').click(), true");
    await page.frames();
    assert.match(await page.evaluate("document.getElementById('cmp-pop').innerText"), /Compact now/);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});

test('header context: the warning tone from 80 %, the danger tone from 95 %, and 79 or 94 stay muted; unknown figures hide it', { skip }, async () => {
  const { page } = await open(600, USAGE);
  try {
    const colourAt = async (used) => {
      await page.post({ type: 'composer.session', ...composerSession({ tokens: { used, limit: 100 }, ctx: `${used}/100 ${used}%`, ctxWords: 'w' }) });
      await page.frames();
      return page.evaluate("(() => { const n = document.getElementById('hdr-ctx'); return [n.dataset.tone, getComputedStyle(n).color, n.hidden]; })()");
    };
    const muted = 'rgb(152, 152, 153)';
    const at40 = await colourAt(40);
    assert.deepEqual([at40[0], at40[1]], ['neutral', muted]);
    const at79 = await colourAt(79);
    assert.deepEqual([at79[0], at79[1]], ['neutral', muted]);
    const at80 = await colourAt(80);
    assert.equal(at80[0], 'warning');
    assert.notEqual(at80[1], muted);
    const at94 = await colourAt(94);
    assert.equal(at94[0], 'warning');
    const at95 = await colourAt(95);
    assert.equal(at95[0], 'danger');
    assert.notEqual(at95[1], at80[1]);
    await page.post({ type: 'composer.session', ...composerSession({ tokens: null, ctx: null, ctxWords: null }) });
    await page.frames();
    assert.equal((await rect(page, '#hdr-ctx')).hidden, true, 'unknown figures: nothing shown');
    await page.post({ type: 'composer.session', ...composerSession({ tokens: { used: 1200000, limit: 1000000 }, ctx: '1.2M/1M 100%', ctxWords: 'Context: 1.2 million of 1 million tokens used, 100 percent' }) });
    await page.frames();
    assert.equal(await page.evaluate("document.getElementById('hdr-ctx').textContent"), '1.2M/1M 100%', 'over the window shows the real figure');
    await page.post({ type: 'composer.session', ...composerSession({ tokens: { used: 500, limit: 200000 }, ctx: '500/200k 0%', ctxWords: 'Context: 500 of 200 thousand tokens used, 0 percent' }) });
    await page.frames();
    assert.equal(await page.evaluate("document.getElementById('hdr-ctx').textContent"), '500/200k 0%', 'under 1k');
  } finally {
    await page.close();
  }
});

for (const width of [320, 360, 400, 600]) {
  test(`header at ${width} px with the context text: nothing overflows, the folder is cut first, the buttons keep their places; below 481 the text drops`, { skip }, async () => {
    const { page } = await open(width, USAGE, { dir: { parent: '~/Developer/a-very-long-parent-folder-name/and-another-one/', name: 'a-very-long-folder-name-that-has-to-be-cut-with-an-ellipsis', full: '/x' } });
    try {
      const ctx = await rect(page, '#hdr-ctx');
      assert.equal(ctx.hidden, width <= 480, 'the text drops at 480 px and below');
      const inner = await rect(page, '.header-inner');
      const [bookmark, history, newChat, menu, pill, title] = [await rect(page, '#bookmark'), await rect(page, '#history'), await rect(page, '#new-chat'), await rect(page, '#session-menu-button'), await rect(page, '#pill'), await rect(page, '#dir')];
      near(history.cx - bookmark.cx, 30, 0.1, 'bookmark to history');
      near(newChat.cx - history.cx, 30, 0.1, 'history to new session');
      near(menu.cx - newChat.cx, 30, 0.1, 'new session to session menu');
      near(inner.right - menu.cx, 6, 0.6, 'last glyph centre inside the column edge');
      // The pill is first of the buttons and drops at 400 px and below; then the approvals shield keeps the 30 pitch to the bookmark.
      const approvals = await rect(page, '#approvals');
      const shield = approvals && !approvals.hidden;
      if (shield) near(bookmark.cx - approvals.cx, 30, 0.1, 'approvals to bookmark');
      assert.equal(pill.hidden, width <= 400, 'the pill drops at 400 px and below');
      if (!pill.hidden) near((shield ? approvals : bookmark).cx - pill.right, 18, 0.6, 'pill to the next button');
      const next = ctx.hidden ? (pill.hidden ? (shield ? approvals : bookmark) : pill) : ctx;
      assert.ok(title.right <= next.left + 0.5, 'the folder and its tags end before what follows them');
      assert.ok(title.width > 0, 'the folder keeps some width');
      const overflow = await page.evaluate("(() => { const t = document.getElementById('dir-name'); const w = document.documentElement.clientWidth; return { cut: t.scrollWidth > t.clientWidth, page: document.documentElement.scrollWidth > w, inside: [...document.querySelectorAll('.header button, .header .ctx')].filter((n) => getComputedStyle(n).display !== 'none' && !n.hidden).every((n) => n.getBoundingClientRect().right <= w) }; })()");
      assert.deepEqual(overflow, { cut: true, page: false, inside: true });
    } finally {
      await page.close();
    }
  });
}

test('tasks chip: hidden at zero, "1 task" and "2 tasks", before the agents chip, and a click posts the agents command with the word tasks', { skip }, async () => {
  const { page, sent } = await open(600, { agents: 19, tasks: 0 });
  try {
    assert.equal((await rect(page, '#cmp-tasks')).hidden, true, 'hidden when zero');
    await page.post({ type: 'composer.session', ...composerSession({ agents: 19, tasks: 1 }) });
    await page.frames();
    assert.equal(await page.evaluate("document.getElementById('cmp-tasks-label').textContent"), '1 task');
    await page.post({ type: 'composer.session', ...composerSession({ agents: 19, tasks: 2 }) });
    await page.frames();
    const [tasks, agents] = [await rect(page, '#cmp-tasks'), await rect(page, '#cmp-agents')];
    assert.equal(await page.evaluate("document.getElementById('cmp-tasks-label').textContent"), '2 tasks');
    assert.equal(await page.evaluate("document.getElementById('cmp-agents-label').textContent"), '19 agents');
    assert.ok(tasks.right <= agents.left, 'tasks before agents');
    assert.equal(await page.evaluate("document.querySelectorAll('#cmp-tasks .cmp-dots i').length"), 3, 'the same activity mark as the agents chip');
    assert.equal(await page.evaluate("document.getElementById('cmp-tasks').getAttribute('aria-label')"), '2 background tasks running. Open the list');
    await page.evaluate("document.getElementById('cmp-tasks').click(), document.getElementById('cmp-agents').click(), true");
    await page.frames();
    assert.deepEqual(sent.filter((m) => m.type === 'composer.command').map((m) => [m.id, m.text]), [['agents', 'tasks'], ['agents', undefined]]);
    assert.equal(await page.evaluate("document.getElementById('cmp-tasks').tagName"), 'BUTTON');
  } finally {
    await page.close();
  }
});

test('tasks chip with no tasks leaves the agents chip where the reference has it (mark centre 75 from the box left)', { skip }, async () => {
  const { page } = await open(900, { agents: 3, tasks: 0 });
  try {
    const centre = await page.evaluate("(() => { const r = document.querySelector('#cmp-agents .cmp-dots').getBoundingClientRect(); return r.left + r.width / 2 - document.getElementById('cmp-box').getBoundingClientRect().left; })()");
    near(centre, 75, 1.5, 'agents mark centre');
  } finally {
    await page.close();
  }
});

test('tasks chip at 320 px, narrowest: counts only, then into the menu with a row that opens the tasks; the count is never lost', { skip }, async () => {
  const { page, sent } = await open(320, { working: true, mode: 'bypassPermissions', modes: ['default', 'bypassPermissions'], modeNext: 'default', agents: 999, tasks: 999, clock: { visible: true, state: 'warm', minutes: 60 } });
  try {
    await page.evaluate("(() => { const t = document.getElementById('cmp-text'); t.value = 'hello'; t.dispatchEvent(new Event('input', { bubbles: true })); })(), true");
    await page.frames();
    const m = await page.evaluate("({ label: document.getElementById('cmp-tasks-label').textContent, shown: getComputedStyle(document.getElementById('cmp-tasks')).display !== 'none', moved: document.getElementById('cmp-more').dataset.moved, scroll: document.getElementById('cmp-footer').scrollWidth <= document.getElementById('cmp-footer').clientWidth })");
    assert.equal(m.scroll, true);
    assert.ok(m.shown ? /^\d+$/.test(m.label) : m.moved.split(' ').includes('tasks'), `count only, or in the menu: ${JSON.stringify(m)}`);
    if (!m.shown) {
      await page.evaluate("document.getElementById('cmp-more').click(), true");
      await page.frames();
      assert.equal(await page.evaluate("document.querySelectorAll('#cmp-opt-more-tasks').length"), 1);
      await page.evaluate("document.getElementById('cmp-opt-more-tasks').click(), true");
      await page.frames();
      assert.deepEqual(sent.filter((x) => x.type === 'composer.command').map((x) => [x.id, x.text]), [['agents', 'tasks']]);
    }
  } finally {
    await page.close();
  }
});
