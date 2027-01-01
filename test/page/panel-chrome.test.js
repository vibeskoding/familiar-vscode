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
const { transcriptCopy } = require('../../src/core/panel-copy');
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
const settled = (page) => page.settled();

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

// ---------- the approval cards ----------

const COMMAND = Array.from({ length: 40 }, (_, i) => `echo "step ${i}"`).join('\n');
const card = (n, extra) => ({ id: `17660000000000000${String(n).padStart(3, '0')}-${n}`, kind: 'permission', toolName: 'Bash', state: 'pending', t: 1766000000000, subject: 'echo', title: 'Run this command?', input: COMMAND, options: [{ key: 'once', label: 'Allow once' }, { key: 'no', label: 'Deny' }, { key: 'tell', label: 'Deny and say what to do instead…' }], risks: [], fields: [], ...extra });
const PLAN = { kind: 'plan', toolName: 'ExitPlanMode', title: 'Plan ready for review', input: '', options: [], plan: { text: Array.from({ length: 40 }, (_, i) => `${i}. a step`).join('\n'), rev: 'r1' } };
const scrollers = (page, root) => page.evaluate(`[...document.querySelectorAll('${root}, ${root} *')].filter((n) => n.getClientRects().length && /auto|scroll/.test(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight + 1).map((n) => n.id || n.className)`);

for (const [what, height, cards, draft] of [
  ['a command, 700 px high', 700, [card(1)], 1], ['a command, 380 px high', 380, [card(1)], 1], ['a command beside a 16-line draft', 700, [card(1)], 16],
  ['a plan, 700 px high', 700, [card(1, PLAN)], 1], ['two commands', 700, [card(1), card(2)], 1],
]) {
  test(`approval card, ${what}: one thing scrolls, and its last line can be read above the choices`, { skip }, () => withPage([600, height], async (page) => {
    await typeText(page, LINES(draft));
    await page.post({ type: 'card.init', notice: 'none' });
    for (const c of cards) await page.post({ type: 'card.upsert', card: c });
    await page.frames();
    assert.equal((await scrollers(page, '#crd-list')).length, 1, JSON.stringify(await scrollers(page, '#crd-list')));
    const end = await page.evaluate(`(() => {
      const node = document.querySelector('.crd-card'); const text = node.querySelector('.crd-input, .crd-preview, .crd-plan-doc'); const press = node.querySelector('.crd-options, .crd-actions');
      const inner = node.querySelector('.crd-scroll'); const list = document.getElementById('crd-list');
      for (const s of [inner, list]) s.scrollTop += text.getBoundingClientRect().bottom - press.getBoundingClientRect().top;
      const view = list.getBoundingClientRect(); const p = press.getBoundingClientRect();
      return { text: text.getBoundingClientRect().bottom, press: p.top, bottom: p.bottom, view: view.bottom };
    })()`);
    assert.ok(end.text <= end.press + 1, `the last line is above the choices: ${JSON.stringify(end)}`);
    assert.ok(end.bottom <= end.view + 1, `the choices are in view: ${JSON.stringify(end)}`);
  }));
}

/** Where the parts of the plan card are: apart from each other, none pinned, and the answers on screen as it opens. */
const PLAN_PARTS = `(() => {
  const list = document.getElementById('crd-list'); const parts = [...document.querySelectorAll('.crd-plan-doc, .crd-actions, .crd-change')];
  const boxes = parts.map((p) => p.getBoundingClientRect()); const view = list.getBoundingClientRect();
  const answers = [...document.querySelectorAll('.crd-approve button, .crd-change button, .crd-change textarea')];
  const shown = () => answers.map((b) => { const r = b.getBoundingClientRect(); return r.top >= view.top - 1 && r.bottom <= view.bottom + 1; });
  const atRest = shown().every(Boolean);
  const reach = answers.map((b) => { b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(); return r.top >= view.top - 1 && r.bottom <= view.bottom + 1; });
  return { apart: boxes.every((r, i) => !i || r.top >= boxes[i - 1].bottom - 0.5), pinned: parts.some((p) => getComputedStyle(p).position === 'sticky'), atRest, reach: reach.length === 4 && reach.every(Boolean) };
})()`;

