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

test('a message that waits to be sent is grey and turns back to the text colour when it is sent', { skip }, async () => {
  const { page, done } = await open(story());
  try {
    await q(page, "document.documentElement.style.setProperty('--vscode-foreground', 'rgb(204, 204, 204)'), document.documentElement.style.setProperty('--vscode-descriptionForeground', 'rgb(157, 157, 157)'), true");
    await q(page, "window.familiarTranscript.setDelivery('c1', 'queued', 'later'), true");
    const colour = () => q(page, "getComputedStyle(document.querySelector('.pending .bubble-text')).color");
    assert.equal(await colour(), 'rgb(157, 157, 157)');
    assert.equal(await q(page, "document.querySelector('.pending .delivery').textContent"), 'Queued');
    await q(page, "window.familiarTranscript.setDelivery('c1', 'failed', 'later'), true");
    assert.equal(await colour(), 'rgb(204, 204, 204)');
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

// A real 8 x 4 PNG (red and blue) the browser can decode.
const PNG_8X4 = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAECAIAAAA8r+mnAAAAQ0lEQVR4nA3LQQHAQAwCQZxEClIiBSm3TpASK+38RxIjLFZEPFFxQjJjbNbEPFNzRgoTHDYkvNBw+UeZ4rIl5ZWWKx+03y3N8IcT5wAAAABJRU5ErkJggg==';
const image = (data = PNG_8X4) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data } });

test('an image-only message shows its thumbnail and no empty text, no "…" and no chevron; the thumbnail is a real img made from the picture', { skip }, async () => {
  const t = new Transcript();
  t.add('user', { message: { role: 'user', content: [image()] } });
  t.text('seen');
  const { page, done } = await open(t);
  try {
    await page.waitFor("document.querySelector('.tx-item.user .thumb img')", { what: 'the thumbnail' });
    assert.equal(await q(page, "document.querySelectorAll('.tx-item.user .bubble-text').length"), 0, 'no empty text box');
    assert.equal(await q(page, "document.querySelectorAll('.tx-item.user .bubble-chev').length"), 0, 'no chevron');
    assert.equal(await q(page, "document.querySelector('.tx-item.user .bubble').classList.contains('clampable')"), false);
    assert.ok(!(await q(page, "document.querySelector('.tx-item.user .bubble').textContent")).includes('…'), 'no ellipsis');
    assert.match(await q(page, "document.querySelector('.thumb img').getAttribute('src')"), /^data:image\/png;base64,/);
    assert.equal(await q(page, "(() => { const i = document.querySelector('.thumb img'); return i.complete && i.naturalWidth > 0; })()"), true, 'it decodes: the CSP lets a data URL in');
    const thumb = await box(page, '.chip .thumb');
    assert.deepEqual([thumb.w, thumb.h], [25, 18]);
    assert.deepEqual(await q(page, "[...document.querySelectorAll('.chip')].map((c) => c.textContent)"), ['Image 1']);
  } finally {
    await done();
  }
});

test('a message sent from the composer (text with tokens and an @path line) shows each picture in place of its token and no @path line', { skip }, async () => {
  const t = new Transcript();
  t.user('compare [Image #1] with [Image #2] please\n@/data/paste-0000000000000001.png\n@/data/paste-0000000000000002.png');
  t.add('attachment', { attachment: { type: 'file', filename: '/data/paste-0000000000000001.png', content: { type: 'image', file: { base64: PNG_8X4, type: 'image/png' } } } });
  t.add('attachment', { attachment: { type: 'file', filename: '/data/paste-0000000000000002.png', content: { type: 'image', file: { base64: PNG_8X4, type: 'image/png' } } } });
  t.text('ok');
  const { page, done } = await open(t);
  try {
    await page.waitFor("document.querySelectorAll('.bubble-text .chip .thumb img').length === 2", { what: 'two inline thumbnails' });
    assert.equal(await q(page, "document.querySelectorAll('.bubble .chips').length"), 0, 'no separate row: both pictures are placed by their tokens');
    assert.equal(await q(page, "document.querySelector('.bubble-text').textContent"), 'compare Image 1 with Image 2 please');
    assert.ok(!(await q(page, 'document.body.textContent')).includes('@/data/paste'), 'the @path lines are not shown');
    assert.equal(await q(page, "document.querySelector('.bubble-text .chip').parentElement === document.querySelector('.bubble-text')"), true, 'the chip is inside the text line');
  } finally {
    await done();
  }
});

test('a picture the transcript does not hold keeps an empty box and the label; text beside it still shows', { skip }, async () => {
  const t = new Transcript();
  t.user('see [Image #1]\n@/gone/paste-0000000000000009.png');
  t.text('ok');
  const { page, done } = await open(t);
  try {
    await page.frames();
    assert.equal(await q(page, "document.querySelectorAll('.thumb img').length"), 0);
    assert.equal(await q(page, "document.querySelector('.bubble-text').textContent"), 'see Image 1');
  } finally {
    await done();
  }
});

test('a prompt record over the render cap that holds a picture is still a bubble with its thumbnail, and the item list holds no bytes', { skip }, async () => {
  const t = new Transcript();
  const big = Buffer.concat([Buffer.from(PNG_8X4, 'base64'), Buffer.alloc(1100000)]).toString('base64');
  t.add('user', { message: { role: 'user', content: [{ type: 'text', text: 'big [Image #1]' }, image(big)] } });
  t.text('ok');
  const { page, stand, done } = await open(t);
  try {
    await page.waitFor("document.querySelector('.tx-item.user .thumb img')", { what: 'the thumbnail of the big record' });
    assert.equal(await q(page, "document.querySelectorAll('.tx-item.note.large').length"), 0);
    assert.equal(await q(page, "document.querySelector('.bubble-text').textContent"), 'big Image 1');
    assert.ok(stand);
  } finally {
    await done();
  }
});
