'use strict';
// The right half of the composer footer and the box in a real browser (contract 0.4: LC-071 to LC-074, LC-080 to LC-083, LC-217, FC-CMP-10,
// FC-CMP-11, FC-CMP-17): the clock glyph and minutes, the shield and the full mode name, the send arrow and the stop square, the box height and
// the focus border. A dark theme is stood in by custom properties set on the page. Set FAMILIAR_SHOT_DIR to also write the screenshots.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const browser = require('./browser');
const { composerSession } = require('../support/composer-session');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

const DARK = {
  '--vscode-foreground': '#cccccc', '--vscode-editor-background': '#1f1f1f', '--vscode-panel-border': '#2b2b2b', '--vscode-widget-border': '#313131',
  '--vscode-icon-foreground': '#cccccc', '--vscode-toolbar-hoverBackground': '#5a5d5e50', '--vscode-focusBorder': '#0078d4',
  '--vscode-descriptionForeground': '#9d9d9d', '--vscode-input-background': '#313131', '--vscode-input-border': '#3c3c3c',
  '--vscode-input-placeholderForeground': '#989898', '--vscode-inputValidation-errorBorder': '#be1100', '--vscode-errorForeground': '#f85149',
  '--vscode-button-background': '#0078d4', '--vscode-button-foreground': '#ffffff', '--vscode-button-hoverBackground': '#026ec1',
  '--vscode-charts-orange': '#d18616', '--vscode-progressBar-background': '#0e70c0', '--vscode-font-family': 'sans-serif', '--vscode-font-size': '13px',
  '--vscode-editorWidget-background': '#202020', '--vscode-quickInput-background': '#222222', '--vscode-list-hoverBackground': '#2a2d2e',
};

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

// The box's edge in a dark theme (owner, 2026-12-24): Familiar's orange #FF9A1F at 30 % at rest and 55 % with focus, the same in every permission mode.
const REST = 'color(srgb 1 0.603922 0.121569 / 0.3)';
const FOCUS = 'color(srgb 1 0.603922 0.121569 / 0.55)';
const SESSION = (extra = {}) => ({
  type: 'composer.session',
  ...composerSession({ mode: 'bypassPermissions', modes: ['default', 'acceptEdits', 'plan', 'bypassPermissions', 'auto'], modeNext: 'auto', clock: { visible: true, state: 'warm', minutes: 60 }, ...extra }),
});

async function open(width, theme = 'vscode-dark', extraClass = '') {
  const page = await browser.openPage(chrome, server, { width, height: 260, theme });
  page.onMessage = () => {};
  // Colours are read at once: reduced motion ends the hover and border transitions of motion.css, so no reading is taken mid-fade.
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await browser.load(page);
  await page.waitFor("document.getElementById('cmp-box') && window.familiarComposerLogic", { what: 'the composer' });
  if (extraClass) await q(page, `document.body.classList.add(${JSON.stringify(extraClass)}), true`);
  await page.evaluate(`(() => { const v = ${JSON.stringify(DARK)}; for (const k in v) document.documentElement.style.setProperty(k, v[k]); document.body.style.background = '#1f1f1f'; return true; })()`);
  return page;
}

const q = (page, expression) => page.evaluate(expression);
const glyph = (page, id) => q(page, `document.querySelector('#${id} use').getAttribute('href')`);
const rect = (page, id) => q(page, `(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 }; })()`);
const visible = (page, selector) => q(page, `(() => { const e = document.querySelector('${selector}'); return Boolean(e) && getComputedStyle(e).display !== 'none' && !e.closest('[hidden]'); })()`);

async function shot(page, width, name) {
  if (!process.env.FAMILIAR_SHOT_DIR) return;
  const box = await q(page, "(() => { const r = document.getElementById('composer-region').getBoundingClientRect(); return { y: r.top - 8, h: r.height + 16 }; })()");
  const { data } = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: Math.max(0, box.y), width, height: box.h, scale: 2 } });
  fs.writeFileSync(path.join(process.env.FAMILIAR_SHOT_DIR, name), Buffer.from(data, 'base64'));
}

