'use strict';
// The user bubble (LC-033 to LC-037, LC-045, FC-TRN-20, FC-TRN-21) in a real browser: attachment chips with a thumbnail box, the monospace slash
// command, the grey waiting state, Edit and resend (the rewind of the terminal step plus the text for the box), the Stop-the-turn-first gate and
// the box giving the draft back when the rewind is refused.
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

async function open(transcript, { width = 600, height = 500, working = null, theme } = {}) {
  const file = path.join(tempDir('test-bubble-'), 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const stand = new StandIn({ file, working });
  const page = await browser.openPage(chrome, server, { width, height, theme });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  await page.frames();
  return { page, stand, done: () => page.close() };
}

const q = (page, expression) => page.evaluate(expression);
const box = (page, selector) => q(page, `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height }; })()`);

/** The icons are built when the pointer first reaches a bubble: reach them all. */
const reachAll = (page) => page.evaluate("document.querySelectorAll('.tx-item.user .bubble').forEach((b) => b.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))), true");

function story() {
  const t = new Transcript();
  t.add('user', { message: { role: 'user', content: [{ type: 'text', text: 'look at these' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] } });
  t.text('seen');
  t.user('/model sonnet');
  t.text('done');
  t.user('edit me');
  t.text('ok');
  return t;
}

test('attachment chips: a 25 by 18 thumbnail box and a numbered 12 px label in a chip 23 high, 8 above the text', { skip }, async () => {
  const { page, done } = await open(story());
  try {
    assert.deepEqual(await q(page, "[...document.querySelectorAll('.chip')].map((c) => c.textContent)"), ['Image 1', 'Image 2']);
    const thumb = await box(page, '.chip .thumb');
    assert.deepEqual([thumb.w, thumb.h], [25, 18]);
    assert.equal((await box(page, '.chip')).h, 23);
    assert.equal(await q(page, "getComputedStyle(document.querySelector('.chip')).fontSize"), '12px');
    assert.equal(Math.round((await box(page, '.bubble-text')).top - (await box(page, '.chips')).bottom), 8);
    assert.equal(await q(page, "document.querySelector('.thumb').getAttribute('aria-hidden')"), 'true');
  } finally {
    await done();
  }
});

test('a message that is one slash command is monospace; plain text is not', { skip }, async () => {
  const { page, done } = await open(story());
  try {
    const fonts = await q(page, "[...document.querySelectorAll('.bubble-text')].map((e) => [e.textContent, e.classList.contains('slash'), getComputedStyle(e).fontFamily])");
    assert.equal(fonts.find((f) => f[0] === '/model sonnet')[1], true);
    assert.equal(fonts.find((f) => f[0] === 'edit me')[1], false);
    assert.equal(fonts.find((f) => f[0] === 'look at these')[1], false);
  } finally {
    await done();
  }
});

test('Edit and resend hands the whole message to the box and posts the rewind of the terminal step', { skip }, async () => {
  const { page, stand, done } = await open(story());
  try {
    await q(page, "window.__edits = []; window.familiarComposer = { beginEdit: (text) => window.__edits.push(text) }, true");
    assert.equal(await q(page, "document.querySelectorAll('.bubble .edit').length"), 0, 'no icon markup until a bubble is reached');
    await reachAll(page);
    assert.equal(await q(page, "document.querySelectorAll('.bubble .edit').length"), 3);
    assert.equal(await q(page, "document.querySelectorAll('.bubble .edit')[2].getAttribute('aria-label')"), 'Edit and resend');
    await q(page, "document.querySelectorAll('.bubble .edit')[2].click(), true");
    await stand.idle();
    assert.deepEqual(await q(page, 'window.__edits'), ['edit me']);
    assert.equal(stand.received.filter((m) => m.type === 'transcript.rewind').length, 1);
  } finally {
    await done();
  }
});

test('while the agent works Rewind to here and Edit and resend say why and do nothing; they work again when it stops', { skip }, async () => {
  const { page, stand, done } = await open(story(), { working: { since: Date.now() - 5000, phase: 'run' } });
  try {
    await q(page, "window.__edits = []; window.familiarComposer = { beginEdit: (text) => window.__edits.push(text) }, true");
    await reachAll(page);
    assert.deepEqual(await q(page, "[...document.querySelectorAll('.msg-act')].map((b) => [b.getAttribute('aria-disabled'), b.title]).filter((x, i) => i < 2)"), [['true', 'Stop the turn first'], ['true', 'Stop the turn first']]);
    await q(page, "document.querySelector('.bubble .edit').click(), document.querySelector('.bubble .rewind').click(), true");
    await stand.idle();
    assert.deepEqual(await q(page, 'window.__edits'), []);
    assert.equal(stand.received.filter((m) => m.type === 'transcript.rewind').length, 0);
    await page.post({ type: 'transcript.working', working: null, live: true });
    await page.frames();
    assert.equal(await q(page, "document.querySelector('.bubble .edit').hasAttribute('aria-disabled')"), false);
    assert.equal(await q(page, "document.querySelector('.bubble .edit').title"), 'Edit and resend');
  } finally {
    await done();
  }
});

test('a message that waits to be sent (Queued or Sending) is grey', { skip }, async () => {
  const { page, done } = await open(story());
  try {
    await q(page, "document.documentElement.style.setProperty('--vscode-foreground', 'rgb(204, 204, 204)'), document.documentElement.style.setProperty('--vscode-descriptionForeground', 'rgb(157, 157, 157)'), true");
    await q(page, "window.familiarTranscript.setDelivery('c1', 'queued', 'later'), true");
    const colour = () => q(page, "getComputedStyle(document.querySelector('.pending .bubble-text')).color");
    assert.equal(await colour(), 'rgb(157, 157, 157)');
    assert.equal(await q(page, "document.querySelector('.pending .delivery').textContent"), 'Queued');
    await q(page, "window.familiarTranscript.removeDelivery('c1'), window.familiarTranscript.setDelivery('c2', 'sending', 'now'), true");
    assert.equal(await colour(), 'rgb(157, 157, 157)', 'Sending is grey too');
  } finally {
    await done();
  }
});

test('bubble: radius 12, text #D6D6D6 in a dark theme, chevron 14 wide and 18 from the edge, time 12 px #989899', { skip }, async () => {
  const t = new Transcript({ start: Date.parse('2026-12-01T13:03:59.000Z') });
  t.user('A long message that has to wrap onto several lines so the bubble clamps it. '.repeat(6));
  t.text('ok');
  const { page, done } = await open(t, { theme: 'vscode-dark' });
  try {
    assert.equal(await q(page, "getComputedStyle(document.querySelector('.bubble')).borderTopLeftRadius"), '12px');
    assert.equal(await q(page, "getComputedStyle(document.querySelector('.bubble')).color"), 'rgb(214, 214, 214)');
    const bubble = await box(page, '.bubble');
    const glyph = await box(page, '.bubble-chev svg');
    assert.equal(glyph.w, 14);
    assert.equal(Math.round(bubble.right - glyph.right), 18);
    assert.equal(Math.round((bubble.bottom - (glyph.top + glyph.bottom) / 2) * 2) / 2, 17.5, 'centred on the second line');
    assert.equal(await q(page, "getComputedStyle(document.querySelector('.tx-item.user > .msg-time')).fontSize"), '12px');
    assert.equal(await q(page, "getComputedStyle(document.querySelector('.tx-item.user > .msg-time')).color"), 'rgb(152, 152, 153)');
  } finally {
    await done();
  }
});

const mouse = (page, type, x, y) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
const key = async (page, type) => page.send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });

