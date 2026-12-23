'use strict';
// Links of the transcript in a real browser (owner request 2026-12-22): a plain click opens nothing and can still select; Ctrl+click (Cmd+click on
// macOS) and Enter open; holding the modifier shows the pointer; a folder and a file are told apart; a path created later becomes a link.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');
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
  server = await browser.startServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

const REPLY = 'Folder `src/vscode`, file `src/core/model.js`, gone `src/nope/x`, plain `npm test`, site [docs](https://example.test/d), mention below.';
const ALT = 1;
const OPEN = browser.LINK.bit;
const OTHER = browser.LINK.otherBit;

async function open({ platform } = {}) {
  const t = new Transcript();
  t.user('see @src/core/model.js now');
  t.text(REPLY);
  const file = path.join(tempDir('test-codelinks-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const states = { 'src/vscode': 'dir', 'src/nope/x': 'missing' };
  const stand = new StandIn({ file, states });
  const page = await browser.openPage(chrome, server, { width: 700, height: 600 });
  if (platform) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(navigator, 'platform', { get: () => ${JSON.stringify(platform)} });` });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.fpath[data-linked]').length === 3", { what: 'the links' });
  await page.frames();
  return { page, stand, states, done: () => page.close() };
}

const opened = (stand) => stand.received.filter((m) => m.type === 'file.open' || m.type === 'transcript.link').map((m) => m.path || m.url);
const FILE = "document.querySelector('code.fpath[data-path=\"src/core/model.js\"]')";
const URL_LINK = "document.querySelector('.md a[data-url]')";

/** A real pointer click at the centre of the element, with the modifier bits of the DevTools protocol. */
async function press(page, expression, modifiers = 0) {
  const { x, y } = await page.evaluate(`(() => { const r = ${expression}.getClientRects()[0]; return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, modifiers });
  await page.frames();
}

test('a plain click opens nothing; Ctrl+click opens a path, a folder and an address; Cmd and Alt do not', { skip }, async () => {
  const { page, stand, done } = await open();
  try {
    for (const target of [FILE, URL_LINK]) for (const modifiers of [0, OTHER, ALT]) await press(page, target, modifiers);
    assert.deepEqual(opened(stand), []);
    await press(page, FILE, OPEN);
    await press(page, "document.querySelector('code.fpath[data-linked=dir]')", OPEN);
    await press(page, URL_LINK, OPEN);
    assert.deepEqual(opened(stand), ['src/core/model.js', 'src/vscode', 'https://example.test/d']);
    assert.ok(stand.received.every((m) => protocol.parseInbound({ v: 1, ...m }).ok !== false || m.type !== 'file.open'));
  } finally {
    await done();
  }
});

test('on macOS Cmd+click opens and Ctrl does not', { skip }, async () => {
  const { page, stand, done } = await open({ platform: 'MacIntel' });
  try {
    await page.evaluate(`${FILE}.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, ctrlKey: true }))`);
    await page.evaluate(`${URL_LINK}.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, ctrlKey: true }))`);
    await page.frames();
    assert.deepEqual(opened(stand), []);
    await press(page, FILE, 4);
    await press(page, URL_LINK, 4);
    assert.deepEqual(opened(stand), ['src/core/model.js', 'https://example.test/d']);
    await page.evaluate(`${URL_LINK}.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))`);
    assert.match(await page.evaluate(`${URL_LINK}.title`), /\nCmd\+click to open$/);
  } finally {
    await done();
  }
});

test('with editor.multiCursorModifier ctrlCmd the modifier is Alt, at once', { skip }, async () => {
  const { page, stand, done } = await open();
  try {
    await page.post(protocol.message('file.paths', { cwd: stand.cwd, home: stand.home, multiCursor: 'ctrlCmd' }));
    await page.frames();
    await press(page, FILE, OPEN);
    assert.deepEqual(opened(stand), []);
    await press(page, FILE, ALT);
    assert.deepEqual(opened(stand), ['src/core/model.js']);
    assert.ok((await page.evaluate(`${FILE}.title`)).endsWith(`\n${browser.LINK.alt}+click to open`));
  } finally {
    await done();
  }
});

test('Enter on a focused link opens it; the tooltips say the modifier; holding it shows the pointer and a solid underline', { skip }, async () => {
  const { page, stand, done } = await open();
  try {
    for (const target of [FILE, URL_LINK]) {
      await page.evaluate(`${target}.focus()`);
      for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : undefined });
      await page.frames();
    }
    assert.deepEqual(opened(stand), ['src/core/model.js', 'https://example.test/d']);
    assert.ok((await page.evaluate(`${FILE}.title`)).endsWith(`model.js\n${browser.LINK.hint}+click to open`));
    assert.equal(await page.evaluate(`${URL_LINK}.title`), `https://example.test/d\n${browser.LINK.hint}+click to open`);
    const { x, y } = await page.evaluate(`(() => { const r = ${FILE}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const look = `(() => { const s = getComputedStyle(${FILE}); return [s.cursor, s.textDecorationStyle]; })()`;
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    assert.deepEqual(await page.evaluate(look), ['auto', 'dotted']);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + 1, y, modifiers: OPEN });
    assert.deepEqual(await page.evaluate(look), ['pointer', 'solid']);
  } finally {
    await done();
  }
});

test('the three looks differ in every theme kind; a missing path stays plain and becomes a link once it exists; a mention of a file is a path link', { skip }, async () => {
  const { page, stand, states, done } = await open();
  try {
    const looks = `(() => [...['code.inline:not(.fpath)', 'code.fpath[data-linked=file]', '.md a[data-url]'].map((s) => { const c = getComputedStyle(document.querySelector('.md ' + s.replace('.md ', ''))); return [c.color, c.textDecorationLine + ' ' + c.textDecorationStyle]; })])()`;
    for (const kind of ['vscode-dark', 'vscode-light', 'vscode-dark vscode-high-contrast', 'vscode-high-contrast vscode-high-contrast-light']) {
      await page.evaluate(`(() => { document.body.className = ${JSON.stringify(kind)}; return true; })()`);
      const seen = await page.evaluate(looks);
      assert.equal(new Set(seen.map((l) => l[0])).size, 3, `${kind}: ${JSON.stringify(seen)}`);
      assert.deepEqual(seen.map((l) => l[1].split(' ')[0]), ['none', 'underline', 'underline'], kind);
      assert.deepEqual([seen[1][1], seen[2][1]], ['underline dotted', 'underline solid'], kind);
    }
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.mention.fpath')].map((e) => [e.textContent, e.dataset.path, e.dataset.linked])"), [['@src/core/model.js', 'src/core/model.js', 'file']]);
    const gone = "document.querySelector('[data-path=\"src/nope/x\"]')";
    assert.equal(await page.evaluate(`${gone}.getAttribute('role')`), null);
    delete states['src/nope/x'];
    await page.post(protocol.message('file.paths', { cwd: stand.cwd, home: stand.home }));
    await page.waitFor(`${gone}.dataset.linked === 'file'`, { what: 'the new file' });
  } finally {
    await done();
  }
});
