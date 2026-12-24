'use strict';
// The reply being written in the real page: drawn as text above the working line, replaced by its record in one step (never both, never
// neither, recorded after every DOM change and every frame), the view follows the end unless the reader scrolled up, and no sideways scroll
// at 320 px.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { Transcript } = require('../core/transcript-fixture');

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

/** Count the visible copies of the reply (`zebra`) after every batch of DOM changes and in every frame; `seen` keeps each distinct count. */
const RECORD = `(() => {
  const count = () => [...document.querySelectorAll('.tx-live, .tx-item.reply')].filter((n) => n.textContent.includes('zebra') && n.getClientRects().length).length;
  window.seen = [];
  const note = () => { const c = count(); if (window.seen[window.seen.length - 1] !== c) window.seen.push(c); };
  note();
  new MutationObserver(note).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  const tick = () => { note(); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  return true;
})()`;

async function open(width = 400) {
  const t = new Transcript();
  for (let i = 0; i < 8; i += 1) {
    t.user(`Question ${i}`);
    t.text(`Answer ${i} with enough words to take a line or two of a narrow panel.`);
  }
  t.user('Now the long one');
  const file = path.join(tempDir('test-live-'), 's.jsonl');
  const save = () => fs.writeFileSync(file, t.text_());
  save();
  const page = await browser.openPage(chrome, server, { width, height: 500 });
  const stand = new StandIn({ file, working: { since: Date.now(), phase: 'think' }, live: true });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelector('.tx-item[data-filled]') && document.querySelector('.working')");
  await page.frames();
  const preview = async (text) => {
    await page.post(protocol.message('transcript.preview', { text }));
    await page.frames();
  };
  /** The record lands: the host reads it and sends the append with the preview it leaves. */
  const record = async (text, left = '') => {
    t.text(text);
    save();
    const result = await stand.session.refresh();
    stand.seq += 1;
    const body = await stand.session.appendPayload(result.from, stand.seq);
    await page.post(protocol.message('transcript.append', { ...body, preview: left }));
    await page.frames();
  };
  return { page, preview, record };
}

const STATE = `(() => {
  const live = document.querySelector('.tx-live');
  const scroller = document.querySelector('.tx-scroll') || document.querySelector('.tx-tail').parentElement;
  return {
    text: live && live.textContent, before: Boolean(live && live.compareDocumentPosition(document.querySelector('.working')) & 4), bold: live ? live.querySelectorAll('*').length : 0,
    atEnd: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 2, top: scroller.scrollTop, sideways: scroller.scrollWidth > scroller.clientWidth, name: live && live.getAttribute('aria-label'),
  };
})()`;

test('the preview is plain text above the working line, grows, and the view follows the end', { skip }, async () => {
  const { page, preview } = await open();
  try {
    await preview('The zebra <b>reply</b>');
    await preview('The zebra <b>reply</b>\n\n- **first** item');
    const s = await page.evaluate(STATE);
    assert.equal(s.text, 'The zebra <b>reply</b>\n\n- **first** item');
    assert.deepEqual([s.before, s.bold, s.atEnd, s.name], [true, 0, true, 'Reply being written']);
    await preview('');
    assert.equal((await page.evaluate(STATE)).text, null);
  } finally {
    await page.close();
  }
});

test('when the record lands the reply is shown exactly once in every frame', { skip }, async () => {
  const { page, preview, record } = await open();
  try {
    await preview('The zebra crosses');
    await page.evaluate(RECORD);
    await preview('The zebra crosses the river.');
    await record('The **zebra** crosses the river.');
    assert.deepEqual(await page.evaluate('window.seen'), [1]);
    assert.equal((await page.evaluate(STATE)).text, null);
  } finally {
    await page.close();
  }
});

test('a reader who scrolled up is not moved, and a preview never scrolls sideways at 320 px', { skip }, async () => {
  const { page, preview } = await open(320);
  try {
    await page.evaluate("(() => { const s = document.querySelector('.tx-tail').parentElement; s.scrollTop = 0; s.dispatchEvent(new Event('scroll')); return true; })()");
    await page.frames();
    const before = await page.evaluate(STATE);
    await preview(`zebra ${'x'.repeat(600)}\n${'line\n'.repeat(30)}end`);
    const after = await page.evaluate(STATE);
    assert.equal(after.top, before.top);
    assert.equal(after.sideways, false);
  } finally {
    await page.close();
  }
});

// ---------- half-drawn tables: the screen's text holds them as pipes (before the CLI draws them) and as box lines (after) ----------

/** What the reader sees of the preview: its visible words, its tables and the width of each column. */
const DRAWN = `(() => {
  const live = document.querySelector('.tx-live');
  const table = live && live.querySelector('table');
  const cells = (row) => [...row.children].map((c) => c.textContent);
  return {
    shown: live ? live.innerText : '',
    head: table ? cells(table.tHead.rows[0]) : null,
    rows: table ? [...table.tBodies[0].rows].map(cells) : null,
    widths: table ? [...table.tHead.rows[0].cells].map((c) => c.getBoundingClientRect().width) : [],
    same: Boolean(table && table.dataset.mark),
  };
})()`;
const MARK = "document.querySelector('.tx-live table').dataset.mark = '1'";
const RAW = /[|│┌┐└┘├┤┬┴┼─]|---/;

