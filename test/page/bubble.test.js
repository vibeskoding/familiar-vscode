'use strict';
// The user bubble (LC-033 to LC-037, LC-045, FC-TRN-21) in a real browser: attachment chips with a thumbnail box, the monospace slash command,
// the grey waiting state, Rewind and Copy at its right (built on first hover or focus, no ring after a click) and its Stop-the-turn-first gate.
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

test('while the agent works Rewind to here says "Stop the turn first" and does nothing; it works again when the agent stops', { skip }, async () => {
  const { page, stand, done } = await open(story(), { working: { since: Date.now() - 5000, phase: 'run' } });
  try {
    await reachAll(page);
    assert.deepEqual(await q(page, "[...document.querySelectorAll('.rewind')].map((b) => [b.getAttribute('aria-disabled'), b.title])"), [['true', 'Stop the turn first'], ['true', 'Stop the turn first'], ['true', 'Stop the turn first']]);
    await q(page, "document.querySelector('.rewind').click(), true");
    await stand.idle();
    assert.equal(stand.received.filter((m) => m.type === 'transcript.rewind').length, 0);
    await page.post({ type: 'transcript.working', working: null, live: true });
    await page.frames();
    assert.equal(await q(page, "document.querySelector('.rewind').hasAttribute('aria-disabled')"), false);
    assert.equal(await q(page, "document.querySelector('.rewind').title"), 'Rewind to here');
    await q(page, "document.querySelector('.rewind').click(), true");
    await stand.idle();
    assert.equal(stand.received.filter((m) => m.type === 'transcript.rewind').length, 1);
  } finally {
    await done();
  }
});

test('a message that waits (written and not yet read, or Sending) is grey', { skip }, async () => {
  const { page, done } = await open(story());
  try {
    await q(page, "document.documentElement.style.setProperty('--vscode-foreground', 'rgb(204, 204, 204)'), document.documentElement.style.setProperty('--vscode-descriptionForeground', 'rgb(157, 157, 157)'), true");
    await q(page, "window.familiarTranscript.setDelivery('c1', 'queued', 'later'), true");
    const colour = () => q(page, "getComputedStyle(document.querySelector('.pending .bubble-text')).color");
    assert.equal(await colour(), 'rgb(157, 157, 157)');
    assert.equal(await q(page, "document.querySelector('.pending .delivery').textContent"), 'Sent, waiting for the agent');
    await q(page, "window.familiarTranscript.removeDelivery('c1'), window.familiarTranscript.setDelivery('c2', 'sending', 'now'), true");
    assert.equal(await colour(), 'rgb(157, 157, 157)', 'Sending is grey too');
  } finally {
    await done();
  }
});

