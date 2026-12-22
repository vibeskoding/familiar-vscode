'use strict';
// Every Mermaid diagram type in the four theme kinds, drawn the way the chat page draws it: each text reaches the WCAG contrast against
// what is painted behind it, and the circles of numbered messages are visible and cover no text.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const browser = require('./browser');
const { SAMPLES } = require('./diagram-samples');
const { auditTheme, THEMES } = require('./diagram-audit');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;
/** Set to a folder to keep a picture of every drawing for a look by eye. */
const SHOTS = process.env.FAMILIAR_DIAGRAM_SHOTS;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
});

async function picture(plain, file, { width, height }) {
  await plain.evaluate('scrollTo(0, 0), true');
  const shot = await plain.send('Page.captureScreenshot', { clip: { x: 0, y: 0, width, height, scale: 1 }, captureBeyondViewport: true });
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
}

for (const theme of Object.keys(THEMES)) {
  test(`${theme}: every type draws with readable text and markers`, { skip }, async () => {
    const problems = [];
    let numbered = 0;
    if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
    await auditTheme(chrome, server, theme, Object.entries(SAMPLES), async (name, result, plain) => {
      if (result.error) {
        problems.push(`${name}: ${result.error}`);
        return;
      }
      for (const f of result.faint) problems.push(`${name}: "${f.text}" ${f.ratio}:1 (${f.ink} on ${f.on})`);
      if (result.numbers) {
        numbered += result.numbers;
        if (result.markContrast < 3) problems.push(`${name}: the number circle ${result.markContrast.toFixed(1)}:1 on the box`);
        for (const text of result.covered) problems.push(`${name}: a number circle covers "${text}"`);
      }
      if (!result.width || !result.height) problems.push(`${name}: no size (${result.width} x ${result.height})`);
      else if (SHOTS) await picture(plain, path.join(SHOTS, `${theme}-${name}.png`), result);
    });
    assert.ok(numbered >= 4, `numbered messages were measured: ${numbered}`);
    assert.deepEqual(problems, []);
  });
}
