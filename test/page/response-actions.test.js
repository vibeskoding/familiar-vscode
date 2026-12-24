'use strict';
// The action row under a reply (copy, bookmark; in the flow, so it covers nothing) and the Rewind icon of a user bubble, in a real browser at 320, 400 and 600 px: the row stays while the
// pointer crosses the gap between the text and the icons (no dead strip, a short linger), a bookmarked reply shows its green bookmark at rest, a click
// gives feedback (green bookmark with a pop, a check that fades back to the copy glyph once the host confirmed), reduced motion, keyboard, and no DOM growth.
// Set FAMILIAR_SHOTS_DIR to also write a screenshot per width and state. Skipped, with the reason, when no browser is found.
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
const SHOTS = process.env.FAMILIAR_SHOTS_DIR;
const DONE_GREEN = 'rgb(95, 185, 131)';
const LINGER_PAST_MS = 400;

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
  t.user('first question');
  t.text('First answer, one line of text.');
  t.user('second question');
  t.text('Second answer, one line of text.');
  t.user('third question');
  t.text('Third answer, the last of the session.');
  return t;
}

async function open({ width = 600, bookmarks = [], theme = 'vscode-dark', height = 700 } = {}) {
  const file = path.join(tempDir('test-acts-'), 's.jsonl');
  fs.writeFileSync(file, story().text_());
  const stand = new StandIn({ file, bookmarks });
  const page = await browser.openPage(chrome, server, { width, height, theme });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item.reply[data-filled]').length === 3", { what: 'the three replies' });
  await page.frames();
  return { page, stand, done: () => page.close() };
}

const mouse = (page, x, y, type = 'mouseMoved') => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rect = (page, expression) => page.evaluate(`(() => { const r = (${expression}).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; })()`);
/** The first reply: it is not the last of the session, so its row shows on hover only. */
const FIRST = "document.querySelectorAll('.tx-item.reply')[0]";
const ROW = `${FIRST}.querySelector('.actions-row')`;
const COPY = `${ROW}.querySelector('[data-act="copy"]')`;
const MARK = `${ROW}.querySelector('[data-act="bookmark"]')`;
const shown = (page) => page.evaluate(`(() => { const row = ${ROW}; return getComputedStyle(row).pointerEvents === 'auto' && [...row.children].every((c) => getComputedStyle(c).opacity === '1'); })()`);
const centre = async (page, expression) => { const r = await rect(page, expression); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };

async function shot(page, name) {
  if (!SHOTS) return;
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
}

