'use strict';
// The History popover of this chat in a real browser: layout (LC-105 to LC-107: about 92 % of the panel wide under the title row, a 41 px search row,
// 35 px rows with the text and the time at the right) at 320 and 600 px, the empty and no-result states, the keyboard, a jump to a message that is
// not drawn yet (through the real host class and the real transcript session), the pinned-bar offset, the flash and the marked words (also under
// reduced motion), and the live update. Skipped, with the reason, when no Chrome or Chromium is found. FAMILIAR_SHOTS=<folder> writes screenshots.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');
const browser = require('./browser');
const { startFullServer } = require('./full-page');
const { StandIn } = require('./stand-in');

const executable = browser.findBrowser();
const skip = executable ? false : 'no Chrome or Chromium found (set FAMILIAR_BROWSER to an executable)';
browser.requireBrowser(test, executable);
const SHOTS = process.env.FAMILIAR_SHOTS;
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

const KEYS = { Escape: 27, Enter: 13, ArrowDown: 40, ArrowUp: 38 };
const FLASH_MS = 1500;

async function press(page, name) {
  const base = { key: name, code: name, windowsVirtualKeyCode: KEYS[name] };
  await page.send('Input.dispatchKeyEvent', name === 'Enter' ? { type: 'keyDown', text: '\r', ...base } : { type: 'rawKeyDown', ...base });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

async function type(page, text) {
  await page.evaluate("document.getElementById('history-search').focus(), true");
  await page.send('Input.insertText', { text });
}

/** Open the page on `transcript` through the real host stand-in. */
async function open(transcript, { width = 600, height = 700, reduced = false } = {}) {
  const file = path.join(tempDir('test-history-'), 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width, height, theme: 'vscode-dark' });
  const handler = stand.attach(page);
  page.onMessage = handler;
  if (reduced) await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0 || document.getElementById('tx-status')", { what: 'the first items' });
  await page.waitFor("window.familiarComposerLogic && document.getElementById('cmp-box')", { what: 'the composer' });
  page.stand = stand;
  page.file = file;
  return page;
}

const rowsOf = (page) => page.evaluate(`[...document.querySelectorAll('.history-option')].map((o) => ({ n: o.dataset.n, i: o.dataset.i, role: o.dataset.role, text: o.querySelector('.history-label').textContent, marks: [...o.querySelectorAll('mark')].map((m) => m.textContent), time: o.querySelector('.history-time').textContent, tip: o.title, selected: o.getAttribute('aria-selected') === 'true' }))`);
const status = (page) => page.evaluate("document.getElementById('history-status').textContent");
const openPopover = async (page) => {
  await page.evaluate("document.getElementById('history').click(), true");
  await page.waitFor("document.getElementById('history-status').textContent !== '' || document.querySelectorAll('.history-option').length", { what: 'the first answer' });
};

async function shot(page, name) {
  if (!SHOTS) return;
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
}

const conversation = (pairs = 3) => {
  const t = new Transcript({ start: Date.now() - 60000 });
  for (let n = 0; n < pairs; n += 1) {
    t.user(`Pertanyaan nomor ${n}: bagaimana cara membuat kopi yang enak?`);
    t.text(`Jawaban ${n}: gunakan biji kopi segar, giling tepat sebelum diseduh, dan atur suhu air.`);
  }
  return t;
};

