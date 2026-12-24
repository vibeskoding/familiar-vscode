'use strict';
// The held queue above the composer box in a real browser (contract rows LC-390 to LC-396): one dashed item per message, the word Queued at rest,
// three icon buttons on hover or focus (remove, edit, send now), the edit popup and the Removed toast with Undo. A dark theme is stood in by custom
// properties set on the page. Set FAMILIAR_SHOT_DIR to also write the screenshots.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const browser = require('./browser');
const { transcriptCopy } = require('../../src/core/panel-copy');
const { composerSession } = require('../support/composer-session');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
let chrome;
let server;

const DARK = {
  '--vscode-foreground': '#cccccc', '--vscode-editor-background': '#1f1f1f', '--vscode-panel-border': '#2b2b2b', '--vscode-widget-border': '#313131',
  '--vscode-icon-foreground': '#cccccc', '--vscode-toolbar-hoverBackground': '#5a5d5e50', '--vscode-focusBorder': '#0078d4',
  '--vscode-descriptionForeground': '#9d9d9d', '--vscode-input-background': '#313131', '--vscode-input-border': '#3c3c3c',
  '--vscode-input-placeholderForeground': '#989898', '--vscode-errorForeground': '#f85149', '--vscode-textLink-foreground': '#3794ff',
  '--vscode-font-family': 'sans-serif', '--vscode-font-size': '13px', '--vscode-editorWidget-background': '#202020',
};

test.before(async () => {
  if (skip) return;
  browser.ensureBuilt();
  server = await browser.startServer({ composer: true });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
});

const text = (page, selector) => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.textContent.trim())`);
const count = (page, selector) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
const click = (page, selector) => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click(), true`);

const queueItems = (items) => ({ type: 'queue.items', items });
const heldItem = (id, text, files = []) => ({ id, text, files });

/** The page with its strings loaded (the transcript's `transcript.init`), a dark theme, and every `queue.*` message the page sends recorded. */
async function queuePage() {
  const page = await browser.openPage(chrome, server, { width: 900, height: 700, theme: 'vscode-dark' });
  const posted = [];
  page.onMessage = (message) => {
    if (/^queue\./.test(message.type)) posted.push(message);
  };
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await browser.load(page);
  await page.waitFor("document.getElementById('cmp-box') && window.familiarComposerLogic", { what: 'the composer' });
  await page.evaluate(`(() => { const v = ${JSON.stringify(DARK)}; for (const k in v) document.documentElement.style.setProperty(k, v[k]); document.body.style.background = '#121314'; })(), true`);
  await page.post({ type: 'composer.session', ...composerSession({ live: true }) });
  await page.post({ type: 'transcript.init', epoch: 1, seq: 0, n: 0, est: [], from: 0, items: [], copy: transcriptCopy(), bookmarks: [], working: null, live: true, status: '' });
  await page.frames();
  return { page, posted, done: () => page.close() };
}

async function shot(page, name) {
  if (!process.env.FAMILIAR_SHOT_DIR) return;
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(process.env.FAMILIAR_SHOT_DIR, name), Buffer.from(data, 'base64'));
}

test('queue items: a dashed 36 high box per message, right-aligned above the box, the word Queued at rest and three icon buttons on focus; the item keeps its width', { skip }, async () => {
  const { page, done } = await queuePage();
  try {
    await page.post(queueItems([heldItem('a', 'first message'), heldItem('b', 'second [Image #1] with a picture')]));
    await page.frames();
    await shot(page, 'queue-items-rest.png');
    assert.equal(await count(page, '.qi'), 2);
    assert.deepEqual(await text(page, '.qi .qi-text'), ['first message', 'second Image 1 with a picture'], 'the picture token reads as words, never raw');
    assert.deepEqual(await text(page, '.qi .qi-state'), ['Queued', 'Queued']);
    const style = await page.evaluate("(() => { const s = getComputedStyle(document.querySelector('.qi')); return [s.borderTopStyle, s.borderTopWidth, s.borderTopLeftRadius, s.height, s.backgroundColor]; })()");
    assert.deepEqual(style, ['dashed', '1px', '9px', '36px', 'rgba(0, 0, 0, 0)'], 'dashed, 1 px, radius 9, 36 high, no fill');
    const edge = await page.evaluate("(() => { const q = document.querySelector('.qi').getBoundingClientRect().right; const c = document.getElementById('cmp-box').getBoundingClientRect().right; return Math.abs(q - c) < 1.5; })()");
    assert.equal(edge, true, 'right-aligned on the box edge');
    assert.equal(await page.evaluate("document.querySelector('.qi').getBoundingClientRect().bottom <= document.getElementById('cmp-box').getBoundingClientRect().top"), true, 'above the box');
    const gap = await page.evaluate("(() => { const [a, b] = [...document.querySelectorAll('.qi')].map((e) => e.getBoundingClientRect()); return Math.round(b.top - a.bottom); })()");
    assert.equal(gap, 8, 'items 8 apart');
    const width = () => page.evaluate("Math.round(document.querySelector('.qi').getBoundingClientRect().width * 10)");
    const resting = await width();
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.qi .qi-btn')).opacity"), '0', 'the buttons are hidden at rest');
    await page.evaluate("document.querySelector('.qi').focus(), true");
    await page.frames();
    await shot(page, 'queue-items-focus.png');
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.qi .qi-btn')).opacity"), '1', 'shown on focus');
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.qi .qi-state')).opacity"), '0', 'the word gives way');
    assert.equal(await width(), resting, 'the box does not change width');
    assert.equal(await count(page, '.qi:first-child .qi-btn'), 3);
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.qi:first-child .qi-btn')].map((b) => [b.getAttribute('aria-label'), b.title, b.textContent])"), [['Remove from queue', 'Remove from queue', ''], ['Edit', 'Edit', ''], ['Send now', 'Send now', '']], 'icons only, each with a name and a tooltip');
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await done();
  }
});