for (const [width, height, atRest] of [[600, 800, true], [320, 568, true], [600, 420, true], [600, 280, false]]) {
  test(`plan card, ${width} x ${height}: nothing is pinned over the plan, and every answer is ${atRest ? 'on screen as it opens' : 'one scroll away'}`, { skip }, () => withPage([width, height], async (page) => {
    await page.post({ type: 'card.init', notice: 'none' });
    await page.post({ type: 'card.upsert', card: card(1, PLAN) });
    await page.frames();
    const m = await page.evaluate(PLAN_PARTS);
    assert.deepEqual(m, { apart: true, pinned: false, atRest, reach: true });
    assert.equal(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
  }));
}

test('approval card: a short request scrolls nothing, and a taller panel gives the card its own scroll back', { skip }, () => withPage([600, 380], async (page) => {
  await page.post({ type: 'card.init', notice: 'none' });
  await page.post({ type: 'card.upsert', card: card(1) });
  await page.frames();
  assert.deepEqual(await scrollers(page, '#crd-list'), ['crd-list']);
  await page.send('Emulation.setDeviceMetricsOverride', { width: 600, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.waitFor("!document.getElementById('crd-list').hasAttribute('data-flow')", { what: 'the room to be measured again' });
  assert.deepEqual(await scrollers(page, '#crd-list'), ['crd-scroll']);
  await page.post({ type: 'card.upsert', card: card(1, { input: 'ls' }) });
  await page.frames();
  assert.deepEqual(await scrollers(page, '#crd-list'), []);
}));

const LONG_RULE = { key: 'always', label: `Always allow in this project:\n${'Bash(echo a-rule-with-many-words:*)\n'.repeat(14)}` };
for (const height of [380, 700]) {
  test(`${height} px high: a 200-line command with a long "Always allow" rule keeps Allow in view and Deny one scroll away`, { skip }, () => withPage([600, height], async (page) => {
    await page.post({ type: 'card.init', notice: 'none' });
    await page.post({ type: 'card.upsert', card: card(1, { input: Array.from({ length: 200 }, (_, i) => `echo ${i}`).join('\n'), options: [{ key: 'once', label: 'Allow once' }, LONG_RULE, { key: 'no', label: 'Deny' }] }) });
    await page.frames();
    const m = await page.evaluate(`(() => {
      const list = document.getElementById('crd-list'); const view = list.getBoundingClientRect(); const at = (key) => document.querySelector('[data-key="' + key + '"]').getBoundingClientRect();
      const request = document.querySelector('.crd-scroll'); const once = at('once'); const rule = at('always');
      request.scrollTop = request.scrollHeight;
      const seen = document.querySelector('.crd-input').getBoundingClientRect().bottom <= request.getBoundingClientRect().bottom + 1;
      document.querySelector('[data-key="no"]').scrollIntoView({ block: 'nearest' });
      const no = at('no');
      return { long: document.querySelector('.crd-card').classList.contains('crd-long'), once: [once.top, once.bottom], view: [view.top, view.bottom], request: request.clientHeight, seen, no: no.top >= view.top && no.bottom <= view.bottom + 1, ruleHeight: rule.height };
    })()`);
    assert.equal(m.long, true);
    assert.ok(m.once[0] >= m.view[0] && m.once[1] <= m.view[1] + 1, `Allow once is in view when the card opens: ${JSON.stringify(m)}`);
    assert.ok(m.request >= 48 && m.request <= height * 0.45 / 2 + 1, `the request keeps its limit: ${m.request}`);
    assert.equal(m.seen, true, 'its last line can be read');
    assert.equal(m.no, true, 'Deny can be reached');
  }));
}

const EDIT = { toolName: 'Edit', title: 'Edit parse.js?', subject: 'parse.js', input: undefined, canOpen: true, preview: { rows: Array.from({ length: 40 }, (_, i) => ({ k: '+', text: `const line${i} = ${i};` })), more: 0 } };
for (const [what, extra, width, height, words, pinned] of [
  ['a command', {}, 600, 300, 0, true], ['a command', {}, 600, 300, 3, true], ['a command', {}, 320, 420, 3, true], ['a command', {}, 320, 300, 3, false], ['a command', {}, 320, 420, 12, false], ['a command', {}, 320, 700, 3, true],
  ['a file edit', EDIT, 600, 300, 0, true], ['a file edit', EDIT, 600, 300, 3, true], ['a file edit', EDIT, 320, 300, 3, false], ['a file edit', EDIT, 320, 420, 12, false],
]) {
  test(`${what}, ${width} x ${height}, a rule of ${words} parts: the choices never cover the request, and each of them can be reached`, { skip }, () => withPage([width, height], async (page) => {
    const rule = { key: 'always', label: words ? `Always allow in this project: ${'Bash(npm run some-script:*) '.repeat(words)}` : 'Always allow ls' };
    await page.post({ type: 'card.init', notice: 'none' });
    await page.post({ type: 'card.upsert', card: card(1, { ...extra, options: [{ key: 'once', label: 'Allow once' }, rule, { key: 'no', label: 'Deny' }, { key: 'tell', label: 'Deny and say what to do instead…' }] }) });
    await page.frames();
    const m = await page.evaluate(`(() => {
      const list = document.getElementById('crd-list'); const text = document.querySelector('.crd-scroll > .crd-input, .crd-scroll > .crd-preview'); const press = document.querySelector('.crd-options'); const request = document.querySelector('.crd-scroll');
      const view = list.getBoundingClientRect(); const pinned = getComputedStyle(press).position === 'sticky';
      const top = Math.max(view.top, request.getBoundingClientRect().top); const end = Math.min(view.bottom, request.getBoundingClientRect().bottom, press.getBoundingClientRect().top);
      const reach = [...press.children].map((b) => { b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left + 20, r.top + Math.min(r.height, view.height) / 2)); });
      list.scrollTop = text.offsetTop - list.offsetTop; request.scrollTop = request.scrollHeight;
      return { pinned, free: list.clientHeight - press.offsetHeight, atRest: end - top, reach };
    })()`);
    assert.equal(m.pinned, pinned, JSON.stringify(m));
    if (pinned) assert.ok(m.free >= 14, `a line of the request can be read above the pinned choices: ${m.free}`);
    else assert.ok(m.atRest >= 40, `two lines of the request show before anything is scrolled: ${m.atRest}`);
    assert.deepEqual(m.reach, [true, true, true, true]);
  }));
}

test('an answered request opened in the approvals popup is whole: only the popup scrolls', { skip }, () => withPage([600, 700], async (page) => {
  await page.post({ type: 'card.init', notice: 'none' });
  await page.post({ type: 'card.upsert', card: card(1, { state: 'answered', outcome: 'Allowed once' }) });
  await page.frames();
  await press(page, '#cmp-log');
  await press(page, '#crd-log .crd-line');
  assert.deepEqual(await scrollers(page, '#crd-log'), ['crd-log']);
}));

// ---------- check boxes and radios ----------

const CHECK_VARS = { '--vscode-checkbox-background': '#313131', '--vscode-checkbox-border': '#3c3c3c', '--vscode-checkbox-foreground': '#cccccc', '--vscode-checkbox-selectBorder': '#dddddd' };
const QUESTION = { kind: 'question', toolName: 'AskUserQuestion', title: 'A question', input: '', options: [], questions: [{ question: 'Which?', multi: false, options: [{ label: 'One' }, { label: 'Two' }] }, { question: 'What?', multi: true, options: [{ label: 'Three' }, { label: 'Four' }] }] };

test('every radio and check box draws in the theme\'s checkbox colours, 16 px, and a choice changes its mark and not its place', { skip }, () => withPage([600, 800, { vars: CHECK_VARS }], async (page) => {
  await page.post({ type: 'card.init', notice: 'none' });
  await page.post({ type: 'card.upsert', card: card(1, QUESTION) });
  await say(page, 'report.enabled', { on: true });
  await say(page, 'report.show', {});
  await page.frames();
  // A task list of a reply, as markdown.js writes it.
  await page.evaluate(`(() => { const d = document.createElement('div'); d.className = 'md'; d.innerHTML = '<ul><li class="task"><input type="checkbox" class="task-box" disabled checked>a</li><li class="task"><input type="checkbox" class="task-box" disabled>b</li></ul>'; document.getElementById('tx-rows').append(d); return true; })()`);
  const read = () => page.evaluate(`[...document.querySelectorAll('input[type=radio], input[type=checkbox]')].map((n) => { const s = getComputedStyle(n); const m = getComputedStyle(n, '::before'); const r = n.getBoundingClientRect(); return { type: n.type, task: n.className === 'task-box', checked: n.checked, native: s.appearance, fill: s.backgroundColor, edge: s.borderTopColor, round: s.borderTopLeftRadius, size: r.width, left: r.left, top: r.top, mark: m.backgroundColor }; })`);
  const before = await read();
  assert.equal(before.filter((c) => c.type === 'radio').length, 2, 'the question');
  assert.ok(before.filter((c) => c.type === 'checkbox').length >= 6, 'the question, the task list and Report Issue');
  await page.evaluate("[...document.querySelectorAll('.crd-choice input')].filter((n, i) => i === 0 || i === 2).forEach((n) => n.click()), true");
  const after = await read();
  assert.deepEqual(after.filter((c) => !c.task).slice(0, 4).map((c) => c.checked), [true, false, true, false]);
  after.forEach((c, i) => {
    const what = JSON.stringify(c);
    assert.equal(c.native, 'none', what);
    assert.equal(c.fill, 'rgb(49, 49, 49)', what);
    assert.equal(c.edge, c.checked ? 'rgb(221, 221, 221)' : 'rgb(60, 60, 60)', what);
    assert.equal(c.mark, c.checked ? 'rgb(204, 204, 204)' : 'rgba(0, 0, 0, 0)', what);
    assert.equal(c.round, c.type === 'radio' ? '50%' : '4px', what);
    if (!c.task && c.size) assert.equal(c.size, 16, what);
    assert.deepEqual([c.left, c.top], [before[i].left, before[i].top], what);
  });
  const [done, open_] = after.filter((c) => c.task);
  const lines = await page.evaluate("[...document.querySelectorAll('li.task')].map((n) => n.getBoundingClientRect().top)");
  assert.ok(Math.abs((done.top - lines[0]) - (open_.top - lines[1])) <= 0.5, 'a done and an open task box sit alike on their line');
}));

// ---------- the message bubble in high contrast ----------

for (const [theme, edge] of [['vscode-high-contrast vscode-high-contrast-light', 'rgb(15, 74, 133)'], ['vscode-high-contrast', 'rgb(111, 195, 223)'], ['vscode-light', ''], ['vscode-dark', '']]) {
  test(`${theme}: the user's message ${edge ? 'has the theme\'s contrast edge' : 'keeps its fill and has no edge'}`, { skip }, () => withPage([600, 500, { vars: edge ? { '--vscode-contrastBorder': edge } : {} }], async (page) => {
    const m = await page.evaluate(`(() => { document.body.classList.remove('vscode-dark'); document.body.classList.add(...${JSON.stringify(theme.split(' '))}); const b = document.createElement('div'); b.className = 'bubble'; b.textContent = 'hello'; document.getElementById('tx-rows').append(b); const s = getComputedStyle(b); return [s.borderTopWidth, s.borderTopStyle, s.borderTopColor]; })()`);
    if (edge) assert.deepEqual(m, ['1px', 'solid', edge]);
    else assert.equal(m[0], '0px');
  }));
}

// ---------- no row highlighted by opening ----------

const HOVER = { vars: { '--vscode-list-hoverBackground': '#2a2d2e' } };
const FILLED = 'rgb(42, 45, 46)';
const activeRow = async (page, pop) => {
  await settled(page);
  return page.evaluate(`(() => { const all = [...document.querySelectorAll('${pop} [role="option"]')]; const at = all.findIndex((o) => o.getAttribute('aria-selected') === 'true'); return { at, last: all.length - 1, fill: at < 0 ? null : getComputedStyle(all[at]).backgroundColor }; })()`);
};
const key = async (page, name) => {
  for (const type of ['rawKeyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: { ArrowDown: 40, ArrowUp: 38, Enter: 13 }[name] });
  await page.frames();
};

for (const [button, width, session] of [['#cmp-cmds', 600, {}], ['#cmp-more', 240, CROWDED]]) {
  test(`${button}: a mouse open highlights no row and Enter runs none; the first Down marks the first row, the first Up the last`, { skip }, () => withPage([width, 700, { ...HOVER, session }], async (page) => {
    await press(page, button);
    const rows = await page.evaluate("document.querySelector('#cmp-pop .cmp-list').textContent");
    assert.equal((await activeRow(page, '#cmp-pop')).at, -1);
    await key(page, 'Enter');
    assert.equal(await page.evaluate("document.querySelector('#cmp-pop .cmp-list').textContent"), rows, 'Enter with no row marked leaves the menu as it is');
    await key(page, 'ArrowDown');
    const first = await activeRow(page, '#cmp-pop');
    assert.deepEqual([first.at, first.fill], [0, FILLED]);
    await press(page, button);
    await press(page, button);
    await key(page, 'ArrowUp');
    const last = await activeRow(page, '#cmp-pop');
    assert.deepEqual([last.at, last.fill], [last.last, FILLED]);
  }));
}

test('the command menu shows the row that Enter runs while words are typed, in its filter or in the box', { skip }, () => withPage([600, 700, HOVER], async (page) => {
  await press(page, '#cmp-cmds');
  await page.send('Input.insertText', { text: 'mod' });
  await page.frames();
  assert.equal((await activeRow(page, '#cmp-pop')).fill, FILLED);
  await page.evaluate("(() => { const f = document.querySelector('.cmp-filter'); f.value = ''; f.dispatchEvent(new Event('input')); })(), true");
  assert.equal((await activeRow(page, '#cmp-pop')).at, -1, 'and none once the filter is empty');
  await press(page, '#cmp-cmds');
  await page.evaluate("document.getElementById('cmp-text').focus(), true");
  await page.send('Input.insertText', { text: '/' });
  await page.frames();
  assert.equal((await activeRow(page, '#cmp-pop')).fill, FILLED);
}));

test('History: a mouse open highlights no row; the arrow keys and typed words do, and the next open starts clean', { skip }, () => withPage([600, 700, HOVER], async (page) => {
  const rows = Array.from({ length: 3 }, (_, i) => ({ n: i, i, role: 'you', label: `Message ${i}`, marks: [], lead: false, trail: false, pics: 0, time: '5m', tip: '' }));
  page.onMessage = (m) => { if (m.type === 'history.open' || m.type === 'history.query') say(page, 'history', { query: m.query || '', state: 'ready', mode: 'recent', more: false, rows }).catch(() => undefined); };
  const drawn = () => page.waitFor("document.querySelectorAll('.history-option').length === 3", { what: 'the messages' });
  await press(page, '#history');
  await drawn();
  assert.equal((await activeRow(page, '#history-pop')).at, -1);
  await key(page, 'Enter');
  assert.equal(await page.evaluate("document.getElementById('history-pop').hidden"), false, 'Enter with no row marked opens none');
  await key(page, 'ArrowDown');
  const first = await activeRow(page, '#history-pop');
  assert.deepEqual([first.at, first.fill], [0, FILLED]);
  await press(page, '#history');
  await press(page, '#history');
  await drawn();
  assert.equal((await activeRow(page, '#history-pop')).at, -1);
  await page.send('Input.insertText', { text: 'mess' });
  await page.waitFor("document.querySelector('.history-option[aria-selected=\"true\"]')", { what: 'the first match' });
  assert.equal((await activeRow(page, '#history-pop')).fill, FILLED);
}));

// ---------- the dialogs ----------

const VIEW = { type: 'command.view', seq: 3, title: '/permissions', heading: 'Permissions', note: 'Rules', sections: [{ heading: 'Allow', rows: [{ label: 'Bash(ls)', action: 1 }] }], buttons: [{ label: 'Add rule', primary: true, action: 90 }, { label: 'Open settings', action: 91 }, { label: 'Close', action: 92 }] };
/** The strings of the transcript page, which the queue draws with. */
const sayStrings = (page) => say(page, 'transcript.init', { epoch: 1, status: 'empty', n: 0, est: [], from: 0, items: [], copy: transcriptCopy(), bookmarks: [], scroll: null, working: null });
const DIALOGS = {
  'a command view': (page) => page.post(VIEW),
  agents: (page) => say(page, 'agents.show', {}),
  'the queue editor': async (page) => {
    await page.post({ type: 'queue.items', items: [{ id: 'a', text: 'a message', files: [] }] });
    await page.waitFor("document.querySelector('.qi-edit')", { what: 'the queued message' });
    await page.evaluate("document.querySelector('.qi-edit').click(), true");
  },
  'Manage Directory': (page) => say(page, 'dirs.show', {}),
  'Report Issue': async (page) => {
    await say(page, 'report.enabled', { on: true });
    await say(page, 'report.show', {});
  },
};

for (const [width, margin] of [[1000, 220], [600, 20], [320, 16], [240, 16]]) {
  test(`${width} px: every dialog stands ${margin} from both sides of the panel`, { skip }, async () => {
    const found = {};
    for (const [name, show] of Object.entries(DIALOGS)) {
      await withPage([width, 700], async (page) => {
        await sayStrings(page);
        await show(page);
        await page.waitFor("[...document.querySelectorAll('[role=dialog][aria-modal=true]')].some((n) => n.getClientRects().length)", { what: name });
        await settled(page);
        found[name] = await page.evaluate("(() => { const r = [...document.querySelectorAll('[role=dialog][aria-modal=true]')].find((n) => n.getClientRects().length).getBoundingClientRect(); return [Math.round(r.left), Math.round(innerWidth - r.right)]; })()");
      });
    }
    assert.deepEqual(found, Object.fromEntries(Object.keys(DIALOGS).map((name) => [name, [margin, margin]])));
  });
}

test('a command view puts its primary button last, in the row and in the tab order, and Enter in its field still runs it', { skip }, () => withPage([600, 700], async (page) => {
  const sent = [];
  page.onMessage = (m) => sent.push(m);
  await page.post(VIEW);
  await page.frames();
  const labels = "[...document.querySelectorAll('.cv-foot button')].map((b) => b.textContent)";
  assert.deepEqual(await page.evaluate(labels), ['Open settings', 'Close', 'Add rule']);
  await page.post({ ...VIEW, seq: 4, sections: [], input: { label: 'Rule' } });
  await page.frames();
  await page.evaluate("document.querySelector('.cv-field-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })), true");
  await page.frames();
  assert.deepEqual(sent.filter((m) => m.type === 'command.act').map((m) => m.id), [90]);
}));

// ---------- the queued messages ----------

const LONG = 'A long message that has to be cut '.repeat(6);
const QUEUE = [['Run it', {}], ['Run it', { unconfirmed: true }], ['Run it', { unsent: true }], [LONG, {}], [LONG, { unconfirmed: true }]].map(([text, state], i) => ({ id: `q${i}`, text, files: [], ...state }));

for (const width of [280, 600]) {
  test(`${width} px: every queued message keeps 12 between its text and its state, and its three buttons on hover without changing its width`, { skip }, () => withPage([width, 600], async (page) => {
    await sayStrings(page);
    await page.post({ type: 'queue.items', items: QUEUE });
    await page.waitFor("document.querySelectorAll('.qi').length === 5", { what: 'the queued messages' });
    const read = () => page.evaluate(`[...document.querySelectorAll('.qi')].map((q) => {
      const range = document.createRange(); const words = (sel) => { range.selectNodeContents(q.querySelector(sel)); return range.getBoundingClientRect(); };
      const cell = q.querySelector('.qi-text'); const end = Math.min(words('.qi-text').right, cell.getBoundingClientRect().right - parseFloat(getComputedStyle(cell).paddingRight));
      const b = q.getBoundingClientRect(); const tools = [...q.querySelectorAll('.qi-btn')].map((n) => n.getBoundingClientRect());
      return { gap: Math.round(words('.qi-state').left - end), left: Math.round(words('.qi-text').left - b.left), right: Math.round(b.right - words('.qi-state').right), width: b.width, tools: tools.every((t) => t.width === 24 && t.left >= b.left && t.right <= b.right) };
    })`);
    const rest = await read();
    for (const row of rest) assert.deepEqual([row.gap, row.left, row.right, row.tools], [12, 13, 13, true], JSON.stringify(rest));
    for (let i = 1; i <= QUEUE.length; i += 1) {
      const at = await box(page, `.qi:nth-child(${i})`);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.left + 20, y: at.top + at.height / 2, button: 'none' });
      await settled(page);
      const seen = await page.evaluate(`(() => { const q = document.querySelector('.qi:nth-child(${i})'); return { width: q.getBoundingClientRect().width, state: getComputedStyle(q.querySelector('.qi-state')).opacity, hit: [...q.querySelectorAll('.qi-btn')].every((b) => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }) }; })()`);
      assert.deepEqual(seen, { width: rest[i - 1].width, state: '0', hit: true }, `message ${i}`);
    }
  }));
}

for (const height of [280, 200, 700]) {
  test(`${height} px high: Cancel and Save of the queue editor are in view under the text, which scrolls by itself`, { skip }, () => withPage([600, height], async (page) => {
    await sayStrings(page);
    await page.post({ type: 'queue.items', items: [{ id: 'a', text: LINES(20), files: [{ kind: 'file', name: 'notes.md' }] }] });
    await page.waitFor("document.querySelector('.qi-edit')", { what: 'the queued message' });
    await page.evaluate("document.querySelector('.qi-edit').click(), true");
    await settled(page);
    const dialog = await box(page, '.qi-dialog');
    for (const name of ['.qi-cancel', '.qi-save']) {
      const button = await box(page, name);
      assert.ok(button.bottom <= dialog.bottom && button.top >= dialog.top && dialog.bottom <= height, `${name}: ${JSON.stringify({ button, dialog })}`);
      assert.equal(await page.evaluate(`document.querySelector('${name}').contains(document.elementFromPoint(${button.left + button.width / 2}, ${button.top + button.height / 2}))`), true, `${name} can be pressed`);
    }
    if (height >= 280) assert.deepEqual(await scrollers(page, '.qi-dialog'), ['qi-field'], 'one thing scrolls');
    if (height === 700) assert.ok((await box(page, '#qi-field')).height >= 6 * 20, 'six lines where there is room');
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
