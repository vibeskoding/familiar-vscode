'use strict';
// System rows on one line (owner, 2026-12-25: "can these be one line? If the user wants the detail, they click"): a notice or an error note whose text
// does not fit ends in an ellipsis and gets the chevron, which shows the whole text (selectable) and closes it again; a row that fits has no chevron;
// a width change works it out again; a failed notice and an error show the exclamation glyph in the error colour, named for a screen reader; the whole
// text is in the page either way. At 320 and 600 px. Skipped, with the reason, when no Chrome or Chromium is found.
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

const LONG = 'Commit security review found: Authorization gate bypass: stale UI state carried between approval requests in feature-approvals/src/main/kotlin/com/vibeskoding/familiar/app/ui/approvals/InputReader.kt';
const TASK = `<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n<summary>${LONG}</summary>\n</task-notification>`;
const FAILED = '<task-notification>\n<task-id>a2</task-id>\n<status>failed</status>\n<summary>Background command "Lint" failed with exit code 2</summary>\n</task-notification>';
/** Fits the 720 px column, not the 270 of a 320 px panel. */
const MEDIUM = 'Set output style to default for every new session in this folder';
const ERROR = `API error: ${'the request was refused by the server because it was malformed in some way, '.repeat(3)}end`;

function story() {
  const t = new Transcript();
  t.user('go');
  t.text('Started.');
  t.add('user', { message: { role: 'user', content: TASK } });
  t.add('user', { message: { role: 'user', content: '<command-name>/output-style</command-name>\n<command-message>output-style</command-message>\n<command-args></command-args>' } });
  t.add('user', { message: { role: 'user', content: FAILED } });
  t.raw({ type: 'assistant', isApiErrorMessage: true, error: 'invalid_request', message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: ERROR }] } });
  t.add('user', { message: { role: 'user', content: `<local-command-stdout>${MEDIUM}</local-command-stdout>` } });
  t.user('next');
  return t;
}

const ROWS = `JSON.stringify([...document.querySelectorAll('.tx-item.notice, .tx-item.note.one-line')].map((el) => {
  const text = el.querySelector('.note-text');
  const toggle = el.querySelector('.notice-toggle');
  const glyph = el.querySelector('.glyph');
  return { text: el.textContent, lines: Math.round(text.getBoundingClientRect().height / parseFloat(getComputedStyle(text).lineHeight)), cut: text.scrollWidth > text.clientWidth + 1,
    chevron: Boolean(toggle && !toggle.hidden), open: el.classList.contains('open'), detail: el.hasAttribute('data-detail'), error: glyph.classList.contains('notice-error'), name: glyph.getAttribute('aria-label'),
    colour: getComputedStyle(glyph).color, height: el.getBoundingClientRect().height };
}))`;

async function open(width) {
  const file = path.join(tempDir('test-notice-lines-'), 's.jsonl');
  fs.writeFileSync(file, story().text_());
  const page = await browser.openPage(chrome, server, { width, height: 800, theme: 'vscode-dark' });
  page.onMessage = new StandIn({ file }).attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item.notice').length === 4 && document.querySelector('.tx-item.note.error')", { what: 'the rows' });
  await page.evaluate("document.documentElement.style.setProperty('--vscode-errorForeground', 'rgb(248, 81, 73)'), true");
  await page.frames();
  return page;
}

for (const width of [320, 600]) {
  test(`at ${width} px every system row is one line; a cut one has the chevron, which opens it whole and closes it; errors show the red exclamation`, { skip }, async () => {
    const page = await open(width);
    try {
      const rows = JSON.parse(await page.evaluate(ROWS));
      assert.equal(rows.length, 5, JSON.stringify(rows));
      for (const r of rows) {
        assert.equal(r.lines, 1, `one line: ${r.text.slice(0, 60)}`);
        // A row with a detail (a background task's record) always has its chevron, as before; any other row has one exactly when it is cut.
        assert.equal(r.chevron, r.cut || r.detail, `a chevron exactly when cut or with a detail: ${JSON.stringify(r)}`);
        assert.ok(r.height <= 30.5, `a quiet row with its gap: ${r.height}`);
      }
      const [long, command, failed, error] = rows;
      assert.ok(long.cut && long.text.includes('InputReader.kt'), 'the long notice is cut, its whole text is in the page');
      assert.equal(command.cut, false, 'a short notice fits');
      assert.equal(command.chevron, false);
      for (const r of [failed, error]) {
        assert.equal(r.error, true, 'the exclamation glyph');
        assert.equal(r.colour, 'rgb(248, 81, 73)', 'in the error colour');
        assert.ok(r.name, 'named for a screen reader');
      }
      assert.equal(long.error, false, 'a completed notice keeps the info glyph');
      // Open the long one: the whole text wraps; close it again.
      await page.evaluate("document.querySelector('.tx-item.notice .notice-toggle:not([hidden])').click(), true");
      await page.waitFor("document.querySelector('.tx-item.notice.open')", { what: 'the opened notice' });
      await page.frames();
      const opened = JSON.parse(await page.evaluate(ROWS))[0];
      assert.ok(opened.lines >= 2 && opened.open && opened.chevron, JSON.stringify(opened));
      const seam = await page.evaluate("(() => { const items = [...document.querySelectorAll('.tx-rows > .tx-item')].map((e) => e.getBoundingClientRect()); return Math.max(0, ...items.slice(1).map((r, i) => Math.abs(r.top - items[i].bottom))); })()");
      assert.ok(seam <= 1, `the list leaves no gap or overlap: ${seam}`);
      await page.evaluate("document.querySelector('.tx-item.notice.open .notice-toggle').click(), true");
      await page.waitFor("!document.querySelector('.tx-item.notice.open')", { what: 'the closed notice' });
      await page.frames();
      assert.equal(JSON.parse(await page.evaluate(ROWS))[0].lines, 1, 'closed again: one line');
    } finally {
      await page.close();
    }
  });
}

test('a width change works out the chevrons again', { skip }, async () => {
  const page = await open(1400);
  try {
    const wide = JSON.parse(await page.evaluate(ROWS));
    const medium = wide.find((r) => r.text.startsWith(MEDIUM));
    assert.equal(medium.chevron, false, `the medium notice fits at 1400: ${JSON.stringify(medium)}`);
    await page.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 800, deviceScaleFactor: 1, mobile: false });
    const settled = `[...document.querySelectorAll('.tx-item.notice:not([data-detail]), .tx-item.note.one-line')].every((el) => { const t = el.querySelector('.note-text'); const g = el.querySelector('.notice-toggle'); return (t.scrollWidth > t.clientWidth + 1) === !g.hidden; })
      && [...document.querySelectorAll('.tx-item.notice')].some((el) => el.textContent.startsWith(${JSON.stringify(MEDIUM)}) && !el.querySelector('.notice-toggle').hidden)`;
    await page.waitFor(settled, { what: 'the chevrons at 320' });
  } finally {
    await page.close();
  }
});
