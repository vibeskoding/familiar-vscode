'use strict';
// The side question popup in a real browser: the built page script with the panel's own policy and the page's real Markdown renderer. The
// host is a stand-in that records what the page posts and plays `sq.state` messages (the host side has its own tests in
// test/vscode/panel-sq.test.js). Skipped, with the reason, when no Chrome or Chromium is found; the browser and the server stop in `after`.
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');
const panelCopy = require('../../src/core/panel-copy');
const browser = require('./browser');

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

const exchange = (id, extra = {}) => ({ id, q: `question ${id}`, a: `answer ${id}`, err: null, ...extra });
const state = (extra = {}) => protocol.message('sq.state', { open: true, items: [], pending: null, reason: null, undo: false, ...extra });

async function open({ width = 700, height = 700 } = {}) {
  const page = await browser.openPage(chrome, server, { width, height });
  const received = [];
  page.onMessage = (message) => {
    received.push(message);
    if (message.type !== 'ready') return;
    page.post(protocol.message('init', { state: { v: 2, sessionId: '00000000-0000-4000-8000-000000000001', title: 'Docs sweep', bookmarksOpen: false, scroll: null }, diff: null, controls: { addDir: 'soon', newChat: 'soon' } })).catch(() => undefined);
    page.post(protocol.message('transcript.init', { epoch: 1, status: 'empty', n: 0, est: [], from: 0, items: [], copy: panelCopy.transcriptCopy(), bookmarks: [], scroll: null, working: null })).catch(() => undefined);
  };
  await browser.load(page);
  await page.waitFor("document.getElementById('title').textContent === 'Docs sweep'", { what: 'init' });
  await page.waitFor("document.getElementById('sq')", { what: 'the mount' });
  return { page, received, posted: (type) => received.filter((m) => m.type === type), done: () => page.close() };
}

