'use strict';
// The panel's own chrome in a real browser, at the sizes and states where it broke (review before 2.4.0): the popovers over the composer in a short
// panel, the header and the footer on a narrow one, the box with many chips, the approval cards, the check controls, the message bubble in high contrast,
// the dialogs and the queued messages. Skipped, with the reason, when no Chrome or Chromium is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');
const { DARK } = require('./dark-theme');
const menu = require('../../src/core/composer-menu');
const caps = require('../../src/core/cli-capabilities');
const protocol = require('../../src/core/panel-protocol');
const { composerSession } = require('../support/composer-session');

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

const say = (page, type, body) => page.post(protocol.message(type, body));

/** A panel of `width` x `height` with the menus filled; `session` adds to the composer's session. */
async function open(width, height, { session = {}, theme = 'vscode-dark', vars = {} } = {}) {
  const page = await browser.openPage(chrome, server, { width, height, theme });
  page.onMessage = () => undefined;
  await browser.load(page);
  await page.evaluate(`Object.entries(${JSON.stringify({ ...DARK, ...vars })}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.post({ type: 'composer.session', ...composerSession({ effort: 'high', ...session }) });
  const { current, ...picker } = caps.pickerOf(undefined, null);
  void current;
  await page.post({ type: 'composer.capabilities', picker, toggles: caps.togglesOf(undefined, null) });
  await page.post({ type: 'composer.menu', sections: menu.build({ handled: new Set(), facts: { model: 'Opus', effort: 'high', live: true, switches: { workflows: false } } }), version: 'v2.1.353' });
  await page.frames();
  return page;
}

/** Runs `use(page)` and closes the page; no error may be left in it. */
async function withPage(args, use) {
  const page = await open(...args);
  try {
    await use(page);
    assert.deepEqual(await page.evaluate('window.__errors'), [], 'no error in the page');
  } finally {
    await page.close();
  }
}

const box = (page, selector) => page.evaluate(`(() => { const n = document.querySelector(${JSON.stringify(selector)}); if (!n || !n.getClientRects().length) return null; const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; })()`);
/** The layout at rest: every running entrance animation has ended. */
const settled = (page) => page.evaluate('Promise.all(document.getAnimations().filter((a) => a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))).then(() => true)');

async function mouseClick(page, x, y) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  await page.frames();
}

async function press(page, selector) {
  const at = await box(page, selector);
  assert.ok(at, `${selector} shows`);
  await mouseClick(page, at.left + at.width / 2, at.top + at.height / 2);
  await settled(page);
  return at;
}

// ---------- the popovers over the composer ----------

for (const height of [420, 260, 180]) {
  for (const button of ['#cmp-model', '#cmp-cmds', '#cmp-mode']) {
    test(`${height} px high: the popover of ${button} stays between the header and the bottom of the panel, and its list scrolls to the last row`, { skip }, () => withPage([600, height], async (page) => {
      await press(page, button);
      const header = await box(page, '#header');
      const pop = await box(page, '#cmp-pop');
      assert.ok(pop.top >= header.bottom - 0.5, `its top ${pop.top} is under the header ${header.bottom}`);
      assert.ok(pop.bottom <= height && pop.height >= 100, `it is ${pop.height} high and ends at ${pop.bottom}`);
      await page.evaluate("[...document.querySelectorAll('#cmp-pop [role=option]')].pop().scrollIntoView({ block: 'nearest' }), true");
      const last = await page.evaluate("(() => { const r = [...document.querySelectorAll('#cmp-pop [role=option]')].pop().getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; })()");
      assert.ok(last.top >= pop.top && last.bottom <= pop.bottom, `the last row (${last.top} to ${last.bottom}) can be reached`);
    }));
  }
}

test('a panel with room keeps the popover on top of the box at its own height', { skip }, () => withPage([600, 900], async (page) => {
  await press(page, '#cmp-cmds');
  const pop = await box(page, '#cmp-pop');
  assert.ok(Math.abs(pop.height - 447) <= 1, `the menu is ${pop.height} high`);
  assert.ok(pop.bottom <= (await box(page, '#cmp-box')).top, 'above the box');
}));

// ---------- the narrow header ----------

const DIR = { parent: '~/Developer/vibeskoding/', name: 'familiar-vscode', full: '/home/u/Developer/vibeskoding/familiar-vscode' };
const GIT = { branch: { name: 'feature/some-long-branch-name', detached: false }, tree: 'wt', pr: { number: 123, state: 'open' } };
const DIFF = { added: '+1.2k', removed: '−337', aria: 'a', tip: 't' };

/** The header with its folder, tags, figures and approvals button. */
async function fillHeader(page) {
  await page.post({ type: 'init', state: { title: 'A title' }, diff: DIFF, controls: { newChat: 'enabled' } });
  await say(page, 'header.dir', { dir: DIR });
  await say(page, 'header.git', GIT);
  await page.post({ type: 'card.approvals', state: 'watching', route: 'hook', keys: true });
  await page.frames();
}

/** The task list and Decisions buttons, which other scripts show when there is something to list. */
const showButtons = (page) => page.evaluate("(async () => { for (const id of ['todo', 'decisions']) { document.getElementById(id).hidden = false; await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); } return true; })()");

for (const width of [280, 320, 400]) {
  test(`${width} px: a button that appears in the header lays the row out again, with no size-observer loop`, { skip }, () => withPage([width, 500], async (page) => {
    await fillHeader(page);
    await showButtons(page);
    const row = await page.evaluate("({ last: document.getElementById('session-menu-button').getBoundingClientRect().right, width: innerWidth, noPr: document.getElementById('header').hasAttribute('data-nopr') })");
    assert.ok(row.last <= row.width, `every button is in the panel: ${JSON.stringify(row)}`);
    assert.equal(row.noPr, true, 'the pull request gave way');
  }));
}

for (const width of [220, 240, 260, 280, 300, 320]) {
  test(`${width} px: no two things of the full header lie over each other, every button is in the panel, and what goes goes in order`, { skip }, () => withPage([width, 500], async (page) => {
    await fillHeader(page);
    await showButtons(page);
    const row = await page.evaluate(`['dir', 'gt-wt', 'gt-branch', 'pill', 'gt-pr', 'todo', 'decisions', 'bookmark', 'history', 'approvals', 'new-chat', 'session-menu-button'].map((id) => document.getElementById(id)).filter((n) => n.getClientRects().length).map((n) => { const r = n.getBoundingClientRect(); const glyph = n.querySelector('svg'); const g = glyph && glyph.getClientRects().length ? glyph.getBoundingClientRect() : r; return { id: n.id, left: Math.min(r.left, g.left), right: Math.max(r.right, g.right) }; })`);
    const table = JSON.stringify(row);
    for (let i = 1; i < row.length; i += 1) assert.ok(row[i].left >= row[i - 1].right - 0.5, `${row[i - 1].id} and ${row[i].id}: ${table}`);
    assert.ok(row[0].left >= 0 && row.at(-1).right <= width + 0.5, table);
    const shown = new Set(row.map((r) => r.id));
    for (const id of ['todo', 'decisions', 'bookmark', 'history', 'approvals', 'new-chat', 'session-menu-button']) assert.ok(shown.has(id), `${id} stays: ${table}`);
    if (shown.has('gt-branch')) assert.ok(shown.has('dir'), `the branch goes before the folder: ${table}`);
    if (shown.has('dir')) assert.ok(shown.has('pill'), `the diff goes last: ${table}`);
  }));
}

for (const width of [240, 320, 600]) {
  test(`${width} px: the header stays in place under the Bookmarks pane, so a second click at the same point closes it`, { skip }, () => withPage([width, 500], async (page) => {
    await fillHeader(page);
    await showButtons(page);
    const at = await press(page, '#bookmark');
    assert.ok(await box(page, '#pane'), 'the pane opened');
    assert.ok(Math.abs((await box(page, '#bookmark')).left - at.left) <= 0.5, 'the button did not move');
    await mouseClick(page, at.left + at.width / 2, at.top + at.height / 2);
    assert.equal(await box(page, '#pane'), null, 'the pane closed');
    assert.equal(await box(page, '#history-pop'), null, 'and nothing else opened');
  }));
}

// ---------- the narrow footer ----------

const CROWDED = { working: true, agents: 12, tasks: 2, mode: 'acceptEdits', modes: ['default', 'acceptEdits'], modeNext: 'default', tokens: { used: 90000, limit: 100000 }, clock: { visible: true, state: 'warm', minutes: 42, ttl: '1h' } };
const typeText = (page, value) => page.evaluate(`(() => { const t = document.getElementById('cmp-text'); t.value = ${JSON.stringify(value)}; t.dispatchEvent(new Event('input', { bubbles: true })); })(), true`);

for (const width of [220, 240, 260, 280, 300]) {
  test(`${width} px: a crowded footer stays in its box; what has no room is in a More options menu that is in the box's width and cuts no label`, { skip }, () => withPage([width, 600, { session: CROWDED }], async (page) => {
    await typeText(page, 'hello');
    await page.frames();
    const edge = await box(page, '#cmp-box');
    const items = await page.evaluate("[...document.getElementById('cmp-footer').children].filter((c) => c.getClientRects().length && c.className !== 'cmp-spacer').map((c) => { const r = c.getBoundingClientRect(); return { id: c.id, left: r.left, right: r.right }; })");
    for (const item of items) assert.ok(item.left >= edge.left && item.right <= edge.right, `${item.id} is in the box: ${JSON.stringify({ edge, items })}`);
    const shown = items.map((i) => i.id);
    for (const id of ['cmp-add', 'cmp-more', 'cmp-queue', 'cmp-stop']) assert.ok(shown.includes(id), `${id} stays`);
    await press(page, '#cmp-more');
    const pop = await box(page, '#cmp-pop');
    assert.ok(pop.left >= edge.left - 0.5 && pop.right <= edge.right + 0.5, `the menu ${pop.left} to ${pop.right} is over the box ${edge.left} to ${edge.right}`);
    const rows = await page.evaluate("[...document.querySelectorAll('#cmp-pop .cmp-row')].map((r) => ({ id: r.id.slice('cmp-opt-more-'.length), cut: [...r.querySelectorAll('.cmp-row-label, .cmp-row-value')].some((n) => n.scrollWidth > n.clientWidth) }))");
    assert.deepEqual(rows.filter((r) => r.cut), [], 'no label or value is cut');
    const names = rows.map((r) => r.id);
    for (const [chip, row] of [['cmp-clock', 'clock'], ['cmp-agents', 'agents'], ['cmp-tasks', 'tasks'], ['cmp-mode', 'mode'], ['cmp-model', 'model'], ['cmp-ring', 'ring'], ['cmp-cmds', 'cmds']]) {
      assert.ok(shown.includes(chip) || names.includes(row), `${chip} shows or is in the menu: ${JSON.stringify({ shown, names })}`);
    }
  }));
}

