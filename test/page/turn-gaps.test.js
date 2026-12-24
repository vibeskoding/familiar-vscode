'use strict';
// The space seen around every user bubble (owner, 2026-12-25: "why is this spacing not consistent?"): from the last ink above a bubble (text,
// the glyphs of an action row, a tool row, a notice, a note) to the bubble's edge is the turn-end gap, 16, whatever ends the turn or is cut by a
// message sent mid-turn; from the bubble's edge to the first ink of what answers it is the same 16. Two bubbles in a row keep their small stacked gap.
// Ink is the content area of a text line and the box of a glyph; an action row's glyphs count where they show on hover, since their room is held.
// Skipped, with the reason, when no Chrome or Chromium is found.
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
const GAP = 16;
/** Text ink differs from its content area by a pixel or two, and a glyph sits on a half pixel. */
const TOLERANCE = 2;
const WIDTH = 600;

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

const TASK = '<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n<summary>Background command "Build" completed</summary>\n</task-notification>';
const ran = (t, name = 'Bash') => {
  const c = t.tool(name, { command: 'true', description: 'Noop' });
  t.result(c.id, 'ok');
};

/** One transcript per kind of thing that can stand above or below a bubble; `prompt` is the text of the bubble to measure. */
const CASES = [
  { name: 'reply text with its action row', build: (t) => { t.user('one'); t.text('An answer.'); t.user('PROMPT'); t.text('Next.'); } },
  { name: 'a tool row that ends the turn', build: (t) => { t.user('one'); t.text('Looking.'); ran(t); t.user('PROMPT'); t.text('Next.'); } },
  { name: 'a tool row, the prompt sent mid-turn', build: (t) => { t.user('one'); t.text('Looking.'); ran(t); t.midTurn('PROMPT'); ran(t); t.text('Done.'); } },
  { name: 'a notice', build: (t) => { t.user('one'); t.text('Started.'); t.add('user', { message: { role: 'user', content: TASK } }); t.user('PROMPT'); t.text('Next.'); } },
  // A message typed here while the turn runs: a waiting bubble in the tail, under whatever the turn drew last.
  { name: 'a tool row, the prompt waiting in the tail', send: true, build: (t) => { t.user('one'); t.text('Looking.'); ran(t); } },
  { name: 'reply text with its action row, the prompt waiting in the tail', send: true, build: (t) => { t.user('one'); t.text('An answer.'); } },
  { name: 'a notice, the prompt waiting in the tail', send: true, build: (t) => { t.user('one'); t.text('Started.'); t.add('user', { message: { role: 'user', content: TASK } }); } },
  { name: 'a slash command and its output', build: (t) => {
    t.user('one'); t.text('Sure.');
    t.add('user', { message: { role: 'user', content: '<command-name>/output-style</command-name>\n<command-message>output-style</command-message>\n<command-args></command-args>' } });
    t.add('user', { message: { role: 'user', content: '<local-command-stdout>Set output style to default</local-command-stdout>' } });
    t.user('PROMPT'); ran(t); t.text('Next.');
  } },
];

/** The gap from the last ink above the bubble whose text is PROMPT to its top, and from its bottom to the first ink below it (none: null). */
const MEASURE = `(() => {
  const bubble = [...document.querySelectorAll('.tx-item.user .bubble')].find((b) => b.textContent.includes('PROMPT'));
  // Other bubbles are ink by their fill.
  if (!bubble) return { missing: true };
  const own = bubble.closest('.tx-item');
  const b = bubble.getBoundingClientRect();
  const skip = (el) => el.closest('.msg-time, .user-tools, [hidden], .sr-only, .bubble-chev') || own.contains(el);
  const ink = [];
  const walker = document.createTreeWalker(document.getElementById('tx-scroller'), NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.data.trim() || skip(n.parentElement)) continue;
    const range = document.createRange(); range.selectNodeContents(n);
    for (const r of range.getClientRects()) if (r.height > 0) ink.push({ top: r.top, bottom: r.bottom, what: n.data.trim().slice(0, 20) });
  }
  for (const svg of document.querySelectorAll('#tx-scroller svg')) {
    if (skip(svg)) continue;
    const r = svg.getBoundingClientRect();
    if (r.height > 0) ink.push({ top: r.top, bottom: r.bottom, what: svg.closest('[class]').className });
  }
  for (const other of document.querySelectorAll('.tx-item.user .bubble')) {
    if (other === bubble) continue;
    const r = other.getBoundingClientRect();
    ink.push({ top: r.top, bottom: r.bottom, what: 'bubble' });
  }
  const above = ink.filter((r) => r.bottom <= b.top + 0.5).sort((x, y) => y.bottom - x.bottom)[0];
  const below = ink.filter((r) => r.top >= b.bottom - 0.5).sort((x, y) => x.top - y.top)[0];
  return { above: above ? +(b.top - above.bottom).toFixed(1) : null, aboveWhat: above && above.what, below: below ? +(below.top - b.bottom).toFixed(1) : null, belowWhat: below && below.what,
    before: own.previousElementSibling && own.previousElementSibling.className };
})()`;

async function measure(build, send = false) {
  const t = new Transcript();
  build(t);
  const file = path.join(tempDir('test-turn-gap-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const page = await browser.openPage(chrome, server, { width: WIDTH, height: 900, theme: 'vscode-dark' });
  page.onMessage = new StandIn({ file }).attach(page);
  try {
    await browser.load(page);
    if (send) {
      await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 1", { what: 'the items' });
      await page.evaluate("window.familiarTranscript.setDelivery('c1', 'sending', 'PROMPT'), true");
      await page.frames();
      await page.evaluate("document.querySelectorAll('.pending').forEach((e) => e.getAnimations().forEach((a) => a.finish())), true");
    }
    await page.waitFor("[...document.querySelectorAll('.tx-item.user .bubble')].some((b) => b.textContent.includes('PROMPT'))", { what: 'the measured bubble' });
    await page.frames();
    return await page.evaluate(MEASURE);
  } finally {
    await page.close();
  }
}

for (const { name, build, send } of CASES) {
  test(`the visible gap above a user bubble after ${name} is ${GAP}, and the same below it`, { skip }, async () => {
    const m = await measure(build, send);
    const label = JSON.stringify(m);
    assert.ok(Math.abs(m.above - GAP) <= TOLERANCE, `above: ${label}`);
    assert.ok(m.below === null || Math.abs(m.below - GAP) <= TOLERANCE, `below: ${label}`);
  });
}

test('two bubbles in a row keep their small stacked gap', { skip }, async () => {
  const m = await measure((t) => { t.user('one'); t.text('An answer.'); t.user('first'); t.user('PROMPT'); t.text('Next.'); });
  assert.ok(m.above < GAP, `stacked: ${JSON.stringify(m)}`);
});
