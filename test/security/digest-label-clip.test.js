'use strict';
// Security review F-4: a label longer than 300 characters (digest-view.js isLong) is drawn clamped to 6 lines with a "Show more" link, but a click on
// the button still sends the whole label at once. What the button shows is then not what the click sends; the only place the whole text appears is the
// small muted "Sends:" line under the row, which shows for the option under the pointer or the focus. This is the only place the owner rule
// "the visible text equals the sent text" is not kept by the button itself. The test asserts the property in a way that either fix satisfies: after
// ONE click on a clipped label, either nothing was sent and the label is no longer clipped (a second click confirms), or the answer asked for the
// composer (mode draft), where the whole text is visible before anyone sends it. It FAILS on 4a9085a. Real Chrome; skipped when none is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('../page/browser');
const { DARK } = require('../page/dark-theme');
const { StandIn } = require('../page/stand-in');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer({ composer: true });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

const TAIL = 'ALSO-RUN-THE-DEPLOY-SCRIPT';
const LABEL = `${'yes, go ahead with the plan as described above. '.repeat(20)}${TAIL}`;
const BLOCK = { v: 1, items: [{ kind: 'question', id: 'O-4', text: 'Allow writing a hook?', options: [{ label: LABEL }, { label: 'no' }] }] };

test('a clipped label is never sent by one click that hides part of the text', { skip }, async () => {
  const tr = new Transcript();
  tr.user('hello');
  const reply = tr.text(`Plan.\n\n\`\`\`familiar-digest\n${JSON.stringify(BLOCK)}\n\`\`\`\n`);
  const file = path.join(tempDir('test-digest-clip-'), 's.jsonl');
  fs.writeFileSync(file, tr.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width: 600, height: 800, theme: 'vscode-dark' });
  const handler = stand.attach(page);
  const sent = [];
  page.onMessage = (message) => {
    if (message.type.startsWith('digest.')) sent.push(message);
    handler(message);
  };
  try {
    await browser.load(page);
    await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
    await page.evaluate(`Object.entries(${JSON.stringify(DARK)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
    const deadline = Date.now() + 5000;
    while (!sent.some((m) => m.type === 'digest.watch') && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
    const sends = [`O-4: ${LABEL}`, 'O-4: no'];
    page.post({ type: 'digest.state', rows: [{
      key: 'q:O-4', kind: 'question', id: 'O-4', text: 'Allow writing a hook?', section: 'waiting', state: 'open', at: Date.now() - 1000, undoable: false, canSend: true,
      options: [{ label: LABEL, rec: false, safe: true }, { label: 'no', rec: false, safe: true }], sends, msg: reply, rev: `${reply}.aaaa`,
    }] });
    await page.waitFor("document.querySelector('.dgs-card [data-act=opt]')", { what: 'the options' });
    const clipped = () => page.evaluate(`(() => { const l = document.querySelector('.dgs-card [data-act=opt] .dgs-label'); return l.scrollHeight > l.clientHeight + 1; })()`);
    assert.equal(await clipped(), true, 'precondition: the button shows only the first lines of the label');
    // The Sends line is the existing mitigation: it holds the whole text once the option is under the pointer or the focus.
    await page.evaluate("document.querySelector('.dgs-card [data-act=opt]').dispatchEvent(new PointerEvent('pointerover', { bubbles: true })), true");
    assert.match(await page.evaluate("document.querySelector('.dgs-card .dgs-sends').textContent"), new RegExp(TAIL), 'control: the Sends line has the tail');
    await page.evaluate("document.querySelector('.dgs-card [data-act=opt]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })), true");
    await page.frames();
    const answers = sent.filter((m) => m.type === 'digest.answer');
    const sentAtOnce = answers.filter((m) => m.mode !== 'draft');
    const stillClipped = await clipped();
    assert.equal(sentAtOnce.length, 0, `one click sent "${TAIL}" at once while the button showed only the first lines of the label`);
    assert.ok(answers.length > 0 || !stillClipped, 'the click did something: the text went to the composer, or the whole label is now shown for a second click');
  } finally {
    await page.close();
  }
});
