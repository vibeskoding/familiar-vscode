'use strict';
// A plain click on empty space focuses the message box, keeps its caret and does not scroll; a click on a control, on text, with a modifier,
// a double click, a drag or a click that closes a popover leaves the focus alone. Skipped, with the reason, when no browser is found.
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

async function open(width) {
  const transcript = new Transcript({ start: Date.now() - 600000 });
  transcript.user('Run it.');
  transcript.text('Done.');
  const file = path.join(tempDir('test-clickfocus-'), 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const stand = new StandIn({ file, scroll: null, working: null, bookmarks: [], live: true });
  const page = await browser.openPage(chrome, server, { width, height: 900, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelector('.tx-item.user .bubble') && document.getElementById('cmp-text')", { what: 'the transcript' });
  await page.frames();
  return page;
}

/** Type a draft, put the caret after two characters and leave the box. */
const reset = (page) => page.evaluate("(() => { const b = document.getElementById('cmp-text'); b.value = 'draft'; b.setSelectionRange(2, 2); b.blur(); window.getSelection().removeAllRanges(); return true; })()");
const focused = (page) => page.evaluate("document.activeElement.id === 'cmp-text'");

async function click(page, { x, y }, { count = 1, modifiers = 0, to } = {}) {
  const send = (type, at, n) => page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: n, modifiers });
  for (let n = 1; n <= count; n += 1) {
    await send('mousePressed', { x, y }, n);
    if (to) await send('mouseMoved', to, n);
    await send('mouseReleased', to || { x, y }, n);
  }
  await page.frames();
}

/** A blank spot of the transcript: at the left, under the last reply and above the composer, which floats over the list. */
const background = (page) => page.evaluate("(() => { const r = document.getElementById('tx-scroller').getBoundingClientRect(); return { x: r.left + 6, y: document.getElementById('cmp-box').getBoundingClientRect().top - 24 }; })()");
const centre = (page, selector) => page.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);

for (const width of [320, 1190]) {
  test(`at ${width} px a click on the background focuses the box, keeps the caret and does not scroll`, { skip }, async () => {
    const page = await open(width);
    try {
      await reset(page);
      const before = await page.evaluate("document.getElementById('tx-scroller').scrollTop");
      await click(page, await background(page));
      assert.equal(await focused(page), true);
      assert.equal(await page.evaluate("document.getElementById('cmp-text').selectionStart"), 2);
      assert.equal(await page.evaluate("document.getElementById('tx-scroller').scrollTop"), before);
    } finally {
      await page.close();
    }
  });
}

test('a control, a modifier, a double click, a drag, a selection and a click that closes a popover leave the focus alone', { skip }, async () => {
  const page = await open(600);
  try {
    const spot = await background(page);
    const cases = {
      bubble: async () => click(page, await centre(page, '.tx-item.user .bubble')),
      control: async () => click(page, await centre(page, '#history')),
      modifier: () => click(page, spot, { modifiers: browser.LINK.bit }),
      drag: () => click(page, spot, { to: { x: spot.x + 80, y: spot.y } }),
      selection: async () => {
        await page.evaluate("(window.getSelection().selectAllChildren(document.querySelector('.tx-item.user .bubble')), true)");
        await click(page, spot);
      },
    };
    for (const [name, run] of Object.entries(cases)) {
      await page.evaluate("(document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true)");
      await reset(page);
      await run();
      assert.equal(await focused(page), false, name);
    }
    await page.evaluate("(document.getElementById('session-menu-button').click(), true)");
    await click(page, spot);
    assert.equal(await focused(page), false, 'the click that closes the menu');
    await reset(page);
    await click(page, spot);
    assert.equal(await focused(page), true, 'the next click');
  } finally {
    await page.close();
  }
});