test('bubble: radius 12, text #D6D6D6 in a dark theme, chevron 14 wide and 18 from the edge, time 12 px #989899', { skip }, async () => {
  const t = new Transcript({ start: Date.parse('2026-12-01T13:03:59.000Z') });
  t.user('A long message that has to wrap onto several lines so the bubble clamps it. '.repeat(24));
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
    await reachAll(page);
    assert.equal(await q(page, "document.querySelector('.user-row .msg-time') !== null"), true, 'the time is built when the bubble is reached');
    assert.equal(await q(page, "getComputedStyle(document.querySelector('.user-row .msg-time')).fontSize"), '12px');
    assert.equal(await q(page, "getComputedStyle(document.querySelector('.user-row .msg-time')).color"), 'rgb(152, 152, 153)');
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

test('Rewind and Copy: nothing built at rest, hidden and inert until hover, at the right of the bubble and centred on it, the time under it, and the bubble does not move', { skip }, async () => {
  const { page, done } = await open(oneBubble(), { width: 400, theme: 'vscode-dark' });
  try {
    const icon = "getComputedStyle(document.querySelector('.rewind'))";
    const before = [await box(page, '.bubble'), await box(page, '.bubble-text')];
    assert.equal(await q(page, "document.querySelectorAll('.rewind, .user-row .msg-time').length"), 0, 'nothing is built at rest');
    assert.match(await q(page, "document.querySelector('.bubble').getAttribute('aria-description')"), /^Sent at /, 'a screen reader still gets the time');
    await mouse(page, 'mouseMoved', before[0].left + 40, before[0].top + 10);
    await page.waitFor("document.querySelector('.rewind')", { what: 'the icon built on hover' });
    await page.waitFor(`${icon}.opacity === '1'`, { what: 'the icon on hover' });
    assert.equal(await q(page, `${icon}.pointerEvents`), 'auto');
    const rewind = await box(page, '.rewind');
    const copy = await box(page, '.user-tools [data-act="copy"]');
    const when = await box(page, '.user-row .msg-time');
    assert.ok(before[0].right <= rewind.left && rewind.right <= copy.left + 0.5, 'bubble, Rewind, Copy');
    assert.ok(Math.abs((copy.top + copy.bottom) / 2 - (before[0].top + before[0].bottom) / 2) <= 1, 'centred on the bubble');
    assert.deepEqual([rewind.w, rewind.h, copy.w, copy.h], [25, 25, 25, 25], 'the size of a reply row button');
    assert.ok(when.top >= before[0].bottom && Math.abs(when.right - before[0].right) <= 1, 'the time under the bubble, ending on its edge');
    assert.equal(await q(page, "document.querySelectorAll('.tx-item.user button').length"), 2, 'two buttons');
    assert.deepEqual([await box(page, '.bubble'), await box(page, '.bubble-text')], before, 'the bubble and its text did not move');
    await mouse(page, 'mouseMoved', 1, 1);
    await page.waitFor(`${icon}.opacity === '0'`, { what: 'the icon hidden again' });
    assert.equal(await q(page, `${icon}.pointerEvents`), 'none', 'inert at rest');
  } finally {
    await done();
  }
});

test('a mouse click leaves no focus ring and does not pin the icon; the keyboard shows the contract ring inside the button', { skip }, async () => {
  const { page, done } = await open(oneBubble(), { width: 400, theme: 'vscode-dark' });
  try {
    await q(page, "document.documentElement.style.setProperty('--vscode-focusBorder', 'rgb(0, 127, 212)'), true");
    const icon = "getComputedStyle(document.querySelector('.rewind'))";
    const bubble = await box(page, '.bubble');
    await mouse(page, 'mouseMoved', bubble.left + 40, bubble.top + 10);
    await page.waitFor(`${icon}.opacity === '1'`, { what: 'the icon on hover' });
    const rewind = await box(page, '.rewind');
    const x = (rewind.left + rewind.right) / 2;
    const y = (rewind.top + rewind.bottom) / 2;
    await mouse(page, 'mouseMoved', x, y);
    await mouse(page, 'mousePressed', x, y);
    await mouse(page, 'mouseReleased', x, y);
    assert.equal(await q(page, "document.activeElement.classList.contains('rewind')"), true, 'the button keeps focus after the click');
    assert.equal(await q(page, "getComputedStyle(document.activeElement).outlineStyle"), 'none', 'no ring after a click');
    await mouse(page, 'mouseMoved', 1, 1);
    await page.waitFor(`${icon}.opacity === '0'`, { what: 'the icon gone after the pointer left' });
    await q(page, "document.activeElement.blur(), true");
    await key(page, 'rawKeyDown');
    await key(page, 'keyUp');
    await q(page, "document.querySelector('.rewind').focus(), true");
    await page.waitFor(`${icon}.opacity === '1'`, { what: 'the icon shown while it has keyboard focus' });
    assert.equal(await q(page, "getComputedStyle(document.activeElement).outlineStyle"), 'solid');
    assert.equal(await q(page, "getComputedStyle(document.activeElement).outlineOffset"), '-1px', 'drawn inside the button, never clipped');
  } finally {
    await done();
  }
});

test('the keyboard reaches a bubble first (one tab stop), which builds and shows the icon and wears the contract ring', { skip }, async () => {
  const { page, done } = await open(oneBubble(), { width: 400, theme: 'vscode-dark' });
  try {
    await q(page, "document.documentElement.style.setProperty('--vscode-focusBorder', 'rgb(0, 127, 212)'), true");
    assert.equal(await q(page, "document.querySelectorAll('.rewind').length"), 0);
    await key(page, 'rawKeyDown');
    await key(page, 'keyUp');
    await q(page, "document.querySelector('.bubble').focus(), true");
    await page.waitFor("document.querySelector('.rewind') && getComputedStyle(document.querySelector('.rewind')).opacity === '1'", { what: 'the icon shown for the focused bubble' });
    assert.equal(await q(page, "getComputedStyle(document.querySelector('.bubble')).outlineStyle"), 'solid');
    assert.equal(await q(page, "document.querySelector('.bubble').getAttribute('aria-label')"), 'Your message');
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

const OWNER_PATHS = ['a28c4c6dbc8b66a9', '64a0c6b2c25b6af1', 'b9b9bdde303ecea2', '9fa7a6d9914234e9'].map((h) => `/home/u/.vscode-server/data/User/globalStorage/vibeskoding.familiar/attachments/paste-${h}.png`);

function ownerRecord() {
  const t = new Transcript();
  t.user(`\n\n\n<pasted_content id="ac2e">\n[Image #1] [Image #2] [Image #3] [Image #4] ini ui/ux dari claude extension terkait sticky user chat dan tabel\n${OWNER_PATHS.map((p) => `@${p}`).join('\n')}\n</pasted_content id="ac2e">`);
  for (const p of OWNER_PATHS) t.add('attachment', { attachment: { type: 'file', filename: p, content: { type: 'image', file: { base64: PNG_8X4, type: 'image/png' } } } });
  t.text('ok');
  return t;
}

for (const width of [320, 400, 600]) {
  test(`at ${width} px a message with blank lines, a paste wrapper, four tokens and four @path lines is one clean short bubble: no raw paths, four inline thumbnails, whole (not collapsed)`, { skip }, async () => {
    const { page, done } = await open(ownerRecord(), { width, theme: 'vscode-dark' });
    try {
      await page.waitFor("document.querySelectorAll('.bubble-text .chip .thumb img').length === 4", { what: 'four inline thumbnails' });
      const body = await q(page, "document.querySelector('.tx-item.user').textContent");
      assert.ok(!body.includes('@/home') && !body.includes('pasted_content') && !body.includes('.png'), 'no raw path and no wrapper line');
      assert.equal(await q(page, "document.querySelectorAll('.bubble .chips').length"), 0, 'every picture sits at its token');
      assert.equal(await q(page, "document.querySelector('.bubble-text').textContent"), 'Image 1 Image 2 Image 3 Image 4 ini ui/ux dari claude extension terkait sticky user chat dan tabel', 'one clean line, no blank line before it');
      assert.equal(await q(page, "document.querySelector('.bubble').classList.contains('clampable')"), false, 'a few lines are shown whole');
      assert.equal(await q(page, "document.querySelectorAll('.bubble-chev:not([hidden])').length"), 0);
      const line = await q(page, "parseFloat(getComputedStyle(document.querySelector('.bubble-text')).lineHeight)");
      assert.ok((await box(page, '.bubble')).h < 8 * (line + 12), 'a few lines tall, not a column of blanks and paths');
    } finally {
      await done();
    }
  });
}

/** A message of `n` lines of 20 characters each, one per paragraph line, so the rendered line count does not depend on the width. */
const lines = (n) => Array.from({ length: n }, (_, i) => `line number ${String(i + 1).padStart(2, '0')}`).join('\n');

for (const [count, collapsed] of [[1, false], [4, false], [5, false], [8, false], [9, true], [30, true]]) {
  test(`Q-24: a message that renders to ${count} lines is ${collapsed ? 'collapsed to two lines with a chevron that expands it' : 'shown whole, with no chevron'}`, { skip }, async () => {
    const t = new Transcript();
    t.user(lines(count));
    t.text('ok');
    const { page, done } = await open(t, { width: 600, theme: 'vscode-dark' });
    try {
      const line = await q(page, "parseFloat(getComputedStyle(document.querySelector('.bubble-text')).lineHeight)");
      assert.equal(await q(page, "document.querySelector('.bubble').classList.contains('clampable')"), collapsed);
      assert.equal(await q(page, "document.querySelectorAll('.bubble-chev:not([hidden])').length"), collapsed ? 1 : 0);
      const height = (await box(page, '.bubble-text')).h;
      if (collapsed) {
        assert.ok(height <= 2 * line + 1, `collapsed text is ${height} px for lines of ${line}`);
        assert.equal(await q(page, "document.querySelector('.bubble-chev').getAttribute('aria-expanded')"), 'false');
        await q(page, "document.querySelector('.bubble-chev').click(), true");
        assert.equal(await q(page, "document.querySelector('.bubble').classList.contains('expanded')"), true);
        assert.ok((await box(page, '.bubble-text')).h >= count * line - 1, 'expanded shows every line');
      } else if (count > 1) {
        // (a one-line message is one flat element: the bubble is its text, padding included)
        assert.ok(Math.abs(height - count * line) <= 1, `whole text is ${height} px for ${count} lines of ${line}`);
      }
    } finally {
      await done();
    }
  });
}

test('Q-24: the count follows the width: the same long paragraph is whole when it is wide and collapsed when it is narrow, and the page re-evaluates on a resize', { skip }, async () => {
  const t = new Transcript();
  t.user('Words that wrap according to the width of the column and nothing else. '.repeat(8));
  t.text('ok');
  const { page, done } = await open(t, { width: 900, theme: 'vscode-dark' });
  try {
    assert.equal(await q(page, "document.querySelector('.bubble').classList.contains('clampable')"), false, 'wide: about 6 lines');
    await page.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 500, deviceScaleFactor: 1, mobile: false });
    await page.waitFor("document.querySelector('.bubble').classList.contains('clampable')", { what: 'the collapse after the width shrank' });
    assert.equal(await q(page, "document.querySelectorAll('.bubble-chev:not([hidden])').length"), 1);
    await page.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 500, deviceScaleFactor: 1, mobile: false });
    await page.waitFor("!document.querySelector('.bubble').classList.contains('clampable')", { what: 'whole again when wide' });
  } finally {
    await done();
  }
});

test('a file mention in a sent message is a chip (the path link colour once the file is found, on a tinted fill, radius 4, 4 each side); an e-mail, a trailing full stop and the image token are not', { skip }, async () => {
  const t = new Transcript();
  t.user('see @/w/repo/src/a.js and @"/w/my docs/b c.txt". mail me@x.test, then [Image #1] done.');
  t.text('ok');
  const { page, done } = await open(t, { width: 500, theme: 'vscode-dark' });
  try {
    assert.deepEqual(await q(page, "[...document.querySelectorAll('.bubble .mention')].map((m) => m.textContent)"), ['@/w/repo/src/a.js', '@"/w/my docs/b c.txt"']);
    await page.waitFor("document.querySelector('.mention[data-linked]')", { what: 'the file found' });
    const look = await q(page, "(() => { const s = getComputedStyle(document.querySelector('.mention')); const r = document.querySelector('.mention').getClientRects()[0]; return { color: s.color, bg: s.backgroundColor, radius: s.borderTopLeftRadius, pad: s.paddingLeft, border: s.borderTopWidth, h: r.height }; })()");
    assert.deepEqual([look.color, look.bg, look.radius, look.pad, look.border], ['rgb(128, 203, 196)', 'rgb(39, 52, 58)', '4px', '4px', '0px']);
    const bare = await q(page, "(() => { const m = document.querySelector('.mention'); m.style.paddingBlock = '0'; const h = m.getClientRects()[0].height; m.style.paddingBlock = ''; return h; })()");
    assert.ok(Math.abs(look.h - bare - 2.6) < 0.1, `chip ${look.h} high = content area ${bare} + 1.3 above and below (the reference's 16.7 on its 14 high content area)`);
    assert.equal(await q(page, "document.querySelector('.bubble').textContent.includes('me@x.test')"), true);
    assert.equal(await q(page, "[...document.querySelectorAll('.mention')].some((m) => m.textContent.includes('me@') || m.textContent.endsWith('.'))"), false);
    assert.equal(await q(page, "getComputedStyle(document.querySelector('.bubble')).backgroundColor"), 'rgb(35, 36, 37)', 'bubble fill #232425 in a dark theme');
  } finally {
    await done();
  }
});

test('blank lines at the start of a pasted message are not drawn: the first line sits one padding plus half a line under the top', { skip }, async () => {
  const t = new Transcript();
  t.user('\n\n\nfirst line of the paste\nsecond line');
  t.text('ok');
  const { page, done } = await open(t, { width: 500, theme: 'vscode-dark' });
  try {
    assert.equal(await q(page, "document.querySelector('.bubble-text').textContent.startsWith('first line')"), true);
    const m = await q(page, "(() => { const b = document.querySelector('.bubble').getBoundingClientRect(); const r = document.createRange(); r.selectNodeContents(document.querySelector('.bubble-text').firstChild); const l = r.getClientRects()[0]; return (l.top + l.bottom) / 2 - b.top; })()");
    assert.ok(Math.abs(m - 17.5) <= 1, `first line centre ${m} below the top (target 17.7)`);
  } finally {
    await done();
  }
});

test('our paste wrapper lines are not drawn, only the two tag lines with the id attribute; other tag-like text stays', { skip }, async () => {
  const t = new Transcript();
  t.user('\n\n\n<pasted_content id="ac2e">\nthe pasted line\nsee <pasted_content id="zz"> inline and <b>bold</b>\n</pasted_content id="ac2e">\n@/home/u/attachments/paste-1.png\n');
  t.text('ok');
  const { page, done } = await open(t, { width: 500, theme: 'vscode-dark' });
  try {
    const shown = await q(page, "document.querySelector('.bubble-text').textContent");
    assert.equal(shown, 'the pasted line\nsee <pasted_content id="zz"> inline and <b>bold</b>', 'the attachment path line is the picture mention the page already folds into its chip');
  } finally {
    await done();
  }
});

test('a thumbnail in a sent bubble is a button: a click or Enter asks the host to open that picture larger (item and position), at 320, 400 and 600 px, inline and loose', { skip }, async () => {
  for (const width of [320, 400, 600]) {
    const t = new Transcript();
    t.user('compare [Image #1] and [Image #2]\n@/data/paste-0000000000000001.png\n@/data/paste-0000000000000002.png\n@/data/paste-0000000000000003.png');
    for (const n of [1, 2, 3]) t.add('attachment', { attachment: { type: 'file', filename: `/data/paste-000000000000000${n}.png`, content: { type: 'image', file: { base64: PNG_8X4, type: 'image/png' } } } });
    t.text('ok');
    const { page, stand, done } = await open(t, { width });
    try {
      const posted = [];
      const inner = page.onMessage;
      page.onMessage = (m) => { posted.push(m); return inner(m); };
      await page.waitFor("document.querySelectorAll('.chip .thumb img').length === 3", { what: 'three thumbnails' });
      assert.equal(await q(page, "[...document.querySelectorAll('.chip')].every((c) => c.tagName === 'BUTTON' && c.type === 'button')"), true, 'buttons, so Tab reaches them and Enter and Space press them');
      assert.deepEqual(await q(page, "[...document.querySelectorAll('.chip')].map((c) => c.getAttribute('aria-label'))"), ['Open image 3', 'Open image 1', 'Open image 2'], 'the loose picture sits above the text');
      assert.equal(await q(page, "document.querySelectorAll('.bubble-text .chip').length"), 2, 'two by token');
      assert.equal(await q(page, "document.querySelectorAll('.bubble .chips .chip').length"), 1, 'one loose');
      await q(page, "document.querySelectorAll('.chip')[2].click(), true");
      assert.deepEqual(posted.filter((m) => m.type === 'transcript.view').map((m) => [m.item, m.n]), [[0, 2]]);
      await q(page, "document.querySelectorAll('.chip')[0].focus(), true");
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      assert.deepEqual(posted.filter((m) => m.type === 'transcript.view').map((m) => [m.item, m.n]), [[0, 2], [0, 3]], 'Enter on the focused chip');
      assert.ok(stand);
      const box3 = await box(page, '.chip');
      assert.ok(box3.h >= 23 && box3.h <= 24, `chip height ${box3.h}`);
    } finally {
      await done();
    }
  }
});

test('a sent "/compact" is a normal bubble with the text in the monospace face at weight 600; a longer command with arguments too; plain text keeps the body face', { skip }, async () => {
  const t = new Transcript();
  t.user('/compact');
  t.text('ok');
  t.user('/model sonnet');
  t.text('ok');
  t.user('compact the notes');
  t.text('ok');
  const { page, done } = await open(t, { width: 500, theme: 'vscode-dark' });
  try {
    const rows = await q(page, "[...document.querySelectorAll('.tx-item.user .bubble')].map((b) => { const s = getComputedStyle(b); const r = b.getBoundingClientRect(); return [b.textContent, b.classList.contains('slash'), s.fontWeight, s.fontFamily.includes('monospace') || s.fontFamily !== getComputedStyle(document.body).fontFamily, Math.round(r.height), s.backgroundColor, s.borderTopWidth]; })");
    const [compact, model, plain] = rows;
    assert.deepEqual([compact[0], compact[1], compact[2]], ['/compact', true, '600']);
    assert.deepEqual([model[0], model[1], model[2]], ['/model sonnet', true, '600']);
    assert.deepEqual([plain[0], plain[1], plain[2]], ['compact the notes', false, '400']);
    assert.ok(compact[4] >= 34 && compact[4] <= 36, `one line bubble ${compact[4]} high (reference 36, one body line 35)`);
    assert.equal(compact[5], 'rgb(35, 36, 37)', 'the same fill as any bubble');
    assert.equal(compact[6], '0px', 'no border');
  } finally {
    await done();
  }
});

test('a waiting bubble drawn again after a reload takes the pictures the host sends for it; a picture for a bubble that is gone draws nothing', { skip }, async () => {
  const { page, done } = await open(story());
  try {
    const gif = 'R0lGODlhAQABAIAAAP8AAAAAACwAAAAAAQABAAACAkQBADs=';
    const post = (message) => q(page, `window.postMessage(${JSON.stringify({ v: 1, ...message })}, '*'), true`);
    await q(page, "window.familiarTranscript.setDelivery('w1', 'queued', 'look [Image #1]'), true");
    await post({ type: 'input.picture', clientId: 'gone', n: 1, mime: 'image/gif', data: gif });
    await post({ type: 'input.picture', clientId: 'w1', n: 1, mime: 'image/gif', data: gif });
    await page.waitFor("document.querySelector('.pending .chip .thumb img')", { what: 'the thumbnail' });
    assert.equal(await q(page, "document.querySelectorAll('.tx-item.pending').length"), 1);
  } finally {
    await done();
  }
});

const QUOTED = '> quoted one\n> quoted two\nreply right after\n\n>> deeper\n> back out\n> <img src=x onerror=alert(1)>\nlast @a/b.js';
/** What a bubble's text box shows: its quote blocks (visible text), the text outside them, and what a selection of the whole box copies. */
const quoteView = (page, selector) => q(page, `(() => {
  const box = document.querySelector(${JSON.stringify(selector)});
  const range = document.createRange(); range.selectNodeContents(box); getSelection().removeAllRanges(); getSelection().addRange(range);
  const copied = getSelection().toString(); getSelection().removeAllRanges();
  const shown = (node) => [...(node.querySelector(':scope > .quote-body') || node).childNodes].filter((n) => !(n.classList && n.classList.contains('quote-mark'))).map((n) => (n.nodeName === 'BLOCKQUOTE' ? '' : n.textContent)).join('');
  const quotes = [...box.querySelectorAll('blockquote')].map((e) => { const cs = getComputedStyle(e); return { text: shown(e), depth: e.parentElement.closest('blockquote') ? 2 : 1, bar: cs.borderLeftStyle + ' ' + cs.borderLeftWidth, tint: cs.backgroundColor, left: e.getBoundingClientRect().left }; });
  const marks = [...box.querySelectorAll('.quote-mark')].map((e) => e.getBoundingClientRect().width);
  const outside = [...box.childNodes].filter((n) => n.nodeName !== 'BLOCKQUOTE').map((n) => n.textContent).join('');
  return { quotes, outside, copied, marks: Math.max(...marks), injected: box.querySelectorAll('img[src=x]').length };
})()`);

function assertQuoted(view) {
  assert.deepEqual(view.quotes.map((e) => [e.text, e.depth]), [['quoted one\nquoted two\n', 1], ['back out\n<img src=x onerror=alert(1)>\n', 1], ['deeper\n', 2]]);
  assert.equal(view.outside, 'reply right after\n\nlast @a/b.js');
  assert.equal(view.copied, QUOTED);
  assert.equal(view.marks, 0, 'the markers take no room');
  assert.equal(view.injected, 0);
  for (const quote of view.quotes) {
    assert.equal(quote.bar, 'solid 3px');
    assert.notEqual(quote.tint, 'rgba(0, 0, 0, 0)');
  }
  const [outer, inner] = [view.quotes.find((e) => e.depth === 1 && e.text.startsWith('back out')), view.quotes.find((e) => e.depth === 2)];
  assert.ok(inner.left > outer.left, 'a nested quote is indented');
}

test('quote lines of a sent message and of a waiting one are quote blocks; the text after them is outside; copy keeps the markers', { skip }, async () => {
  const t = new Transcript();
  t.user(QUOTED);
  const { page, done } = await open(t, { theme: 'vscode-dark', height: 700 });
  try {
    await page.evaluate("document.documentElement.style.setProperty('--vscode-foreground', '#ccc'), document.documentElement.style.setProperty('--vscode-textBlockQuote-border', '#616161'), document.documentElement.style.setProperty('--vscode-textLink-foreground', '#4daafc'), true");
    assertQuoted(await quoteView(page, '.tx-item.user .bubble-text'));
    await q(page, "document.querySelector('.tx-item.user .bubble').classList.add('expanded'), true");
    assert.equal((await box(page, '.tx-item.user .quote-body')).h, 40, 'two quoted lines, 20 each');
    await page.evaluate(`(window.familiarTranscript.setDelivery('c1', 'queued', ${JSON.stringify(QUOTED)}), true)`);
    await page.frames();
    assertQuoted(await quoteView(page, '.tx-item.pending .bubble-text'));
    await page.evaluate("(window.familiarTranscript.setDelivery('c2', 'sending', '> see [Image #1] here\\nok'), true)");
    await page.frames();
    assert.equal(await q(page, "document.querySelector('[data-client=c2] blockquote .chip.inline').textContent"), 'Image 1');
  } finally {
    await done();
  }
});

test('a short one-line quote is a quote block; a `>` that does not start a line stays text; very deep markers stop at five levels', { skip }, async () => {
  const t = new Transcript();
  t.user('> short');
  t.text('ok');
  t.user('a > b');
  t.text('ok');
  t.user(`${'>'.repeat(5000)} deep`);
  const { page, done } = await open(t, { height: 900 });
  try {
    const counts = await q(page, "[...document.querySelectorAll('.tx-item.user .bubble')].map((b) => b.querySelectorAll('blockquote').length)");
    assert.deepEqual(counts, [1, 0, 5]);
  } finally {
    await done();
  }
});

test('the pinned prompt draws its quoted lines as one quote line above the reply text', { skip }, async () => {
  const t = new Transcript();
  t.user('> quoted one\n> quoted two\nthe reply');
  t.text(Array.from({ length: 80 }, (_, n) => `line ${n}`).join('\n\n'));
  const { page, done } = await open(t);
  try {
    await page.evaluate("document.getElementById('tx-scroller').scrollTop = 600, true");
    await page.waitFor("!document.getElementById('tx-pinned').hidden && document.querySelector('.pinned-text')", { what: 'the pinned bar' });
    assert.equal(await q(page, "document.querySelector('.pinned-quote').textContent"), 'quoted one quoted two');
    assert.equal(await q(page, "document.querySelector('.pinned-text').textContent"), 'quoted one quoted twothe reply');
    const [quote, bar] = [await box(page, '.pinned-quote'), await box(page, '.pinned-bar')];
    const text = await box(page, '.pinned-text');
    assert.deepEqual([quote.h, (await box(page, '.pinned-rest')).h, text.h], [32, 21, 59], 'the quote (one line and its padding), the gap, the reply line');
    assert.ok(text.bottom <= bar.bottom);
  } finally {
    await done();
  }
});

const quoted = (count) => Array.from({ length: count }, (_, n) => `> quoted ${n}`).join('\n');
const replies = (count) => Array.from({ length: count }, (_, n) => `reply ${n}`).join('\n');
const height = async (page, selector) => Math.round((await box(page, selector)).h);
const moreShown = (page) => q(page, "[...document.querySelectorAll('.quote-more')].map((b) => !b.hidden && getComputedStyle(b).display !== 'none')");

test('a quote of more than three lines shows three and "Show more"; three or fewer show whole; Copy leaves the button out', { skip }, async () => {
  const t = new Transcript();
  t.user(`${quoted(3)}\nshort`);
  t.text('ok');
  t.user(`${quoted(4)}\nshort`);
  t.text('ok');
  t.user(`> ${'one long quoted line that wraps '.repeat(12)}`);
  const { page, done } = await open(t, { height: 900 });
  try {
    await page.waitFor("document.querySelectorAll('.quote-more:not([hidden])').length === 2", { what: 'the two cut quotes' });
    assert.deepEqual(await moreShown(page), [false, true, true]);
    assert.deepEqual(await q(page, "[...document.querySelectorAll('.quote-body')].map((e) => Math.round(e.getBoundingClientRect().height))"), [60, 60, 60]);
    const second = "document.querySelectorAll('.tx-item.user .bubble-text')[1]";
    await q(page, `${second}.querySelector('.quote-more').click(), true`);
    await page.frames();
    assert.equal(await q(page, `${second}.querySelector('.quote-body').offsetHeight`), 80);
    assert.deepEqual(await q(page, `[${second}.querySelector('.quote-more').dataset.label, ${second}.querySelector('.quote-more').getAttribute('aria-expanded')]`), ['Show less', 'true']);
    assert.equal(await q(page, `(() => { const r = document.createRange(); r.selectNodeContents(${second}); getSelection().removeAllRanges(); getSelection().addRange(r); return getSelection().toString(); })()`), `${quoted(4)}\nshort`);
    await q(page, `${second}.querySelector('.quote-more').click(), true`);
    await page.frames();
    assert.equal(await q(page, `${second}.querySelector('.quote-body').offsetHeight`), 60);
  } finally {
    await done();
  }
});

test('a long quote with a short reply keeps the reply in view; a long reply collapses to one quote line and one reply line, and expands', { skip }, async () => {
  const t = new Transcript();
  t.user(`${quoted(20)}\nshort reply`);
  t.text('ok');
  t.user(`${quoted(8)}\n${replies(12)}`);
  const { page, done } = await open(t, { height: 900 });
  try {
    await page.waitFor("document.querySelector('.bubble.clampable')", { what: 'the collapsed bubble' });
    assert.deepEqual(await q(page, "[...document.querySelectorAll('.tx-item.user .bubble')].map((b) => b.classList.contains('clampable'))"), [false, true]);
    const collapsed = '.tx-item.user .bubble.clampable .bubble-text';
    assert.equal(await height(page, collapsed), 20 + 12 + 6 + 21);
    assert.equal(await height(page, `${collapsed} .quote-body`), 20);
    await q(page, "document.querySelector('.bubble-chev:not([hidden])').click(), true");
    await page.frames();
    assert.equal(await height(page, `${collapsed} .quote-body`), 60, 'expanded, the quote keeps its own three lines');
  } finally {
    await done();
  }
});

test('the quote block: accent bar, rounded, padded, muted and smaller, 6 px above the reply, in dark, light and high contrast', { skip }, async () => {
  for (const theme of ['vscode-dark', 'vscode-light', 'vscode-high-contrast']) {
    const t = new Transcript();
    t.user('> quoted\nreply');
    const { page, done } = await open(t, { theme });
    try {
      await q(page, "Object.entries({ '--vscode-foreground': '#cccccc', '--vscode-textLink-foreground': '#4daafc', '--vscode-descriptionForeground': '#9d9d9d' }).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true");
      const look = await q(page, `(() => { const e = document.querySelector('.user-quote'); const c = getComputedStyle(e);
        const r = document.createRange(); r.selectNodeContents(e.nextSibling); return { bar: [c.borderLeftWidth, c.borderLeftStyle, c.borderLeftColor], radius: c.borderRadius, pad: c.padding, size: c.fontSize,
          color: c.color, margin: c.margin, gap: r.getClientRects()[0].top - e.getBoundingClientRect().bottom, tint: c.backgroundColor }; })()`);
      assert.deepEqual([look.bar, look.radius, look.pad, look.size, look.margin], [['3px', 'solid', 'rgb(77, 170, 252)'], '6px', '6px 10px', '13px', '0px 0px 6px'], theme);
      assert.notEqual(look.color, 'rgb(204, 204, 204)', theme);
      assert.notEqual(look.tint, 'rgba(0, 0, 0, 0)', theme);
      assert.ok(look.gap >= 6 && look.gap <= 10, `${theme}: ${look.gap}`);
    } finally {
      await done();
    }
  }
});

test('a waiting bubble draws the same quote as the sent one and offers "Show more" too', { skip }, async () => {
  const t = new Transcript();
  t.user('hello');
  const { page, done } = await open(t, { height: 800 });
  try {
    await page.evaluate(`(window.familiarTranscript.setDelivery('c1', 'queued', ${JSON.stringify(`${quoted(5)}\nreply`)}), true)`);
    await page.frames();
    assert.equal(await height(page, '.pending .quote-body'), 60);
    assert.equal(await q(page, "document.querySelector('.pending .quote-more').hidden"), false);
    await q(page, "document.querySelector('.pending .quote-more').click(), true");
    await page.frames();
    assert.equal(await height(page, '.pending .quote-body'), 100);
    await page.evaluate("(window.familiarTranscript.setDelivery('c1', 'sending'), true)");
    await page.frames();
    assert.equal(await height(page, '.pending .quote-body'), 100, 'a new delivery state does not close it');
  } finally {
    await done();
  }
});
