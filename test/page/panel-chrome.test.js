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
