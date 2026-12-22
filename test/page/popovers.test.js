'use strict';
// The one size rule of the popovers under the header (panel.js `placePopover`) in a real browser, and the look of the cache lifetime popover:
// History, Decisions, task list and approvals are equally wide, at most 520 and at most the panel minus 16, right edge on their button and 8 px
// inside the panel; the session menu keeps its content's width under the same anchor rule. Skipped, with the reason, without Chrome.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const protocol = require('../../src/core/panel-protocol');
const { composerSession } = require('../support/composer-session');
const browser = require('./browser');
const { DARK } = require('./dark-theme');
const { transcriptCopy } = require('../../src/core/panel-copy');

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

const POPOVERS = [
  ['#history', '.history'],
  ['#decisions', '.dgs-pop'],
  ['#todo', '.todo-pop'],
  ['#approvals', '.appr-pop'],
  ['#session-menu-button', '#session-menu'],
];
const CLOCK = { visible: true, state: 'warm', minutes: 42, ttl: '1h' };
const session = (extra) => ({ type: 'composer.session', ...composerSession({ agents: 0, tasks: 0, clock: CLOCK, ttlSetting: '1h', ttlSupported: true, ttlLocked: false, ...extra }) });
const STATUS = "document.querySelector('.cmp-ttl-status').textContent";

async function open(width) {
  const page = await browser.openPage(chrome, server, { width, height: 600, theme: 'vscode-dark' });
  const sent = [];
  page.onMessage = (message) => sent.push(message);
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await browser.load(page);
  await page.waitFor('window.familiarPanel && window.familiarComposer && document.getElementById("cmp-footer")', { what: 'the page' });
  await page.evaluate(`Object.entries(${JSON.stringify(DARK)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.post(protocol.message('init', { state: { v: 2, sessionId: null, title: 'Parser fix', bookmarksOpen: false, scroll: null }, diff: null, controls: { addDir: 'soon', newChat: 'soon' } }));
  await page.post({ type: 'card.init', notice: 'none' });
  await page.post({ type: 'card.approvals', state: 'watching', route: 'hook', keys: true });
  await page.post(protocol.message('digest.counts', { waiting: 1, decided: 2, scanning: false, enabled: true }));
  await page.post({ type: 'transcript.todos', todos: [{ id: 'a', text: 'Read the code', active: '', state: 'done' }] });
  await page.post(session());
  await page.frames();
  return { page, sent };
}

const click = async (page, selector) => {
  await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click(), true`);
  await page.frames();
};

const measure = (page, button, pop) => page.evaluate(`(() => { const box = (s) => document.querySelector(s).getBoundingClientRect(); const p = box(${JSON.stringify(pop)}); const b = box(${JSON.stringify(button)}); const panel = box('#panel');
  return { left: p.left, right: p.right, width: p.width, top: p.top, buttonRight: b.right, buttonBottom: b.bottom, panelLeft: panel.left, panelRight: panel.right, doc: document.documentElement.scrollWidth, over: document.querySelector(${JSON.stringify(pop)}).scrollWidth - document.querySelector(${JSON.stringify(pop)}).clientWidth }; })()`);

for (const width of [320, 600, 900]) {
  test(`header popovers at ${width}: one width, right edge on the button, 8 px inside the panel, no sideways overflow`, { skip }, async () => {
    const { page } = await open(width);
    try {
      const widths = [];
      for (const [button, pop] of POPOVERS) {
        await click(page, button);
        assert.ok(await page.evaluate(`Boolean(document.querySelector(${JSON.stringify(button)}) && document.querySelector(${JSON.stringify(pop)}))`), `${pop} opens`);
        const g = await measure(page, button, pop);
        assert.ok(g.left >= g.panelLeft + 7.5 && g.right <= g.panelRight - 7.5, `${pop}: inside the panel (${g.left} to ${g.right})`);
        assert.ok(g.top >= g.buttonBottom, `${pop}: under its button`);
        const onButton = Math.abs(g.right - g.buttonRight) <= 0.5;
        assert.ok(onButton || Math.abs(g.left - g.panelLeft - 8) <= 0.5 || Math.abs(g.panelRight - g.right - 8) <= 0.5, `${pop}: on the button or clamped (${g.right} against ${g.buttonRight})`);
        assert.ok(g.doc <= width && g.over <= 0, `${pop}: no sideways overflow (${g.doc}, ${g.over})`);
        if (pop !== '#session-menu') widths.push(Math.round(g.width));
        else {
          assert.ok(g.width <= Math.min(520, width - 16) + 0.5);
          assert.ok(onButton && Math.abs(g.top - g.buttonBottom - 4) <= 0.5, `the menu hangs 4 under its button, right edges aligned (${g.right} against ${g.buttonRight}, ${g.top - g.buttonBottom})`);
        }
        await click(page, button);
      }
      assert.deepEqual(widths, Array(4).fill(Math.min(520, width - 16)));
    } finally {
      await page.close();
    }
  });
}

