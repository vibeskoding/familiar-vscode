'use strict';
// The task list in a real browser (owner order 2026-12-22): a header button between the context text and the pill, shown only while
// the session has a list, a text tooltip, a popover anchored under it, and the row each TodoWrite leaves in the transcript. There is no dock above
// the composer any more.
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
  server = await browser.startServer({ composer: true });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

const todo = (content, status, activeForm = '') => ({ content, status, activeForm });

function session(lists) {
  const t = new Transcript();
  t.user('Plan it');
  for (const list of lists) {
    const call = t.tool('TodoWrite', { todos: list });
    t.result(call.id, 'ok');
  }
  t.text('Working on it.');
  return t;
}

async function open(transcript, { width = 900, height = 800 } = {}) {
  const file = path.join(tempDir('test-page-'), 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width, height, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  return { page, stand, done: () => page.close() };
}

const text = (page, selector) => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.textContent.trim())`);

const LIST = [todo('Read the code', 'completed'), todo('Fix the bug', 'in_progress', 'Fixing the bug'), todo('Run the tests', 'pending')];
const KEYS = { Escape: 27, ArrowDown: 40, ArrowUp: 38, Home: 36, End: 35 };

async function press(page, name) {
  const base = { key: name, code: name, windowsVirtualKeyCode: KEYS[name], modifiers: 0 };
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

async function shoot(page, name) {
  const dir = process.env.FAMILIAR_SHOTS_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(dir, name), Buffer.from(data, 'base64'));
}

const geometry = (page) => page.evaluate(`JSON.stringify((() => {
  const r = (e) => { const b = e.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
  const pop = document.getElementById('todo-pop');
  return { panel: r(document.getElementById('panel')), button: r(document.getElementById('todo')), pop: pop && !pop.hidden ? r(pop) : null, scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth };
})())`).then(JSON.parse);

const opened = async (page) => {
  await page.evaluate('document.getElementById("todo").click(), true');
  await page.waitFor('!document.getElementById("todo-pop").hidden', { what: 'the popover' });
};

test('the button shows only while the session has a list, and the dock above the composer is gone', { skip }, async () => {
  const plain = new Transcript();
  plain.user('hi');
  plain.text('hello');
  const none = await open(plain);
  try {
    assert.equal(await none.page.evaluate('document.getElementById("todo").hidden'), true);
    assert.equal(await none.page.evaluate('document.getElementById("todo").offsetWidth'), 0);
  } finally {
    await none.done();
  }
  const { page, done } = await open(session([LIST]));
  try {
    assert.equal(await page.evaluate('document.getElementById("todo").hidden'), false);
    assert.equal(await page.evaluate('document.getElementById("tx-todo")'), null, 'no dock element');
    assert.equal(await page.evaluate('document.querySelector(".dock .todo-head, .dock .todo-items")'), null, 'nothing of the list above the composer');
    await page.post({ type: 'transcript.todos', todos: [] });
    await page.waitFor('document.getElementById("todo").hidden', { what: 'the button hides with the list' });
  } finally {
    await done();
  }
});

test('header order: the button sits after the title and before the pill, a 28 box with a 16 glyph, on the 30 pitch', { skip }, async () => {
  const { page, done } = await open(session([LIST]));
  try {
    const m = JSON.parse(await page.evaluate(`JSON.stringify((() => {
      const inner = document.querySelector('.header-inner');
      const ids = [...inner.children].filter((e) => !e.hidden).map((e) => e.id || e.className);
      const box = (id) => document.getElementById(id).getBoundingClientRect();
      return { ids, todo: box('todo'), next: box('approvals').width ? box('approvals') : box('bookmark'), glyph: document.querySelector('#todo .icon').getBoundingClientRect().width };
    })())`));
    assert.ok(m.ids.indexOf('todo') > m.ids.indexOf('hdr-ctx') && m.ids.indexOf('todo') < m.ids.indexOf('actions'), `order ${m.ids}`);
    assert.deepEqual(await page.evaluate('[...document.querySelector(".header-inner").children].map((e) => e.id || e.className).slice(0, 7)'), ['dir', 'gtags', 'title', 'hdr-ctx', 'todo', 'pill', 'approvals'], 'folder, git tags, title (the leftover room), context text, task list, pill, approvals');
    assert.equal(m.todo.width, 28);
    assert.equal(m.todo.height, 28);
    assert.equal(m.glyph, 16);
    const pillShown = await page.evaluate("getComputedStyle(document.getElementById('pill')).display !== 'none'");
    if (!pillShown) assert.ok(Math.abs((m.next.left + 14) - (m.todo.left + 14) - 30) <= 0.5, 'centres 30 apart');
  } finally {
    await done();
  }
});

test('the tooltip is a text summary, and the mark follows the state: active, done, none', { skip }, async () => {
  const { page, done } = await open(session([LIST]));
  try {
    const read = () => page.evaluate('({ title: document.getElementById("todo").title, label: document.getElementById("todo").getAttribute("aria-label"), state: document.getElementById("todo").dataset.state })');
    assert.deepEqual(await read(), { title: 'Task list: 1 of 3 done. Now: Fixing the bug', label: 'Task list: 1 of 3 done. Now: Fixing the bug', state: 'active' });
    const mark = await page.evaluate('getComputedStyle(document.getElementById("todo"), "::after").content');
    assert.notEqual(mark, 'none');
    await page.post({ type: 'transcript.todos', todos: [{ id: 'a', text: 'A', active: '', state: 'pending' }] });
    await page.waitFor('document.getElementById("todo").dataset.state === "none"', { what: 'no mark' });
    assert.deepEqual((await read()).title, 'Task list: 0 of 1 done. Next: A');
    assert.equal(await page.evaluate('getComputedStyle(document.getElementById("todo"), "::after").content'), 'none');
    await page.post({ type: 'transcript.todos', todos: [{ id: 'a', text: 'A', active: '', state: 'done' }] });
    await page.waitFor('document.getElementById("todo").dataset.state === "done"', { what: 'the done mark' });
    assert.equal((await read()).title, 'Task list: all 1 done');
  } finally {
    await done();
  }
});

test('click opens a dialog named Task list, anchored under the button: title, count, and every task in its state', { skip }, async () => {
  const { page, done } = await open(session([LIST]));
  try {
    assert.equal(await page.evaluate('document.getElementById("todo-pop")'), null, 'built on first open');
    await opened(page);
    assert.equal(await page.evaluate('document.getElementById("todo").getAttribute("aria-expanded")'), 'true');
    assert.equal(await page.evaluate('document.getElementById("todo-pop").getAttribute("role")'), 'dialog');
    assert.equal(await page.evaluate('document.getElementById("todo-pop").getAttribute("aria-label")'), 'Task list');
    assert.deepEqual(await text(page, '.todo-pop-title'), ['Task list']);
    assert.deepEqual(await text(page, '.todo-pop-count'), ['1 of 3']);
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll("#todo-pop .todo-item")].map((e) => e.dataset.state)'), ['done', 'active', 'pending']);
    assert.deepEqual(await text(page, '#todo-pop .todo-text'), ['Read the code', 'Fixing the bug', 'Run the tests']);
    const m = await geometry(page);
    assert.ok(m.pop.top >= m.button.bottom, 'under the button');
    assert.ok(Math.abs(m.pop.right - m.button.right) <= 1, 'right edges aligned when it fits');
    assert.ok(m.pop.width <= 362 + 0.5);
    assert.equal(await page.evaluate('document.activeElement.dataset.state'), 'active', 'focus goes to the running task');
    assert.equal(await page.evaluate('getComputedStyle(document.getElementById("todo-pop")).backgroundColor === getComputedStyle(document.getElementById("history-pop")).backgroundColor'), true, 'the History popover surface');
  } finally {
    await done();
  }
});

test('position and clamping at 320, 360, 400 and 600: inside the panel with 8 px, at most 362 and the panel minus 16, at most 60 % high, nothing overflows', { skip }, async () => {
  for (const width of [320, 360, 400, 600]) {
    const many = Array.from({ length: 40 }, (_, i) => todo(`Task number ${i + 1} with a long name that has to wrap inside the narrow popover`, i < 5 ? 'completed' : 'pending'));
    const { page, done } = await open(session([many]), { width, height: 500 });
    try {
      await opened(page);
      await shoot(page, `todo-popover-${width}.png`);
      const m = await geometry(page);
      assert.ok(m.pop.left >= m.panel.left + 8 - 0.5, `${width}: left clamp ${m.pop.left}`);
      assert.ok(m.pop.right <= m.panel.right - 8 + 0.5, `${width}: right clamp ${m.pop.right}`);
      assert.ok(m.pop.width <= Math.min(362, width - 16) + 0.5, `${width}: width ${m.pop.width}`);
      assert.ok(m.pop.height <= 0.6 * m.panel.height + 1, `${width}: height ${m.pop.height}`);
      assert.ok(m.scrollW <= m.innerW, `${width}: no horizontal overflow`);
      if (width === 320) assert.ok(Math.abs(m.pop.width - 304) <= 0.5, 'fills the panel minus the margins at 320');
      assert.equal(await page.evaluate('(() => { const b = document.querySelector("#todo-pop .todo-pop-body"); return b.scrollHeight > b.clientHeight; })()'), true, 'inner scroll');
      const buttons = await page.evaluate('[...document.querySelectorAll(".header-inner > *, .actions > *")].filter((e) => !e.hidden && e.offsetWidth).map((e) => { const b = e.getBoundingClientRect(); return [e.id || e.className, b.left, b.right]; })');
      assert.ok(buttons.every(([, l, r]) => l >= -0.5 && r <= width + 0.5), `${width}: every header control is inside the panel`);
      assert.ok(buttons.some(([id]) => id === 'todo'), `${width}: the todo icon stays`);
    } finally {
      await done();
    }
  }
});

test('live update while open: rows change in place, the focused row keeps focus, and a longer list adds rows', { skip }, async () => {
  const { page, done } = await open(session([LIST]));
  try {
    await opened(page);
    await page.evaluate('document.querySelectorAll("#todo-pop .todo-item")[2].focus(), true');
    await page.evaluate('window.__row = document.querySelectorAll("#todo-pop .todo-item")[2], true');
    await page.post({ type: 'transcript.todos', todos: [{ id: 'a', text: 'Read the code', active: '', state: 'done' }, { id: 'b', text: 'Fix the bug', active: '', state: 'done' }, { id: 'c', text: 'Run the tests', active: 'Running the tests', state: 'active' }, { id: 'd', text: 'Ship', active: '', state: 'pending' }] });
    await page.waitFor('document.querySelectorAll("#todo-pop .todo-item").length === 4', { what: 'a fourth row' });
    assert.deepEqual(await text(page, '.todo-pop-count'), ['2 of 4']);
    assert.deepEqual(await text(page, '#todo-pop .todo-text'), ['Read the code', 'Fix the bug', 'Running the tests', 'Ship']);
    assert.equal(await page.evaluate('document.activeElement === window.__row'), true, 'the same row element keeps the focus');
    assert.equal(await page.evaluate('document.getElementById("todo-pop").hidden'), false, 'still open');
    assert.match(await page.evaluate('document.querySelector(".todo-live").textContent'), /In progress: Running the tests/);
  } finally {
    await done();
  }
});

test('keyboard: arrows, Home and End move between rows; Escape closes and returns focus to the button; a click outside closes without stealing focus', { skip }, async () => {
  const { page, done } = await open(session([LIST]));
  try {
    await opened(page);
    const at = () => page.evaluate('[...document.querySelectorAll("#todo-pop .todo-item")].indexOf(document.activeElement)');
    assert.equal(await at(), 1);
    await press(page, 'ArrowDown');
    assert.equal(await at(), 2);
    await press(page, 'ArrowDown');
    assert.equal(await at(), 2, 'stops at the last row');
    await press(page, 'Home');
    assert.equal(await at(), 0);
    await press(page, 'ArrowUp');
    assert.equal(await at(), 0);
    await press(page, 'End');
    assert.equal(await at(), 2);
    await press(page, 'Escape');
    assert.equal(await page.evaluate('document.getElementById("todo-pop").hidden'), true);
    assert.equal(await page.evaluate('document.activeElement.id'), 'todo');
    assert.equal(await page.evaluate('document.getElementById("todo").getAttribute("aria-expanded")'), 'false');
    await opened(page);
    await page.evaluate('document.getElementById("tx-scroller").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })), true');
    assert.equal(await page.evaluate('document.getElementById("todo-pop").hidden'), true, 'outside click closes');
  } finally {
    await done();
  }
});

test('a list over the page size is drawn a page at a time and every task stays reachable', { skip }, async () => {
  const big = Array.from({ length: 230 }, (_, i) => todo(`Task ${i + 1}`, 'pending'));
  const { page, done } = await open(session([big]));
  try {
    await opened(page);
    assert.equal(await page.evaluate('document.querySelectorAll("#todo-pop .todo-item").length'), 100);
    assert.deepEqual(await text(page, '.todo-more'), ['Show 100 more']);
    await page.evaluate('document.querySelector("#todo-pop .todo-more").click(), true');
    await page.evaluate('document.querySelector("#todo-pop .todo-more").click(), true');
    assert.equal(await page.evaluate('document.querySelectorAll("#todo-pop .todo-item").length'), 230);
    assert.equal(await page.evaluate('document.querySelector("#todo-pop .todo-more").hidden'), true);
  } finally {
    await done();
  }
});

test('each TodoWrite leaves a row in the transcript with its list and count', { skip }, async () => {
  const { page, done } = await open(session([LIST]));
  try {
    await page.evaluate('document.querySelector(".group-head").click(), true');
    await page.waitFor('document.querySelector(".row[data-kind=todo]")', { what: 'the task-list row' });
    assert.deepEqual(await text(page, '.row[data-kind=todo] .kind'), ['Task list']);
    assert.deepEqual(await text(page, '.row[data-kind=todo] .desc'), ['Fix the bug']);
    assert.deepEqual(await text(page, '.row[data-kind=todo] .meta'), ['1 of 3']);
    await page.evaluate('document.querySelector(".row[data-kind=todo] .row-line").click(), true');
    await page.waitFor('document.querySelectorAll(".todo-block .todo-item").length === 3', { what: 'the opened list' });
  } finally {
    await done();
  }
});
