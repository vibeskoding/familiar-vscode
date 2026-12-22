'use strict';
// Plan mode in the transcript (FC-CRD-04) in a real browser: an ExitPlanMode call is a rendered plan block outside the folded tool group,
// with an Open in editor button that asks the host for the plan, and the outcome of the review (waiting, approved, kept planning).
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

const PLAN = '# Rebuild the parser\n\n1. Read the grammar\n2. Write the tests\n\n```js\nparse(input);\n```';

function session(outcome) {
  const t = new Transcript();
  t.user('Plan the parser rewrite.');
  const read = t.tool('Read', { file_path: '/w/repo/src/a.js' });
  t.result(read.id, 'x');
  const exit = t.tool('ExitPlanMode', { plan: PLAN });
  if (outcome === 'approved') t.result(exit.id, 'User has approved your plan.');
  if (outcome === 'rejected') t.result(exit.id, 'The user does not want to proceed with this plan.', { isError: true });
  return t;
}

async function open(transcript, width = 900) {
  const file = path.join(tempDir('test-page-'), 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width, height: 900, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.plan-block').length > 0", { what: 'the plan block' });
  return { page, stand, done: () => page.close() };
}

const text = (page, selector) => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.textContent.trim())`);

for (const [outcome, label] of [[undefined, 'Waiting for your review'], ['approved', 'Plan approved'], ['rejected', 'Kept planning']]) {
  test(`plan block, ${outcome || 'waiting'}: rendered Markdown outside the folded group, outcome "${label}"`, { skip }, async () => {
    const { page, done } = await open(session(outcome));
    try {
      assert.deepEqual(await text(page, '.plan-title'), ['Plan']);
      assert.deepEqual(await text(page, '.plan-outcome'), [label]);
      assert.equal(await page.evaluate('document.querySelector(".plan-block").dataset.outcome'), outcome || 'waiting');
      assert.deepEqual(await text(page, '.plan-text h1'), ['Rebuild the parser']);
      assert.equal(await page.evaluate('document.querySelectorAll(".plan-text ol > li").length'), 2);
      assert.equal(await page.evaluate('document.querySelectorAll(".plan-text pre, .plan-text figure").length > 0'), true, 'the code fence is a code block');
      assert.equal(await page.evaluate('document.querySelectorAll(".group-rows").length'), 0, 'the group around it stays folded');
      assert.equal(await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0);
    } finally {
      await done();
    }
  });
}

test('Open in editor asks the host for the plan of that row, with a name for assistive technology', { skip }, async () => {
  const { page, stand, done } = await open(session('approved'), 400);
  try {
    assert.equal(await page.evaluate('document.querySelector(".plan-open").getAttribute("aria-label")'), 'Open in editor');
    await page.evaluate('document.querySelector(".plan-open").click(), true');
    await page.waitFor('true');
    const sent = stand.received.filter((m) => m.type === 'transcript.plan');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].row, 1, 'the second call of the group (after the read)');
  } finally {
    await done();
  }
});