function oneBubble() {
  const t = new Transcript();
  t.user('INFORMASI penting bgt yg harus dibaca oleh semua orang di sini');
  t.text('ok');
  return t;
}

test('the icons are hidden and inert at rest, share one column without overlap on hover, and neither shift nor clip the bubble', { skip }, async () => {
  const { page, done } = await open(oneBubble(), { width: 400, theme: 'vscode-dark' });
  try {
    const acts = "getComputedStyle(document.querySelector('.msg-acts'))";
    const before = [await box(page, '.bubble'), await box(page, '.bubble-text')];
    assert.equal(await q(page, "document.querySelectorAll('.msg-acts').length"), 0, 'nothing is built at rest');
    await mouse(page, 'mouseMoved', before[0].left + 40, before[0].top + 10);
    await page.waitFor("document.querySelector('.msg-acts')", { what: 'the icons built on hover' });
    await page.waitFor(`${acts}.opacity === '1'`, { what: 'the icons on hover' });
    assert.equal(await q(page, `${acts}.pointerEvents`), 'auto');
    await mouse(page, 'mouseMoved', 1, 1);
    await page.waitFor(`${acts}.opacity === '0'`, { what: 'the icons hidden again' });
    assert.equal(await q(page, `${acts}.pointerEvents`), 'none', 'inert at rest');
    await mouse(page, 'mouseMoved', before[0].left + 40, before[0].top + 10);
    await page.waitFor(`${acts}.opacity === '1'`, { what: 'the icons on hover again' });
    const rewind = await box(page, '.msg-act.rewind');
    const edit = await box(page, '.msg-act.edit');
    assert.ok(edit.top >= rewind.bottom - 0.5, `edit ${edit.top} under rewind ${rewind.bottom}`);
    assert.equal(Math.round(edit.left), Math.round(rewind.left), 'one column');
    assert.deepEqual([await box(page, '.bubble'), await box(page, '.bubble-text')], before, 'the bubble and its text did not move');
    assert.ok(rewind.right <= before[0].left, 'the icons sit left of the bubble, never over its text');
  } finally {
    await done();
  }
});

