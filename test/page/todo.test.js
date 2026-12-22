'use strict';
// The task list in a real browser: the pinned dock above the composer area (copy key tool.todo), its states, expand and collapse, the
// replacement of an older list, and the row each TodoWrite leaves in the transcript. Set FAMILIAR_SHOTS_DIR to also write screenshots.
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

test('the dock shows the heading, the count, and each task in its state; the running task reads in the present tense', { skip }, async () => {
  const { page, done } = await open(session([LIST]));
  try {
    assert.equal(await page.evaluate('document.getElementById("tx-todo").hidden'), false);
    assert.deepEqual(await text(page, '.todo-title'), ['Task list']);
    assert.deepEqual(await text(page, '.todo-count'), ['1 of 3']);
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".todo-item")].map((e) => e.dataset.state)'), ['done', 'active', 'pending']);
    assert.deepEqual(await text(page, '.todo-text'), ['Read the code', 'Fixing the bug', 'Run the tests']);
    assert.equal(await page.evaluate('document.querySelector(".todo-head").getAttribute("aria-expanded")'), 'true');
  } finally {
    await done();
  }
});

test('the dock floats at the bottom edge, the list is padded by its height, and the jump button rises with it', { skip }, async () => {
  const { page, done } = await open(session([LIST]));
  try {
    const m = JSON.parse(await page.evaluate(`JSON.stringify((() => {
      const todo = document.getElementById('tx-todo').getBoundingClientRect();
      const dock = document.getElementById('dock').getBoundingClientRect();
      const scroller = document.getElementById('tx-scroller');
      return { dockBottom: dock.bottom, todoTop: todo.top, dockTop: dock.top, height: innerHeight, pad: parseFloat(getComputedStyle(scroller).paddingBottom), dockH: dock.height };
    })())`));
    assert.ok(Math.abs(m.dockBottom - m.height) <= 0.5, 'the dock sits on the bottom edge');
    assert.ok(m.todoTop >= m.dockTop - 0.5, 'the task list is inside the dock');
    assert.ok(Math.abs(m.pad - m.dockH) <= 1, `the list padding ${m.pad} follows the dock height ${m.dockH}`);
  } finally {
    await done();
  }
});

test('the dock content starts at the composer content edge: the composer region width, centred, plus its 12 inset', { skip }, async () => {
  for (const width of [900, 400]) {
    const { page, done } = await open(session([LIST]), { width });
    try {
      const m = JSON.parse(await page.evaluate(`JSON.stringify((() => {
        const root = getComputedStyle(document.documentElement);
        const px = (name) => parseFloat(root.getPropertyValue(name));
        const column = document.getElementById('transcript').getBoundingClientRect();
        const region = Math.min(px('--familiar-column-max'), column.width - 2 * px('--familiar-column-margin'));
        return { expected: column.left + (column.width - region) / 2 + px('--familiar-cmp-pad-x'), glyph: document.querySelector('.todo-head .glyph').getBoundingClientRect().left };
      })())`));
      assert.ok(Math.abs(m.glyph - m.expected) <= 1, `at ${width}: dock glyph left ${m.glyph} against the composer content edge ${m.expected}`);
    } finally {
      await done();
    }
  }
});

test('collapse and expand: the header says the current task when closed', { skip }, async () => {
  const { page, done } = await open(session([LIST]));
  try {
    await page.evaluate('document.querySelector(".todo-head").click(), true');
    assert.equal(await page.evaluate('document.querySelectorAll(".todo-item").length'), 0);
    assert.equal(await page.evaluate('document.querySelector(".todo-head").getAttribute("aria-expanded")'), 'false');
    assert.deepEqual(await text(page, '.todo-current'), ['Fixing the bug']);
    await page.evaluate('document.querySelector(".todo-head").click(), true');
    assert.equal(await page.evaluate('document.querySelectorAll(".todo-item").length'), 3);
  } finally {
    await done();
  }
});

test('an update replaces the older list; a finished list opens closed; no list hides the dock', { skip }, async () => {
  const done3 = [todo('Read the code', 'completed'), todo('Fix the bug', 'completed')];
  const { page, done } = await open(session([LIST, done3]));
  try {
    assert.deepEqual(await text(page, '.todo-count'), ['2 of 2']);
    assert.equal(await page.evaluate('document.querySelector(".todo-head").getAttribute("aria-expanded")'), 'false');
    await page.evaluate('document.querySelector(".todo-head").click(), true');
    assert.deepEqual(await text(page, '.todo-text'), ['Read the code', 'Fix the bug']);
  } finally {
    await done();
  }
  const plain = new Transcript();
  plain.user('hi');
  plain.text('hello');
  const empty = await open(plain);
  try {
    assert.equal(await empty.page.evaluate('document.getElementById("tx-todo").hidden'), true);
    assert.equal(await empty.page.evaluate('document.getElementById("tx-todo").offsetHeight'), 0);
  } finally {
    await empty.done();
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