test('bypass at 900 px: clock glyph and 60m, crossed shield with the full name, arrow-up send, box 75 to 77 high', { skip }, async () => {
  const page = await open(900);
  await page.post(SESSION());
  await page.frames();
  assert.equal(await glyph(page, 'cmp-clock'), '#ci-clock');
  assert.equal(await q(page, "document.getElementById('cmp-clock-text').textContent"), '60m');
  assert.equal(await q(page, "getComputedStyle(document.getElementById('cmp-clock-text')).color"), 'rgb(152, 152, 153)', 'minutes: the fixed dark ink');
  assert.equal(await q(page, "document.getElementById('cmp-mode-name').textContent"), 'Bypass permissions');
  assert.equal(await visible(page, '#cmp-mode-name'), true);
  assert.equal(await visible(page, '#cmp-mode-short'), false);
  assert.equal(await visible(page, '#cmp-mode .icon-off'), true);
  assert.equal(await visible(page, '#cmp-mode .icon:not(.icon-off)'), false);
  assert.equal(await q(page, "getComputedStyle(document.getElementById('cmp-mode')).color"), 'rgb(255, 177, 176)');
  assert.equal(await glyph(page, 'cmp-send'), '#ci-arrow-up');
  assert.deepEqual(await rect(page, 'cmp-send'), { w: 26, h: 26 });
  assert.equal(await q(page, "getComputedStyle(document.getElementById('cmp-send')).color"), 'rgb(182, 73, 81)', 'arrow');
  assert.equal(await q(page, "getComputedStyle(document.getElementById('cmp-send')).backgroundColor"), 'rgb(64, 40, 42)', 'the tinted fill');
  const box = await rect(page, 'cmp-box');
  assert.ok(box.h >= 75 && box.h <= 77, `box height ${box.h}`);
  await shot(page, 900, 'cmpR-900-bypass.png');
  await page.close();
});

test('in bypass the border is the faint orange hairline, a step stronger with focus; the label and the crossed shield still say bypass', { skip }, async () => {
  const page = await open(900);
  await page.post(SESSION());
  await page.frames();
  const border = () => q(page, "getComputedStyle(document.getElementById('cmp-box')).borderTopColor");
  assert.equal(await border(), REST);
  await q(page, "document.getElementById('cmp-text').focus(), true");
  await page.frames();
  assert.equal(await border(), FOCUS);
  assert.equal(await q(page, "getComputedStyle(document.getElementById('cmp-mode')).color"), 'rgb(255, 177, 176)', 'the bypass ink on the mode label');
  assert.equal(await visible(page, '#cmp-mode .icon-off'), true, 'the crossed shield');
  assert.equal(await q(page, "document.getElementById('cmp-mode-name').textContent"), 'Bypass permissions');
  await shot(page, 900, 'cmpR-900-bypass-focus.png');
  await page.close();
});

test('another mode keeps the plain shield and its own full name', { skip }, async () => {
  const page = await open(900);
  await page.post(SESSION({ mode: 'plan', clock: { visible: true, state: 'cooling', minutes: 2 } }));
  await page.frames();
  assert.equal(await q(page, "document.getElementById('cmp-mode-name').textContent"), 'Plan only');
  assert.equal(await visible(page, '#cmp-mode .icon-off'), false);
  assert.equal(await visible(page, '#cmp-mode .icon:not(.icon-off)'), true);
  assert.equal(await q(page, "document.getElementById('cmp-clock-text').textContent"), '2m');
  await page.close();
});

test('FC-CMP-17: a cold clock says "cold" and is named "Prompt cache expired"; a warm one shows minutes', { skip }, async () => {
  const page = await open(900);
  try {
    await page.post(SESSION({ clock: { visible: true, state: 'cold', minutes: 0 } }));
    await page.frames();
    assert.equal(await q(page, "document.getElementById('cmp-clock-text').textContent"), 'cold');
    assert.equal(await q(page, "document.getElementById('cmp-clock').getAttribute('aria-label')"), 'Prompt cache expired');
    assert.equal(await visible(page, '#cmp-clock'), true);
    await page.post(SESSION({ clock: { visible: true, state: 'warm', minutes: 4 } }));
    await page.frames();
    assert.equal(await q(page, "document.getElementById('cmp-clock').getAttribute('aria-label')"), 'Prompt cache: 4 minutes left');
  } finally {
    await page.close();
  }
});

