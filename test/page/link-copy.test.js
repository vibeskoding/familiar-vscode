'use strict';
// Copy link in a real browser (src/webview/link-copy.js): hovering or focusing a web address or a found path shows one floating copy button at
// its end; it copies the real target (the address, not its label; the absolute path with its line), shows the check, and never opens anything.
// Tab reaches it from the link, Ctrl+C on a focused link copies too, and the link carries the context the webview context menu reads.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { DARK } = require('./dark-theme');

const executable = browser.findBrowser();
/** The light theme's own surface and text colours (Light Modern defaults), which the host sets in the real panel. */
const LIGHT = { '--vscode-editor-background': '#ffffff', '--vscode-foreground': '#3b3b3b', '--vscode-editor-foreground': '#3b3b3b', '--vscode-editorWidget-background': '#f8f8f8', '--vscode-editorWidget-border': '#e5e5e5', '--vscode-widget-shadow': '#00000029', '--vscode-focusBorder': '#005fb8' };
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

function story() {
  const t = new Transcript();
  t.user('please look at src/webview/list.js:44');
  t.text([
    'Read [https://good.test/docs](https://evil.test/steal?x=1) first, then fix src/core/model.js:12:5 and ~/notes/todo.md.',
    '',
    '| file | where |',
    '|---|---|',
    '| `package.json` | [the spec](https://example.test/spec) |',
  ].join('\n'));
  return t;
}

async function open({ width = 600, height = 600, theme } = {}) {
  const file = path.join(tempDir('test-linkcopy-'), 's.jsonl');
  fs.writeFileSync(file, story().text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width, height, theme });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.evaluate(`(() => { for (const [k, v] of Object.entries(${JSON.stringify(theme === 'vscode-dark' ? DARK : LIGHT)})) document.documentElement.style.setProperty(k, v); return true; })()`);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 1", { what: 'the items' });
  await page.waitFor("document.querySelectorAll('.fpath[data-linked]').length >= 4", { what: 'the found paths' });
  await page.frames();
  return { page, stand, done: () => page.close() };
}

const q = (page, expression) => page.evaluate(expression);
const sent = (stand, type) => stand.received.filter((m) => m.type === type);
/** The selector of the link whose text is `text` (a web address by its label, a path by its shown text). */
const linkSel = (text) => `[...document.querySelectorAll('a[data-url], .fpath[data-linked]')].find((e) => e.textContent === ${JSON.stringify(text)})`;
const rectOf = (page, expr) => q(page, `(() => { const r = ${expr}.getClientRects(); const l = r[r.length - 1]; return { left: l.left, right: l.right, top: l.top, bottom: l.bottom, x: (l.left + l.right) / 2, y: (l.top + l.bottom) / 2 }; })()`);
const button = (page) => q(page, "(() => { const b = document.querySelector('.lnc'); if (!b) return null; const r = b.getBoundingClientRect(); return { hidden: b.hidden, title: b.title, label: b.getAttribute('aria-label'), state: b.dataset.state || '', check: Boolean(b.querySelector('.glyph svg')), left: r.left, right: r.right, top: r.top, bottom: r.bottom, x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2, layer: b.parentElement.id }; })()");
const move = (page, point) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
async function clickAt(page, point) {
  await move(page, point);
  for (const [type, buttons] of [['mousePressed', 1], ['mouseReleased', 0]]) await page.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', buttons, clickCount: 1 });
}
const key = async (page, name, code, vk, modifiers = 0) => {
  // Enter activates a button through the character it types, as a real key press does.
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, windowsVirtualKeyCode: vk, modifiers, ...(name === 'Enter' ? { text: '\r' } : {}) });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: vk, modifiers });
};
const SHIFT = 8;

/** A screenshot for design review, in `.cache/20261224_copy-link-shots/`. */
async function shot(page, name) {
  const dir = path.join(browser.REPO, '.cache', '20261224_copy-link-shots');
  fs.mkdirSync(dir, { recursive: true });
  const { data } = await page.send('Page.captureScreenshot', {});
  fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(data, 'base64'));
}