for (const width of [320, 400, 600]) {
  test(`${width} px: the row appears on hover of the text and stays while the pointer crosses to the icons, in steps and diagonally`, { skip }, async () => {
    const { page, done } = await open({ width });
    try {
      assert.equal(await shown(page), false, 'hidden at rest');
      assert.equal(await page.evaluate(`getComputedStyle(${ROW}.querySelector('.msg-time')).opacity`), '0', 'the time is hidden at rest too');
      const item = await rect(page, FIRST);
      const text = await rect(page, `${FIRST}.querySelector('.md')`);
      await mouse(page, text.left + 20, text.top + 8);
      await page.waitFor(`(() => { const row = ${ROW}; return getComputedStyle(row.firstElementChild).opacity === '1'; })()`, { what: 'the row shown on hover' });
      assert.equal(await shown(page), true);
      await shot(page, `actions-${width}-hover`);
      // Down the left edge in steps, pausing in the strip right under the text (the old dead strip): the row must stay.
      const target = await centre(page, COPY);
      for (const y of [text.bottom - 2, text.bottom + 1, item.bottom - 2, target.y]) {
        await mouse(page, target.x, y);
        await sleep(LINGER_PAST_MS);
        assert.equal(await shown(page), true, `still shown with the pointer at y=${y}: ${JSON.stringify(await page.evaluate(`(() => { const row = ${ROW}; const hit = document.elementFromPoint(${target.x}, ${y}); return { pe: getComputedStyle(row).pointerEvents, ops: [...row.children].map((c) => getComputedStyle(c).opacity), hit: hit && hit.className + '/' + hit.tagName, hover: ${FIRST}.matches(':hover'), item: ${JSON.stringify(item)}, text: ${JSON.stringify(text)}, row: row.getBoundingClientRect().top }; })()`))}`);
      }
      // The icon is hoverable and a click lands on it.
      assert.equal(await page.evaluate(`document.elementFromPoint(${target.x}, ${target.y}) === ${COPY} || ${COPY}.contains(document.elementFromPoint(${target.x}, ${target.y}))`), true, 'the copy button is under the pointer');
      // Diagonal: from the right end of the text toward the bookmark button, straight across the gap.
      const mark = await centre(page, MARK);
      await mouse(page, text.right - 10, text.top + 8);
      const steps = 6;
      for (let i = 1; i <= steps; i += 1) {
        await mouse(page, (text.right - 10) + (mark.x - (text.right - 10)) * (i / steps), (text.top + 8) + (mark.y - (text.top + 8)) * (i / steps));
        await sleep(40);
      }
      await sleep(LINGER_PAST_MS);
      assert.equal(await shown(page), true, 'shown after a diagonal move onto the bookmark');
      // Leaving the reply hides it again, after the linger.
      await mouse(page, 2, 2);
      await page.waitFor(`getComputedStyle(${ROW}.firstElementChild).opacity === '0' && getComputedStyle(${ROW}).pointerEvents === 'none'`, { what: 'hidden after the pointer left', ms: 3000 });
    } finally {
      await done();
    }
  });
}

test('the row has its own room and does not move the content when it appears; the DOM does not grow with hover and clicks', { skip }, async () => {
  const { page, done } = await open();
  try {
    const before = await page.evaluate(`({ nodes: document.querySelectorAll('#tx-rows *').length, rows: document.querySelectorAll('.actions-row').length, top: ${FIRST}.getBoundingClientRect().height, next: document.querySelectorAll('.tx-item')[2].getBoundingClientRect().top })`);
    const text = await rect(page, `${FIRST}.querySelector('.md')`);
    await mouse(page, text.left + 20, text.top + 8);
    await page.waitFor(`getComputedStyle(${ROW}.firstElementChild).opacity === '1'`, { what: 'shown' });
    const c = await centre(page, MARK);
    await mouse(page, c.x, c.y);
    await mouse(page, c.x, c.y, 'mousePressed');
    await mouse(page, c.x, c.y, 'mouseReleased');
    await sleep(200);
    const after = await page.evaluate(`({ nodes: document.querySelectorAll('#tx-rows *').length, rows: document.querySelectorAll('.actions-row').length, top: ${FIRST}.getBoundingClientRect().height, next: document.querySelectorAll('.tx-item')[2].getBoundingClientRect().top })`);
    assert.equal(after.rows, before.rows, 'one row per reply, none added');
    assert.equal(after.nodes, before.nodes, 'no element added');
    assert.equal(after.top, before.top, 'the reply did not change height');
    assert.equal(after.next, before.next, 'the next item did not move');
    assert.equal(before.rows, 3);
  } finally {
    await done();
  }
});