test('220 px: Mode and the agents open from the More options menu, and the controls come back when the panel is wide again', { skip }, () => withPage([220, 600, { session: CROWDED }], async (page) => {
  const sent = [];
  page.onMessage = (m) => sent.push(m);
  await typeText(page, 'hello');
  await page.frames();
  await press(page, '#cmp-more');
  await page.evaluate("document.getElementById('cmp-opt-more-mode').click(), true");
  assert.equal(await page.evaluate("document.getElementById('cmp-pop').dataset.kind"), 'mode');
  await press(page, '#cmp-more');
  await page.evaluate("document.getElementById('cmp-opt-more-agents').click(), true");
  await page.frames();
  assert.deepEqual(sent.filter((m) => m.type === 'composer.command').map((m) => [m.id, m.text]), [['agents', undefined]]);
  await page.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 600, deviceScaleFactor: 1, mobile: false });
  await page.waitFor("document.getElementById('cmp-more').hidden", { what: 'the wide footer' });
  for (const id of ['#cmp-mode', '#cmp-agents', '#cmp-tasks', '#cmp-clock']) assert.ok(await box(page, id), `${id} is back`);
}));

for (const [tasks, words] of [[1, '1 background task running. Open the list'], [2, '2 background tasks running. Open the list']]) {
  test(`${tasks} running: the tasks chip and its row in the More options menu say "${words}"`, { skip }, () => withPage([240, 600, { session: { ...CROWDED, tasks, agents: tasks === 1 ? 1 : 12 } }], async (page) => {
    await typeText(page, 'hello');
    await page.frames();
    assert.equal(await page.evaluate("document.getElementById('cmp-tasks').getAttribute('aria-label')"), words);
    assert.equal(await page.evaluate("document.getElementById('cmp-agents').getAttribute('aria-label')"), tasks === 1 ? '1 agent running. Open the list' : '12 agents running. Open the list');
    await press(page, '#cmp-more');
    assert.equal(await page.evaluate("document.querySelector('#cmp-opt-more-tasks .cmp-row-label').textContent"), words);
  }));
}

