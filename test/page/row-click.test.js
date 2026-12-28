'use strict';
// The click target of a row that opens and closes (tool row, task notice): its text up to the chevron, not only the chevron and not the empty rest of the
// line (hit-area.test.js sweeps every kind of row). Real mouse and key events in the real page at 320, 400 and 600 px: a click on the text, the meta and
// the chevron each toggle once, one on the empty side does nothing; the end of a drag, a
// selection, a link or button inside the line and a row without a body do nothing; a double click toggles once (its first click; the second is ignored);
// Enter and Space on the chevron toggle; each row has one tab stop, named by its text. Skipped, with the reason, when no browser is found.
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
const WIDTHS = [320, 400, 600];
const LONG = 'cd /workspace/services/payments && npm run lint -- --max-warnings 0 && npm run typecheck && npm test -- --runInBand --coverage --reporter=spec --grep "retries the capture"';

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

function transcript() {
  const t = new Transcript({ start: Date.now() - 600000 });
  t.user('Run it.');
  const quick = t.tool('Bash', { command: 'ls', description: 'List files' });
  t.result(quick.id, 'a\nb\nc');
  const long = t.tool('Bash', { command: LONG });
  t.result(long.id, 'x\ny');
  const read = t.tool('Read', { file_path: '/workspace/src/a.js' });
  t.result(read.id, '1\tx\n');
  t.text('Done.');
  t.user('<task-notification>\n<task-id>agent-old0</task-id>\n<tool-use-id>toolu_x</tool-use-id>\n<status>completed</status>\n<summary>Agent "Read the lexer" completed</summary>\n<result>The lexer consumes one token per call.</result>\n</task-notification>');
  return t.text_();
}

async function open(width) {
  const file = path.join(tempDir('test-rowclick-'), 's.jsonl');
  fs.writeFileSync(file, transcript());
  const stand = new StandIn({ file, scroll: null, working: null, bookmarks: [], live: true });
  const page = await browser.openPage(chrome, server, { width, height: 900, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.group-head').length > 0 && document.querySelector('.notice-line')", { what: 'the group and the notice' });
  await page.evaluate(`(() => { for (const g of document.querySelectorAll('.group-head[aria-expanded="false"]')) g.click(); return true; })()`);
  await page.waitFor("document.querySelectorAll('.row-line').length >= 3", { what: 'the rows' });
  await page.evaluate("document.documentElement.style.setProperty('--vscode-focusBorder', '#0078d4'), true");
  await page.frames();
  return page;
}

const mouse = (page, type, x, y, clickCount = 1) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount });
async function click(page, x, y, count = 1) {
  for (let n = 1; n <= count; n += 1) {
    await mouse(page, 'mousePressed', x, y, n);
    await mouse(page, 'mouseReleased', x, y, n);
  }
  await page.frames();
}

/** Centre-left point (x, y) of an element picked by an expression, scrolled into view. `at` is a fraction of its width. */
async function point(page, find, at = 0.5) {
  return page.evaluate(`(() => { const e = ${find}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width * ${at}, y: r.top + r.height / 2, right: r.right, left: r.left }; })()`);
}

const ROW = (label) => `[...document.querySelectorAll('.row-line')].find((l) => l.textContent.includes(${JSON.stringify(label)}))`;
const expanded = (page, label) => page.evaluate(`(() => { const b = ${ROW(label)}.querySelector('[aria-expanded]'); return b ? b.getAttribute('aria-expanded') : null; })()`);
const noticeOpen = (page) => page.evaluate("Boolean(document.querySelector('.notice-detail'))");