test('a mouse click leaves no focus ring and does not pin the icons; the keyboard shows the contract ring inside the button', { skip }, async () => {
  const { page, done } = await open(oneBubble(), { width: 400, theme: 'vscode-dark' });
  try {
    await q(page, "window.familiarComposer = { beginEdit() {} }, document.documentElement.style.setProperty('--vscode-focusBorder', 'rgb(0, 127, 212)'), true");
    const acts = "getComputedStyle(document.querySelector('.msg-acts'))";
    const bubble = await box(page, '.bubble');
    await mouse(page, 'mouseMoved', bubble.left + 40, bubble.top + 10);
    await page.waitFor(`${acts}.opacity === '1'`, { what: 'the icons on hover' });
    const edit = await box(page, '.msg-act.edit');
    const x = (edit.left + edit.right) / 2;
    const y = (edit.top + edit.bottom) / 2;
    await mouse(page, 'mouseMoved', x, y);
    await mouse(page, 'mousePressed', x, y);
    await mouse(page, 'mouseReleased', x, y);
    assert.equal(await q(page, "document.activeElement.classList.contains('edit')"), true, 'the button keeps focus after the click');
    assert.equal(await q(page, "getComputedStyle(document.activeElement).outlineStyle"), 'none', 'no ring after a click');
    await mouse(page, 'mouseMoved', 1, 1);
    await page.waitFor(`${acts}.opacity === '0'`, { what: 'the icons gone after the pointer left' });
    await q(page, "document.activeElement.blur(), true");
    await key(page, 'rawKeyDown');
    await key(page, 'keyUp');
    await q(page, "document.querySelector('.msg-act.rewind').focus(), true");
    await page.waitFor(`${acts}.opacity === '1'`, { what: 'the icons shown while one has keyboard focus' });
    assert.equal(await q(page, "getComputedStyle(document.activeElement).outlineStyle"), 'solid');
    assert.equal(await q(page, "getComputedStyle(document.activeElement).outlineOffset"), '-1px', 'drawn inside the button, never clipped');
  } finally {
    await done();
  }
});

test('the keyboard reaches a bubble first (one tab stop), which builds and shows the icons and wears the contract ring', { skip }, async () => {
  const { page, done } = await open(oneBubble(), { width: 400, theme: 'vscode-dark' });
  try {
    await q(page, "document.documentElement.style.setProperty('--vscode-focusBorder', 'rgb(0, 127, 212)'), true");
    assert.equal(await q(page, "document.querySelectorAll('.msg-act').length"), 0);
    await key(page, 'rawKeyDown');
    await key(page, 'keyUp');
    await q(page, "document.querySelector('.bubble').focus(), true");
    await page.waitFor("document.querySelector('.msg-acts') && getComputedStyle(document.querySelector('.msg-acts')).opacity === '1'", { what: 'the icons shown for the focused bubble' });
    assert.equal(await q(page, "getComputedStyle(document.querySelector('.bubble')).outlineStyle"), 'solid');
    assert.equal(await q(page, "document.querySelector('.bubble').getAttribute('aria-label')"), 'Your message');
  } finally {
    await done();
  }
});
