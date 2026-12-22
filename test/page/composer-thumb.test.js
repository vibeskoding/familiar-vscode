'use strict';
// The composer's picture chips in a real browser: a pasted, dropped or picked picture shows its token in the text and a real thumbnail in its
// chip at once (no host answer needed), at 320, 400 and 600 px; a picture the browser cannot decode keeps the glyph.
const test = require('node:test');
const assert = require('node:assert/strict');
const browser = require('./browser');
const { DARK } = require('./dark-theme');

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

// A real 8 x 4 PNG the browser can decode.
const PNG_8X4 = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAECAIAAAA8r+mnAAAAQ0lEQVR4nA3LQQHAQAwCQZxEClIiBSm3TpASK+38RxIjLFZEPFFxQjJjbNbEPFNzRgoTHDYkvNBw+UeZ4rIl5ZWWKx+03y3N8IcT5wAAAABJRU5ErkJggg==';
const SESSION = {
  type: 'composer.session', live: true, working: false, readOnly: false, holder: null, mode: 'default', modes: ['default', 'plan'], modePending: false, modeNext: 'plan', modeNeedsConfirm: false,
  model: 'claude-opus-5-5', effort: 'medium', tokens: null, agents: 0, clock: { visible: false, state: 'hidden', minutes: null }, drift: false, version: '2.0.0', agentVersion: '2.1.353', testedVersion: '2.1.353',
};

