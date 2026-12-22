'use strict';
// VS Code puts its own stylesheet in every webview, ahead of the page's: it draws each `code` element as a rounded grey chip with 1px 3px of
// padding. Only the inline chip of prose may look like that; diff rows, command lines and code blocks stay flat (owner bug, 2026-12-23: the
// diff "dances"). The test puts the same rules in front of the page's stylesheets. Skipped, with the reason, when no Chrome is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { startFullServer } = require('./full-page');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

/** From VS Code 1.150, `webview/browser/pre/index.html` (the default styles of a webview). */
const HOST_RULES = [
  'code { font-family: var(--monaco-monospace-font); color: var(--vscode-textPreformat-foreground); background-color: var(--vscode-textPreformat-background); padding: 1px 3px; border-radius: 4px; }',
  'pre code { background-color: transparent; padding: 0; }',
];
const VARS = { '--vscode-foreground': '#cccccc', '--vscode-editor-background': '#1f1f1f', '--vscode-textPreformat-foreground': '#d7ba7d', '--vscode-textPreformat-background': '#3c3c3c', '--vscode-diffEditor-insertedLineBackground': '#9bb95533', '--vscode-diffEditor-removedLineBackground': '#ff000033', '--vscode-font-family': 'sans-serif', '--vscode-font-size': '13px', '--vscode-editor-font-family': 'monospace' };
const CLEAR = 'rgba(0, 0, 0, 0)';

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

const LINES = [' origin: x', '-modified: 1', '+modified: 2', ' ---', ' ', '+Answers that wrap over more than one line because the sentence is long enough to run past the column of a narrow panel, twice over.', '+', ' **Why:** because'];

test('diff rows, command lines, output and code blocks are flat under the host stylesheet: one edge, one row height, no chip', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  const e = t.tool('Edit', { file_path: '/w/repo/notes.md', old_string: 'a', new_string: 'b' });
  t.result(e.id, 'ok', { extra: { toolUseResult: { structuredPatch: [{ oldStart: 7, newStart: 7, lines: LINES }] } } });
  const c = t.tool('Bash', { command: 'cat a.txt \\\n  && ls', description: 'Show' });
  t.result(c.id, 'out line /w/repo/a.js\nsecond');
  t.text('Inline `chip` here.\n\n```js\nconst x = 1;\n```\n');
  const file = path.join(tempDir('test-hostcode-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width: 420, height: 900, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  try {
    await browser.load(page);
    await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
    await page.evaluate(`(() => { const v = ${JSON.stringify(VARS)}; for (const k in v) document.documentElement.style.setProperty(k, v[k]); document.body.style.background = '#1f1f1f';
      const sheet = [...document.styleSheets].find((s) => s.href); ${JSON.stringify(HOST_RULES)}.forEach((rule, i) => sheet.insertRule(rule, i)); return true; })()`);
    const openNext = "(() => { const b = document.querySelector('.tx-item.group [aria-expanded=false]'); if (b) b.click(); return Boolean(b); })()";
    for (let i = 0; i < 6 && await page.evaluate(openNext); i += 1) await page.frames();
    await page.waitFor("document.querySelector('.diff-row') && document.querySelector('.cmd-line code') && document.querySelector('figure.code code')", { what: 'the code surfaces' });
    await page.frames();
    if (process.env.FAMILIAR_SHOTS_DIR) {
      const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.FAMILIAR_SHOTS_DIR, 'host-code.png'), Buffer.from(data, 'base64'));
    }
    const looks = await page.evaluate(`[...document.querySelectorAll('.diff-row code, .cmd-line code, figure.code code')].map((e) => { const s = getComputedStyle(e); return [s.backgroundColor, s.borderTopLeftRadius, s.paddingTop, s.paddingLeft]; })`);
    for (const look of looks) assert.deepEqual(look, [CLEAR, '0px', '0px', '0px']);
    const rows = await page.evaluate(`[...document.querySelectorAll('.diff-row')].map((row) => { const code = row.querySelector('code'); return { left: code.getBoundingClientRect().left, height: row.getBoundingClientRect().height, line: parseFloat(getComputedStyle(code).lineHeight), color: getComputedStyle(code).color }; })`);
    assert.equal(rows.length, LINES.length);
    assert.equal(new Set(rows.map((r) => r.color)).size, 1, 'the text of every row is the colour of code; the row background and its mark say what changed');
    const edges = await page.evaluate("[...document.querySelectorAll('.diff-row')].map((r) => [r.getBoundingClientRect().left, r.getBoundingClientRect().width, r.querySelector('.ln').getBoundingClientRect().left, getComputedStyle(r).cursor, getComputedStyle(r).fontSize])");
    assert.equal(new Set(edges.map((e) => JSON.stringify(e))).size, 1, `context, added and removed rows share one box: ${JSON.stringify(edges)}`);
    assert.equal(new Set(rows.map((r) => r.left)).size, 1, 'one left edge');
    assert.ok(rows.every((r) => Math.abs(r.height / r.line - Math.round(r.height / r.line)) < 0.01), 'whole code lines only');
    assert.ok(rows.every((r) => r.color !== 'rgb(215, 186, 125)'), 'not in the colour of inline code');
    assert.notEqual(await page.evaluate("getComputedStyle(document.querySelector('code.inline')).backgroundColor"), CLEAR, 'the inline chip of prose stays');
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});