test('a pipe table is never shown as pipes: the header waits for the delimiter row, then the table grows in place', { skip }, async () => {
  const { page, preview } = await open(600);
  try {
    const intro = 'The zebra table:';
    for (const tail of ['| Name | Size |', '| Name | Size |\n|--']) {
      await preview(`${intro}\n\n${tail}`);
      const s = await page.evaluate(DRAWN);
      assert.equal(s.shown.trim(), intro, tail);
    }
    let text = `${intro}\n\n| Name | Size |\n|------|-----:|`;
    await preview(text);
    let s = await page.evaluate(DRAWN);
    assert.deepEqual([s.head, s.rows], [['Name', 'Size'], []]);
    assert.doesNotMatch(s.shown, RAW);
    await page.evaluate(MARK);
    let widths = s.widths;
    for (const row of ['| alpha | 1 |', '| a much longer name of a file | 22 |', '| gam']) {
      text += `\n${row}`;
      await preview(text);
      s = await page.evaluate(DRAWN);
      assert.doesNotMatch(s.shown, RAW, row);
      assert.equal(s.same, true, 'the same table node');
      assert.ok(s.widths.every((w, i) => w >= widths[i] - 0.5), `no column shrinks: ${widths} then ${s.widths}`);
      widths = s.widths;
    }
    assert.deepEqual(s.rows, [['alpha', '1'], ['a much longer name of a file', '22'], ['gam', '']]);
    await preview(`${text}ma | 3 |\n\nAfter the table.`);
    s = await page.evaluate(DRAWN);
    assert.deepEqual(s.rows[2], ['gamma', '3']);
    assert.match(s.shown, /After the table\./);
    assert.doesNotMatch(s.shown, RAW);
  } finally {
    await page.close();
  }
});

test('the box table the CLI draws on its screen is shown as a table, its wrapped cells joined', { skip }, async () => {
  const { page, preview } = await open(320);
  try {
    const top = '┌────────┬──────────────────┐\n│  Buah  │ Kandungan utama  │\n├────────┼──────────────────┤';
    await preview(`zebra\n\n${top}\n└────────┴──────────────────┘`);
    let s = await page.evaluate(DRAWN);
    assert.deepEqual([s.head, s.rows], [['Buah', 'Kandungan utama'], []]);
    await page.evaluate(MARK);
    await preview(`zebra\n\n${top}\n│ Apel   │ Vitamin C, serat │\n│        │ dan air          │\n├────────┼──────────────────┤\n│ Pisang │ Kalium           │\n└────────┴──────────────────┘`);
    s = await page.evaluate(DRAWN);
    assert.deepEqual(s.rows, [['Apel', 'Vitamin C, serat dan air'], ['Pisang', 'Kalium']]);
    assert.equal(s.same, true);
    assert.doesNotMatch(s.shown, RAW);
    assert.equal((await page.evaluate(STATE)).sideways, false);
  } finally {
    await page.close();
  }
});

test('a held line is never lost: a lone pipe line and a half table appear when no more comes, prose at once', { skip }, async () => {
  const { page, preview } = await open();
  try {
    await preview('zebra prose\n| a lone line');
    assert.equal((await page.evaluate(STATE)).text, 'zebra prose');
    await page.waitFor("document.querySelector('.tx-live').textContent.includes('| a lone line')", { what: 'the held line' });
    await preview('zebra prose\n| a lone line\nand the next one');
    assert.equal((await page.evaluate(STATE)).text, 'zebra prose\n| a lone line\nand the next one');
    await preview('zebra\n\n```mermaid');
    assert.equal((await page.evaluate(STATE)).text, 'zebra');
    await page.waitFor("document.querySelector('.tx-live').textContent.includes('```mermaid')", { what: 'the held fence line' });
    await preview('');
    assert.equal((await page.evaluate(STATE)).text, null);
  } finally {
    await page.close();
  }
});

test('a table the screen still draws is one quiet line under the text, gone once the table or its record comes', { skip }, async () => {
  const { page, preview, record } = await open();
  try {
    const QUIET = `(() => { const live = document.querySelector('.tx-live'); return live && { said: live.dataset.held || null, drawn: getComputedStyle(live, '::after').content, text: live.textContent }; })()`;
    await page.post(protocol.message('transcript.preview', { text: 'The zebra table:', held: true }));
    await page.frames();
    assert.deepEqual(await page.evaluate(QUIET), { said: 'Writing a table…', drawn: '"Writing a table…"', text: 'The zebra table:' });
    await preview('The zebra table:\n\n| a | b |\n|---|---|\n| 1 | 2 |');
    assert.equal((await page.evaluate(QUIET)).said, null);
    await page.post(protocol.message('transcript.preview', { text: 'The zebra table:', held: true }));
    await record('The zebra table:\n\n| a | b |\n|---|---|\n| 1 | 2 |');
    assert.equal(await page.evaluate(QUIET), null);
  } finally {
    await page.close();
  }
});