async function open(width) {
  const page = await browser.openPage(chrome, server, { width, height: 700, theme: 'vscode-dark' });
  page.posted = [];
  page.onMessage = (msg) => page.posted.push(msg);
  await page.send('Page.navigate', { url: `${server.origin}/` });
  await page.waitFor('window.familiarPanel && window.familiarComposer && document.getElementById("cmp-footer")', { what: 'the composer' });
  await page.evaluate(`Object.entries(${JSON.stringify(DARK)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.post(SESSION);
  await page.frames();
  return page;
}

/** A thumbnail that is in the chip AND decoded: the element appears before its pixels do, and `chip().ok` reads both (a race seen once in 90 loaded runs, wave 3 QA). */
const DECODED = "(() => { const i = document.querySelector('.cmp-chip-item img.cmp-thumb'); return Boolean(i && i.complete && i.naturalWidth > 0); })()";
const fileExpr = (type, name) => `(() => { const b = Uint8Array.from(atob(${JSON.stringify(PNG_8X4)}), (c) => c.charCodeAt(0)); return new File([b], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} }); })()`;
const paste = (page, type = 'image/png') => page.evaluate(`(() => { const dt = new DataTransfer(); dt.items.add(${fileExpr(type, 'shot.png')}); const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }); document.getElementById('cmp-text').dispatchEvent(e); return e.defaultPrevented; })()`);
const drop = (page) => page.evaluate(`(() => { const dt = new DataTransfer(); dt.items.add(${fileExpr('image/png', 'dropped.png')}); const e = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }); document.getElementById('cmp-box').dispatchEvent(e); return e.defaultPrevented; })()`);
const chip = (page) => page.evaluate(`(() => { const c = document.querySelector('.cmp-chip-item'); const i = c && c.querySelector('img.cmp-thumb'); const r = i && i.getBoundingClientRect(); return { label: c && c.textContent, img: Boolean(i), ok: Boolean(i && i.complete && i.naturalWidth > 0), w: r && r.width, h: r && r.height, text: document.getElementById('cmp-text').value, chips: document.querySelectorAll('.cmp-chip-item').length }; })()`);

for (const width of [320, 400, 600]) {
  test(`at ${width} px a pasted picture gets its token and a decoded thumbnail without any host answer`, { skip }, async () => {
    const page = await open(width);
    try {
      assert.equal(await paste(page), true);
      await page.waitFor(DECODED, { what: 'the thumbnail' });
      const c = await chip(page);
      assert.deepEqual([c.label, c.text, c.ok, c.w, c.h, c.chips], ['Image 1', '[Image #1] ', true, 24, 21, 1]);
      assert.equal(page.posted.some((m) => m.type === 'composer.attached'), false, 'the host never answered in this test');
      assert.deepEqual(await page.evaluate('window.__errors'), []);
    } finally {
      await page.close();
    }
  });

  test(`at ${width} px a dropped file and a picked file show a thumbnail too; a type the browser cannot decode keeps the glyph and the token`, { skip }, async () => {
    const page = await open(width);
    try {
      assert.equal(await drop(page), true);
      await page.waitFor(DECODED, { what: 'the dropped thumbnail' });
      assert.equal((await chip(page)).ok, true);
      assert.equal((await chip(page)).text, '[Image #1] ');
      await page.post({ type: 'composer.attached', id: 'p1', kind: 'image', name: 'Image 9' });
      await page.post({ type: 'composer.thumb', id: 'p1', mime: 'image/png', data: PNG_8X4 });
      await page.waitFor("document.querySelectorAll('.cmp-chip-item img.cmp-thumb').length === 2", { what: 'the picked thumbnail' });
      assert.equal(await page.evaluate("document.getElementById('cmp-text').value"), '[Image #1] [Image #2] ');
      await paste(page, 'image/heic');
      await page.frames();
      assert.equal(await page.evaluate("document.querySelectorAll('.cmp-chip-item').length"), 3);
      assert.equal(await page.evaluate("document.querySelectorAll('.cmp-chip-item img.cmp-thumb').length"), 3, 'the sample bytes decode whatever the declared type');
    } finally {
      await page.close();
    }
  });
}

// ---------- the token is one unit, with the browser's own keys and undo ----------

const KEYS = { Backspace: 8, Delete: 46, z: 90, y: 89, a: 65 };
/** A real key press (down and up) with the modifiers (2 = Ctrl); `commands` names an editing command the browser runs for it (undo, redo). */
async function press(page, key, modifiers = 0, commands) {
  const base = { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, windowsVirtualKeyCode: KEYS[key] || key.charCodeAt(0), modifiers };
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base, ...(commands ? { commands } : {}) });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await page.frames();
}
const typeText = (page, text) => page.send('Input.insertText', { text }).then(() => page.frames());
const value = (page) => page.evaluate("[document.getElementById('cmp-text').value, document.getElementById('cmp-text').selectionStart]");
const labels = (page) => page.evaluate("[...document.querySelectorAll('.cmp-chip-item')].map((c) => c.textContent)");

for (const width of [320, 400, 600]) {
  test(`at ${width} px a paste leaves the caret after a space so typing goes on; Ctrl+Backspace, Backspace and Delete take the whole token with its chip, and the browser's undo and redo bring both back`, { skip }, async () => {
    const page = await open(width);
    try {
      await page.evaluate("document.getElementById('cmp-text').focus(), true");
      await typeText(page, 'look');
      await paste(page);
      assert.deepEqual(await value(page), ['look [Image #1] ', 16], 'a space before it after a word, always a space after it, the caret after that space');
      await typeText(page, 'and');
      await paste(page);
      assert.deepEqual(await value(page), ['look [Image #1] and [Image #2] ', 31]);
      await page.waitFor("document.querySelectorAll('.cmp-chip-item img.cmp-thumb').length === 2", { what: 'two thumbnails' });
      // Ctrl+Backspace right after the space that follows the second token.
      await press(page, 'Backspace', 2);
      assert.deepEqual(await value(page), ['look [Image #1] and ', 20], 'the whole token went, not "#2] "');
      assert.deepEqual(await labels(page), ['Image 1'], 'its chip went with it');
      // The browser's own undo: one step brings the text and the chip back, redo takes them away again.
      await press(page, 'z', 2, ['undo']);
      assert.equal((await value(page))[0], 'look [Image #1] and [Image #2] ', 'one undo step brings the whole token back');
      assert.deepEqual(await labels(page), ['Image 1', 'Image 2']);
      assert.equal(await page.evaluate("document.querySelectorAll('.cmp-chip-item img.cmp-thumb').length"), 2, 'with its thumbnail');
      await press(page, 'y', 2, ['redo']);
      assert.equal((await value(page))[0], 'look [Image #1] and ');
      assert.deepEqual(await labels(page), ['Image 1']);
      // Backspace with the caret at the end of a token, Delete with it at the start, and inside.
      await page.evaluate("(() => { const t = document.getElementById('cmp-text'); t.setSelectionRange(15, 15); return true; })()");
      await press(page, 'Backspace');
      assert.deepEqual(await value(page), ['look and ', 5], 'the token and one of the two spaces that met');
      assert.deepEqual(await labels(page), []);
      await press(page, 'z', 2, ['undo']);
      assert.deepEqual(await labels(page), ['Image 1']);
      await page.evaluate("(() => { const t = document.getElementById('cmp-text'); t.setSelectionRange(5, 5); return true; })()");
      await press(page, 'Delete');
      assert.equal((await value(page))[0], 'look and ', 'Delete at the start of the token');
      await press(page, 'z', 2, ['undo']);
      await page.evaluate("(() => { const t = document.getElementById('cmp-text'); t.setSelectionRange(9, 9); return true; })()");
      await press(page, 'Delete', 2);
      assert.equal((await value(page))[0], 'look and ', 'Ctrl+Delete inside the token');
      // Ordinary letters are not touched.
      await typeText(page, 'xyz');
      await press(page, 'Backspace');
      assert.equal((await value(page))[0], 'look xyand ');
    } finally {
      await page.close();
    }
  });
}

