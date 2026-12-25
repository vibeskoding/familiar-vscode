'use strict';
// Up and Down in the real composer walk through the chat's sent messages (media/panel/composer-recall.js), with the real host class and the real
// transcript session behind the page: one step per press, all the way back through pages the host sends, the draft kept with its chips, a burst of presses,
// a caret that is not on the first line, an empty chat, an open popup, an IME composition, a live append while walking, and Unicode.
// Skipped, with the reason, when no Chrome or Chromium is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { startFullServer } = require('./full-page');
const { StandIn } = require('./stand-in');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await startFullServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

const KEYS = { ArrowDown: 40, ArrowUp: 38 };
const SESSION = {
  type: 'composer.session', live: true, working: false, readOnly: false, holder: null, mode: 'default', modes: ['default', 'plan'], modePending: false, modeNext: 'plan',
  modeNeedsConfirm: false, model: 'opus-4', effort: 'high', tokens: null, agents: 0, clock: { visible: false, state: 'hidden', minutes: null }, drift: false,
  version: '2.0.0', agentVersion: '2.1.353', testedVersion: '2.1.353',
};
const key = (page, name) => {
  const base = { key: name, code: name, windowsVirtualKeyCode: KEYS[name] };
  return page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base }).then(() => page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }));
};

async function open(transcript) {
  const file = path.join(tempDir('test-recall-'), 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width: 700, height: 600, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("window.familiarComposerLogic && document.getElementById('cmp-box') && window.familiarComposerRecall", { what: 'the composer' });
  await page.waitFor("document.getElementById('tx-status') !== null", { what: 'the transcript' });
  await page.post(SESSION);
  page.stand = stand;
  page.file = file;
  // The first page of the newest messages is asked for again when the list arrives; wait until the host has answered.
  await new Promise((resolve) => setTimeout(resolve, 300));
  await page.evaluate("document.getElementById('cmp-text').focus(), true");
  return page;
}

const box = (page) => page.evaluate("(() => { const t = document.getElementById('cmp-text'); return { text: t.value, start: t.selectionStart, end: t.selectionEnd }; })()");
const setBox = (page, text, caret) => page.evaluate(`(() => { const t = document.getElementById('cmp-text'); t.focus(); t.value = ${JSON.stringify(text)}; const c = ${caret === undefined ? 't.value.length' : caret}; t.setSelectionRange(c, c); t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
const prompts = (n, start = 0) => {
  const t = new Transcript({ start: Date.now() - 3600000 });
  for (let k = start; k < start + n; k += 1) {
    t.user(`prompt ${k}`);
    t.text(`reply ${k}`);
  }
  return t;
};

test('Up steps one older each press back to the first message of a chat longer than one page, Down comes back and restores the draft, with its caret rules', { skip }, async () => {
  const t = prompts(250);
  const page = await open(t);
  try {
    await setBox(page, 'my unsent draft');
    await key(page, 'ArrowUp');
    assert.deepEqual(await box(page), { text: 'prompt 249', start: 0, end: 0 }, 'the newest first, caret at the start so the next Up steps at once');
    await key(page, 'ArrowUp');
    assert.equal((await box(page)).text, 'prompt 248');
    for (let k = 0; k < 120; k += 1) await key(page, 'ArrowUp');
    await page.waitFor("document.getElementById('cmp-text').value === 'prompt 128'", { what: 'past the first page of 100: the older page arrived and the owed presses landed' });
    await key(page, 'ArrowDown');
    assert.deepEqual(await box(page), { text: 'prompt 129', start: 10, end: 10 }, 'Down puts the caret at the end');
    for (let k = 0; k < 119; k += 1) await key(page, 'ArrowDown');
    assert.equal((await box(page)).text, 'prompt 248');
    await key(page, 'ArrowDown');
    assert.equal((await box(page)).text, 'prompt 249');
    await key(page, 'ArrowDown');
    assert.equal((await box(page)).text, 'my unsent draft', 'past the newest: the draft is back');
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});

test('no cap: all the way to the first message of the session, then it stays there', { skip }, async () => {
  const page = await open(prompts(230));
  try {
    for (let k = 0; k < 235; k += 1) await key(page, 'ArrowUp');
    // A press that ran ahead of an older page is owed and applied when the page arrives.
    await page.waitFor("document.getElementById('cmp-text').value === 'prompt 0'", { what: 'the first message' });
    await key(page, 'ArrowUp');
    assert.equal((await box(page)).text, 'prompt 0');
  } finally {
    await page.close();
  }
});

test('a burst of 20 presses in under 200 ms lands on the 20th message: no press is lost', { skip }, async () => {
  const page = await open(prompts(60));
  try {
    const t0 = Date.now();
    await Promise.all(Array.from({ length: 20 }, () => key(page, 'ArrowUp')));
    const took = Date.now() - t0;
    assert.equal((await box(page)).text, 'prompt 40');
    assert.ok(took < 2000, `the burst took ${took} ms`);
    // The same 20 key events dispatched inside the page with no gap (auto-repeat is faster than any round trip).
    await setBox(page, '');
    const ms = await page.evaluate(`(() => { const t = document.getElementById('cmp-text'); t.focus(); const t0 = performance.now(); for (let k = 0; k < 20; k += 1) t.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true, repeat: k > 0 })); return performance.now() - t0; })()`);
    assert.equal((await box(page)).text, 'prompt 40', 'the 20th newest again');
    assert.ok(ms < 200, `20 key events handled in ${ms} ms`);
  } finally {
    await page.close();
  }
});

test('the draft comes back after a walk; a recalled message is sent as a new message', { skip }, async () => {
  const page = await open(prompts(3));
  try {
    await setBox(page, 'a draft');
    await key(page, 'ArrowUp');
    assert.equal((await box(page)).text, 'prompt 2');
    await key(page, 'ArrowDown');
    assert.equal((await box(page)).text, 'a draft');
    await key(page, 'ArrowUp');
    await key(page, 'ArrowUp');
    assert.equal((await box(page)).text, 'prompt 1');
    const before = page.stand.received.length;
    await page.evaluate("document.getElementById('cmp-text').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })), true");
    await page.waitFor("document.getElementById('cmp-text').value === 'a draft'", { what: 'the unsent draft back in the box after the send' });
    const sent = page.stand.received.slice(before).filter((m) => m.type === 'composer.send');
    assert.deepEqual(sent.map((m) => m.text), ['prompt 1'], 'sent as a new message');
    await key(page, 'ArrowUp');
    assert.equal((await box(page)).text, 'prompt 2', 'after a send the walk starts at the newest again');
  } finally {
    await page.close();
  }
});

test('a text of several lines: Up only recalls from the first visual line, Down only from the last; an empty box always recalls', { skip }, async () => {
  const page = await open(prompts(3));
  try {
    await setBox(page, 'first line\nsecond line\nthird line');
    await key(page, 'ArrowUp');
    assert.equal((await box(page)).text, 'first line\nsecond line\nthird line', 'caret on the last line: the key moves the caret up a line');
    const moved = await box(page);
    assert.ok(moved.start < 'first line\nsecond line\n'.length && moved.start > 'first line\n'.length - 1, 'the caret moved to the second line');
    await key(page, 'ArrowUp');
    assert.equal((await box(page)).start <= 'first line'.length, true, 'on the first line now');
    await key(page, 'ArrowUp');
    assert.equal((await box(page)).text, 'prompt 2', 'on the first line: recall');
    await key(page, 'ArrowDown');
    assert.equal((await box(page)).text, 'first line\nsecond line\nthird line', 'the draft is back');
    await setBox(page, 'a\nb', 1);
    await key(page, 'ArrowDown');
    assert.equal((await box(page)).text, 'a\nb', 'not walking: Down is the caret\'s');
    // A wrapped first line counts as several lines.
    await setBox(page, `${'word '.repeat(300)}`, 3);
    await key(page, 'ArrowUp');
    assert.equal((await box(page)).text, 'prompt 2', 'the caret is on the first visual line of a wrapped text: recall of the newest');
    await setBox(page, `${'word '.repeat(300)}`);
    await key(page, 'ArrowUp');
    assert.equal((await box(page)).text.startsWith('word word'), true, 'the caret on the last wrapped line only moves up one visual line');
    await setBox(page, '');
    await key(page, 'ArrowUp');
    assert.equal((await box(page)).text, 'prompt 2');
  } finally {
    await page.close();
  }
});

test('an empty chat: Up does nothing and keeps what was typed', { skip }, async () => {
  const page = await open(new Transcript());
  try {
    await setBox(page, 'typed');
    await key(page, 'ArrowUp');
    await key(page, 'ArrowDown');
    assert.equal((await box(page)).text, 'typed');
  } finally {
    await page.close();
  }
});

test('an open popup owns the arrows (the slash menu); an IME composition and a modifier are left alone', { skip }, async () => {
  const page = await open(prompts(3));
  try {
    await setBox(page, '/');
    await page.waitFor("document.querySelector('.cmp-pop') && !document.querySelector('.cmp-pop').hidden", { what: 'the slash menu' }).catch(() => undefined);
    await key(page, 'ArrowUp');
    assert.equal((await box(page)).text.startsWith('prompt'), false, 'the menu moved its highlight; the box was not replaced');
    await setBox(page, '');
    const handled = await page.evaluate(`(() => { const t = document.getElementById('cmp-text'); t.focus();
      const press = (init) => { const e = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true, ...init }); t.dispatchEvent(e); return e.defaultPrevented; };
      return { composing: press({ isComposing: true }), shift: press({ shiftKey: true }), ctrl: press({ ctrlKey: true }), alt: press({ altKey: true }), meta: press({ metaKey: true }), value: t.value }; })()`);
    assert.deepEqual(handled, { composing: false, shift: false, ctrl: false, alt: false, meta: false, value: '' });
  } finally {
    await page.close();
  }
});

test('live: a message that arrives while walking joins at the front and the walk goes on from where it was; Unicode comes back exactly', { skip }, async () => {
  const t = new Transcript({ start: Date.now() - 3600000 });
  const texts = ['café ☕ naïve', '你好，世界 👍🏽', 'مرحبا\nبالعالم', 'baris satu\nbaris dua', 'Terima kasih'];
  for (const text of texts) {
    t.user(text);
    t.text('ok');
  }
  const page = await open(t);
  try {
    await key(page, 'ArrowUp');
    await key(page, 'ArrowUp');
    assert.equal((await box(page)).text, 'baris satu\nbaris dua');
    t.user('pesan baru dari terminal');
    t.text('ok');
    fs.writeFileSync(page.file, t.text_());
    await page.stand.grew();
    await new Promise((resolve) => setTimeout(resolve, 400));
    await key(page, 'ArrowUp');
    assert.equal((await box(page)).text, 'مرحبا\nبالعالم', 'one step older than where it was, not shifted by the new message');
    await key(page, 'ArrowUp');
    assert.equal((await box(page)).text, '你好，世界 👍🏽');
    await key(page, 'ArrowUp');
    assert.equal((await box(page)).text, 'café ☕ naïve');
    for (let k = 0; k < 20; k += 1) await key(page, 'ArrowDown');
    assert.equal((await box(page)).text, '', 'back to the (empty) draft');
    await key(page, 'ArrowUp');
    assert.equal((await box(page)).text, 'pesan baru dari terminal', 'the message sent elsewhere is the newest');
  } finally {
    await page.close();
  }
});

test('a recalled message with a picture: chip and token, no path; send waits for the file; a gone file says so and is not sent; a pasted copy does the same', { skip }, async () => {
  const image = '/h/attachments/paste-0123456789abcdef.png';
  const t = new Transcript({ start: Date.now() - 3600000 });
  t.user(`[Image #1] look\n@${image}`);
  t.text('ok');
  const page = await open(t);
  const chips = () => page.evaluate("[...document.querySelectorAll('.cmp-chip-item')].map((c) => [c.querySelector('.cmp-chip-name').textContent, c.dataset.gone || ''])");
  const of = (type) => page.stand.received.filter((m) => m.type === type);
  const enter = () => page.evaluate("document.getElementById('cmp-text').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })), true");
  try {
    await key(page, 'ArrowUp');
    // The file of this chat does not exist on disk, so the host marks it gone.
    assert.equal((await box(page)).text, '[Image #1] look');
    assert.deepEqual(await chips(), [['Image 1: file no longer available', 'true']]);
    await enter();
    assert.equal(of('composer.send').length, 0, 'a dead path is never sent');
    await key(page, 'ArrowDown');
    assert.deepEqual(await chips(), [], 'the draft is back, without the recalled chips');

    await page.evaluate(`(() => { const data = new DataTransfer(); data.setData('text', ${JSON.stringify(`[Image #1] look\n@${image}`)}); document.getElementById('cmp-text').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); return true; })()`);
    for (let k = 0; k < 50 && !of('composer.reuse').some((m) => m.text); k += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    const { ref } = of('composer.reuse').find((m) => m.text);
    assert.equal((await box(page)).text, '', 'no path ever reaches the box');
    await page.post({ type: 'composer.reused', ref, text: '[Image #1] look', chips: [{ ref: `${ref}-0`, kind: 'image', name: 'paste-0123456789abcdef.png', token: 1 }] });
    await page.waitFor("document.getElementById('cmp-text').value === '[Image #1] look'", { what: 'the pasted words' });
    assert.deepEqual(await chips(), [['Image 1', '']]);
    await setBox(page, '[Image #1] look\nand one more');
    await enter();
    assert.equal(of('composer.send').length, 0, 'the send waits for the host to name the file');
    await page.post({ type: 'composer.attached', ref: `${ref}-0`, id: 'abc', kind: 'image', name: 'x.png' });
    await page.waitFor("document.getElementById('cmp-text').value === ''", { what: 'sent once the file is attached' });
    assert.deepEqual(of('composer.send').map((m) => [m.text, m.attachments]), [['[Image #1] look\nand one more', ['abc']]]);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});

test('a sent message shows an attached file as a chip, not a path: a click opens it, a file that is gone says so', { skip }, async () => {
  const doc = '/h/attachments/drop-0123456789abcdef/notes.pdf';
  const t = new Transcript({ start: Date.now() - 3600000 });
  t.user(`read this\n@${doc}`);
  t.text('ok');
  const page = await open(t);
  const chip = "document.querySelector('.tx-item.user .fchip')";
  try {
    await page.waitFor(chip, { what: 'the file chip' });
    assert.deepEqual(await page.evaluate(`[${chip}.textContent, document.querySelector('.tx-item.user').textContent.includes('@/h/')]`), ['notes.pdf', false]);
    await page.evaluate(`${chip}.click(), true`);
    for (let k = 0; k < 50 && !page.stand.received.some((m) => m.type === 'file.open'); k += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(page.stand.received.find((m) => m.type === 'file.open').path, doc);
    await page.post({ type: 'file.stat', results: [{ path: doc, state: 'missing' }] });
    await page.waitFor(`${chip}.textContent === 'notes.pdf: file no longer available'`, { what: 'the gone label' });
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});

const enter = (page) => {
  const base = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
  return page.send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...base }).then(() => page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }));
};

test('sending a recalled message, or running a recalled command, leaves the unsent draft in the box', { skip }, async () => {
  const t = prompts(3);
  const page = await open(t);
  try {
    await setBox(page, 'a long unsent draft');
    await key(page, 'ArrowUp');
    await key(page, 'ArrowUp');
    assert.equal((await box(page)).text, 'prompt 1');
    await enter(page);
    await page.waitFor("document.getElementById('cmp-text').value === 'a long unsent draft'", { what: 'the draft is back after the recalled message was sent' });
    assert.equal((await box(page)).start, 'a long unsent draft'.length, 'with the caret at its end');
    await enter(page);
    await page.waitFor("document.getElementById('cmp-text').value === ''", { what: 'the draft itself is sent and leaves the box' });
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});