test('queue items: each button acts on its own item; arrows move between the buttons; Delete removes; the item list is a list with names', { skip }, async () => {
  const { page, done, posted } = await queuePage();
  try {
    await page.post(queueItems([heldItem('a', 'one'), heldItem('b', 'two'), heldItem('c', 'three')]));
    await page.frames();
    assert.equal(await page.evaluate("document.getElementById('cmp-queue-items').getAttribute('role')"), 'list');
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.qi')].map((e) => [e.getAttribute('role'), e.tabIndex, e.getAttribute('aria-label')])"), [['listitem', 0, 'one'], ['listitem', 0, 'two'], ['listitem', 0, 'three']]);
    await click(page, '.qi:nth-child(2) .qi-sendNow');
    assert.deepEqual(posted.at(-1), { v: 1, type: 'queue.sendNow', id: 'b' });
    await page.evaluate("document.querySelector('.qi:nth-child(3)').focus(), true");
    const active = () => page.evaluate("document.activeElement.className");
    const key = (k) => page.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true })), true`);
    await key('ArrowRight');
    assert.match(await active(), /qi-remove/);
    await key('ArrowRight');
    assert.match(await active(), /qi-edit/);
    await key('ArrowRight');
    assert.match(await active(), /qi-sendNow/);
    await key('ArrowRight');
    assert.match(await active(), /qi-remove/, 'wraps');
    await key('ArrowLeft');
    assert.match(await active(), /qi-sendNow/);
    await key('Home');
    assert.match(await active(), /qi-remove/);
    await key('End');
    assert.match(await active(), /qi-sendNow/);
    await key('Escape');
    assert.equal(await page.evaluate("document.activeElement.classList.contains('qi')"), true, 'Esc goes back to the item');
    await key('Delete');
    assert.deepEqual(posted.at(-1), { v: 1, type: 'queue.remove', id: 'c' });
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await done();
  }
});

test('queue items: Remove shows Removed with Undo for 5 seconds; Undo asks the host to put the item back', { skip }, async () => {
  const { page, done, posted } = await queuePage();
  try {
    await page.post(queueItems([heldItem('a', 'one'), heldItem('b', 'two')]));
    await page.frames();
    await click(page, '.qi:first-child .qi-remove');
    assert.deepEqual(posted.at(-1), { v: 1, type: 'queue.remove', id: 'a' }, 'no confirmation: the request goes at once');
    await page.post(queueItems([heldItem('b', 'two')]));
    await page.frames();
    assert.deepEqual(await text(page, '.qi-toast'), ['Removed·Undo']);
    await click(page, '.qi-undo');
    assert.deepEqual(posted.at(-1), { v: 1, type: 'queue.undo', id: 'a' });
    assert.equal(await count(page, '.qi-toast'), 0);
    await click(page, '.qi:first-child .qi-remove');
    await page.post(queueItems([]));
    await page.frames();
    assert.equal(await page.evaluate("document.getElementById('cmp-queue-items').hidden"), false, 'the toast keeps the list open');
    await page.waitFor("document.querySelectorAll('.qi-toast').length === 0", { ms: 7000, what: 'the toast to end by itself' });
    assert.equal(await page.evaluate("document.getElementById('cmp-queue-items').hidden"), true);
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await done();
  }
});

test('queue items: Edit opens the panel dialog with the text and the file names; Save posts the new text, Cancel and Esc post nothing; the text never goes into the box', { skip }, async () => {
  const { page, done, posted } = await queuePage();
  try {
    const long = 'a long line of text '.repeat(400);
    await page.post(queueItems([heldItem('a', long, [{ kind: 'image', name: 'paste.png' }, { kind: 'file', name: 'notes.md' }]), heldItem('b', 'short')]));
    await page.frames();
    await click(page, '.qi:first-child .qi-edit');
    await page.frames();
    if (process.env.FAMILIAR_SHOT_DIR) fs.writeFileSync(path.join(process.env.FAMILIAR_SHOT_DIR, 'queue-items-edit.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    assert.equal(await page.evaluate("document.querySelector('.qi-layer').hidden"), false);
    assert.equal(await page.evaluate("document.querySelector('.qi-dialog').getAttribute('role')"), 'dialog');
    assert.equal(await page.evaluate("document.querySelector('.qi-dialog').getAttribute('aria-modal')"), 'true');
    assert.equal(await page.evaluate("document.getElementById('qi-field').value"), long, 'a long text is whole in the field');
    assert.deepEqual(await text(page, '.qi-file'), ['paste.png', 'notes.md'], 'the picture chips are kept');
    assert.equal(await page.evaluate("document.activeElement.id"), 'qi-field');
    assert.equal(await page.evaluate("document.getElementById('cmp-text').value"), '', 'the box is untouched');
    await page.evaluate("(() => { const f = document.getElementById('qi-field'); f.value = 'edited text'; f.dispatchEvent(new Event('input', { bubbles: true })); })(), true");
    await click(page, '.qi-save');
    assert.deepEqual(posted.at(-1), { v: 1, type: 'queue.edit', id: 'a', text: 'edited text' });
    assert.equal(await page.evaluate("document.querySelector('.qi-layer').hidden"), true);
    posted.length = 0;
    await click(page, '.qi:nth-child(2) .qi-edit');
    await page.evaluate("document.getElementById('qi-field').value = 'changed', true");
    await click(page, '.qi-cancel');
    assert.equal(posted.length, 0, 'Cancel posts nothing');
    await click(page, '.qi:nth-child(2) .qi-edit');
    await page.evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), true");
    assert.equal(await page.evaluate("document.querySelector('.qi-layer').hidden"), true, 'Esc closes');
    assert.equal(posted.length, 0, 'Esc posts nothing');
    assert.equal(await page.evaluate("document.activeElement.classList.contains('qi-edit') || document.activeElement.id === 'cmp-text'"), true, 'the focus goes back');
    await click(page, '.qi:nth-child(2) .qi-edit');
    await page.evaluate("(() => { const f = document.getElementById('qi-field'); f.value = '   '; f.dispatchEvent(new Event('input', { bubbles: true })); })(), true");
    assert.equal(await page.evaluate("document.querySelector('.qi-save').disabled"), true, 'a blank text cannot be saved');
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await done();
  }
});

test('queue items: an item that leaves while its edit popup is open closes the popup; no raw copy key is ever drawn', { skip }, async () => {
  const { page, done } = await queuePage();
  try {
    await page.post(queueItems([heldItem('a', 'one')]));
    await page.frames();
    await click(page, '.qi .qi-edit');
    await page.post(queueItems([]));
    await page.frames();
    assert.equal(await page.evaluate("document.querySelector('.qi-layer').hidden"), true);
    await page.post(queueItems([heldItem('z', 'again')]));
    await page.frames();
    assert.equal(await page.evaluate("document.querySelector('#panel').textContent.match(/\\b(queue|trn|cmp)\\.[a-z]/g)"), null);
  } finally {
    await done();
  }
});


/** A real pointer: move onto the element, then press and release where it is drawn, so whatever covers it takes the click instead. */
async function pointerClick(page, selector) {
  const centre = () => page.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const mouse = (type, { x, y }) => page.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
  await mouse('mouseMoved', await centre());
  await page.frames();
  const at = await centre();
  const top = await page.evaluate(`(() => { const hit = document.elementFromPoint(${at.x}, ${at.y}); return Boolean(hit) && Boolean(hit.closest(${JSON.stringify(selector)})); })()`);
  await mouse('mousePressed', at);
  await mouse('mouseReleased', at);
  await page.frames();
  return top;
}

test('queue items: a real pointer reaches each of the three buttons of a hovered item, and each does its action', { skip }, async () => {
  const { page, done, posted } = await queuePage();
  try {
    await page.post(queueItems([heldItem('a', 'a long enough message to be a real item'), heldItem('b', 'woi')]));
    await page.frames();
    for (const item of ['.qi:nth-child(1)', '.qi:nth-child(2)']) {
      assert.equal(await pointerClick(page, `${item} .qi-sendNow`), true, `${item}: nothing covers Send now`);
      assert.equal(posted.at(-1).type, 'queue.sendNow');
      assert.equal(await pointerClick(page, `${item} .qi-edit`), true, `${item}: nothing covers Edit`);
      assert.equal(await page.evaluate("document.querySelector('.qi-layer').hidden"), false, 'the dialog opened');
      assert.equal(await pointerClick(page, '.qi-cancel'), true, 'nothing covers Cancel');
      assert.equal(await page.evaluate("document.querySelector('.qi-layer').hidden"), true);
    }
    assert.equal(await pointerClick(page, '.qi:nth-child(2) .qi-edit'), true);
    assert.equal(await pointerClick(page, '#qi-field'), true);
    await page.send('Input.insertText', { text: ' edited' });
    assert.equal(await pointerClick(page, '.qi-save'), true, 'nothing covers Save');
    assert.equal(posted.at(-1).type, 'queue.edit');
    assert.match(posted.at(-1).text, / edited/);
    assert.equal(await pointerClick(page, '.qi:nth-child(1) .qi-remove'), true, 'nothing covers Remove');
    assert.deepEqual([posted.at(-1).type, posted.at(-1).id], ['queue.remove', 'a']);
    assert.equal(await pointerClick(page, '.qi-undo'), true, 'nothing covers Undo');
    assert.equal(posted.at(-1).type, 'queue.undo');
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await done();
  }
});

test('queue items are the last content of the chat: after the working line, inside the scroller, above the box; a reader who scrolled up is not moved', { skip }, async () => {
  const { page, done } = await queuePage();
  try {
    await page.post({ type: 'transcript.working', working: { since: Date.now() - 8000, phase: 'think', tokens: 731 }, live: true });
    await page.post(queueItems([heldItem('a', 'first'), heldItem('b', 'second')]));
    await page.frames();
    await shot(page, 'queue-items-working.png');
    assert.equal(await page.evaluate("Boolean(document.getElementById('cmp-queue-items').closest('#tx-scroller'))"), true, 'it scrolls with the chat, it is no dock');
    assert.equal(await page.evaluate("getComputedStyle(document.getElementById('cmp-queue-items')).position"), 'static');
    assert.match((await text(page, '.working .tokens'))[0], /^↓ 731 tokens$/);
    assert.equal(await page.evaluate("document.querySelector('.working').compareDocumentPosition(document.getElementById('cmp-queue-items')) & Node.DOCUMENT_POSITION_FOLLOWING"), 4, 'the working line is above the held items');
    await page.evaluate("window.familiarTranscript.setDelivery('z', 'sending', 'just sent'), true");
    await page.frames();
    assert.equal(await page.evaluate("document.querySelector('.tx-item.pending').compareDocumentPosition(document.querySelector('.working')) & Node.DOCUMENT_POSITION_FOLLOWING"), 4, 'a sent message is above the working line');
    const long = Array.from({ length: 40 }, (_, i) => heldItem(`x${i}`, `held ${i}`));
    await page.post(queueItems(long));
    await page.frames();
    const atEnd = () => page.evaluate("(() => { const s = document.getElementById('tx-scroller'); return s.scrollHeight - s.clientHeight - s.scrollTop < 2; })()");
    assert.equal(await atEnd(), true, 'at the bottom: the view follows the new items');
    await page.evaluate("document.getElementById('tx-scroller').scrollTop = 0, true");
    await page.frames();
    await page.post(queueItems([...long, heldItem('y', 'one more')]));
    await page.frames();
    assert.equal(await page.evaluate("document.getElementById('tx-scroller').scrollTop"), 0, 'scrolled up: not moved');
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await done();
  }
});

test('queue items: the buttons take a real pointer after the move into the chat, and a not confirmed item says so', { skip }, async () => {
  const { page, done, posted } = await queuePage();
  try {
    await page.post(queueItems([{ ...heldItem('u', 'not seen in the session'), unconfirmed: true }]));
    await page.frames();
    assert.deepEqual(await text(page, '.qi-state'), ['Not confirmed']);
    await shot(page, 'queue-items-unconfirmed.png');
    assert.equal(await pointerClick(page, '.qi .qi-sendNow'), true);
    assert.deepEqual([posted.at(-1).type, posted.at(-1).id], ['queue.sendNow', 'u']);
  } finally {
    await done();
  }
});
