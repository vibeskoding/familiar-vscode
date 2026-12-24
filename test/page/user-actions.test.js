'use strict';
// Rewind and Copy of a sent message in a real browser: their place and size at 320 and 900 px, the clipboard a copy leaves (text and HTML, or
// the picture), what a paste of it asks the host, and the rewind confirmation by keyboard.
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

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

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

async function open({ width = 600 } = {}) {
  const t = new Transcript();
  t.user('a message long enough to reach the widest a bubble may be, so that the room left of it is the least there is: more words, more words');
  t.text('ok');
  t.user('hi');
  t.text('ok');
  const file = path.join(tempDir('test-user-actions-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width, height: 600, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the items' });
  await page.evaluate("document.querySelectorAll('.tx-item.user .bubble').forEach((b) => b.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))), true");
  await page.frames();
  return { page, stand, done: () => page.close() };
}

const shot = async (page, name) => {
  if (!process.env.FAMILIAR_SHOTS_DIR) return;
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(process.env.FAMILIAR_SHOTS_DIR, `${name}.png`), Buffer.from(data, 'base64'));
};

const epochOf = (stand) => stand.session.epoch;

for (const width of [320, 900]) {
  test(`${width} px: Rewind and Copy are 25 px, at the left of their bubble, inside the column, the bubble at the column edge`, { skip }, async () => {
    const { page, done } = await open({ width });
    try {
      const found = await page.evaluate(`[...document.querySelectorAll('.tx-item.user')].map((item) => {
        const bubble = item.querySelector('.bubble').getBoundingClientRect(); const column = item.getBoundingClientRect();
        return [...item.querySelectorAll('.user-tools button')].map((b) => { const r = b.getBoundingClientRect(); return { w: r.width, h: r.height, inside: r.left - column.left, gap: bubble.left - r.right, edge: column.right - bubble.right }; });
      })`);
      assert.equal(found.length, 2);
      for (const buttons of found) {
        assert.equal(buttons.length, 2);
        for (const b of buttons) assert.ok(b.w === 25 && b.h === 25 && b.inside >= -0.5 && b.gap >= 0 && Math.abs(b.edge) <= 0.5, JSON.stringify(b));
      }
      const spot = await page.evaluate("(() => { const r = document.querySelector('.tx-item.user .bubble').getBoundingClientRect(); return { x: r.left + 10, y: r.top + 5 }; })()");
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...spot });
      await page.waitFor("getComputedStyle(document.querySelector('.rewind')).opacity === '1'", { what: 'shown on hover' });
      await shot(page, `user-actions-${width}`);
    } finally {
      await done();
    }
  });
}


async function withClipboard(page, run) {
  await page.send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
  await run();
}

/** A real paste needs the browser's own command; `Input.dispatchKeyEvent` with `commands` gives it. */
async function pasteInto(page, selector) {
  await page.evaluate(`document.querySelector('${selector}').focus(), true`);
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, modifiers: 2, commands: ['paste'] });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, modifiers: 2 });
}

const RECORD = `window.__pasted = null, document.addEventListener('paste', (e) => { window.__pasted = { text: e.clipboardData.getData('text/plain'), html: e.clipboardData.getData('text/html'), files: [...e.clipboardData.files].map((f) => f.type) }; }, true), true`;

/** A user gesture, which the clipboard asks for. */
const press = (page, selector) => page.evaluate(`document.querySelector('${selector}').focus(), true`).then(() => page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }));