test('FC-CMP-07: the ring follows the threshold the host sends (default: every level) and the popover shows percent, figures and the compact action', { skip }, async () => {
  const page = await open(900);
  try {
    await page.post(SESSION({ tokens: { used: 0, limit: 200000 } }));
    await page.frames();
    assert.equal(await visible(page, '#cmp-ring'), true, '0 % shows by default');
    await page.post(SESSION({ tokens: { used: 60000, limit: 200000 }, ringAt: 50 }));
    await page.frames();
    assert.equal(await visible(page, '#cmp-ring'), false, '30 % is below a threshold of 50');
    await page.post(SESSION({ tokens: { used: 60000, limit: 200000 }, ringAt: 25 }));
    await page.frames();
    assert.equal(await visible(page, '#cmp-ring'), true, '30 % passes a threshold of 25');
    await page.post(SESSION({ tokens: { used: 60000, limit: 200000 }, ringAt: 31 }));
    await page.frames();
    assert.equal(await visible(page, '#cmp-ring'), false, '30 % is below 31');
    await page.post(SESSION({ tokens: { used: 1000, limit: 200000 }, ringAt: 0 }));
    await page.frames();
    assert.equal(await visible(page, '#cmp-ring'), true, 'threshold 0 always shows it');
    await page.post(SESSION({ tokens: { used: 1200000, limit: 1000000 }, ringAt: 0 }));
    await page.frames();
    await page.evaluate("document.getElementById('cmp-ring').click(), true");
    await page.frames();
    const pop = await q(page, "document.getElementById('cmp-pop').innerText");
    assert.match(pop, /100% of context used/);
    assert.match(pop, /1\.2M of 1M tokens/);
    assert.match(pop, /Compact now/);
  } finally {
    await page.close();
  }
});

test('cache lifetime: the clock is a button that keeps its look and opens the popover by click and by Enter; the choices post only 5m or 1h; Esc closes', { skip }, async () => {
  const page = await open(900);
  try {
    await page.post(SESSION({ clock: { visible: true, state: 'warm', minutes: 42, ttl: '1h' }, ttlSupported: true, ttlSetting: null, ttlLocked: false }));
    await page.frames();
    const look = await q(page, "(() => { const c = document.getElementById('cmp-clock'); const s = getComputedStyle(c); const r = c.getBoundingClientRect(); return { tag: c.tagName, bg: s.backgroundColor, border: s.borderTopWidth, h: Math.round(r.height), glyph: c.querySelector('use').getAttribute('href'), text: document.getElementById('cmp-clock-text').textContent, popup: c.getAttribute('aria-haspopup') }; })()");
    assert.deepEqual(look, { tag: 'BUTTON', bg: 'rgba(0, 0, 0, 0)', border: '0px', h: look.h, glyph: '#ci-clock', text: '42m', popup: 'true' });
    assert.ok(look.h <= 24, `the clock is no taller than a footer button (${look.h})`);
    await q(page, "document.getElementById('cmp-clock').click(), true");
    await page.frames();
    assert.equal(await visible(page, '#cmp-pop'), true);
    const text = await q(page, "document.getElementById('cmp-pop').innerText");
    assert.match(text, /Now: 1 hour/);
    assert.match(text, /5 minutes/);
    assert.match(text, /1 hour/);
    assert.match(text, /Applies from the next request/);
    const box = await q(page, "(() => { const p = document.getElementById('cmp-pop').getBoundingClientRect(); const f = document.getElementById('cmp-footer').getBoundingClientRect(); return { above: p.bottom <= f.top + 1, inside: p.left >= 0 && p.right <= innerWidth }; })()");
    assert.deepEqual(box, { above: true, inside: true });
    await q(page, "document.getElementById('cmp-pop').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true");
    await page.frames();
    assert.equal(await visible(page, '#cmp-pop'), false);
    await q(page, "document.getElementById('cmp-clock').focus(), true");
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await page.frames();
    assert.equal(await visible(page, '#cmp-pop'), true, 'Enter on the focused clock opens it');
    await page.post(SESSION({ clock: { visible: true, state: 'warm', minutes: 42, ttl: '1h' }, ttlSupported: false }));
    await page.frames();
    assert.equal(await q(page, "document.querySelectorAll('#cmp-pop [role=option]').length"), 0, 'a CLI that cannot choose shows no choices');
    assert.match(await q(page, "document.getElementById('cmp-pop').innerText"), /needs 2\.1\.242 or later/);
  } finally {
    await page.close();
  }
});

test('working: the clock stays and Stop replaces Send as a filled square, solid coral with a dark square (LC-261)', { skip }, async () => {
  const page = await open(900);
  await page.post(SESSION({ working: true, clock: { visible: true, state: 'warm', minutes: 4 } }));
  await page.frames();
  assert.equal(await visible(page, '#cmp-clock'), true);
  assert.equal(await q(page, "document.getElementById('cmp-clock-text').textContent"), '4m');
  assert.equal(await q(page, "document.getElementById('cmp-clock').getAttribute('aria-label')"), 'Prompt cache: 4 minutes left');
  await page.post(SESSION({ working: true, clock: { visible: true, state: 'warm', minutes: 60 } }));
  await page.frames();
  assert.equal(await q(page, "document.getElementById('cmp-clock-text').textContent"), '60m');
  assert.equal(await q(page, "document.getElementById('cmp-clock').getAttribute('aria-label')"), 'Prompt cache: 60 minutes left');
  assert.equal(await q(page, "document.getElementById('cmp-clock').dataset.state"), 'warm');
  await page.post(SESSION({ working: true, clock: { visible: true, state: 'warm', minutes: 4 } }));
  await page.frames();
  assert.equal(await visible(page, '#cmp-send'), false);
  assert.equal(await glyph(page, 'cmp-stop'), '#ci-stop-fill');
  assert.deepEqual(await rect(page, 'cmp-stop'), { w: 26, h: 26 });
  assert.equal(await q(page, "getComputedStyle(document.getElementById('cmp-stop')).color"), 'rgb(18, 19, 20)');
  assert.equal(await q(page, "getComputedStyle(document.getElementById('cmp-stop')).backgroundColor"), 'rgb(247, 92, 102)');
  assert.equal(await q(page, "getComputedStyle(document.querySelector('#cmp-stop .icon')).width"), '12px');
  await shot(page, 900, 'cmpR-900-working.png');
  await page.close();
});

