'use strict';
// The jump-to-latest button is one circle (owner bug: on hover the translucent toolbar colour replaced the fill, so the transcript showed through and the button
// looked like a larger muddy disc). Rules, reusable by the mobile app: one circle of equal width and height; an opaque fill in every state; hover and pressed only
// lay a colour over that fill; no shadow, outline or pseudo-element paints outside the resting box; the focus ring is the contract's 1 px at offset 0.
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
const DARK = {
  '--vscode-font-family': 'system-ui, sans-serif', '--vscode-font-size': '13px', '--vscode-editor-font-family': 'monospace',
  '--vscode-foreground': '#cccccc', '--vscode-editor-background': '#1f1f1f', '--vscode-descriptionForeground': '#9d9d9d',
  '--vscode-icon-foreground': '#c5c5c5', '--vscode-panel-border': '#2b2b2b', '--vscode-editorWidget-background': '#202020',
  '--vscode-editorWidget-border': '#454545', '--vscode-focusBorder': '#0078d4', '--vscode-input-background': '#313131',
  '--vscode-quickInput-background': '#222222', '--vscode-toolbar-hoverBackground': '#5a5d5e50', '--vscode-toolbar-activeBackground': '#63666750',
};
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
  cleanup();
});

async function open(width = 600, height = 600) {
  const t = new Transcript();
  t.user('first');
  for (let i = 0; i < 30; i += 1) t.text(`Answer ${i}. ${'A line of the reply that is long enough to wrap. '.repeat(3)}`);
  const file = path.join(tempDir('test-page-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width, height, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.evaluate(`(() => { const v = ${JSON.stringify(DARK)}; for (const k in v) document.documentElement.style.setProperty(k, v[k]); document.body.style.background = '#1f1f1f'; return true; })()`);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  await page.waitFor('window.familiarComposer', { what: 'the composer' });
  // Away from the end, so the button shows by the page's own rule.
  await page.evaluate('document.getElementById("tx-scroller").scrollTop = 0, true');
  await page.waitFor('!document.getElementById("tx-latest").hidden', { what: 'the jump button' });
  await page.waitFor('document.getAnimations().length === 0', { what: 'the enter animation to end' });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
  await page.frames();
  return page;
}

const STYLE = `(() => {
  const b = document.getElementById('tx-latest');
  const s = getComputedStyle(b);
  const r = b.getBoundingClientRect();
  const pseudo = ['::before', '::after'].map((p) => { const c = getComputedStyle(b, p); return { content: c.content, width: c.width, height: c.height }; });
  return { w: r.width, h: r.height, left: r.left, top: r.top, radius: s.borderTopLeftRadius, bgColor: s.backgroundColor, bgImage: s.backgroundImage, shadow: s.boxShadow, outline: s.outlineStyle + ' ' + s.outlineWidth + ' ' + s.outlineOffset, border: s.borderTopWidth, transform: s.transform, scale: s.scale, pseudo, label: b.getAttribute('aria-label'), iconW: b.querySelector('svg').getBoundingClientRect().width };
})()`;
const style = async (page) => { await page.frames(); return page.evaluate(STYLE); };

async function shot(page, name) {
  const dir = process.env.FAMILIAR_SHOTS_DIR;
  if (!dir) return;
  const r = JSON.parse(await page.evaluate("JSON.stringify((() => { const b = document.getElementById('tx-latest').getBoundingClientRect(); return { x: b.left - 20, y: b.top - 20, w: b.width + 40, h: b.height + 40 }; })())"));
  const { data } = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: r.x, y: r.y, width: r.w, height: r.h, scale: 4 } });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `jump-${name}.png`), Buffer.from(data, 'base64'));
}

const centre = async (page) => JSON.parse(await page.evaluate("JSON.stringify((() => { const b = document.getElementById('tx-latest').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })())"));

test('one circle in every state: equal width and height, round, opaque fill, no shadow, nothing painted outside the resting box', { skip }, async () => {
  const page = await open();
  try {
    const rest = await style(page);
    await shot(page, 'rest');
    assert.ok(Math.abs(rest.w - rest.h) < 0.05, 'a circle: equal width and height');
    assert.equal(rest.radius, '50%');
    assert.equal(rest.bgColor, 'rgb(34, 34, 34)', 'the popovers\' surface, opaque');
    assert.equal(rest.shadow, 'none');
    assert.equal(rest.border, '1px');
    assert.equal(rest.iconW, 16, 'a 16 px arrow');
    assert.ok(Math.abs(rest.w - 29) < 0.5, 'the token size');
    assert.ok(rest.label && rest.label.length > 0, 'an accessible name');
    for (const p of rest.pseudo) assert.equal(p.content, 'none', 'no pseudo-element paints');

    const { x, y } = await centre(page);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    const hover = await style(page);
    await shot(page, 'hover');
    assert.equal(await page.evaluate('document.getElementById("tx-latest").matches(":hover")'), true);
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    const pressed = await style(page);
    await shot(page, 'pressed');
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
    // A key press first, so the focus that follows counts as keyboard focus (:focus-visible).
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Shift', code: 'ShiftLeft' });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Shift', code: 'ShiftLeft' });
    await page.evaluate('document.getElementById("tx-latest").focus(), true');
    const focus = await style(page);
    await shot(page, 'focus');

    for (const [name, s] of [['hover', hover], ['pressed', pressed], ['focus', focus]]) {
      assert.equal(s.bgColor, rest.bgColor, `${name}: the fill stays opaque and the same`);
      assert.equal(s.shadow, 'none', `${name}: no shadow`);
      assert.deepEqual([s.left, s.top, s.w, s.h], [rest.left, rest.top, rest.w, rest.h], `${name}: the box does not grow or move`);
      assert.equal(s.transform, 'none', `${name}: no transform`);
      assert.equal(s.scale, 'none', `${name}: no scale`);
      for (const p of s.pseudo) assert.equal(p.content, 'none', `${name}: no pseudo-element paints`);
    }
    assert.match(hover.bgImage, /linear-gradient/, 'hover lays the toolbar colour over the fill');
    assert.notEqual(pressed.bgImage, hover.bgImage, 'pressed has its own colour');
    assert.equal(focus.outline, 'solid 1px 0px', 'the focus ring is the contract\'s 1 px at offset 0');
  } finally {
    await page.close();
  }
});

test('the text under the button never shows through it: the hovered fill is the opaque surface under the toolbar colour', { skip }, async () => {
  const page = await open();
  try {
    const { x, y } = await centre(page);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await page.frames();
    const m = await page.evaluate(`(() => { const s = getComputedStyle(document.getElementById('tx-latest')); return { alpha: s.backgroundColor, repeat: s.backgroundRepeat }; })()`);
    assert.match(m.alpha, /^rgb\(/, 'the background colour has no alpha');
  } finally {
    await page.close();
  }
});

test('the button keeps clear of the dock: its bottom edge is above the dock top by the gap, and it is reachable by keyboard', { skip }, async () => {
  const page = await open();
  try {
    const m = JSON.parse(await page.evaluate("JSON.stringify((() => { const b = document.getElementById('tx-latest').getBoundingClientRect(); return { bottom: b.bottom, dock: document.getElementById('dock').getBoundingClientRect().top, tab: document.getElementById('tx-latest').tabIndex, disabled: document.getElementById('tx-latest').disabled }; })())"));
    assert.ok(m.bottom <= m.dock - 8, `the button (bottom ${m.bottom}) is above the dock (top ${m.dock}) by its gap`);
    assert.equal(m.tab, 0);
    assert.equal(m.disabled, false);
  } finally {
    await page.close();
  }
});