test('bookmark: a click turns the glyph green and solid at once, it stays in view without hover, a second click returns it to the neutral glyph; persists across a rebuild', { skip }, async () => {
  const { page, stand, done } = await open();
  try {
    const text = await rect(page, `${FIRST}.querySelector('.md')`);
    await mouse(page, text.left + 20, text.top + 8);
    await page.waitFor(`getComputedStyle(${MARK}).opacity === '1'`, { what: 'shown' });
    const c = await centre(page, MARK);
    assert.equal(await page.evaluate(`${MARK}.getAttribute('aria-pressed')`), 'false');
    assert.equal(await page.evaluate(`${MARK}.getAttribute('aria-label')`), 'Bookmark this reply');
    await mouse(page, c.x, c.y);
    await mouse(page, c.x, c.y, 'mousePressed');
    await mouse(page, c.x, c.y, 'mouseReleased');
    await page.waitFor(`${MARK}.classList.contains('on')`, { what: 'the glyph on at once' });
    const on = await page.evaluate(`({ pressed: ${MARK}.getAttribute('aria-pressed'), label: ${MARK}.getAttribute('aria-label'), title: ${MARK}.title, colour: getComputedStyle(${MARK}).color, solid: getComputedStyle(${MARK}.querySelector('.solid')).display, outline: getComputedStyle(${MARK}.querySelector('.outline')).display, live: document.querySelector('.sr-only[role="status"]').textContent })`);
    assert.equal(on.pressed, 'true');
    assert.equal(on.label, 'Remove bookmark');
    assert.equal(on.title, 'Remove bookmark');
    assert.equal(on.colour, DONE_GREEN);
    assert.notEqual(on.solid, 'none');
    assert.equal(on.outline, 'none');
    assert.equal(on.live, 'Bookmarked');
    await shot(page, 'actions-bookmark-on-hover');
    await mouse(page, 2, 2);
    await sleep(LINGER_PAST_MS);
    const rest = await page.evaluate(`({ mark: getComputedStyle(${MARK}).opacity, marks: getComputedStyle(${MARK}).pointerEvents, copy: getComputedStyle(${COPY}).opacity })`);
    assert.deepEqual(rest, { mark: '1', marks: 'auto', copy: '0' }, 'only the bookmark stays in view at rest');
    await shot(page, 'actions-bookmark-on-rest');
    await page.waitFor('true', { what: 'a frame' });
    await page.frames();
    // A rebuild of the page from the host's list shows the same state without a click.
    const ids = [...stand.bookmarks];
    assert.equal(ids.length, 1);
    await done();
    const second = await open({ bookmarks: ids });
    try {
      const again = await second.page.evaluate(`(() => { const b = ${MARK}; return { on: b.classList.contains('on'), colour: getComputedStyle(b).color, opacity: getComputedStyle(b).opacity }; })()`);
      assert.deepEqual(again, { on: true, colour: DONE_GREEN, opacity: '1' });
      const m = await centre(second.page, MARK);
      await mouse(second.page, m.x, m.y);
      await mouse(second.page, m.x, m.y, 'mousePressed');
      await mouse(second.page, m.x, m.y, 'mouseReleased');
      await second.page.waitFor(`!${MARK}.classList.contains('on')`, { what: 'the second click removes it' });
      assert.equal(await second.page.evaluate(`document.querySelector('.sr-only[role="status"]').textContent`), 'Bookmark removed');
      assert.equal(await second.page.evaluate(`${MARK}.getAttribute('aria-pressed')`), 'false');
    } finally {
      await second.done();
    }
  } finally {
    await done().catch(() => undefined);
  }
});

test('copy: once the clipboard holds the reply, the glyph is a green check for about 1.2 s, fades out and the copy glyph returns; the layout does not move', { skip }, async () => {
  const { page, stand, done } = await open();
  try {
    const text = await rect(page, `${FIRST}.querySelector('.md')`);
    await mouse(page, text.left + 20, text.top + 8);
    await page.waitFor(`getComputedStyle(${COPY}).opacity === '1'`, { what: 'shown' });
    const original = await page.evaluate(`${COPY}.innerHTML`);
    const size = await rect(page, COPY);
    const c = await centre(page, COPY);
    await mouse(page, c.x, c.y);
    await mouse(page, c.x, c.y, 'mousePressed');
    await mouse(page, c.x, c.y, 'mouseReleased');
    await page.waitFor(`${COPY}.dataset.state === 'ok'`, { what: 'the check' });
    assert.equal(stand.calls.copies.length, 0, 'the page wrote the reply itself, formatted');
    const ok = await page.evaluate(`({ colour: getComputedStyle(${COPY}).color, html: ${COPY}.innerHTML, label: ${COPY}.getAttribute('aria-label'), live: document.querySelector('.sr-only[role="status"]').textContent })`);
    assert.equal(ok.colour, DONE_GREEN);
    assert.notEqual(ok.html, original, 'the glyph is the check');
    assert.equal(ok.label, 'Copied');
    assert.equal(ok.live, 'Copied');
    assert.deepEqual(await rect(page, COPY), size, 'the button did not move or change size');
    await shot(page, 'actions-copy-check');
    await page.waitFor(`${COPY}.dataset.state === 'fade' && getComputedStyle(${COPY}.querySelector('svg')).transitionDuration === '0.3s'`, { what: 'the fade', ms: 3000 });
    await page.waitFor(`${COPY}.dataset.state === undefined && ${COPY}.innerHTML === ${JSON.stringify(original)}`, { what: 'the copy glyph back', ms: 3000 });
    assert.equal(await page.evaluate(`${COPY}.getAttribute('aria-label')`), 'Copy');
  } finally {
    await done();
  }
});