test('layout at 600 and 320 px: the width and anchor of every header popover, search row 41, Decisions-dense rows with the text left and the time right-aligned, nothing overflows sideways', { skip }, async () => {
  for (const width of [600, 320]) {
    const page = await open(conversation(), { width });
    try {
      await openPopover(page);
      await page.waitFor("document.querySelectorAll('.history-option').length === 3", { what: 'three prompts' });
      const m = await page.evaluate(`(() => {
        const box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, w: r.width, h: r.height, top: r.top, right: r.right }; };
        const options = [...document.querySelectorAll('.history-option')];
        return { pop: box('.history'), search: box('.history-search-row'), button: box('#history'), header: box('.header'), rows: options.map((o) => o.getBoundingClientRect().height),
          radius: getComputedStyle(document.querySelector('.history')).borderTopLeftRadius, doc: document.documentElement.scrollWidth,
          ends: options.map((o) => ({ time: o.querySelector('.history-time').getBoundingClientRect().right - o.getBoundingClientRect().right, over: o.scrollWidth > o.clientWidth })),
          kids: options.map((o) => [...o.children].map((c) => c.className)), placeholder: document.getElementById('history-search').placeholder,
          label: document.getElementById('history').getAttribute('aria-label'), title: document.getElementById('history').title };
      })()`);
      assert.ok(Math.abs(m.pop.w - Math.min(520, width - 16)) <= 0.5, `width ${m.pop.w} of ${width}`);
      assert.ok(Math.abs(m.pop.top - (m.button.top + m.button.h + 4)) <= 1, 'under its button');
      assert.equal(m.radius, '8px', 'the surface radius of docs/ui-standard.md');
      assert.equal(m.search.h, 41);
      assert.ok(m.rows.every((h) => h >= 28 && h <= 36) && Math.max(...m.rows) - Math.min(...m.rows) <= 1.5, `dense, even rows ${m.rows}`);
      assert.ok(m.ends.every((e) => e.time < 0 && !e.over), 'the time is right-aligned inside its row; nothing overflows');
      assert.ok(m.doc <= width, 'no sideways scroll');
      assert.deepEqual(m.kids, [['history-label', 'history-time'], ['history-label', 'history-time'], ['history-label', 'history-time']], 'the user\'s own messages carry no role marker');
      assert.equal(m.placeholder, 'Search this chat…');
      assert.equal(m.label, 'Chat history');
      assert.equal(m.title, 'Chat history');
      const rows = await rowsOf(page);
      assert.deepEqual(rows.map((r) => r.text.slice(0, 22)), ['Pertanyaan nomor 2: ba', 'Pertanyaan nomor 1: ba', 'Pertanyaan nomor 0: ba'], 'newest first');
      assert.match(rows[0].time, /^\d\d:\d\d$/, 'today: HH:mm');
      assert.match(rows[0].tip, /^\d{4}-\d\d-\d\d \d\d:\d\d [+-]\d\d:\d\d$/);
      assert.deepEqual(await page.evaluate('window.__errors'), []);
      await shot(page, `hist-${width}`);
    } finally {
      await page.close();
    }
  }
});