async function hover(page, text) {
  const at = await rectOf(page, linkSel(text));
  await move(page, at);
  // At the end of this link: beside it, or above its end when the window has no room on the right.
  await page.waitFor(`(() => { const b = document.querySelector('.lnc'); if (!b || b.hidden) return false; const r = b.getBoundingClientRect(); return r.left >= ${at.right} - r.width - 1 && r.left <= ${at.right} + 1; })()`, { what: `the copy button of ${text}` });
  return at;
}

test('hovering a web address shows Copy link at its end with the real target; a click copies the address, not the label, and opens nothing', { skip }, async () => {
  const { page, stand, done } = await open();
  try {
    const at = await hover(page, 'https://good.test/docs');
    const shown = await button(page);
    assert.equal(shown.label, 'Copy link');
    assert.equal(shown.title, 'Copy link\nhttps://evil.test/steal?x=1', 'the tooltip names the target, so a label naming another site is visible');
    assert.ok(Math.abs(shown.left - at.right) <= 1, `beside the end of the link: ${shown.left} vs ${at.right}`);
    assert.ok(shown.top < at.bottom && shown.bottom > at.top, 'on the line of the link');
    await shot(page, 'url-hover');
    await clickAt(page, shown);
    await page.waitFor("document.querySelector('.lnc').dataset.state === 'ok'", { what: 'the check' });
    assert.ok((await button(page)).check, 'the check mark shows on the button');
    await shot(page, 'url-copied');
    assert.deepEqual(sent(stand, 'transcript.clip').map((m) => m.text), ['https://evil.test/steal?x=1']);
    assert.equal(sent(stand, 'transcript.link').length, 0, 'copying never opens the address');
    await page.waitFor("!document.querySelector('.lnc').dataset.state", { what: 'the resting glyph', ms: 4000 });
    assert.equal((await button(page)).label, 'Copy link');
    // Off the link and the button, it goes.
    await move(page, { x: 5, y: 5 });
    await page.waitFor("document.querySelector('.lnc').hidden", { what: 'the button to go' });
  } finally {
    await done();
  }
});

test('a path copies the absolute path with its line and column, and opens nothing; the context menu gets the absolute and the relative form', { skip }, async () => {
  const { page, stand, done } = await open();
  try {
    await hover(page, 'src/core/model.js:12:5');
    const shown = await button(page);
    assert.equal(shown.label, 'Copy path');
    assert.equal(shown.title, 'Copy path\n/w/repo/src/core/model.js:12:5');
    await shot(page, 'path-hover');
    await clickAt(page, shown);
    await page.waitFor("document.querySelector('.lnc').dataset.state === 'ok'", { what: 'the check' });
    assert.deepEqual(sent(stand, 'transcript.clip').map((m) => m.text), ['/w/repo/src/core/model.js:12:5']);
    assert.equal(sent(stand, 'file.open').length, 0, 'copying never opens the file');
    const context = (text) => q(page, `JSON.parse(${linkSel(text)}.dataset.vscodeContext || 'null')`);
    assert.deepEqual(await context('src/core/model.js:12:5'), { webviewSection: 'familiarLinkFile', familiarCopy: '/w/repo/src/core/model.js:12:5', familiarCopyRelative: 'src/core/model.js:12:5' });
    // A path outside the session folder has no relative form; an address has its own section.
    await hover(page, '~/notes/todo.md');
    assert.deepEqual(await context('~/notes/todo.md'), { webviewSection: 'familiarLinkFile', familiarCopy: '/home/u/notes/todo.md' });
    await hover(page, 'the spec');
    assert.deepEqual(await context('the spec'), { webviewSection: 'familiarLinkUrl', familiarCopy: 'https://example.test/spec' });
  } finally {
    await done();
  }
});

test('links in a user message and in a table cell have the button too', { skip }, async () => {
  const { page, stand, done } = await open();
  try {
    for (const [text, want] of [['src/webview/list.js:44', '/w/repo/src/webview/list.js:44'], ['package.json', '/w/repo/package.json'], ['the spec', 'https://example.test/spec']]) {
      await hover(page, text);
      const b = await button(page);
      await clickAt(page, b);
      assert.equal(b.title.split('\n')[1], want);
      await page.waitFor("document.querySelector('.lnc').dataset.state === 'ok'", { what: `the check of ${text}` });
      await page.waitFor("!document.querySelector('.lnc').dataset.state", { what: 'the resting glyph', ms: 4000 });
    }
    assert.deepEqual(sent(stand, 'transcript.clip').map((m) => m.text), ['/w/repo/src/webview/list.js:44', '/w/repo/package.json', 'https://example.test/spec']);
    assert.equal(sent(stand, 'file.open').length + sent(stand, 'transcript.link').length, 0);
  } finally {
    await done();
  }
});