for (const width of WIDTHS) {
  test(`rows at ${width} px: a click on the text, the meta and the chevron each toggle once, one on the empty side does nothing`, { skip }, async () => {
    const page = await open(width);
    try {
      const spots = {
        text: () => point(page, `${ROW('List files')}.querySelector('.desc')`, 0.3),
        meta: () => point(page, `${ROW('List files')}.querySelector('.meta')`),
        chevron: () => point(page, `${ROW('List files')}.querySelector('.chev')`),
      };
      for (const [name, where] of Object.entries(spots)) {
        const before = await expanded(page, 'List files');
        const p = await where();
        await click(page, p.x, p.y);
        const after = await expanded(page, 'List files');
        assert.ok(before !== null && after !== null && before !== after, `${name}: the row went from ${before} to ${after}`);
        const p2 = await where();
        await click(page, p2.x, p2.y);
        assert.equal(await expanded(page, 'List files'), before, `${name}: the second click closes it again`);
      }
      const line = await point(page, ROW('List files'));
      const closed = await expanded(page, 'List files');
      await click(page, line.right - 6, line.y);
      assert.equal(await expanded(page, 'List files'), closed, 'the empty side of the line is no target');
    } finally {
      await page.close();
    }
  });

  test(`rows at ${width} px: the end of a drag, a selection, a double click and the full-text link do not toggle twice or at all`, { skip }, async () => {
    const page = await open(width);
    try {
      const before = await expanded(page, 'List files');
      const from = await point(page, `${ROW('List files')}.querySelector('.desc')`, 0.05);
      const to = await point(page, `${ROW('List files')}.querySelector('.desc')`, 0.95);
      await mouse(page, 'mousePressed', from.x, from.y);
      await mouse(page, 'mouseMoved', (from.x + to.x) / 2, to.y);
      await mouse(page, 'mouseMoved', to.x, to.y);
      await mouse(page, 'mouseReleased', to.x, to.y);
      await page.frames();
      assert.equal(await expanded(page, 'List files'), before, 'a drag over the text does not toggle');
      assert.ok(await page.evaluate('String(window.getSelection()).length > 0'), 'the drag selected text');
      // A click inside the selection of the line: the selection is not collapsed at mouse-up, so it does not toggle either.
      await page.evaluate(`(() => { const d = ${ROW('List files')}.querySelector('.desc'); const r = document.createRange(); r.selectNodeContents(d); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); return true; })()`);
      const meta = await point(page, `${ROW('List files')}.querySelector('.meta')`);
      await mouse(page, 'mousePressed', meta.x, meta.y);
      await page.evaluate(`(() => { const d = ${ROW('List files')}.querySelector('.desc'); const r = document.createRange(); r.selectNodeContents(d); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); return true; })()`);
      await mouse(page, 'mouseReleased', meta.x, meta.y);
      assert.equal(await expanded(page, 'List files'), before, 'a click that ends with the line text selected does not toggle');
      await page.evaluate('window.getSelection().removeAllRanges(), true');
      // A double click toggles once: its first click; the second (detail 2) is ignored.
      const word = await point(page, `${ROW('List files')}.querySelector('.desc')`, 0.3);
      await click(page, word.x, word.y, 2);
      const afterDouble = await expanded(page, 'List files');
      assert.notEqual(afterDouble, before, 'a double click toggles once (the first click)');
      // The full-text control of a long command keeps its own action and does not toggle the row.
      const link = await page.evaluate("Boolean(document.querySelector('.row-line .link-button'))");
      if (link) {
        const state = await expanded(page, 'Show the full text');
        const p = await point(page, "document.querySelector('.row-line .link-button')");
        await click(page, p.x, p.y);
        assert.equal(await expanded(page, 'Show the full text'), state, 'the "Show the full text" link does not toggle the row');
      }
    } finally {
      await page.close();
    }
  });

  test(`rows at ${width} px: a row without a body is no target; every other row has one tab stop named by its text`, { skip }, async () => {
    const page = await open(width);
    try {
      const m = await page.evaluate(`(() => {
        const read = ${ROW('Read')};
        const stops = [...document.querySelectorAll('.row-line')].map((l) => ({ text: l.textContent.trim().slice(0, 20), toggles: l.querySelectorAll('[aria-expanded]').length, tabindexed: l.hasAttribute('tabindex'), side: getComputedStyle(l).cursor, cursor: getComputedStyle(l.querySelector('.ui-hit')).cursor, act: l.querySelector('.ui-hit').hasAttribute('data-act'), name: (l.querySelector('[aria-expanded]') || {}).ariaLabel || null }));
        return { read: { toggles: read.querySelectorAll('[aria-expanded]').length, cursor: getComputedStyle(read.querySelector('.ui-hit')).cursor, act: read.querySelector('.ui-hit').hasAttribute('data-act') }, stops };
      })()`);
      assert.deepEqual(m.read, { toggles: 0, cursor: 'auto', act: false });
      for (const s of m.stops.filter((x) => x.act)) {
        assert.equal(s.toggles, 1, `${s.text}: one toggle`);
        assert.deepEqual([s.cursor, s.side], ['pointer', 'auto'], `${s.text}: a pointer over the text up to the chevron, none over the rest`);
        assert.equal(s.tabindexed, false, `${s.text}: the line itself is not a second tab stop`);
        assert.ok(s.name && s.name.length > 4, `${s.text}: the toggle is named by the row text: ${s.name}`);
      }
      const before = await expanded(page, 'List files');
      const read = await point(page, `${ROW('Read')}.querySelector('.kind')`);
      await click(page, read.x, read.y);
      assert.equal(await expanded(page, 'List files'), before, 'a click on a row without a body changes nothing else');
    } finally {
      await page.close();
    }
  });

  test(`rows at ${width} px: Enter and Space on the toggle open and close the row`, { skip }, async () => {
    const page = await open(width);
    try {
      const before = await expanded(page, 'List files');
      for (const [name, code, vk, text] of [['Enter', 'Enter', 13, '\r'], ['Space', 'Space', 32, ' ']]) {
        await page.evaluate(`${ROW('List files')}.querySelector('[aria-expanded]').focus(), true`);
        await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name === 'Space' ? ' ' : name, code, windowsVirtualKeyCode: vk, text });
        await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name === 'Space' ? ' ' : name, code, windowsVirtualKeyCode: vk });
        await page.frames();
        const now = await expanded(page, 'List files');
        assert.notEqual(now, before, `${name} toggles the row`);
        await page.evaluate(`${ROW('List files')}.querySelector('[aria-expanded]').focus(), true`);
        await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name === 'Space' ? ' ' : name, code, windowsVirtualKeyCode: vk, text });
        await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name === 'Space' ? ' ' : name, code, windowsVirtualKeyCode: vk });
        await page.frames();
        assert.equal(await expanded(page, 'List files'), before, `${name} again closes it`);
      }
      await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
      await page.evaluate(`${ROW('List files')}.querySelector('[aria-expanded]').focus(), true`);
      const ring = await page.evaluate(`(() => { const l = ${ROW('List files')}; const s = getComputedStyle(l.querySelector('.ui-hit')); return { style: s.outlineStyle, width: s.outlineWidth }; })()`);
      assert.deepEqual(ring.style, 'solid', 'the click area shows the focus ring when its toggle has keyboard focus');
    } finally {
      await page.close();
    }
  });

  test(`rows at ${width} px: the task notice opens from its text, not only from its chevron, and not at the end of a drag`, { skip }, async () => {
    const page = await open(width);
    try {
      assert.equal(await noticeOpen(page), false);
      const text = await point(page, "document.querySelector('.notice-line .note-text')", 0.3);
      await click(page, text.x, text.y);
      assert.equal(await noticeOpen(page), true, 'a click on the text opens the notice');
      const again = await point(page, "document.querySelector('.notice-line .note-text')", 0.3);
      await click(page, again.x, again.y);
      assert.equal(await noticeOpen(page), false, 'and closes it');
      const from = await point(page, "document.querySelector('.notice-line .note-text')", 0.05);
      const to = await point(page, "document.querySelector('.notice-line .note-text')", 0.9);
      await mouse(page, 'mousePressed', from.x, from.y);
      await mouse(page, 'mouseMoved', to.x, to.y);
      await mouse(page, 'mouseReleased', to.x, to.y);
      await page.frames();
      assert.equal(await noticeOpen(page), false, 'the end of a drag does not open it');
      const chev = await point(page, "document.querySelector('.notice-toggle')");
      await click(page, chev.x, chev.y);
      assert.equal(await noticeOpen(page), true, 'the chevron opens it');
      assert.equal(await page.evaluate("document.querySelectorAll('.notice-line [aria-expanded]').length"), 1, 'one tab stop');
    } finally {
      await page.close();
    }
  });
}

const SHOTS = process.env.FAMILIAR_SHOT_DIR ? path.resolve(process.env.FAMILIAR_SHOT_DIR) : undefined;
test('design review: the focused row and notice at 400 px are written to FAMILIAR_SHOT_DIR', { skip: skip || (SHOTS ? false : 'set FAMILIAR_SHOT_DIR to write the screenshots') }, async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const page = await open(400);
  try {
    await page.evaluate(`(() => { const v = { '--vscode-focusBorder': '#0078d4', '--vscode-foreground': '#cccccc', '--vscode-descriptionForeground': '#9d9d9d', '--vscode-editor-background': '#1f1f1f', '--vscode-icon-foreground': '#cccccc' }; for (const k in v) document.documentElement.style.setProperty(k, v[k]); document.body.style.background = 'var(--vscode-editor-background)'; return true; })()`);
    await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
    await page.evaluate(`${ROW('List files')}.querySelector('[aria-expanded]').focus(), true`);
    await page.frames();
    const shot = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, 'row-focus-400.png'), Buffer.from(shot.data, 'base64'));
  } finally {
    await page.close();
  }
});
