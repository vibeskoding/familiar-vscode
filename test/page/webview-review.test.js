'use strict';
// Regression tests of the pre-release webview review of 2026-12-23 in a real browser: what the reader chose, typed, scrolled or focused
// survives a redraw or a rebuilt page. Skipped, with the reason, when no Chrome or Chromium is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');
const { composerSession } = require('../support/composer-session');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { startFullServer } = require('./full-page');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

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

/** The page on `transcript`; `saved` is the state VS Code hands back to a rebuilt page. */
async function open(transcript, { saved, working = null, live, width = 700 } = {}) {
  const file = path.join(tempDir('test-review-'), 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const stand = new StandIn({ file, working, live });
  const page = await browser.openPage(chrome, server, { width, height: 700 });
  if (saved) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__saved = ${JSON.stringify(saved)};` });
  const handler = stand.attach(page);
  const sent = [];
  page.onMessage = (message) => { sent.push(message); handler(message); };
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  await page.frames();
  return { page, stand, sent, done: () => page.close() };
}

const plain = () => {
  const t = new Transcript();
  t.user('hello there, this is a question');
  t.text('This is the answer with some words to select.');
  return t;
};

const run = async (page, body) => page.evaluate(`(() => { ${body} })()`);
const post = async (page, type, payload) => { await page.post(protocol.message(type, payload)); await page.frames(); };
const session = async (page, extra) => { await page.post({ type: 'composer.session', ...composerSession(extra) }); await page.frames(); };
const focused = (page) => run(page, "const a = document.activeElement; return a ? [a.tagName, a.className, a.getAttribute('data-act') || a.id].join(' ') : ''");
const clean = async (page) => assert.deepEqual(await page.evaluate('window.__errors'), []);
const CARD_ID = '17660000000000000001-1';
const QUESTION = { id: CARD_ID, kind: 'question', toolName: 'AskUserQuestion', state: 'pending', t: 1766000000000, subject: 'Which?', title: 'A question', questions: [{ question: 'Which parser?', header: 'Parser', multi: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }] };

test('finding 3: a card keeps the choice, the typed text and the focus through a redraw and a rebuilt page, and drops them once answered', { skip }, async () => {
  const first = await open(plain());
  let saved;
  try {
    await post(first.page, 'card.upsert', { card: QUESTION });
    await run(first.page, "document.querySelectorAll('.crd-choice input')[1].click(); const o = document.querySelector('.crd-other'); o.focus(); o.value = 'a third one'; o.dispatchEvent(new Event('input', { bubbles: true })); o.setSelectionRange(2, 2); return true");
    await post(first.page, 'card.upsert', { card: QUESTION });
    assert.deepEqual(await run(first.page, "const o = document.querySelector('.crd-other'); return [o.value, document.querySelectorAll('.crd-choice input')[1].checked, document.activeElement === o, o.selectionStart]"), ['a third one', true, true, 2]);
    saved = await first.page.saved();
    await clean(first.page);
  } finally { await first.done(); }
  const next = await open(plain(), { saved });
  try {
    // The host's `init` replaces the saved state: the draft must stay through it.
    await post(next.page, 'init', { state: { v: 2, sessionId: '00000000-0000-4000-8000-000000000001', title: 'Docs', bookmarksOpen: false, scroll: null }, diff: null, controls: { addDir: 'soon', newChat: 'soon' } });
    assert.equal((await next.page.saved()).cardDrafts.length, 1, 'the draft survives the host state');
    await post(next.page, 'card.upsert', { card: QUESTION });
    assert.deepEqual(await run(next.page, "return [document.querySelector('.crd-other').value, document.querySelectorAll('.crd-choice input')[1].checked]"), ['a third one', true]);
    await post(next.page, 'card.upsert', { card: { ...QUESTION, state: 'answered', outcome: 'Answered', resolvedAt: 1766000060000 } });
    assert.deepEqual((await next.page.saved()).cardDrafts, []);
    await clean(next.page);
  } finally { await next.done(); }
});

test('finding 4: Escape that closes the selection toolbar does not also stop the turn', { skip }, async () => {
  const { page, sent, done } = await open(plain(), { working: { since: Date.now(), phase: 'think' }, live: true });
  try {
    await session(page, { live: true, working: true });
    await run(page, "const p = document.querySelector('.tx-item:not(.user) p'); const r = document.createRange(); r.selectNodeContents(p); getSelection().removeAllRanges(); getSelection().addRange(r); return true");
    await page.waitFor("document.querySelector('.tx-selbar') && !document.querySelector('.tx-selbar').hidden", { what: 'the toolbar' });
    const escape = "document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return true";
    await run(page, escape);
    await page.frames();
    assert.equal(await run(page, "return document.querySelector('.tx-selbar').hidden"), true, 'the toolbar is gone');
    assert.equal(sent.filter((m) => m.type === 'composer.stop').length, 0, 'the turn goes on');
    await run(page, escape);
    await page.frames();
    assert.equal(sent.filter((m) => m.type === 'composer.stop').length, 1, 'a second Escape stops it');
    await clean(page);
  } finally { await done(); }
});

test('finding 5: a poll of an open Agent row draws it only when something changed, and keeps its scroll position', { skip }, async () => {
  const t = new Transcript();
  t.user('go');
  const a = t.tool('Agent', { subagent_type: 'reviewer', description: 'Check it', prompt: 'p', run_in_background: true });
  t.result(a.id, 'launched', { extra: { toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'agentA1', outputFile: '/x' } } });
  const { page, done } = await open(t, { working: { since: Date.now(), phase: 'think' }, live: true });
  try {
    await page.waitFor("document.querySelector('.row[data-kind=\"agent\"]')", { what: 'the agent row' });
    await run(page, "const row = document.querySelector('.row[data-kind=\"agent\"]'); (row.querySelector('[aria-expanded]') || row).click(); return true");
    await page.waitFor("document.querySelector('.agent-sub')", { what: 'the open row' });
    const lines = (n) => Array.from({ length: n }, (_, k) => ({ k: 'text', text: `line ${k} of the agent` }));
    const answer = (n) => post(page, 'agents.subItems', { id: a.id, state: 'ok', from: 0, total: n, items: lines(n) });
    await answer(60);
    await page.waitFor("document.querySelectorAll('.agent-sub .sub-text').length === 60", { what: 'the items' });
    await run(page, "window.__box = document.querySelector('.agent-sub'); __box.scrollTop = 200; return true");
    await answer(60);
    await page.frames();
    assert.deepEqual(await run(page, "return [document.querySelector('.agent-sub') === window.__box, document.querySelector('.agent-sub').scrollTop]"), [true, 200], 'the same answer draws nothing');
    await answer(61);
    await page.waitFor("document.querySelectorAll('.agent-sub .sub-text').length === 61", { what: 'the new item' });
    assert.equal(await run(page, "return document.querySelector('.agent-sub').scrollTop"), 200, 'a new item keeps the position');
    await clean(page);
  } finally { await done(); }
});

test('finding 8: the unsent side question and an unsaved queued-message edit survive a rebuilt page', { skip }, async () => {
  const sq = { open: true, items: [], pending: null, reason: null, undo: false };
  const items = [{ id: 'a', text: 'first message', files: [] }];
  const first = await open(plain(), { live: true });
  let saved;
  try {
    await session(first.page, { live: true });
    await post(first.page, 'sq.state', sq);
    await run(first.page, "const f = document.querySelector('.sq-input'); f.value = 'half a question'; f.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.sq-frame [data-act=close]').click(); return true");
    await first.page.post({ type: 'queue.items', items });
    await first.page.frames();
    await run(first.page, "document.querySelector('.qi-edit').click(); const f = document.getElementById('qi-field'); f.value = 'first message, edited'; f.dispatchEvent(new Event('input', { bubbles: true })); return true");
    saved = await first.page.saved();
  } finally { await first.done(); }
  const next = await open(plain(), { saved, live: true });
  try {
    await next.page.post({ type: 'queue.items', items });
    await next.page.waitFor("document.getElementById('qi-field') && !document.querySelector('.qi-layer').hidden", { what: 'the edit dialog' });
    assert.equal(await run(next.page, "return document.getElementById('qi-field').value"), 'first message, edited');
    await run(next.page, "document.querySelector('.qi-cancel').click(); return true");
    assert.equal((await next.page.saved()).queueDraft, undefined, 'a cancelled edit is dropped');
    await post(next.page, 'sq.state', sq);
    assert.equal(await run(next.page, "return document.querySelector('.sq-input').value"), 'half a question');
    await clean(next.page);
  } finally { await next.done(); }
});

test('finding 9: a session update with the context popover open leaves the focus where the reader put it', { skip }, async () => {
  const { page, done } = await open(plain(), { live: true });
  try {
    const tokens = { used: 90000, limit: 200000 };
    await session(page, { live: true, tokens });
    await run(page, "document.getElementById('cmp-ring').click(); return true");
    await page.frames();
    assert.match(await focused(page), /cmp-pop-button/, 'the first open takes the focus');
    await session(page, { live: true, tokens: { used: 91000, limit: 200000 } });
    assert.match(await focused(page), /cmp-pop-button/, 'the focus inside the popover stays');
    await run(page, "document.getElementById('cmp-text').focus(); return true");
    await session(page, { live: true, tokens: { used: 92000, limit: 200000 } });
    assert.match(await focused(page), /cmp-text/);
    await clean(page);
  } finally { await done(); }
});

test('finding 10: an Agents detail that is read again keeps the focus on its control', { skip }, async () => {
  const { page, done } = await open(plain());
  try {
    await post(page, 'agents.show', {});
    await post(page, 'agents.rows', { rev: 1, rows: [{ ref: 'a2', kind: 'agent', depth: 1, label: 'reviewer', task: 'Check', state: 'running', tools: 1, ms: 5000 }], running: 1 });
    await page.waitFor("document.querySelector('.agt-row')", { what: 'the row' });
    await run(page, "document.querySelector('.agt-row').click(); return true");
    const detail = { ref: 'a2', prompt: 'Review the parser', report: '# Found', agentType: 'reviewer', model: 'x', mode: 'background', total: 1, canOpen: true, canStop: false };
    await post(page, 'agents.detail', detail);
    await run(page, "document.querySelector('[data-act=raw]').focus(); return true");
    await post(page, 'agents.detail', { ...detail, total: 2 });
    assert.match(await focused(page), /BUTTON .* raw$/);
    await clean(page);
  } finally { await done(); }
});

test('finding 11: redrawing the queue keeps the focus on Undo', { skip }, async () => {
  const { page, done } = await open(plain(), { live: true });
  try {
    await session(page, { live: true });
    await page.post({ type: 'queue.items', items: [{ id: 'a', text: 'one', files: [] }, { id: 'b', text: 'two', files: [] }] });
    await page.frames();
    await run(page, "document.querySelector('.qi-remove').click(); document.querySelector('.qi-undo').focus(); return true");
    await page.post({ type: 'queue.items', items: [{ id: 'b', text: 'two', files: [] }] });
    await page.frames();
    assert.match(await focused(page), /qi-undo/);
    await clean(page);
  } finally { await done(); }
});

const END_GAP = "(() => { const s = document.getElementById('tx-scroller'); return Math.round(s.scrollHeight - s.scrollTop - s.clientHeight); })()";
const topOf = (selector) => `Math.round(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().top)`;
const longPrompt = 'A prompt that goes on. '.repeat(120);
const bigTable = `| n | word |\n|---|---|\n${Array.from({ length: 80 }, (_, k) => `| ${k} | w${k} |`).join('\n')}\n`;

/** A chat long enough to scroll whose last item holds what is opened. */
function ending(add) {
  const t = new Transcript();
  for (let k = 0; k < 12; k += 1) {
    t.user(`Question ${k}`);
    t.text(`Answer ${k}. ${'Some more text. '.repeat(20)}`);
  }
  add(t);
  return t;
}

const OPENED = [
  { name: 'the rest of a table', add: (t) => t.text(bigTable), button: '[data-act="table-more"]', anchor: '.tx-item:last-child table', open: "document.querySelectorAll('tr.extra:not([hidden])').length === 30" },
  { name: 'a long prompt', add: (t) => t.user(longPrompt), button: '.bubble-chev', anchor: '.tx-item:last-child .bubble', open: "Boolean(document.querySelector('.tx-item:last-child .bubble.expanded'))" },
];

for (const { name, add, button, anchor, open: isOpen } of OPENED) {
  test(`finding 6: opening ${name} at the end of the chat keeps its start where it was`, { skip }, async () => {
    const { page, done } = await open(ending(add));
    try {
      await page.waitFor(`document.querySelector(${JSON.stringify(button)}) && !document.querySelector(${JSON.stringify(button)}).hidden`, { what: 'the button' });
      await page.frames();
      assert.ok(await page.evaluate(END_GAP) <= 8, 'the view starts at the end');
      const before = await page.evaluate(topOf(anchor));
      await run(page, `document.querySelector(${JSON.stringify(button)}).click(); return true`);
      await page.frames();
      await page.frames();
      assert.equal(await page.evaluate(isOpen), true);
      assert.ok(Math.abs(await page.evaluate(topOf(anchor)) - before) <= 2, `the start stays (${before} to ${await page.evaluate(topOf(anchor))})`);
      await clean(page);
    } finally { await done(); }
  });

  test(`finding 7: ${name} stays open after it was scrolled far away and drawn again`, { skip }, async () => {
    const t = ending(add);
    for (let k = 0; k < 40; k += 1) t.text(`Later ${k}. ${'Some more text. '.repeat(20)}`);
    const { page, done } = await open(t);
    try {
      const scrollTo = async (where) => { await run(page, `const s = document.getElementById('tx-scroller'); s.scrollTop = ${where}; return true`); await page.frames(); await page.frames(); };
      const present = `Boolean(document.querySelector(${JSON.stringify(button)}))`;
      // Walk up from the end until the item is drawn.
      for (let step = 0; step < 80 && !await page.evaluate(present); step += 1) await scrollTo('s.scrollTop - 500');
      await run(page, `document.querySelector(${JSON.stringify(button)}).scrollIntoView({ block: 'center' }); return true`);
      await page.frames();
      await run(page, `document.querySelector(${JSON.stringify(button)}).click(); return true`);
      await page.frames();
      const at = await run(page, "return document.getElementById('tx-scroller').scrollTop");
      await scrollTo('s.scrollHeight');
      assert.equal(await page.evaluate(present), false, 'it left the page');
      await scrollTo(String(at));
      await page.waitFor(present, { what: 'the item again' });
      await page.frames();
      assert.equal(await page.evaluate(isOpen.replace('.tx-item:last-child ', '')), true);
      assert.equal(await run(page, `return document.querySelector(${JSON.stringify(button)}).getAttribute('aria-expanded')`), 'true');
      await clean(page);
    } finally { await done(); }
  });
}

test('finding 6: unfolding the rest of an output at the end of the chat keeps its first line where it was', { skip }, async () => {
  const t = ending((transcript) => {
    const c = transcript.tool('Bash', { command: 'seq 60', description: 'Count' });
    transcript.result(c.id, Array.from({ length: 60 }, (_, k) => `line ${k}`).join('\n'));
  });
  const { page, done } = await open(t);
  try {
    const openNext = "(() => { const b = [...document.querySelectorAll('.tx-item.group [aria-expanded=false]')].pop(); if (b) b.click(); return Boolean(b); })()";
    for (let i = 0; i < 4 && !await page.evaluate("Boolean(document.querySelector('[data-act=more-out]'))"); i += 1) { await page.evaluate(openNext); await page.frames(); }
    await run(page, "const s = document.getElementById('tx-scroller'); s.scrollTop = s.scrollHeight; return true");
    await page.frames();
    await page.frames();
    const before = await page.evaluate(topOf('.tx-item:last-child pre.out'));
    await run(page, "document.querySelector('[data-act=more-out]').click(); return true");
    await page.frames();
    await page.frames();
    assert.ok(Math.abs(await page.evaluate(topOf('.tx-item:last-child pre.out')) - before) <= 2, `the start stays (${before})`);
    await clean(page);
  } finally { await done(); }
});