const text = (page, selector) => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.textContent.trim())`);
const count = (page, selector) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
const click = (page, selector, index = 0) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)})[${index}].click(), true`);
const shown = (page) => page.evaluate("!document.getElementById('sq').hidden");
const active = (page) => page.evaluate("document.activeElement && (document.activeElement.id || document.activeElement.className)");
const key = (page, selector, name, extra = '') => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(name)}, bubbles: true, cancelable: true${extra} })), true`);
const type = (page, value) => page.evaluate(`(() => { const f = document.querySelector('.sq-input'); f.value = ${JSON.stringify(value)}; f.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const askDisabled = (page) => page.evaluate("document.querySelector('.sq-ask').getAttribute('aria-disabled')");
async function clean(page) {
  assert.deepEqual(await page.evaluate('window.__errors'), []);
  assert.deepEqual((await page.evaluate('window.__csp')).filter((v) => !/mermaid/.test(v)), []);
}

test('closed until the host opens it; opening shows the dialog named Side question with focus in the field', { skip }, async () => {
  const t = await open();
  assert.equal(await shown(t.page), false);
  await t.page.evaluate("document.getElementById('composer-input') ? document.getElementById('composer-input').focus() : document.body.focus(), true");
  await t.page.post(state());
  assert.equal(await shown(t.page), true);
  assert.equal(await t.page.evaluate("document.querySelector('.sq-frame').getAttribute('role')"), 'dialog');
  assert.equal(await t.page.evaluate("document.querySelector('.sq-frame').getAttribute('aria-label')"), 'Side question');
  assert.equal(await active(t.page), 'sq-input');
  await clean(t.page);
  await t.done();
});

test('empty state: the sentence and three examples; an example fills the field without asking; Ask stays off for an empty field', { skip }, async () => {
  const t = await open();
  await t.page.post(state());
  assert.deepEqual(await text(t.page, '.sq-empty'), ['Ask a quick question about this session. It is not added to the conversation.']);
  assert.equal(await count(t.page, '.sq-example'), 3);
  assert.equal(await askDisabled(t.page), 'true');
  await click(t.page, '.sq-example', 1);
  assert.equal(await t.page.evaluate("document.querySelector('.sq-input').value"), 'Which files have you read so far?');
  assert.equal(await askDisabled(t.page), 'false');
  assert.equal(t.posted('sq.ask').length, 0, 'filling is not asking');
  assert.equal(await t.page.evaluate("document.querySelector('.sq-input').placeholder"), 'Ask about this session…');
  await t.done();
});

test('asking: Enter posts the trimmed question once; pending shows Answering and Ask off with the wait tooltip, the text is kept; the answer replaces it and clears the field', { skip }, async () => {
  const t = await open();
  await t.page.post(state());
  await type(t.page, '  why that file?  ');
  await key(t.page, '.sq-input', 'Enter');
  assert.deepEqual(t.posted('sq.ask').map((m) => m.text), ['why that file?']);
  await t.page.post(state({ pending: { id: 1, q: 'why that file?' } }));
  assert.deepEqual(await text(t.page, '.sq-asking'), ['Answering…']);
  assert.equal(await askDisabled(t.page), 'true');
  assert.equal(await t.page.evaluate("document.querySelector('.sq-ask').title"), 'Wait for the answer');
  assert.equal(await t.page.evaluate("document.querySelector('.sq-input').value"), '  why that file?  ');
  await key(t.page, '.sq-input', 'Enter');
  assert.equal(t.posted('sq.ask').length, 1, 'one question at a time');
  await t.page.post(state({ items: [exchange(1, { q: 'why that file?', a: 'Because **it** holds the parser.' })], announce: 'ok' }));
  assert.equal(await t.page.evaluate("document.querySelector('.sq-answer .md strong').textContent"), 'it');
  assert.deepEqual(await text(t.page, '.sq-note'), ['From this conversation only. Not saved in it.']);
  assert.equal(await t.page.evaluate("document.querySelector('.sq-input').value"), '');
  await t.page.waitFor("[...document.querySelectorAll('.sr-only')].some((e) => e.textContent === 'Answer ready')", { what: 'the announcement' });
  await clean(t.page);
  await t.done();
});

test('no length limit: 3,000 characters and a megabyte allow Ask, and there is no limit note; spaces only is empty', { skip }, async () => {
  const t = await open();
  await t.page.post(state());
  await type(t.page, 'a'.repeat(3000));
  assert.equal(await askDisabled(t.page), 'false');
  assert.equal(await count(t.page, '.sq-limit'), 0);
  await type(t.page, '\u{1F600}'.repeat(3000));
  assert.equal(await askDisabled(t.page), 'false');
  await type(t.page, 'a'.repeat(1024 * 1024));
  assert.equal(await askDisabled(t.page), 'false', 'a megabyte');
  await type(t.page, '   ');
  assert.equal(await askDisabled(t.page), 'true', 'spaces only is empty');
  await t.done();
});

test('25 exchanges kept: the popup shows the newest, five dimmed earlier ones and a button "19 older questions" that adds five at a time; an earlier one opens in place, one at a time', { skip }, async () => {
  const t = await open();
  const items = Array.from({ length: 25 }, (unused, i) => exchange(i + 1));
  await t.page.post(state({ items }));
  assert.equal(await count(t.page, '.sq-earlier'), 5);
  assert.deepEqual(await text(t.page, 'button.sq-older'), ['19 older questions']);
  assert.deepEqual(await text(t.page, '.sq-question'), ['question 25']);
  assert.deepEqual((await text(t.page, '.sq-earlier')).slice(0, 5), ['question 20', 'question 21', 'question 22', 'question 23', 'question 24']);
  await click(t.page, '.sq-earlier', 0);
  assert.deepEqual(await text(t.page, '.sq-earlier-answer'), ['answer 20']);
  await click(t.page, '.sq-earlier', 2);
  assert.deepEqual(await text(t.page, '.sq-earlier-answer'), ['answer 22'], 'one at a time');
  await click(t.page, '.sq-earlier', 2);
  assert.equal(await count(t.page, '.sq-earlier-answer'), 0);
  await click(t.page, 'button.sq-older');
  assert.equal(await count(t.page, '.sq-earlier'), 10);
  assert.deepEqual(await text(t.page, 'button.sq-older'), ['14 older questions']);
  assert.equal((await text(t.page, '.sq-earlier'))[0], 'question 15');
  for (let n = 0; n < 3; n += 1) await click(t.page, 'button.sq-older');
  assert.equal(await count(t.page, '.sq-earlier'), 24, 'every earlier exchange is reachable');
  assert.equal(await count(t.page, 'button.sq-older'), 0);
  await t.done();
});

test('an answer is shown as text: raw HTML is literal, no image loads, a link goes to the host', { skip }, async () => {
  const t = await open();
  await t.page.post(state({ items: [exchange(1, { a: '<img src="https://example.test/x.png" onerror="window.__pwned=1"> and <b>bold</b>\n\n![alt text](https://example.test/y.png)\n\n[docs](https://example.test/docs)' })] }));
  assert.equal(await count(t.page, '.sq-answer img'), 0);
  assert.equal(await t.page.evaluate('window.__pwned === undefined'), true);
  assert.equal(await count(t.page, '.sq-answer b'), 0);
  assert.match((await text(t.page, '.sq-answer'))[0], /<b>bold<\/b>/);
  await t.page.evaluate("[...document.querySelectorAll('.sq-answer a')].find((a) => a.textContent === 'docs').click(), true");
  assert.deepEqual(t.posted('transcript.link').map((m) => m.url), ['https://example.test/docs']);
  await clean(t.page);
  await t.done();
});

test('copy posts the answer id and says Answer copied for a moment', { skip }, async () => {
  const t = await open();
  await t.page.post(state({ items: [exchange(7)] }));
  await click(t.page, '[data-act="copy"]');
  assert.deepEqual(t.posted('sq.copy').map((m) => m.id), [7]);
  assert.deepEqual(await text(t.page, '.sq-note'), ['Answer copied']);
  await t.page.waitFor("document.querySelector('.sq-note').textContent.startsWith('From this')", { what: 'the note back' });
  await t.done();
});

test('error: the cause and Retry; Retry posts the id; offline disables Retry and the field, and says why', { skip }, async () => {
  const t = await open();
  await t.page.post(state({ items: [exchange(3, { a: null, err: 'timed out after 300000 ms' })], announce: 'fail' }));
  assert.deepEqual(await text(t.page, '.sq-error-text'), ['Could not get an answer: timed out after 300000 ms']);
  await click(t.page, '[data-act="retry"]');
  assert.deepEqual(t.posted('sq.retry').map((m) => m.id), [3]);
  await t.page.post(state({ items: [exchange(3, { a: null, err: 'x' })], reason: 'offline' }));
  assert.equal(await t.page.evaluate("document.querySelector('[data-act=retry]').getAttribute('aria-disabled')"), 'true');
  await click(t.page, '[data-act="retry"]');
  assert.equal(t.posted('sq.retry').length, 1);
  assert.equal(await t.page.evaluate("document.querySelector('.sq-input').disabled"), true);
  assert.match((await text(t.page, '.sq-reason'))[0], /trusted folder/);
  await t.page.post(state({ items: [exchange(1)], reason: 'readonly' }));
  assert.deepEqual(await text(t.page, '.sq-reason'), ['This session is open elsewhere. Earlier answers stay readable.']);
  assert.deepEqual(await text(t.page, '.sq-answer'), ['answer 1'], 'earlier answers stay readable');
  await t.done();
});

test('Clear is off with no exchanges; with some it posts, and the undo bar offers Undo', { skip }, async () => {
  const t = await open();
  await t.page.post(state());
  await click(t.page, '[data-act="clear"]');
  assert.equal(t.posted('sq.clear').length, 0);
  await t.page.post(state({ items: [exchange(1)] }));
  await click(t.page, '[data-act="clear"]');
  assert.equal(t.posted('sq.clear').length, 1);
  await t.page.post(state({ undo: true }));
  assert.deepEqual(await text(t.page, '.sq-undo-text'), ['Side questions cleared']);
  await click(t.page, '[data-act="undo"]');
  assert.equal(t.posted('sq.undo').length, 1);
  await t.done();
});

test('Esc closes, tells the host and returns focus to where it was; so do the close cross and a click outside', { skip }, async () => {
  const t = await open();
  await t.page.evaluate("(() => { const b = document.getElementById('bookmark'); b.focus(); return true; })()");
  await t.page.post(state());
  assert.equal(await active(t.page), 'sq-input');
  await key(t.page, '.sq-input', 'Escape');
  assert.equal(await shown(t.page), false);
  assert.equal(t.posted('sq.close').length, 1);
  assert.equal(await active(t.page), 'bookmark');
  await t.page.post(state());
  await click(t.page, '[data-act="close"]');
  assert.equal(await shown(t.page), false);
  await t.page.post(state());
  await t.page.evaluate("document.getElementById('title').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })), true");
  assert.equal(await shown(t.page), false);
  assert.equal(t.posted('sq.close').length, 3);
  await t.done();
});

test('a question answered while the popup is closed is announced and there when it reopens', { skip }, async () => {
  const t = await open();
  await t.page.post(state({ open: false, items: [exchange(1)], announce: 'ok' }));
  assert.equal(await shown(t.page), false);
  await t.page.waitFor("[...document.querySelectorAll('.sr-only')].some((e) => e.textContent === 'Answer ready')", { what: 'the announcement' });
  await t.page.post(state({ items: [exchange(1)] }));
  assert.deepEqual(await text(t.page, '.sq-question'), ['question 1']);
  await t.done();
});

test('Tab and Shift+Tab stay inside the popup', { skip }, async () => {
  const t = await open();
  await t.page.post(state({ items: [exchange(1)] }));
  await t.page.evaluate("document.querySelector('.sq-ask').focus(), true");
  await key(t.page, '.sq-ask', 'Tab');
  assert.equal(await t.page.evaluate('document.activeElement.dataset.act'), 'clear', 'wrapped to the first stop');
  await t.page.evaluate("document.querySelector('.sq-frame [data-act=clear]').focus(), true");
  await key(t.page, '.sq-frame [data-act=clear]', 'Tab', ', shiftKey: true');
  assert.equal(await t.page.evaluate("document.activeElement.classList.contains('sq-ask')"), true, 'wrapped to the last stop');
  await t.done();
});

test('layout: the popup is the smaller of 520 and the area minus 32, at most 70 % high, centred, beside the open Bookmarks pane and above the pinned bar', { skip }, async () => {
  const t = await open({ width: 900, height: 700 });
  await t.page.post(state({ items: [exchange(1, { a: 'line\n\n'.repeat(80) })] }));
  const box = JSON.parse(await t.page.evaluate("JSON.stringify((() => { const f = document.querySelector('.sq-frame').getBoundingClientRect(); const b = document.querySelector('.body').getBoundingClientRect(); return { w: f.width, h: f.height, left: f.left, right: f.right, bodyH: b.height, bodyW: b.width }; })())"));
  assert.equal(box.w, 520);
  assert.ok(box.h <= box.bodyH * 0.7 + 1, `height ${box.h} of ${box.bodyH}`);
  assert.ok(Math.abs((box.left + box.right) / 2 - box.bodyW / 2) <= 1, 'centred');
  await t.page.evaluate("document.getElementById('bookmark').click(), true");
  const beside = JSON.parse(await t.page.evaluate("JSON.stringify((() => { const f = document.querySelector('.sq-frame').getBoundingClientRect(); const p = document.getElementById('pane').getBoundingClientRect(); return { right: f.right, paneLeft: p.left }; })())"));
  assert.ok(beside.right <= beside.paneLeft + 1, 'fits in the chat area beside the pane');
  const z = await t.page.evaluate("Number(getComputedStyle(document.getElementById('sq')).zIndex)");
  assert.ok(z >= 3, 'above the pinned bar');
  await t.done();
  const narrow = await open({ width: 320, height: 600 });
  await narrow.page.post(state());
  assert.equal(await narrow.page.evaluate("Math.round(document.querySelector('.sq-frame').getBoundingClientRect().width)"), 288, '320 minus 32');
  await narrow.done();
});

// Set FAMILIAR_SHOTS=<folder> to write a screenshot per state and width for design review (stand-in theme values for the --vscode-* variables).
const SHOTS = process.env.FAMILIAR_SHOTS;
const THEME = {
  '--vscode-foreground': '#cccccc', '--vscode-descriptionForeground': '#9d9d9d', '--vscode-editor-background': '#1f1f1f', '--vscode-panel-border': '#2b2b2b',
  '--vscode-focusBorder': '#0078d4', '--vscode-toolbar-hoverBackground': '#2a2d2e', '--vscode-icon-foreground': '#c5c5c5', '--vscode-editorWidget-border': '#454545',
  '--vscode-widget-border': '#454545', '--vscode-quickInput-background': '#222222', '--vscode-input-background': '#313131', '--vscode-input-border': '#3c3c3c',
  '--vscode-input-foreground': '#cccccc', '--vscode-input-placeholderForeground': '#989899', '--vscode-button-background': '#0078d4', '--vscode-button-foreground': '#ffffff',
  '--vscode-textLink-foreground': '#4daafc', '--vscode-list-hoverBackground': '#2a2d2e', '--vscode-textCodeBlock-background': '#2b2b2b', '--vscode-errorForeground': '#f85149',
  '--vscode-editorWidget-background': '#202020', '--vscode-progressBar-background': '#0e70c0', '--vscode-widget-shadow': '#00000066',
  '--vscode-font-family': 'sans-serif', '--vscode-font-size': '13px', '--vscode-editor-font-family': 'monospace',
};
const states = {
  'empty': () => state(),
  'asking': () => state({ items: [exchange(1)], pending: { id: 2, q: 'Which files have you read so far?' } }),
  'answer': () => state({ items: [...Array.from({ length: 8 }, (u, i) => exchange(i + 1)), exchange(9, { q: 'Why did you pick that approach?', a: 'It keeps the **parser** in one place.\n\n- fewer moving parts\n- `tokens.js` stays the only source\n\n```js\nconst x = 1;\n```' })] }),
  'error': () => state({ items: [exchange(1, { a: null, err: 'timed out after 300000 ms' })] }),
  'offline': () => state({ items: [exchange(1)], reason: 'readonly' }),
};
for (const width of [320, 700]) {
  for (const [name, make] of Object.entries(states)) {
    test(`screenshot ${name} at ${width}`, { skip: skip || !SHOTS }, async () => {
      const fs = require('fs');
      const path = require('path');
      const t = await open({ width, height: 640 });
      await t.page.evaluate(`Object.entries(${JSON.stringify(THEME)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
      await t.page.post(make());
      await t.page.frames();
      const { data } = await t.page.send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(SHOTS, { recursive: true });
      fs.writeFileSync(path.join(SHOTS, `sq-${name}-${width}.png`), Buffer.from(data, 'base64'));
      await t.done();
    });
  }
}
