'use strict';
// Owner 2026-12-25: every popover of the composer built on the shared list styles (model and mode pickers, the model's versions, the commands
// menu, the overflow menu, the cache lifetime picker) keeps equal insets left and right: row boxes, dividers and titles, and inside a row the
// trailing check, value, slider or switch ends as far from the right edge as the row's content starts from the left. Checked at 320 and 600 px,
// with a list that scrolls and one that does not, under the page-wide scrollbar-color that the Visual Studio Code webview sets. Skipped, with
// the reason, when no browser is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');
const { DARK } = require('./dark-theme');
const menu = require('../../src/core/composer-menu');
const caps = require('../../src/core/cli-capabilities');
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

const TOLERANCE = 1;
const THEME = { ...DARK, '--vscode-list-hoverBackground': '#2a2d2e', '--vscode-textLink-foreground': '#4daafc' };
// The webview's default styles (Visual Studio Code) set this on the page; it turns ::-webkit-scrollbar off unless a list resets it.
const WEBVIEW_DEFAULT = 'html { scrollbar-color: #79797966 #1f1f1f; }';

async function open(width) {
  const page = await browser.openPage(chrome, server, { width, height: 800, theme: 'vscode-dark' });
  page.onMessage = () => undefined;
  await browser.load(page);
  await page.evaluate(`(() => { Object.entries(${JSON.stringify(THEME)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)); const s = document.createElement('style'); s.textContent = ${JSON.stringify(WEBVIEW_DEFAULT)}; document.head.prepend(s); return true; })()`);
  await page.post({ type: 'composer.session', ...composerSession({ model: 'Sonnet 5.6', modelKey: 'claude-sonnet-5-6', modelRaw: 'claude-sonnet-5-6', ttlSetting: '1h', modes: ['default', 'acceptEdits', 'plan', 'bypassPermissions'] }) });
  const { current, ...picker } = caps.pickerOf(undefined, null);
  void current;
  await page.post({ type: 'composer.capabilities', picker, toggles: caps.togglesOf(undefined, null) });
  await page.post({ type: 'composer.menu', sections: menu.build({ handled: new Set(), facts: { model: 'Sonnet 5.6', effort: 'high', live: true, switches: { workflows: false } } }), version: 'v2.1.348' });
  return page;
}

/**
 * Every measured part of the open popover, as insets from its inner edges: `box` for row boxes, dividers and titles, `lead` and `trail` for a
 * row's first and last laid-out child when the last one is a control (check, value, slider, switch). O(parts).
 */
const MEASURE = `(() => {
  const pop = document.getElementById('cmp-pop'); const p = pop.getBoundingClientRect(); const cs = getComputedStyle(pop);
  const inL = p.left + parseFloat(cs.borderLeftWidth); const inR = p.right - parseFloat(cs.borderRightWidth);
  const shown = (n) => { const b = n.getBoundingClientRect(); return b.width > 0 && getComputedStyle(n).visibility !== 'hidden'; };
  const control = (n) => n.matches('svg, .cmp-slider, .cmp-switch') || (n.matches('.cmp-row-value') && (n.textContent.trim() || n.querySelector('.cmp-slider, .cmp-switch, svg')));
  const parts = [];
  for (const n of pop.querySelectorAll('.cmp-list:not(.cmp-ttl-choices) > [role="option"], .cmp-sep, .cmp-section, .cmp-model-head, .cmp-ttl-head, .cmp-ttl-note, .cmp-ttl-choices, .cmp-version')) {
    const r = n.getBoundingClientRect(); if (!r.width) continue;
    const part = { id: n.id || n.className, box: [r.left - inL, inR - r.right] };
    const kids = [...n.children].filter((k) => shown(k) && !k.classList.contains('cmp-sr'));
    const last = kids[kids.length - 1];
    if (n.getAttribute('role') === 'option' && kids.length > 1 && control(last)) part.inner = [kids[0].getBoundingClientRect().left - inL, inR - last.getBoundingClientRect().right];
    parts.push(part);
  }
  const list = pop.querySelector('.cmp-list');
  return { parts, scrolls: list.scrollHeight > list.clientHeight, gutter: list.offsetWidth - list.clientWidth };
})()`;