test('a copy with pictures leaves plain text without a path and marked HTML; pasting it in the composer asks the host for that message', { skip }, async () => {
  const { page, stand, done } = await open();
  try {
    await withClipboard(page, async () => {
      await press(page, '.user-tools [data-act="copy"]');
      await stand.idle();
      await page.post({ type: 'transcript.clipboard', epoch: epochOf(stand), item: 0, text: 'see [Image #1] <b>', pictures: [{ n: 1, mime: 'image/png', data: PNG }] });
      await page.waitFor("document.querySelector('.user-tools [data-act=\"copy\"]').dataset.state === 'ok'", { what: 'the check' });
      await page.evaluate(RECORD);
      await pasteInto(page, '#cmp-text');
      await page.waitFor('window.__pasted', { what: 'the paste' });
      const pasted = await page.evaluate('window.__pasted');
      assert.equal(pasted.text, 'see [Image #1] <b>');
      assert.match(pasted.html, /data-familiar-copy/);
      assert.match(pasted.html, /data:image\/png;base64,/);
      assert.match(pasted.html, /&lt;b&gt;/);
      assert.deepEqual(pasted.files, []);
      await stand.idle();
      const reuse = stand.received.filter((m) => m.type === 'composer.reuse');
      assert.deepEqual(reuse.map((m) => m.text), ['see [Image #1] <b>']);
      assert.equal(await page.evaluate("document.getElementById('cmp-text').value"), '', 'the host answers; the words are not pasted twice');
    });
  } finally {
    await done();
  }
});

test('a message that is one picture puts the picture itself on the clipboard', { skip }, async () => {
  const { page, stand, done } = await open();
  try {
    await withClipboard(page, async () => {
      await press(page, '.user-tools [data-act="copy"]');
      await stand.idle();
      await page.post({ type: 'transcript.clipboard', epoch: epochOf(stand), item: 0, text: '', pictures: [{ n: 1, mime: 'image/png', data: PNG }] });
      await page.waitFor("document.querySelector('.user-tools [data-act=\"copy\"]').dataset.state === 'ok'", { what: 'the check' });
      // The press is answered by the host too, so the check can show before this picture is written: the clipboard is read until it holds it.
      const held = () => page.evaluate('navigator.clipboard.read().then((items) => items.flatMap((i) => i.types))');
      let types = await held();
      for (const end = Date.now() + 10000; !types.includes('image/png') && Date.now() < end; types = await held()) await new Promise((resolve) => setTimeout(resolve, 20));
      assert.deepEqual(types, ['image/png']);
    });
  } finally {
    await done();
  }
});

test('the rewind confirmation: the message and what leaves, code choices off without edits, Escape returns focus, confirm sends the choice, a failure offers the terminal', { skip }, async () => {
  const { page, stand, done } = await open({ width: 320 });
  try {
    const ask = { type: 'transcript.rewindAsk', epoch: epochOf(stand), item: 0, text: 'the <message>', later: 1, edits: false, ready: true };
    await page.evaluate("document.querySelector('.rewind').focus(), true");
    await page.post(ask);
    await page.waitFor("document.querySelector('.rw-layer:not([hidden])')", { what: 'the dialog' });
    assert.equal(await page.evaluate("document.querySelector('.rw-quote').textContent"), 'the <message>');
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.rw-choice input')].map((i) => [i.value, i.disabled, i.checked])"), [['conversation', false, true], ['both', true, false], ['code', true, false]]);
    assert.equal(await page.evaluate("document.activeElement.textContent"), 'Cancel', 'the safe button has the focus');
    assert.equal(await page.evaluate("(() => { const r = document.querySelector('.rw-layer .agt-dialog').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })()"), true);
    await shot(page, 'rewind-confirm-320');
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.waitFor("document.querySelector('.rw-layer[hidden]')", { what: 'closed' });
    assert.equal(await page.evaluate("document.activeElement.classList.contains('rewind')"), true);
    await page.post(ask);
    await page.waitFor("document.querySelector('.rw-layer:not([hidden])')", { what: 'the dialog again' });
    await page.evaluate("[...document.querySelectorAll('.rw-layer .dgs-btn')].find((b) => b.textContent === 'Rewind').click(), true");
    await stand.idle();
    assert.deepEqual(stand.received.filter((m) => m.type === 'transcript.rewindRun').map((m) => [m.item, m.choice]), [[0, 'conversation']]);
    await page.post({ type: 'transcript.rewindResult', epoch: epochOf(stand), item: 0, result: 'notFound' });
    await page.waitFor("document.querySelector('.rw-layer [role=alert]')", { what: 'the reason' });
    await page.evaluate("[...document.querySelectorAll('.rw-layer .dgs-btn')].find((b) => b.textContent === 'Open in Terminal').click(), true");
    await stand.idle();
    assert.ok(stand.received.some((m) => m.type === 'composer.terminal'));
  } finally {
    await done();
  }
});