test('narrow footer at 400 px: nothing overflows the box; the mode takes its short name', { skip }, async () => {
  const page = await open(400);
  await page.post(SESSION());
  await page.frames();
  const fits = () => q(page, "(() => { const f = document.getElementById('cmp-footer'); return f.scrollWidth <= f.clientWidth; })()");
  assert.equal(await fits(), true);
  assert.equal(await q(page, "document.getElementById('cmp-mode').dataset.short"), 'true');
  assert.equal(await q(page, "document.getElementById('cmp-mode-short').textContent"), 'Bypass');
  assert.equal(await visible(page, '#cmp-mode-short'), true);
  assert.equal(await visible(page, '#cmp-mode-name'), false);
  await shot(page, 400, 'cmpR-400-bypass.png');
  await page.close();
});

test('unfocused bypass draws the resting hairline; typed text enables Send; the chips row (ring, agents) keeps the 12 px footer text', { skip }, async () => {
  const page = await open(900);
  await page.post(SESSION({ tokens: { used: 150000, limit: 200000 }, agents: 1 }));
  await page.frames();
  assert.equal(await q(page, "getComputedStyle(document.getElementById('cmp-box')).borderTopColor"), REST);
  await shot(page, 900, 'cmpR-900-bypass-unfocused-chips.png');
  for (const id of ['cmp-model-name', 'cmp-model-effort', 'cmp-mode-name', 'cmp-clock-text']) assert.equal(await q(page, `getComputedStyle(document.getElementById('${id}')).fontSize`), '12px', id);
  await q(page, "(() => { const t = document.getElementById('cmp-text'); t.focus(); t.value = 'Fix the parser'; t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()");
  await page.frames();
  assert.equal(await q(page, "document.getElementById('cmp-send').getAttribute('aria-disabled')"), 'false');
  await shot(page, 900, 'cmpR-900-bypass-typed.png');
  await page.close();
});

test('colour pass: under a dark theme the bypass roles are the measured values; under a light theme and high contrast they stay the theme variables; the focused edge is the orange hairline (the focus colour in high contrast)', { skip }, async () => {
  const roles = (page) => q(page, `(() => { const c = (id, p) => getComputedStyle(document.getElementById(id))[p]; return [c('cmp-mode', 'color'), c('cmp-send', 'color'), c('cmp-send', 'backgroundColor'), c('cmp-clock-text', 'color'), c('cmp-box', 'borderTopColor'), getComputedStyle(document.getElementById('cmp-text'), '::placeholder').color]; })()`);
  for (const [theme, expected] of [
    ['vscode-dark', ['rgb(255, 177, 176)', 'rgb(182, 73, 81)', 'rgb(64, 40, 42)', 'rgb(152, 152, 153)', FOCUS, 'rgb(152, 152, 153)']],
    ['vscode-light', ['rgb(248, 81, 73)', 'rgb(248, 81, 73)', 'rgba(0, 0, 0, 0)', 'rgb(157, 157, 157)', 'color(srgb 0.729412 0.423529 0 / 0.55)', 'rgb(152, 152, 152)']],
    ['vscode-dark+hc', ['rgb(248, 81, 73)', 'rgb(248, 81, 73)', 'rgba(0, 0, 0, 0)', 'rgb(157, 157, 157)', 'rgb(0, 120, 212)', 'rgb(152, 152, 152)']],
  ]) {
    const page = await open(900, theme === 'vscode-dark+hc' ? 'vscode-dark' : theme, theme === 'vscode-dark+hc' ? 'vscode-high-contrast' : '');
    await page.post(SESSION());
    await q(page, "document.getElementById('cmp-text').focus(), true");
    await page.frames();
    assert.deepEqual(await roles(page), expected, theme);
    await page.close();
  }
});