test('cache lifetime: one control with two choices, the current one marked, arrows and Enter choose, saving then saved', { skip }, async () => {
  const { page, sent } = await open(320);
  try {
    await page.evaluate("document.getElementById('cmp-clock').focus(), true");
    await click(page, '#cmp-clock');
    const look = await page.evaluate(`(() => { const p = document.getElementById('cmp-pop'); const r = p.getBoundingClientRect(); const [a, b] = [...p.querySelectorAll('[role=option]')].map((n) => n.getBoundingClientRect());
      return { left: r.left, right: r.right, over: p.scrollWidth - p.clientWidth, row: Math.abs(a.top - b.top) < 0.5, equal: Math.abs(a.width - b.width) < 0.5, height: r.height, current: [...p.querySelectorAll('[data-current=true]')].map((n) => n.id), lines: [...p.querySelectorAll('.cmp-ttl-label > span:last-child, .cmp-ttl-hint')].map((n) => { const range = document.createRange(); range.selectNodeContents(n); return new Set([...range.getClientRects()].map((c) => Math.round(c.top))).size; }) }; })()`);
    assert.ok(look.left >= 0 && look.right <= 320 && look.over <= 0, `inside 320: ${look.left} to ${look.right}`);
    assert.deepEqual([look.row, look.equal, look.current], [true, true, ['cmp-opt-ttl-1h']]);
    assert.deepEqual(look.lines, [1, 1, 1, 1], 'each label and help is one line at 320');
    assert.ok(look.height < 220, `compact (${look.height})`);
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await page.frames();
    assert.deepEqual(sent.filter((m) => m.type === 'composer.cacheTtl').map((m) => m.ttl), ['5m']);
    assert.equal(await page.evaluate(STATUS), 'Saving…');
    await click(page, '#cmp-opt-ttl-1h');
    assert.equal(sent.filter((m) => m.type === 'composer.cacheTtl').length, 1, 'no second write while saving');
    await page.post(protocol.message('composer.cacheTtlResult', { ttl: '5m', ok: true, text: '' }));
    await page.frames();
    assert.equal(await page.evaluate(STATUS), 'Saved');
    assert.equal(await page.evaluate("document.querySelector('[data-current=true]').id"), 'cmp-opt-ttl-5m');
  } finally {
    await page.close();
  }
});

test('cache lifetime: a failed write says why in the popover only, and the choice can be made again', { skip }, async () => {
  const { page, sent } = await open(600);
  try {
    await click(page, '#cmp-clock');
    await click(page, '#cmp-opt-ttl-5m');
    const text = 'The settings file kept changing while it was saved, so nothing was written; try again';
    await page.post(protocol.message('composer.notice', { text, tone: 'error' }));
    await page.post(protocol.message('composer.cacheTtlResult', { ttl: '5m', ok: false, text }));
    await page.frames();
    assert.equal(await page.evaluate(STATUS), text);
    assert.equal(await page.evaluate("document.getElementById('cmp-notice').hidden"), true, 'not said twice');
    assert.equal(await page.evaluate("document.querySelector('[data-current=true]').id"), 'cmp-opt-ttl-1h', 'the file still holds the old value');
    await click(page, '#cmp-opt-ttl-5m');
    assert.equal(sent.filter((m) => m.type === 'composer.cacheTtl').length, 2);
  } finally {
    await page.close();
  }
});

test('cache lifetime: pinned by the environment or an old CLI shows the reason and no choice', { skip }, async () => {
  const { page } = await open(600);
  try {
    for (const [extra, reason] of [[{ ttlLocked: true }, /environment variable/], [{ ttlSupported: false }, /2\.1\.242/]]) {
      await page.post(session(extra));
      await page.frames();
      if (await page.evaluate("document.getElementById('cmp-pop').hidden")) await click(page, '#cmp-clock');
      assert.match(await page.evaluate("document.getElementById('cmp-pop').textContent"), reason);
      assert.equal(await page.evaluate("document.querySelectorAll('#cmp-pop [role=option]').length"), 0);
    }
  } finally {
    await page.close();
  }
});

test('Manage Directory and the queued-message editor use the panel buttons: a filled primary and a bordered secondary', { skip }, async () => {
  const { page } = await open(320);
  try {
    await click(page, '#session-menu-button');
    await click(page, '[data-item=manageDir]');
    await page.post(protocol.message('dirs', { primary: '/home/u/Developer/a-rather-long-folder-name/and-another-one', primaryShort: '~/Developer/a-rather-long-folder-name/and-another-one', rows: [] }));
    await page.frames();
    const look = await page.evaluate(`(() => { const s = (id) => getComputedStyle(document.getElementById(id)); const rows = [...document.querySelectorAll('.dirs-row')]; const d = document.getElementById('dirs-dialog');
      return { primary: s('dirs-add').backgroundColor, second: s('dirs-terminal').borderTopWidth, over: d.scrollWidth - d.clientWidth, oneLine: rows[0].getBoundingClientRect().height < 30 }; })()`);
    assert.deepEqual(look, { primary: 'rgb(0, 120, 212)', second: '1px', over: 0, oneLine: true });
    await click(page, '#dirs-close');
    await page.post({ type: 'transcript.init', epoch: 1, seq: 0, n: 0, est: [], from: 0, items: [], copy: transcriptCopy(), bookmarks: [], working: null, live: true, status: '' });
    await page.post({ type: 'queue.items', items: [{ id: 'q1', text: 'held', files: [] }] });
    await page.frames();
    await click(page, '.qi-edit');
    const edit = await page.evaluate("[getComputedStyle(document.querySelector('.qi-save')).backgroundColor, getComputedStyle(document.querySelector('.qi-cancel')).borderTopWidth]");
    assert.deepEqual(edit, ['rgb(0, 120, 212)', '1px']);
  } finally {
    await page.close();
  }
});