/** Opens the popover with `js`, optionally caps its height so its list scrolls, and checks every part. */
async function check(page, width, name, js, { cap = 0, scrolls = false, least = 3 } = {}) {
  await page.evaluate(`(${js}, true)`);
  await page.waitFor("!document.getElementById('cmp-pop').hidden && document.querySelector('#cmp-pop .cmp-list')", { what: name });
  if (cap) await page.evaluate(`(document.getElementById('cmp-pop').style.maxHeight = '${cap}px', true)`);
  await page.frames();
  const m = await page.evaluate(MEASURE);
  const where = `${width} px, ${name}${scrolls ? ' (scrolling)' : ''}`;
  if (name !== 'cache lifetime') assert.equal(m.scrolls, scrolls, `${where}: the list ${scrolls ? 'scrolls' : 'does not scroll'}`);
  if (name !== 'cache lifetime') assert.equal(m.gutter % 2, 0, `${where}: the gutter is on both edges (${m.gutter})`);
  assert.ok(m.parts.length >= least, `${where}: parts to measure (${m.parts.length})`);
  for (const part of m.parts) {
    assert.ok(Math.abs(part.box[0] - part.box[1]) <= TOLERANCE, `${where}: ${part.id} box ${part.box[0].toFixed(1)} left, ${part.box[1].toFixed(1)} right`);
    if (part.inner) assert.ok(Math.abs(part.inner[0] - part.inner[1]) <= TOLERANCE, `${where}: ${part.id} content starts ${part.inner[0].toFixed(1)} from the left, ends ${part.inner[1].toFixed(1)} from the right`);
  }
  await page.evaluate("document.getElementById('cmp-pop').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true");
  return m;
}

for (const width of [320, 600]) {
  test(`${width} px: every composer popover keeps equal left and right insets, with a scrolling and a non-scrolling list, under the webview's scrollbar colours`, { skip }, async () => {
    const page = await open(width);
    try {
      const model = await check(page, width, 'model picker', "document.getElementById('cmp-model').click()");
      assert.ok(model.parts.some((p) => p.inner && p.id === 'cmp-opt-model-sonnet'), 'the check of the current model is measured');
      assert.ok(model.parts.some((p) => p.inner && p.id === 'cmp-opt-effort'), 'the Effort slider is measured');
      assert.ok(model.parts.some((p) => p.id === 'cmp-sep'), 'the divider is measured');
      assert.equal(model.gutter, 10, 'the 5 px bar of the stylesheet applies on both edges, not the classic bar the page-wide scrollbar-color would draw');
      await check(page, width, 'model picker', "document.getElementById('cmp-model').click()", { cap: 200, scrolls: true });
      await check(page, width, 'model versions', "(document.getElementById('cmp-model').click(), document.getElementById('cmp-opt-model-sonnet').click())");
      await check(page, width, 'mode picker', "document.getElementById('cmp-mode').click()");
      await check(page, width, 'mode picker', "document.getElementById('cmp-mode').click()", { cap: 120, scrolls: true });
      const commands = await check(page, width, 'commands menu', "document.getElementById('cmp-cmds').click()", { scrolls: true });
      assert.ok(commands.parts.some((p) => p.inner), 'a value, slider or switch of the commands menu is measured');
      assert.ok(commands.parts.some((p) => p.id === 'cmp-version'), 'the version line is measured');
      await check(page, width, 'commands menu', "(document.getElementById('cmp-cmds').click(), (() => { const f = document.querySelector('#cmp-pop .cmp-filter'); f.value = 'model'; f.dispatchEvent(new Event('input', { bubbles: true })); })())");
      // The footer folds a control into the overflow menu only when it runs out of room.
      if (width === 320) await check(page, width, 'more menu', "document.getElementById('cmp-more').click()", { least: 1 });
      await check(page, width, 'cache lifetime', "document.getElementById('cmp-clock').click()");
    } finally {
      await page.close();
    }
  });
}