test('reduced motion: the linger, the fade and the pop have no duration', { skip }, async () => {
  const { page, done } = await open();
  try {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    const m = await page.evaluate(`(() => { const row = ${ROW}; const cs = getComputedStyle(row.firstElementChild); const mk = ${MARK}; mk.classList.add('pop'); return { delay: cs.transitionDelay, duration: cs.transitionDuration.split(', ')[0], pop: getComputedStyle(mk).animationDuration }; })()`);
    assert.equal(m.delay.split(', ')[0], '0s');
    assert.equal(m.duration, '0s');
    assert.equal(m.pop, '0s');
  } finally {
    await done();
  }
});

test('keyboard: Tab reaches the icons in the hidden row and shows it; Enter and Space activate copy and bookmark', { skip }, async () => {
  const { page, stand, done } = await open();
  try {
    await page.evaluate(`${COPY}.focus(), true`);
    await page.waitFor(`getComputedStyle(${COPY}).opacity === '1' && getComputedStyle(${ROW}).pointerEvents === 'auto'`, { what: 'the row shown by focus' });
    const key = (type, k, code, text) => page.send('Input.dispatchKeyEvent', { type, key: k, code, ...(text ? { text } : {}) });
    await key('keyDown', 'Enter', 'Enter', '\r');
    await key('keyUp', 'Enter', 'Enter');
    await page.waitFor(`${COPY}.dataset.state === 'ok'`, { what: 'Enter copies' });
    await page.evaluate(`${MARK}.focus(), true`);
    await key('keyDown', ' ', 'Space', ' ');
    await key('keyUp', ' ', 'Space');
    await page.waitFor(`${MARK}.getAttribute('aria-pressed') === 'true'`, { what: 'Space bookmarks' });
    assert.equal(stand.calls.copies.length, 0, 'the page wrote the reply itself');
    assert.equal(stand.bookmarks.size, 1);
  } finally {
    await done();
  }
});

test('the pointer between a bubble and its row keeps the Rewind icon', { skip }, async () => {
  const { page, done } = await open();
  try {
    const bubble = await rect(page, "document.querySelector('.tx-item.user .bubble')");
    await mouse(page, bubble.left + 10, bubble.top + 10);
    await page.waitFor("document.querySelector('.rewind') && getComputedStyle(document.querySelector('.rewind')).opacity === '1'", { what: 'the icon built and shown' });
    const icon = await rect(page, "document.querySelector('.rewind')");
    const copy = await rect(page, `document.querySelector('.user-tools [data-act="copy"]')`);
    const x = (copy.right + bubble.left) / 2;
    const y = icon.top + icon.height / 2;
    await mouse(page, x, y);
    await sleep(LINGER_PAST_MS);
    assert.equal(await page.evaluate(`!!document.elementFromPoint(${x}, ${y}).closest('.tx-item.user')`), true, 'the gap belongs to the message');
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.rewind')).opacity"), '1');
  } finally {
    await done();
  }
});
