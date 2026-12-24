'use strict';
// The selection toolbar and the blink of a held selection (wave 3, owner report): a selection survives live updates with the same nodes, the
// page no longer copies on select, and the toolbar (Copy, Quote, Side question) floats above the selection, pointing at it, at every width.
// Skipped, with the reason, when no Chrome or Chromium is found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { StandIn } = require('./stand-in');
const { startFullServer } = require('./full-page');
const { DARK } = require('./dark-theme');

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

const SESSION = { type: 'composer.session', live: true, working: false, readOnly: false, holder: null, mode: 'default', modes: ['default', 'plan'], modePending: false, modeNext: 'plan', modeNeedsConfirm: false, model: 'opus-4', effort: 'high', tokens: null, agents: 0, clock: { visible: false, state: 'hidden', minutes: null }, drift: false, version: '2.0.0', agentVersion: '2.1.353', testedVersion: '2.1.353' };
const PARAGRAPH = 'First reply paragraph with several words to select from, and more words after that so the line is long enough to wrap on a narrow panel. '.repeat(3);

function sample() {
  const t = new Transcript();
  t.user('hello');
  t.text(PARAGRAPH);
  return t;
}

async function open(t, { width = 900, height = 700, working = null } = {}) {
  const file = path.join(tempDir('test-selbar-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file, working, live: working !== null });
  stand.file = file;
  const page = await browser.openPage(chrome, server, { width, height, theme: 'vscode-dark' });
  page.sent = [];
  const handler = stand.attach(page);
  page.onMessage = (message) => { page.sent.push(message); handler(message); };
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  await page.waitFor("document.getElementById('cmp-box') && window.familiarComposerLogic", { what: 'the composer' });
  await page.evaluate(`Object.entries(${JSON.stringify(DARK)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.post(SESSION);
  await page.frames();
  return { page, stand, done: () => page.close() };
}

const ev = (page, expression) => page.evaluate(`(() => ${expression})()`);
/** Run a statement in the page (a click, a blur). */
const run = (page, statement) => page.evaluate(`(${statement}, true)`);

/** Press at the first character offset and release at the second of the last reply paragraph, with real pointer events. Resolves the release point. */
async function drag(page, from = 6, to = 60) {
  const points = await ev(page, `{
    const p = [...document.querySelectorAll('.tx-item.reply .md p')].pop();
    const rect = (offset) => { const r = document.createRange(); r.setStart(p.firstChild, offset); r.setEnd(p.firstChild, offset + 1); const b = r.getBoundingClientRect(); return { x: b.left, y: b.top + b.height / 2 }; };
    return { a: rect(${from}), b: rect(${to}) };
  }`);
  const mouse = (type, point, buttons) => page.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', buttons, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: points.a.x, y: points.a.y });
  await mouse('mousePressed', points.a, 1);
  for (let k = 1; k <= 4; k += 1) {
    await mouse('mouseMoved', { x: points.a.x + ((points.b.x - points.a.x) * k) / 4, y: points.a.y + ((points.b.y - points.a.y) * k) / 4 }, 1);
  }
  await mouse('mouseReleased', points.b, 0);
  await page.waitFor("document.querySelector('.tx-selbar') && document.querySelector('.tx-selbar') && !document.querySelector('.tx-selbar').hidden", { what: 'the toolbar' });
  // The bar grows in from its caret: measure it once the entrance has ended.
  await page.evaluate("Promise.all(document.querySelector('.tx-selbar').getAnimations().map((a) => a.finished)).then(() => true)");
  await page.frames();
  return points.b;
}

const bar = (page) => ev(page, `{ const b = document.querySelector('.tx-selbar').getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; }`);
const selectionRect = (page) => ev(page, `{ const r = getSelection().getRangeAt(0).getClientRects(); const f = r[0]; const l = r[r.length - 1]; return { firstTop: f.top, lastBottom: l.bottom, left: Math.min(f.left, l.left), right: Math.max(f.right, l.right) }; }`);

/** A screenshot for design review, in `.cache/20261222_select-shots/`. */
async function shot(page, name) {
  const dir = path.join(browser.REPO, '.cache', '20261222_select-shots');
  fs.mkdirSync(dir, { recursive: true });
  const { data } = await page.send('Page.captureScreenshot', {});
  fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(data, 'base64'));
}

async function grow(stand, t) {
  fs.writeFileSync(stand.file, t.text_());
  const result = await stand.session.refresh();
  stand.seq += 1;
  return { type: 'transcript.append', ...(await stand.session.appendPayload(result.from, stand.seq)) };
}

test('blink: a held selection keeps its nodes, its range and its text across an append that redraws its row and across the working-line timer', { skip }, async () => {
  const t = sample();
  const { page, stand, done } = await open(t, { working: { since: Date.now() - 5000, phase: 'run' } });
  try {
    await page.waitFor("document.querySelector('.working')", { what: 'the working line' });
    await ev(page, `{
      const p = [...document.querySelectorAll('.tx-item.reply .md p')].pop();
      window.__p = p; window.__row = p.closest('.tx-item'); window.__text = p.firstChild;
      window.__before = window.__row.querySelectorAll('*').length;
      const r = document.createRange(); r.setStart(p.firstChild, 6); r.setEnd(p.firstChild, 40);
      getSelection().removeAllRanges(); getSelection().addRange(r);
      window.__verb = document.querySelector('.working .verb').textContent;
      window.__line = document.querySelector('.working');
      return true;
    }`);
    t.text('Second reply arrives and the first one stops being the last');
    const message = await grow(stand, t);
    assert.equal(message.from, 1, 'the append starts at the row that holds the selection, so the row is drawn again');
    await page.post(message);
    await page.frames();
    await page.post({ type: 'transcript.working', working: { since: Date.now() - 5000, phase: 'run' }, live: true });
    await new Promise((resolve) => setTimeout(resolve, 2300));
    const after = await ev(page, `{
      const s = getSelection();
      return { text: s.toString(), sameRow: window.__row.isConnected, sameP: window.__p.isConnected, sameText: window.__text.isConnected && s.anchorNode === window.__text,
        nodes: window.__row.querySelectorAll('*').length, verb: document.querySelector('.working .verb').textContent, line: window.__line.isConnected, collapsed: s.isCollapsed };
    }`);
    assert.equal(after.collapsed, false);
    assert.equal(after.text, 'reply paragraph with several words');
    assert.deepEqual([after.sameRow, after.sameP, after.sameText], [true, true, true], 'the nodes that hold the selection were patched, not replaced');
    assert.equal(after.line, true, 'the working line is kept across an append (same element)');
    assert.equal(after.verb, await ev(page, 'window.__verb'), 'and keeps its verb');
  } finally {
    await done();
  }
});

test('selecting does not copy and does not move the layout: no notice, the composer and the transcript keep their size, one toolbar and no other Quote button', { skip }, async () => {
  const { page, stand, done } = await open(sample());
  try {
    const sizes = () => ev(page, `({ composer: document.getElementById('composer-region').getBoundingClientRect().height, scroller: document.getElementById('tx-scroller').getBoundingClientRect().height })`);
    const before = await sizes();
    await drag(page);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(await sizes(), before);
    assert.deepEqual(stand.calls.clips, []);
    assert.equal(await ev(page, "document.getElementById('cmp-notice').hidden"), true);
    assert.equal(await ev(page, "document.querySelectorAll('.tx-selbar:not([hidden])').length"), 1);
    assert.equal(await ev(page, "document.querySelectorAll('.tx-quote, .cmp-quote').length"), 0);
    assert.deepEqual(await ev(page, "[...document.querySelectorAll('.tx-selbar button')].map((b) => b.getAttribute('aria-label'))"), ['Copy', 'Quote', 'Side question']);
    assert.equal(await ev(page, "document.querySelector('.tx-selbar').getAttribute('role')"), 'toolbar');
  } finally {
    await done();
  }
});

test('the toolbar is not shown while the pointer is still down, and goes when the selection collapses or a press lands elsewhere', { skip }, async () => {
  const { page, done } = await open(sample());
  try {
    const point = await ev(page, `{ const p = [...document.querySelectorAll('.tx-item.reply .md p')].pop(); const r = document.createRange(); r.setStart(p.firstChild, 6); r.setEnd(p.firstChild, 7); const b = r.getBoundingClientRect(); return { x: b.left, y: b.top + 5 }; }`);
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x + 120, y: point.y, button: 'left', buttons: 1 });
    await page.frames();
    assert.equal(await ev(page, "document.querySelector('.tx-selbar') === null || document.querySelector('.tx-selbar').hidden"), true, 'hidden while dragging');
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x + 120, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
    await page.waitFor("document.querySelector('.tx-selbar') && !document.querySelector('.tx-selbar').hidden");
    await run(page, 'getSelection().removeAllRanges()');
    await page.waitFor("document.querySelector('.tx-selbar').hidden", { what: 'the toolbar to go on a collapsed selection' });
    await drag(page);
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 5, y: 5, button: 'left', buttons: 1, clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 5, y: 5, button: 'left', buttons: 0, clickCount: 1 });
    await page.waitFor("document.querySelector('.tx-selbar').hidden", { what: 'the toolbar to go on a press elsewhere' });
  } finally {
    await done();
  }
});

for (const width of [320, 600, 1190]) {
  test(`position at ${width} px: above the selection (clear of the next line), near where the pointer was let go, inside the transcript area`, { skip }, async () => {
    const { page, done } = await open(sample(), { width, height: 700 });
    try {
      const release = await drag(page, 6, 40);
      const b = await bar(page);
      const s = await selectionRect(page);
      const area = await ev(page, "(() => { const r = document.getElementById('tx-scroller').getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()");
      assert.ok(b.left >= area.left && b.right <= area.right && b.top >= area.top && b.bottom <= area.bottom, `inside the area ${JSON.stringify({ b, area })}`);
      assert.ok(b.top >= s.lastBottom || b.bottom <= s.firstTop, 'it does not cover the selection');
      const centre = (b.left + b.right) / 2;
      assert.ok(Math.abs(centre - release.x) <= b.width / 2 + 1, `centred near the release point (${centre} vs ${release.x})`);
      assert.ok(b.top - s.lastBottom < 16 || s.firstTop - b.bottom < 16, 'close to the text');
      assert.equal(await ev(page, "document.querySelector('.tx-selbar').dataset.side"), 'above', 'room above: it floats over the line before, not the next one');
      assert.ok(b.bottom <= s.firstTop, 'above the first line');
      await shot(page, `bar-${width}`);
    } finally {
      await done();
    }
  });
}

test('flip: a selection on the last line above the composer puts the toolbar above its first line', { skip }, async () => {
  const t = new Transcript();
  t.user('hello');
  t.text('Short reply that ends the transcript, to be selected on its last line.');
  const { page, done } = await open(t, { width: 500, height: 420 });
  try {
    await drag(page, 3, 30);
    await shot(page, 'bar-flip-500');
    const b = await bar(page);
    const s = await selectionRect(page);
    const area = await ev(page, "(() => { const r = document.getElementById('tx-scroller').getBoundingClientRect(); return { bottom: r.bottom }; })()");
    assert.ok(b.bottom <= area.bottom, 'never over the composer');
    assert.ok(b.top >= s.lastBottom || b.bottom <= s.firstTop, 'never over the selection');
  } finally {
    await done();
  }
});

test('the bar reads as a floating surface: a fill lifted off the dark page, an edge, two shadows, a caret on the selected text, and no entrance under reduced motion', { skip }, async () => {
  const { page, done } = await open(sample());
  try {
    await page.evaluate("document.documentElement.style.setProperty('--vscode-widget-shadow', '#0000005c'), true");
    await drag(page, 6, 40);
    const look = await ev(page, `{
      const b = document.querySelector('.tx-selbar');
      const style = getComputedStyle(b);
      const caret = getComputedStyle(b, '::before');
      const tip = b.getBoundingClientRect();
      const r = getSelection().getRangeAt(0).getClientRects()[0];
      return { fill: style.backgroundColor, page: getComputedStyle(document.body).backgroundColor, edge: style.borderTopWidth + ' ' + style.borderTopStyle,
        shadows: style.boxShadow.split(/px, /).length, caret: caret.content, caretFill: caret.backgroundColor, caretX: tip.left + parseFloat(caret.left),
        lineLeft: r.left, lineRight: r.right, animation: style.animationName };
    }`);
    assert.notEqual(look.fill, look.page, 'the fill is not the page colour');
    assert.equal(look.edge, '1px solid');
    assert.equal(look.shadows, 2, 'a contact shadow and a wide one');
    assert.equal(look.caret, '""', 'the caret is drawn');
    assert.equal(look.caretFill, look.fill, 'in the bar\'s own fill');
    assert.ok(look.caretX >= look.lineLeft - 1 && look.caretX <= look.lineRight + 1, `the caret points at the selected line ${JSON.stringify(look)}`);
    assert.equal(look.animation, 'mo-pop-in', 'it grows in');
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    assert.equal(await ev(page, "getComputedStyle(document.querySelector('.tx-selbar')).animationName"), 'none', 'no entrance under reduced motion');
  } finally {
    await done();
  }
});

test('Copy puts the text on the clipboard through the host and confirms in place; the selection stays', { skip }, async () => {
  const { page, stand, done } = await open(sample());
  try {
    await drag(page);
    const sizeBefore = await bar(page);
    await run(page, "document.querySelector('.tx-selbar [data-act=copy]').click()");
    await page.frames();
    await shot(page, 'bar-copied');
    assert.deepEqual(stand.calls.clips.length, 1);
    assert.match(stand.calls.clips[0], /^reply paragraph/);
    assert.equal(await ev(page, "document.querySelector('.tx-selbar [data-act=copy]').getAttribute('aria-label')"), 'Copied');
    assert.equal(await ev(page, "document.querySelector('.tx-selbar [role=status]').textContent"), 'Copied');
    assert.equal(await ev(page, 'getSelection().isCollapsed'), false);
    const sizeAfter = await bar(page);
    assert.equal(sizeAfter.width, sizeBefore.width, 'the bar did not change size');
    await page.waitFor("document.querySelector('.tx-selbar [data-act=copy]').getAttribute('aria-label') === 'Copy'", { ms: 4000, what: 'the label to return' });
  } finally {
    await done();
  }
});

test('Quote inserts the quoted lines in the composer, clears the selection and closes the toolbar', { skip }, async () => {
  const { page, done } = await open(sample());
  try {
    await drag(page);
    await run(page, "document.querySelector('.tx-selbar [data-act=quote]').click()");
    assert.match(await ev(page, "document.getElementById('cmp-text').value"), /^> reply paragraph with several/);
    assert.equal(await ev(page, 'getSelection().isCollapsed'), true);
    assert.equal(await ev(page, "document.querySelector('.tx-selbar').hidden"), true);
  } finally {
    await done();
  }
});

const composer = (page) => ev(page, `{ const f = document.getElementById('cmp-text'); return { value: f.value, start: f.selectionStart, end: f.selectionEnd, focused: document.activeElement === f, bottomGap: f.scrollHeight - f.clientHeight - f.scrollTop }; }`);

/** A real pointer click on the toolbar's Quote button. */
async function clickQuote(page) {
  const point = await ev(page, `{ const b = document.querySelector('.tx-selbar [data-act=quote]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }`);
  for (const [type, buttons] of [['mousePressed', 1], ['mouseReleased', 0]]) await page.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', buttons, clickCount: 1 });
  await page.frames();
}

test('Quote by pointer focuses the composer with the caret one line below the quote, for an empty box, a draft and a repeat; the typed reply is drawn outside the quote', { skip }, async () => {
  const { page, done } = await open(sample());
  try {
    await drag(page);
    const picked = (await ev(page, 'getSelection().toString()')).trim();
    await clickQuote(page);
    let box = await composer(page);
    assert.equal(box.value, `> ${picked}\n`);
    assert.deepEqual([box.focused, box.start, box.end], [true, box.value.length, box.value.length]);
    await page.send('Input.insertText', { text: 'my reply' });
    await drag(page);
    await clickQuote(page);
    box = await composer(page);
    assert.equal(box.value, `> ${picked}\nmy reply\n> ${picked}\n`);
    assert.deepEqual([box.focused, box.start], [true, box.value.length]);
    await page.send('Input.insertText', { text: 'second' });
    await run(page, "document.getElementById('cmp-send').click()");
    await page.frames();
    const sent = page.sent.find((m) => m.type === 'composer.send');
    assert.equal(sent.text, `> ${picked}\nmy reply\n> ${picked}\nsecond`);
    const bubble = await ev(page, `{ const b = document.querySelector('.tx-item.user.pending .bubble-text'); return b && { text: b.textContent, quotes: [...b.querySelectorAll('blockquote')].map((e) => e.textContent) }; }`);
    assert.deepEqual(bubble, { text: sent.text, quotes: [`> ${picked}\n`, `> ${picked}\n`] });
  } finally {
    await done();
  }
});

test('Quote from the keyboard focuses the composer; a long draft scrolls so that the caret is visible at 320 px', { skip }, async () => {
  const { page, done } = await open(sample(), { width: 320, height: 500 });
  try {
    await ev(page, "(() => { const f = document.getElementById('cmp-text'); f.value = Array.from({ length: 60 }, (_, n) => `draft line ${n}`).join('\\n'); f.dispatchEvent(new Event('input')); f.scrollTop = 0; f.setSelectionRange(0, 0); return true; })()");
    await drag(page, 6, 30);
    await run(page, "document.querySelector('.tx-selbar [data-act=quote]').focus()");
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await page.frames();
    const box = await composer(page);
    assert.deepEqual([box.focused, box.start, box.value.endsWith('\n'), box.value.endsWith('\n\n')], [true, box.value.length, true, false]);
    assert.ok(box.bottomGap <= 1, `the caret line is in view (gap ${box.bottomGap})`);
    await shot(page, 'quote-caret-320');
  } finally {
    await done();
  }
});

test('Side question opens the popup with the selection as its context; asking with no typed question sends the text itself, with one it sends a quote and the question', { skip }, async () => {
  const { page, done } = await open(sample());
  try {
    await drag(page);
    const picked = (await ev(page, 'getSelection().toString()')).trim();
    await run(page, "document.querySelector('.tx-selbar [data-act=side]').click()");
    await page.frames();
    assert.equal(await ev(page, "document.getElementById('sq').hidden"), false);
    await shot(page, 'side-question-context');
    assert.equal(await ev(page, "document.querySelector('.sq-context-text').textContent"), picked);
    assert.equal(page.sent.some((m) => m.type === 'sq.open'), true);
    await run(page, "document.querySelector('.sq-ask').click()");
    const asked = page.sent.filter((m) => m.type === 'sq.ask');
    assert.equal(asked.length, 1);
    assert.equal(asked[0].text, picked);
    await ev(page, "(() => { const f = document.querySelector('.sq-input'); f.value = 'What does this mean?'; f.dispatchEvent(new Event('input')); return true; })()");
    assert.equal(await ev(page, "document.querySelector('.sq-context') && document.querySelector('.sq-context').hidden"), true, 'the context is spent by the first ask');
    // A second selection, then a typed question.
    await run(page, "document.querySelector('.sq-frame [data-act=close]').click()");
    await drag(page);
    await run(page, "document.querySelector('.tx-selbar [data-act=side]').click()");
    await ev(page, "(() => { const f = document.querySelector('.sq-input'); f.value = 'What does this mean?'; f.dispatchEvent(new Event('input')); return true; })()");
    await run(page, "document.querySelector('.sq-ask').click()");
    const typed = page.sent.filter((m) => m.type === 'sq.ask')[1];
    assert.equal(typed.text, `> ${picked}\n\nWhat does this mean?`);
  } finally {
    await done();
  }
});

test('keyboard: Tab from the selection reaches the toolbar without losing the selection, arrows move along it, Enter acts, Esc closes and gives the focus back', { skip }, async () => {
  const { page, done } = await open(sample());
  try {
    await drag(page);
    await run(page, 'document.activeElement && document.activeElement.blur()');
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    assert.equal(await ev(page, "document.activeElement.getAttribute('data-act')"), 'copy');
    assert.equal(await ev(page, 'getSelection().isCollapsed'), false, 'focusing the toolbar keeps the selection');
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    assert.equal(await ev(page, "document.activeElement.getAttribute('data-act')"), 'quote');
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
    assert.equal(await ev(page, "document.activeElement.getAttribute('data-act')"), 'side', 'wraps round');
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    assert.equal(await ev(page, "document.querySelector('.tx-selbar').hidden"), true);
    assert.equal(await ev(page, "document.activeElement.id"), 'tx-scroller');
  } finally {
    await done();
  }
});

test('Side question with a very long selection (50,000 characters) sends the whole of it, never cut or refused', { skip }, async () => {
  const t = new Transcript();
  t.user('hello');
  const sentence = 'A long reply sentence that goes on and on without any end in sight. ';
  const long = sentence.repeat(Math.ceil(50000 / sentence.length)).slice(0, 50000);
  t.text(long);
  const { page, done } = await open(t);
  try {
    // A reply this long is drawn in parts as they come near the view (long-text.js): a reader who selects all of it has passed every part.
    const empty = "[...document.querySelectorAll('.tx-item.reply .long-part')].filter((p) => !p.childElementCount)";
    await run(page, `${empty}[0]?.scrollIntoView()`);
    for (let n = 0; n < 40 && await ev(page, `${empty}.length`); n += 1) {
      await run(page, `${empty}[0].scrollIntoView()`);
      await page.frames();
    }
    assert.equal(await ev(page, `${empty}.length`), 0, 'every part is drawn');
    await run(page, "getSelection().selectAllChildren(document.querySelector('.tx-item.reply .md'))");
    await page.waitFor("document.querySelector('.tx-selbar') && !document.querySelector('.tx-selbar').hidden", { what: 'the toolbar' });
    await run(page, "document.querySelector('.tx-selbar [data-act=side]').click()");
    await page.frames();
    assert.equal(await ev(page, "document.querySelector('.sq-ask').getAttribute('aria-disabled')"), 'false', 'not refused');
    await shot(page, 'side-question-long');
    await run(page, "document.querySelector('.sq-ask').click()");
    const asked = page.sent.filter((m) => m.type === 'sq.ask').pop();
    // Where one part ends and the next starts, the selection reads a line break; every character in between is the reply's.
    const bare = (value) => value.replace(/\s+/g, '');
    assert.equal(bare(asked.text), bare(long), 'the whole selection arrives, uncut');
  } finally {
    await done();
  }
});

test('a long reply selected before all its parts were drawn holds the whole text, and Copy table copies the whole of a table cut into parts', { skip }, async () => {
  const t = new Transcript();
  t.user('hello');
  const table = `| n | words |\n| - | - |\n${Array.from({ length: 2000 }, (_, i) => `| ${i} | words of row ${i} |`).join('\n')}`;
  const sentence = 'A long reply sentence that goes on and on without any end in sight.';
  const long = `${table}\n\n${Array.from({ length: 700 }, (_, i) => `${sentence} ${i}.`).join('\n\n')}\n\nThe very last words.`;
  t.text(long);
  const { page, done } = await open(t);
  try {
    const undrawn = "[...document.querySelectorAll('.tx-item.reply .long-part')].filter((p) => !p.childElementCount).length";
    assert.ok(await ev(page, `${undrawn} > 0`), 'some parts are not drawn yet');
    const clips = () => page.sent.filter((m) => m.type === 'transcript.clip').map((m) => m.text);
    await run(page, "document.querySelector('.tx-item.reply .table [data-act=\"copy-menu\"]').click()");
    await run(page, "[...document.querySelectorAll('.copy-menu [role=\"menuitem\"]')].find((e) => e.textContent === 'Copy as Markdown').click()");
    await page.frames();
    assert.equal(clips().pop(), table);
    // The default Copy is a real table of every row, also from a box that holds only its part (no user gesture here: the text goes by the host).
    await run(page, "document.querySelector('.tx-item.reply .table-copy').click()");
    await page.frames();
    assert.equal(clips().pop().split('\n').length, 1 + 2000);
    await run(page, "getSelection().selectAllChildren(document.querySelector('.tx-item.reply .md'))");
    await page.waitFor(`${undrawn} === 0`, { what: 'every selected part drawn' });
    const selected = await ev(page, 'getSelection().toString()');
    assert.ok(selected.includes(`${sentence} 350.`) && selected.includes('The very last words.'));
  } finally {
    await done();
  }
});