// ---------- the box in a short panel ----------

const LINES = (n) => Array.from({ length: n }, (_, i) => `line ${i}`).join('\n');
const FILES = Array.from({ length: 6 }, (_, i) => ({ id: String(i), kind: 'file', name: `some-attached-file-number-${i}.js` }));

for (const height of [220, 250, 300, 350, 600]) {
  test(`${height} px high: with six files, a 16-line draft and a notice, the footer stays inside the box and a row of files and a line of text show`, { skip }, () => withPage([600, height], async (page) => {
    await typeText(page, LINES(16));
    await page.post({ type: 'composer.attachments', items: FILES });
    await page.post({ type: 'composer.notice', text: 'Waiting for the session to answer', tone: 'wait' });
    await page.frames();
    const [edge, footer, chips, words, header] = [await box(page, '#cmp-box'), await box(page, '#cmp-footer'), await box(page, '#cmp-chips'), await box(page, '#cmp-text'), await box(page, '#header')];
    assert.ok(footer.bottom <= edge.bottom, `the footer ends at ${footer.bottom}, the box at ${edge.bottom}`);
    assert.ok(edge.bottom <= height && edge.top >= header.bottom, 'the box is in the panel');
    assert.ok(chips.height >= 36 && chips.top >= edge.top, `a row of files shows (${chips.height})`);
    assert.ok(words.height >= 37 && words.top >= chips.bottom - 0.5 && words.bottom <= footer.top, `a line of text shows (${words.height}) between them`);
  }));
}

test('Report Issue lists an error the page threw, and not the notice of a size observer', { skip }, () => withPage([600, 500], async (page) => {
  const faults = [];
  page.onMessage = (m) => { if (m.type === 'report.fault') faults.push(m.kind); };
  await say(page, 'report.enabled', { on: true });
  const raise = (init) => page.evaluate(`window.dispatchEvent(new ErrorEvent('error', ${init})), window.__errors.splice(0), true`);
  await raise("{ message: 'ResizeObserver loop completed with undelivered notifications.' }");
  await page.frames();
  assert.deepEqual(faults, []);
  await raise("{ message: 'Uncaught Error: x', error: new Error('x') }");
  await page.frames();
  assert.deepEqual(faults, ['page.error']);
}));