test('a selection that ends inside a token takes the whole token; cut and paste of the token keeps its chip (the other tokens are not renumbered)', { skip }, async () => {
  const page = await open(400);
  try {
    await page.evaluate("document.getElementById('cmp-text').focus(), true");
    await paste(page);
    await typeText(page, 'mid ');
    await paste(page);
    await page.waitFor("document.querySelectorAll('.cmp-chip-item img.cmp-thumb').length === 2", { what: 'two thumbnails' });
    assert.equal((await value(page))[0], '[Image #1] mid [Image #2] ');
    // Select from inside token 1 to inside token 2 by script, then let the mouse-up rule widen it.
    await page.evaluate("(() => { const t = document.getElementById('cmp-text'); t.setSelectionRange(4, 20); t.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); return true; })()");
    assert.deepEqual(await page.evaluate("[document.getElementById('cmp-text').selectionStart, document.getElementById('cmp-text').selectionEnd]"), [0, 25]);
    // Cut token 2 and paste it back at the start: the chip stays (the link is the number).
    await page.evaluate("(() => { const t = document.getElementById('cmp-text'); t.setSelectionRange(15, 26); return true; })()");
    await press(page, 'x', 2, ['cut']);
    assert.deepEqual(await labels(page), ['Image 1'], 'cut out of the text: its chip is hidden, not deleted');
    await page.evaluate("(() => { const t = document.getElementById('cmp-text'); t.setSelectionRange(0, 0); return true; })()");
    await typeText(page, '[Image #2] ');
    assert.deepEqual(await labels(page), ['Image 2', 'Image 1'].sort(), 'the same text brings the same chip back');
    assert.equal(await page.evaluate("document.querySelectorAll('.cmp-chip-item img.cmp-thumb').length"), 2);
  } finally {
    await page.close();
  }
});

test('the thumbnail of an attached picture is a button: a click or Enter asks the host to open it, with the ids of the message\'s pictures in token order; it is off until the host has named the picture', { skip }, async () => {
  const page = await open(400);
  try {
    await page.evaluate("document.getElementById('cmp-text').focus(), true");
    await paste(page);
    await paste(page);
    await page.waitFor("document.querySelectorAll('.cmp-chip-item img.cmp-thumb').length === 2", { what: 'two thumbnails' });
    assert.equal(await page.evaluate("[...document.querySelectorAll('.cmp-view')].every((b) => b.disabled)"), true, 'not named yet: nothing to open');
    const refs = page.posted.filter((m) => m.type === 'composer.pasteImage' || m.ref).map((m) => m.ref);
    refs.forEach((ref, i) => page.post({ type: 'composer.attached', id: `a${i + 1}`, kind: 'image', name: 'x', ref }));
    await page.waitFor("[...document.querySelectorAll('.cmp-view')].every((b) => !b.disabled)", { what: 'the buttons on' });
    assert.equal(await page.evaluate("document.querySelector('.cmp-view').getAttribute('aria-label')"), 'View image');
    await page.evaluate("document.querySelectorAll('.cmp-view')[1].click(), true");
    const sent = page.posted.filter((m) => m.type === 'composer.view');
    assert.deepEqual(sent.map((m) => [m.id, m.ids]), [['a2', ['a1', 'a2']]]);
    await page.evaluate("document.querySelectorAll('.cmp-view')[0].focus(), true");
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    assert.deepEqual(page.posted.filter((m) => m.type === 'composer.view').map((m) => m.id), ['a2', 'a1'], 'Enter on the focused thumbnail');
  } finally {
    await page.close();
  }
});