test('states: an empty chat says so; a search with no hit says nothing matches; a picture marker shows on a prompt that had pictures', { skip }, async () => {
  const empty = await open(new Transcript());
  try {
    await openPopover(empty);
    await empty.waitFor("document.getElementById('history-status').textContent === 'No messages in this chat yet'", { what: 'the empty state' });
    assert.equal(await empty.evaluate("document.getElementById('history-list').hidden"), true);
    await shot(empty, 'hist-empty');
  } finally {
    await empty.close();
  }
  const t = conversation(2);
  t.add('user', { message: { role: 'user', content: [{ type: 'text', text: 'Lihat gambar ini [Image #1]' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] } });
  const page = await open(t);
  try {
    await openPopover(page);
    await page.waitFor("document.querySelectorAll('.history-option').length === 3", { what: 'rows' });
    assert.equal(await page.evaluate("document.querySelector('.history-option .history-pics') !== null && document.querySelector('.history-option .history-pics').title"), 'Has pictures');
    assert.equal(await page.evaluate("document.querySelector('.history-option .history-label').textContent"), 'Lihat gambar ini');
    await type(page, 'tidak ada yang cocok');
    await page.waitFor("document.getElementById('history-status').textContent.startsWith('Nothing in this chat matches')", { what: 'no results' });
    assert.equal(await status(page), 'Nothing in this chat matches "tidak ada yang cocok"');
    assert.equal((await rowsOf(page)).length, 0);
    await shot(page, 'hist-nomatch');
  } finally {
    await page.close();
  }
});

test('search covers both roles, ignores case and accents, shows a You or AI marker, a snippet and the marked hit; thinking and tool output are not searched', { skip }, async () => {
  const t = conversation(2);
  t.thinking('rahasia pikiran kopi');
  const call = t.tool('Bash', { command: 'echo kopi-rahasia' });
  t.result(call.id, 'kopi-rahasia-output');
  t.text('Café au lait memakai KOPI espresso');
  const page = await open(t);
  try {
    await openPopover(page);
    await type(page, 'KÓPI');
    await page.waitFor("document.querySelectorAll('.history-option').length >= 3 && document.getElementById('history-status').textContent.endsWith('messages')", { what: 'results' });
    const rows = await rowsOf(page);
    assert.deepEqual(rows.map((r) => r.role), ['ai', 'ai', 'you', 'ai', 'you'], 'newest first: the late reply, the replies and the prompts that hold the word');
    assert.equal(rows.some((r) => r.text.includes('rahasia')), false, 'neither thinking nor tool input or output');
    assert.ok(rows.every((r) => r.marks.length > 0 && r.marks.every((m) => m.toLowerCase().replace('ó', 'o') === 'kopi')), 'the hit is marked, as written in the text');
    assert.equal(await page.evaluate("document.querySelector('.history-option .history-role').textContent"), 'AI');
    assert.ok(rows.some((r) => r.role === 'you'));
    assert.deepEqual(await page.evaluate('window.__errors'), []);
    await shot(page, 'hist-search');
  } finally {
    await page.close();
  }
});

test('keyboard: Down and Up move the highlight, Enter jumps and closes, Escape closes and returns the focus to the History button', { skip }, async () => {
  const page = await open(conversation(4));
  try {
    await page.evaluate("document.getElementById('history').focus(), true");
    await press(page, 'Enter');
    await page.waitFor("document.querySelectorAll('.history-option').length === 4", { what: 'rows' });
    assert.equal(await page.evaluate('document.activeElement.id'), 'history-search');
    const selected = async () => (await rowsOf(page)).findIndex((r) => r.selected);
    assert.equal(await selected(), -1, 'no row before a key moves');
    await press(page, 'ArrowDown');
    assert.equal(await selected(), 0);
    await press(page, 'ArrowDown');
    await press(page, 'ArrowDown');
    assert.equal(await selected(), 2);
    assert.equal(await page.evaluate("document.getElementById('history-search').getAttribute('aria-activedescendant')"), 'history-option-2');
    await press(page, 'ArrowUp');
    assert.equal(await selected(), 1);
    await press(page, 'Escape');
    assert.equal(await page.evaluate("document.getElementById('history-pop').hidden"), true);
    assert.equal(await page.evaluate('document.activeElement.id'), 'history', 'Escape returns the focus to the button');
    await press(page, 'Enter');
    await page.waitFor("document.querySelectorAll('.history-option').length === 4", { what: 'rows again' });
    await press(page, 'ArrowDown');
    await press(page, 'Enter');
    assert.equal(await page.evaluate("document.getElementById('history-pop').hidden"), true, 'Enter closes the popover');
    await page.waitFor("document.querySelector('.tx-flash')", { what: 'the jump' });
  } finally {
    await page.close();
  }
});

/** A long chat whose needle is far above the loaded window. */
function longChat() {
  const t = new Transcript();
  t.user('Prompt awal');
  t.text('Balasan awal berisi kata kunci Zebra Hijau di tengah kalimat yang cukup panjang.');
  for (let n = 0; n < 150; n += 1) {
    t.user(`Pertanyaan ${n}`);
    t.text(`Jawaban ${n} yang berisi cukup banyak teks supaya tingginya berarti. `.repeat(6));
  }
  return t;
}

const targetState = (page, i) => page.evaluate(`(() => {
  const node = document.querySelector('.tx-item[data-i="${i}"]');
  if (!node) return null;
  const scroller = document.getElementById('tx-scroller').getBoundingClientRect();
  const pinned = document.getElementById('tx-pinned');
  const r = node.getBoundingClientRect();
  return { filled: Boolean(node.dataset.filled), flash: node.classList.contains('tx-flash'), top: r.top, scrollerTop: scroller.top, pinnedBottom: pinned.hidden ? scroller.top : pinned.getBoundingClientRect().bottom,
    animation: getComputedStyle(node).animationName, background: getComputedStyle(node).backgroundColor, hit: window.CSS && CSS.highlights && CSS.highlights.has('familiar-hit') ? [...CSS.highlights.get('familiar-hit')].map((r) => r.toString()) : [] };
})()`);

test('a jump to a message that is not drawn yet: the list loads the window around it, the message is clear of the pinned bar, it flashes for about 1.5 s and the matched words are marked inside an AI reply', { skip }, async () => {
  const page = await open(longChat(), { height: 600 });
  try {
    assert.equal(await page.evaluate("document.querySelector('.tx-item[data-i=\"1\"]') === null"), true, 'the first reply is not drawn: the page holds a window of the end');
    await openPopover(page);
    await type(page, 'zebra hijau');
    await page.waitFor("document.querySelectorAll('.history-option').length === 1", { what: 'the hit' });
    const [row] = await rowsOf(page);
    assert.equal(row.role, 'ai');
    assert.deepEqual(row.marks, ['Zebra', 'Hijau']);
    assert.equal(row.i, '1');
    await press(page, 'Enter');
    await page.waitFor(`(() => { const n = document.querySelector('.tx-item[data-i="1"]'); return n && n.dataset.filled && n.classList.contains('tx-flash'); })()`, { what: 'the flash', ms: 15000 });
    await page.frames();
    const state = await targetState(page, 1);
    assert.ok(state.top >= state.pinnedBottom - 0.5, `the message starts at ${state.top}, below the pinned bar edge ${state.pinnedBottom}`);
    assert.ok(state.top < state.scrollerTop + 600, 'it is on screen');
    assert.deepEqual(state.hit, ['Zebra', 'Hijau'], 'the matched words are highlighted inside the message');
    assert.notEqual(state.animation, 'none', 'with motion allowed the flash animates');
    assert.equal(await page.evaluate("document.getElementById('history-pop').hidden"), true);
    await shot(page, 'hist-jump');
    await page.waitFor(`(() => { const n = document.querySelector('.tx-item[data-i="1"]'); return n && !n.classList.contains('tx-flash') && !CSS.highlights.has('familiar-hit'); })()`, { what: 'the flash ends', ms: FLASH_MS + 3000 });
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});

test('a jump to a prompt above the loaded window works the same, with no marked words for an empty search', { skip }, async () => {
  const page = await open(longChat(), { height: 600 });
  try {
    await openPopover(page);
    await page.waitFor("document.querySelectorAll('.history-option').length >= 10", { what: 'prompts' });
    await page.evaluate("document.getElementById('history-list').scrollTop = document.getElementById('history-list').scrollHeight, true");
    await page.waitFor("[...document.querySelectorAll('.history-option')].some((o) => o.dataset.i === '0')", { what: 'the oldest prompt, paged in on scroll', ms: 15000 });
    await page.evaluate("document.querySelector('.history-option[data-i=\"0\"]').click(), true");
    await page.waitFor(`(() => { const n = document.querySelector('.tx-item[data-i="0"]'); return n && n.dataset.filled && n.classList.contains('tx-flash'); })()`, { what: 'the jump', ms: 15000 });
    const state = await targetState(page, 0);
    assert.deepEqual(state.hit, []);
    assert.ok(state.top >= state.pinnedBottom - 0.5);
  } finally {
    await page.close();
  }
});

test('reduced motion: the jump still shows a still highlight for about 1.5 s (no animation), then it is gone', { skip }, async () => {
  const page = await open(longChat(), { height: 600, reduced: true });
  try {
    await page.evaluate("document.documentElement.style.setProperty('--vscode-toolbar-hoverBackground', '#2a2d2e'), true");
    await openPopover(page);
    await type(page, 'zebra');
    await page.waitFor("document.querySelectorAll('.history-option').length === 1", { what: 'the hit' });
    await press(page, 'Enter');
    await page.waitFor(`(() => { const n = document.querySelector('.tx-item[data-i="1"]'); return n && n.dataset.filled && n.classList.contains('tx-flash'); })()`, { what: 'the flash', ms: 15000 });
    const state = await targetState(page, 1);
    assert.equal(state.animation, 'none');
    assert.notEqual(state.background, 'rgba(0, 0, 0, 0)', 'a still tint instead of the fade');
    await page.waitFor(`(() => { const n = document.querySelector('.tx-item[data-i="1"]'); return n && !n.classList.contains('tx-flash'); })()`, { what: 'the highlight ends', ms: FLASH_MS + 3000 });
  } finally {
    await page.close();
  }
});

test('live: a prompt that arrives while the popover is open appears at the top with no refresh, and the status count follows', { skip }, async () => {
  const t = conversation(2);
  const page = await open(t);
  try {
    await openPopover(page);
    await page.waitFor("document.querySelectorAll('.history-option').length === 2", { what: 'two prompts' });
    assert.equal(await status(page), '2 messages');
    t.user('Pesan yang baru tiba');
    t.text('Dan balasannya');
    fs.writeFileSync(page.file, t.text_());
    await page.stand.grew();
    await page.waitFor("document.querySelectorAll('.history-option').length === 3 && document.querySelector('.history-label').textContent === 'Pesan yang baru tiba'", { what: 'the new prompt in front', ms: 8000 });
    assert.equal(await status(page), '3 messages');
    assert.deepEqual(await page.evaluate('window.__errors'), []);
  } finally {
    await page.close();
  }
});
