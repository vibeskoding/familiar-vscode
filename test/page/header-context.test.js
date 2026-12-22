'use strict';
// The background-tasks chip before the agents chip in the footer (owner, 2026-12-22), in a real browser: hidden at zero, singular and plural, before the
// agents chip, clickable with the word `tasks`, counts only and then the menu when the footer is narrow. Skipped, with the reason, when no Chrome or Chromium is found.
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