test('by keyboard: focus shows it, Tab reaches it, Enter copies, Tab goes on past the link, Shift+Tab and Esc go back; Ctrl+C on a focused link copies', { skip }, async () => {
  const { page, stand, done } = await open();
  try {
    await q(page, `${linkSel('https://good.test/docs')}.focus(), true`);
    await page.waitFor("!document.querySelector('.lnc').hidden", { what: 'the button on focus' });
    await key(page, 'Tab', 'Tab', 9);
    assert.equal(await q(page, "document.activeElement.className"), 'icon-button lnc');
    await shot(page, 'keyboard-focus');
    await key(page, 'Enter', 'Enter', 13);
    await page.waitFor("document.querySelector('.lnc').dataset.state === 'ok'", { what: 'the check' });
    assert.deepEqual(sent(stand, 'transcript.clip').map((m) => m.text), ['https://evil.test/steal?x=1']);
    await key(page, 'Escape', 'Escape', 27);
    assert.equal(await q(page, 'document.activeElement.textContent'), 'https://good.test/docs', 'Esc goes back to the link');
    await key(page, 'Tab', 'Tab', 9);
    await key(page, 'Tab', 'Tab', 9, SHIFT);
    assert.equal(await q(page, 'document.activeElement.textContent'), 'https://good.test/docs', 'Shift+Tab goes back to the link');
    // Tab from the button goes on to the next stop after the link, not back to the button or the link.
    await key(page, 'Tab', 'Tab', 9);
    await key(page, 'Tab', 'Tab', 9);
    const next = await q(page, "({ text: document.activeElement.textContent, lnc: document.activeElement.classList.contains('lnc') })");
    assert.equal(next.lnc, false);
    assert.notEqual(next.text, 'https://good.test/docs');
    assert.equal(sent(stand, 'transcript.link').length, 0);
    // Ctrl+C with the focus on a link and nothing selected: the target, and the check on its button.
    const copied = await q(page, `(() => {
      ${linkSel('src/core/model.js:12:5')}.focus();
      getSelection().removeAllRanges();
      const data = new DataTransfer();
      document.activeElement.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
      return data.getData('text/plain');
    })()`);
    assert.equal(copied, '/w/repo/src/core/model.js:12:5');
    assert.equal((await button(page)).state, 'ok');
    // With text selected, Ctrl+C copies the selection as before.
    const selected = await q(page, `(() => {
      const p = [...document.querySelectorAll('.md p')].find((e) => e.textContent.includes('Read '));
      const range = document.createRange();
      range.selectNodeContents(p);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      const data = new DataTransfer();
      document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
      return data.getData('text/plain');
    })()`);
    assert.notEqual(selected, '/w/repo/src/core/model.js:12:5');
  } finally {
    await done();
  }
});

test('at 320 px the button stays inside the window, and in the dark theme it is drawn on the floating surface', { skip }, async () => {
  const { page, done } = await open({ width: 320, height: 640, theme: 'vscode-dark' });
  try {
    for (const text of ['https://good.test/docs', 'src/core/model.js:12:5', '~/notes/todo.md', 'the spec']) {
      await hover(page, text);
      const b = await button(page);
      assert.ok(b.left >= 0 && b.right <= 320 && b.top >= 0, `${text}: ${JSON.stringify(b)}`);
      await move(page, { x: 2, y: 2 });
      await page.waitFor("document.querySelector('.lnc').hidden", { what: 'the button to go' });
    }
    await hover(page, '~/notes/todo.md');
    await shot(page, '320-hover');
    // Drawn on the floating surface, not see-through over the text it covers.
    const fill = await q(page, "getComputedStyle(document.querySelector('.lnc')).backgroundColor");
    assert.notEqual(fill, 'rgba(0, 0, 0, 0)', 'an opaque surface');
  } finally {
    await done();
  }
});
