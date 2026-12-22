'use strict';
// The decision digest's footer chip and dialog in a real browser: the built page script with the stand-in host answering the transcript, and the
// digest's own host messages played from the test (the host side is src/vscode/panel-digest.js). States of the spec's section 7 and the acceptance
// criteria AC-1, 2, 3, 6, 8, 9, 10, 14, 15, 16, 17 that the page owns. Set FAMILIAR_SHOTS=<folder> to also write a screenshot per state there.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const { composerSession } = require('../support/composer-session');
const browser = require('./browser');
const { DARK } = require('./dark-theme');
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
  server = await browser.startServer({ composer: true });
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

const THEME = { ...DARK, '--vscode-button-secondaryBackground': '#313131', '--vscode-button-secondaryForeground': '#cccccc', '--vscode-badge-background': '#616161', '--vscode-badge-foreground': '#ffffff', '--vscode-editorWarning-foreground': '#cca700' };

async function open(width = 1000, height = 800) {
  const t = new Transcript();
  t.user('hello');
  t.text('hi');
  const file = path.join(tempDir('test-digest-ui-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width, height, theme: 'vscode-dark' });
  const handler = stand.attach(page);
  const sent = [];
  page.onMessage = (message) => {
    if (message.type.startsWith('digest.')) sent.push(message);
    handler(message);
  };
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  await page.evaluate(`Object.entries(${JSON.stringify(THEME)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.post({ type: 'composer.session', ...composerSession({ model: 'claude-sonnet-5-5', agents: 0, tasks: 0 }) });
  await page.frames();
  return { page, sent, done: () => page.close() };
}

const AGO = 3 * 3600 * 1000;
const question = (id, extra = {}) => ({
  key: `q:${id}`, kind: 'question', id, text: `Allow ${id}?`, options: [{ label: 'yes', rec: true, safe: true }, { label: 'no', rec: false, safe: true }],
  undoable: false, section: 'waiting', state: 'open', at: Date.now() - AGO, rev: 'r1', sends: [`${id}: yes`, `${id}: no`], canSend: true, ...extra,
});
const decision = (n, extra = {}) => ({
  key: `d:${n}`, kind: 'decision', n, text: `Use Mermaid ${n}`, choice: 'Mermaid', evidence: 'CLAUDE.md:42', undoable: true, section: 'decided', state: 'open',
  at: Date.now() - 5 * AGO, rev: 'r1', canSend: true, ...extra,
});
const counts = (page, waiting, decided) => page.post({ type: 'digest.counts', waiting, decided });
const items = (page, rows, rev = 1) => page.post({ type: 'digest.items', rev, rows });
const q = (page, selector) => page.evaluate(`(() => { const n = document.querySelector(${JSON.stringify(selector)}); return n ? { text: n.textContent, hidden: n.hidden, label: n.getAttribute('aria-label') } : null; })()`);
const count = (page, selector) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
/** Run `expression` in the page, then let two frames pass so the page's posts have reached the test. */
const act = async (page, expression) => {
  await page.evaluate(`${expression}, true`);
  await page.frames();
};
const click = (page, selector, index = 0, init = '') => act(page, `document.querySelectorAll(${JSON.stringify(selector)})[${index}].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1${init} }))`);
const key = (page, selector, name, init = '') => act(page, `document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(name)}, bubbles: true, cancelable: true${init} }))`);
const active = (page) => page.evaluate("document.activeElement && (document.activeElement.id || document.activeElement.className + ':' + (document.activeElement.dataset.fid || document.activeElement.textContent.slice(0, 20)))");

async function openDialog(page, rows) {
  await click(page, '#cmp-digest');
  await page.waitFor("document.querySelector('.dgs-layer') && !document.querySelector('.dgs-layer').hidden", { what: 'the dialog' });
  await items(page, rows);
  await page.waitFor("document.querySelector('.dgs-item') || !document.querySelector('.dgs-empty').hidden", { what: 'the rows' });
}

async function shot(page, name) {
  if (!SHOTS) return;
  await page.frames();
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
}

async function clean(page) {
  assert.deepEqual(await page.evaluate('window.__errors'), []);
  assert.deepEqual((await page.evaluate('window.__csp')).filter((v) => !/mermaid/.test(v)), []);
}

test('the chip: hidden at 0 and 0, "N waiting" with a name, quiet "N decided", the status row follows; no dialog DOM at rest (AC-1, AC-15)', { skip }, async () => {
  const { page, done } = await open();
  try {
    assert.equal(await page.evaluate("document.getElementById('cmp-digest').hidden"), true);
    assert.equal(await count(page, '.dgs-dialog, .dgs-item'), 0, 'nothing built at rest');
    await counts(page, 2, 6);
    const waiting = await page.evaluate(`(() => { const c = document.getElementById('cmp-digest'); const r = c.getBoundingClientRect(); return { hidden: c.hidden, text: c.querySelector('.cmp-stat-text').textContent, label: c.getAttribute('aria-label'), kind: c.dataset.kind, popup: c.getAttribute('aria-haspopup'), h: r.height, w: r.width, status: document.getElementById('cmp-status').hidden, dot: getComputedStyle(c.querySelector('.dgs-dot')).display }; })()`);
    assert.deepEqual([waiting.hidden, waiting.text, waiting.label, waiting.kind, waiting.popup, waiting.status, waiting.dot], [false, '2 waiting', '2 decisions waiting. Open the list', 'waiting', 'dialog', false, 'block']);
    assert.ok(waiting.h >= 26 && waiting.w >= 28, `hit area ${waiting.w} x ${waiting.h}`);
    await shot(page, 'chip-waiting');
    await counts(page, 1, 0);
    assert.equal((await q(page, '#cmp-digest')).label, '1 decision waiting. Open the list');
    await counts(page, 0, 3);
    const quiet = await page.evaluate(`(() => { const c = document.getElementById('cmp-digest'); return { text: c.querySelector('.cmp-stat-text').textContent, kind: c.dataset.kind, dot: getComputedStyle(c.querySelector('.dgs-dot')).display, label: c.getAttribute('aria-label') }; })()`);
    assert.deepEqual(quiet, { text: '3 decided', kind: 'decided', dot: 'none', label: '3 decisions to review. Open the list' });
    await counts(page, 0, 0);
    assert.equal(await page.evaluate("document.getElementById('cmp-digest').hidden"), true);
    assert.equal(await page.evaluate("document.getElementById('cmp-status').hidden"), true, 'the row hides again when nothing is in it');
    await clean(page);
  } finally {
    await done();
  }
});

test('the chip at 320 px shows only the count and keeps its name; no horizontal scroll (AC-14)', { skip }, async () => {
  const { page, done } = await open(320, 700);
  try {
    await counts(page, 12, 0);
    const state = await page.evaluate(`(() => { const c = document.getElementById('cmp-digest'); const r = c.getBoundingClientRect(); return { word: getComputedStyle(c.querySelector('.cmp-stat-text')).display, badge: getComputedStyle(c.querySelector('.dgs-count')).display, count: c.querySelector('.dgs-count').textContent, label: c.getAttribute('aria-label'), h: r.height, w: r.width, scroll: document.documentElement.scrollWidth <= document.documentElement.clientWidth }; })()`);
    assert.deepEqual([state.word, state.badge, state.count, state.label, state.scroll], ['none', 'block', '12', '12 decisions waiting. Open the list', true]);
    assert.ok(state.h >= 24 && state.w >= 24, `target ${state.w} x ${state.h}`);
    await shot(page, 'chip-320');
    await clean(page);
  } finally {
    await done();
  }
});

test('the announcement: polite and once when the count rises, debounced, never on the first value or a fall (AC-15)', { skip }, async () => {
  const { page, done } = await open();
  try {
    const live = () => page.evaluate("[...document.querySelectorAll('body > [aria-live=\"polite\"]')].map((n) => n.textContent)");
    await counts(page, 2, 0);
    await new Promise((r) => setTimeout(r, 1300));
    assert.deepEqual(await live(), [], 'the first value is not announced');
    await counts(page, 3, 0);
    await counts(page, 4, 0);
    assert.deepEqual(await live(), [], 'debounced: nothing yet');
    await new Promise((r) => setTimeout(r, 1300));
    assert.deepEqual(await live(), ['4 decisions waiting'], 'one announcement with the newest count');
    await counts(page, 1, 0);
    await new Promise((r) => setTimeout(r, 1300));
    assert.deepEqual(await live(), ['4 decisions waiting'], 'a fall announces nothing');
    await clean(page);
  } finally {
    await done();
  }
});

test('the dialog opens from the chip: roles, loading, summary, sections newest first with ages, focus on the first option (AC-8)', { skip }, async () => {
  const { page, sent, done } = await open();
  try {
    await counts(page, 3, 2);
    await click(page, '#cmp-digest');
    await page.waitFor("document.querySelector('.dgs-layer') && !document.querySelector('.dgs-layer').hidden", { what: 'the dialog' });
    assert.deepEqual(sent.filter((m) => m.type === 'digest.open').map((m) => m.open), [true]);
    assert.equal((await q(page, '.dgs-loading')).hidden, false, 'loading until the first rows');
    const rows = [question('O-9', { at: Date.now() - 20 * 60 * 1000 }), question('O-4'), question('O-1', { at: Date.now() - 50 * 3600 * 1000 }), decision(12), decision(7, { undoable: false }), question('O-0', { state: 'answered', section: 'earlier', answer: 'O-0: yes' })];
    await items(page, rows);
    await page.waitFor("document.querySelector('.dgs-item')", { what: 'rows' });
    const dialog = await page.evaluate(`(() => { const d = document.querySelector('.dgs-dialog'); return { role: d.getAttribute('role'), modal: d.getAttribute('aria-modal'), by: document.getElementById(d.getAttribute('aria-labelledby')).textContent, desc: document.getElementById(d.getAttribute('aria-describedby')).textContent,
      headings: [...d.querySelectorAll('h3')].filter((h) => !h.parentElement.hidden).map((h) => h.textContent), inert: [...document.getElementById('panel').children].filter((c) => !c.classList.contains('dgs-layer') && !c.classList.contains('agt-layer') && !c.inert).length,
      order: [...d.querySelectorAll('.dgs-item')].map((n) => n.dataset.key), ages: [...d.querySelectorAll('.dgs-age')].map((n) => n.textContent), tip: d.querySelector('.dgs-age').title, loading: d.querySelector('.dgs-loading').hidden, summary: d.querySelector('.dgs-summary-line').textContent }; })()`);
    assert.equal(dialog.role, 'dialog');
    assert.equal(dialog.modal, 'true');
    assert.equal(dialog.by, 'Decisions');
    assert.equal(dialog.desc, '3 decisions waiting · 2 decided');
    assert.deepEqual(dialog.headings, ['Waiting for you (3)', 'Decided for you (2)', 'Earlier (1)']);
    assert.deepEqual(dialog.order, ['q:O-9', 'q:O-4', 'q:O-1', 'd:12', 'd:7', 'q:O-0'], 'the host order is kept');
    assert.match(dialog.ages[0], /20 min\. ago|20 min ago/);
    assert.match(dialog.ages[2], /2 days? ago/);
    assert.match(dialog.tip, /GMT|UTC/, 'the tooltip has the absolute time with the offset');
    assert.equal(dialog.inert, 0, 'the rest of the panel is inert');
    assert.equal(dialog.loading, true);
    assert.equal(await active(page), 'dgs-btn dgs-rec:opt0', 'focus on the first waiting item\'s option set');
    await shot(page, 'dialog-wide');
    await clean(page);
  } finally {
    await done();
  }
});

test('an option click posts the index only, once for two clicks 20 ms apart; Shift puts it in the composer; the Sends line shows the host string (AC-2, AC-3, AC-17)', { skip }, async () => {
  const { page, sent, done } = await open();
  try {
    await openDialog(page, [question('O-4')]);
    await page.evaluate("document.querySelector('[data-act=opt][data-i=\"1\"]').focus(), true");
    assert.equal((await q(page, '.dgs-sends')).text, 'Sends: O-4: no');
    assert.equal(await page.evaluate("document.querySelector('[data-act=opt][data-i=\"1\"]').getAttribute('aria-describedby') === document.querySelector('.dgs-sends').id"), true);
    await click(page, '[data-act=opt][data-i="0"]');
    await new Promise((r) => setTimeout(r, 20));
    await click(page, '[data-act=opt][data-i="0"]');
    assert.deepEqual(sent.filter((m) => m.type === 'digest.answer').map(({ type, key: k, option, mode }) => ({ type, k, option, mode })), [{ type: 'digest.answer', k: 'q:O-4', option: 0, mode: undefined }], 'one message');
    assert.ok(!JSON.stringify(sent).includes('O-4: yes'), 'the page never sends text');
    await new Promise((r) => setTimeout(r, 450));
    await click(page, '[data-act=opt][data-i="1"]', 0, ', shiftKey: true');
    const last = sent.filter((m) => m.type === 'digest.answer').pop();
    assert.deepEqual([last.option, last.mode], [1, 'draft']);
    await clean(page);
  } finally {
    await done();
  }
});

test('buttons off while the session waits: aria-disabled with the reason, no send on click, Shift+Click and the link put it in the composer (AC-6)', { skip }, async () => {
  const { page, sent, done } = await open();
  try {
    await openDialog(page, [question('O-4', { canSend: false, why: 'waiting' })]);
    const state = await page.evaluate(`(() => ({ disabled: [...document.querySelectorAll('[data-act=opt]')].map((b) => b.getAttribute('aria-disabled')), why: document.querySelector('.dgs-why').textContent, tabbable: document.querySelectorAll('[data-act=opt]:not([tabindex="-1"])').length }))()`);
    assert.deepEqual(state.disabled, ['true', 'true']);
    assert.equal(state.why, 'The session is waiting for an answer. Answer the request above first');
    await click(page, '[data-act=opt][data-i="0"]');
    assert.equal(sent.filter((m) => m.type === 'digest.answer').length, 0, 'no send while waiting');
    await click(page, '[data-act=opt][data-i="1"]', 0, ', shiftKey: true');
    await click(page, '.dgs-dialog [data-act=draft]');
    const drafts = sent.filter((m) => m.type === 'digest.answer');
    assert.deepEqual(drafts.map((m) => [m.option, m.mode]), [[1, 'draft'], [0, 'draft']], 'Shift+Click and the link; the link takes the recommended option');
    await clean(page);
  } finally {
    await done();
  }
});

test('rows never move under the pointer: an arrival waits behind "N new", a state change patches in place (AC-9)', { skip }, async () => {
  const { page, done } = await open();
  try {
    const rows = [question('O-2'), question('O-1')];
    await openDialog(page, rows);
    const tops = () => page.evaluate("[...document.querySelectorAll('.dgs-item')].map((n) => Math.round(n.getBoundingClientRect().top))");
    const before = await tops();
    await items(page, [question('O-3'), ...rows], 2);
    await page.frames();
    assert.deepEqual(await tops(), before, 'no row moved');
    const bar = await q(page, '.dgs-new');
    assert.equal(bar.hidden, false);
    assert.equal(bar.text, '1 new. Show');
    assert.equal(await count(page, '.dgs-item'), 2);
    await items(page, [question('O-3'), question('O-2', { state: 'answered', section: 'earlier', answer: 'O-2: yes', canSend: false }), question('O-1')], 3);
    assert.equal(await page.evaluate("document.querySelector('[data-key=\"q:O-2\"] .dgs-summary-text').textContent"), 'Answered: O-2: yes');
    assert.equal(await page.evaluate("document.querySelector('[data-key=\"q:O-2\"]').parentElement.parentElement.dataset.section"), 'waiting', 'the answered row keeps its place');
    assert.equal(await page.evaluate("document.querySelector('.dgs-summary-line').textContent"), '2 decisions waiting · 0 decided');
    await click(page, '.dgs-new');
    assert.equal(await page.evaluate("[...document.querySelectorAll('.dgs-item')].map((n) => n.dataset.key).join()"), 'q:O-3,q:O-1,q:O-2');
    assert.equal((await q(page, '.dgs-new')).hidden, true);
    await clean(page);
  } finally {
    await done();
  }
});

test('a keyboard answer moves the focus to the next open question; an answered row stays focusable and expands (section 8.2)', { skip }, async () => {
  const { page, done } = await open();
  try {
    await openDialog(page, [question('O-2'), question('O-1')]);
    assert.equal(await active(page), 'dgs-btn dgs-rec:opt0');
    await act(page, "document.querySelector('[data-key=\"q:O-2\"] [data-act=opt]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))");
    await items(page, [question('O-2', { state: 'sending' }), question('O-1')], 2);
    await items(page, [question('O-2', { state: 'answered', section: 'earlier', answer: 'O-2: yes', canSend: false }), question('O-1')], 3);
    assert.equal(await page.evaluate("document.activeElement.closest('.dgs-item').dataset.key"), 'q:O-1', 'the next open question');
    await page.evaluate("document.querySelector('[data-key=\"q:O-2\"] .dgs-summary').focus(), true");
    await click(page, '[data-key="q:O-2"] .dgs-summary');
    assert.equal(await page.evaluate("document.querySelector('[data-key=\"q:O-2\"] .dgs-summary').getAttribute('aria-expanded')"), 'true');
    assert.ok(await count(page, '[data-key="q:O-2"] .dgs-expanded'), 'the full question shows');
    assert.equal(await page.evaluate("document.activeElement.classList.contains('dgs-summary')"), true, 'focus kept on the row');
    await clean(page);
  } finally {
    await done();
  }
});

test('Esc, the close cross and the backdrop close the dialog and the focus returns to the chip; Tab wraps (AC-14, spec 7 step 7)', { skip }, async () => {
  const { page, sent, done } = await open();
  try {
    await counts(page, 1, 0);
    await page.evaluate("document.getElementById('cmp-digest').focus(), true");
    for (const how of ['escape', 'close', 'backdrop']) {
      await openDialog(page, [question('O-4')]);
      if (how === 'escape') await page.evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })), true");
      else if (how === 'close') await click(page, '.dgs-dialog .agt-close');
      else await page.evaluate("(() => { const l = document.querySelector('.dgs-layer'); l.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); l.dispatchEvent(new MouseEvent('click', { bubbles: true })); })(), true");
      assert.equal(await page.evaluate("document.querySelector('.dgs-layer').hidden"), true, how);
      assert.equal(await active(page), 'cmp-digest', `${how}: focus returns to the chip`);
    }
    assert.deepEqual(sent.filter((m) => m.type === 'digest.open').map((m) => m.open), [true, false, true, false, true, false]);
    await openDialog(page, [question('O-4')]);
    const stops = await page.evaluate("[...document.querySelectorAll('.dgs-dialog button:not([tabindex=\"-1\"])')].length");
    assert.ok(stops >= 3);
    await page.evaluate("document.querySelector('.dgs-dialog .agt-close').focus(), true");
    await key(page, '.dgs-dialog .agt-close', 'Tab', ', shiftKey: true');
    assert.equal(await page.evaluate("document.activeElement.closest('.dgs-dialog') !== null"), true, 'Shift+Tab from the first stop stays inside');
    await clean(page);
  } finally {
    await done();
  }
});

test('armed undo: Send and Cancel with the exact text, focus on Send, Esc cancels without closing and returns to Undo (AC-4)', { skip }, async () => {
  const { page, sent, done } = await open();
  try {
    await openDialog(page, [decision(3)]);
    await page.evaluate("document.querySelector('.dgs-dialog [data-act=undo]').focus(), true");
    await act(page, "document.querySelector('.dgs-dialog [data-act=undo]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))");
        assert.deepEqual(sent.filter((m) => m.type === 'digest.undo.arm').map((m) => m.key), ['d:3']);
    assert.equal(sent.filter((m) => m.type === 'digest.answer').length, 0, 'nothing is sent by Undo');
    await items(page, [decision(3, { state: 'armed' })], 2);
    assert.equal(await page.evaluate("document.querySelector('.dgs-sends-inline').textContent"), 'Send "undo #3"');
    assert.equal(await page.evaluate("document.activeElement.dataset.fid"), 'undo-send');
    await key(page, '.dgs-dialog [data-act=undo-send]', 'Escape');
    assert.deepEqual(sent.filter((m) => m.type === 'digest.undo.cancel').map((m) => m.key), ['d:3']);
    assert.equal(await page.evaluate("document.querySelector('.dgs-layer').hidden"), false, 'the dialog stays open');
    await items(page, [decision(3)], 3);
    assert.equal(await page.evaluate("document.activeElement.dataset.fid"), 'undo');
    await click(page, '.dgs-dialog [data-act=seen]');
    assert.deepEqual(sent.filter((m) => m.type === 'digest.seen').map((m) => m.key), ['d:3']);
    await clean(page);
  } finally {
    await done();
  }
});

test('unsafe and hostile text: a hidden character in a label is a chip and not a button; markup stays text; a 300 KB text does not widen the dialog (AC-10)', { skip }, async () => {
  const { page, sent, done } = await open(320, 700);
  try {
    const hostile = question('O-7', {
      text: '<img src=x onerror="window.__pwned=1"> ‮reversed ' + 'x'.repeat(300000),
      options: [{ label: 'ok', rec: false, safe: true }, { label: 'bad‮label', rec: false, safe: false }],
      sends: ['O-7: ok', ''],
    });
    await openDialog(page, [hostile]);
    const state = await page.evaluate(`(() => ({ pwned: window.__pwned === 1, imgs: document.querySelectorAll('.dgs-dialog img').length, buttons: document.querySelectorAll('[data-act=opt]').length, unsafe: document.querySelector('.dgs-unsafe').textContent, chips: [...document.querySelectorAll('.dgs-esc')].map((n) => n.textContent),
      scroll: document.documentElement.scrollWidth <= document.documentElement.clientWidth, dialog: (() => { const d = document.querySelector('.dgs-dialog'); return d.scrollWidth <= d.clientWidth; })(), clamp: document.querySelector('.dgs-text').classList.contains('dgs-clamp'), toggle: !!document.querySelector('.dgs-dialog [data-act=text-toggle]') }))()`);
    assert.equal(state.pwned, false);
    assert.equal(state.imgs, 0);
    assert.equal(state.buttons, 1, 'only the safe option is a button');
    assert.match(state.unsafe, /bad.*label/);
    assert.deepEqual(state.chips, ['U+202E', 'U+202E']);
    assert.equal(state.scroll, true);
    assert.equal(state.dialog, true);
    assert.equal(state.clamp, true, 'clamped past 6 lines');
    assert.equal(state.toggle, true);
    await click(page, '.dgs-dialog [data-act=text-toggle]');
    assert.equal(await page.evaluate("document.querySelector('.dgs-text').classList.contains('dgs-clamp')"), false);
    assert.equal(sent.filter((m) => m.type === 'digest.answer').length, 0);
    await shot(page, 'dialog-hostile-320');
    await clean(page);
  } finally {
    await done();
  }
});

test('320 px: no horizontal scroll, every target at least 24 px, long ids wrap (AC-14)', { skip }, async () => {
  const { page, done } = await open(320, 700);
  try {
    await openDialog(page, [question('O-4', { options: [{ label: 'a very long answer label that has to wrap inside the narrow dialog', rec: true, safe: true }, { label: 'no', rec: false, safe: true }], sends: ['x', 'y'] }), question('LONGID' + 'x'.repeat(80)), decision(3)]);
    const state = await page.evaluate(`(() => { const small = [...document.querySelectorAll('.dgs-dialog button')].filter((b) => !b.hidden && b.offsetParent).map((b) => { const r = b.getBoundingClientRect(); return { t: b.textContent.slice(0, 16), w: r.width, h: r.height }; }).filter((b) => b.w < 24 || b.h < 24);
      const d = document.querySelector('.dgs-dialog'); const r = d.getBoundingClientRect(); return { small, scroll: document.documentElement.scrollWidth <= document.documentElement.clientWidth, inner: d.scrollWidth <= d.clientWidth, width: r.width, fits: r.right <= document.documentElement.clientWidth }; })()`);
    assert.deepEqual(state.small, []);
    assert.equal(state.scroll, true);
    assert.equal(state.inner, true);
    assert.ok(state.width <= 288 + 0.5, `dialog ${state.width}`);
    await shot(page, 'dialog-320');
    await clean(page);
  } finally {
    await done();
  }
});

test('paging: 50 rows per section and a more control, nothing dropped; 12 options and a more control (spec 5.1, 5.3, R4)', { skip }, async () => {
  const { page, done } = await open();
  try {
    const rows = Array.from({ length: 130 }, (_, i) => question(`O-${i}`));
    rows[0] = question('O-0', { options: Array.from({ length: 30 }, (_, i) => ({ label: `opt${i}`, rec: false, safe: true })), sends: Array.from({ length: 30 }, (_, i) => `O-0: opt${i}`) });
    await openDialog(page, rows);
    assert.equal(await count(page, '.dgs-item'), 50);
    assert.equal(await count(page, '[data-key="q:O-0"] [data-act=opt]'), 12);
    assert.equal((await q(page, '.dgs-dialog [data-act=more-items]')).text, 'Show 50 more');
    await click(page, '.dgs-dialog [data-act=more-items]');
    await click(page, '.dgs-dialog [data-act=more-items]');
    assert.equal(await count(page, '.dgs-item'), 130);
    assert.equal((await q(page, '.dgs-block[data-section=waiting] [data-act=more-items]')).hidden, true);
    await click(page, '[data-key="q:O-0"] [data-act=more-options]');
    assert.equal(await count(page, '[data-key="q:O-0"] [data-act=opt]'), 24);
    assert.equal(await page.evaluate("document.querySelector('.dgs-dialog').querySelectorAll('.dgs-item').length <= 130"), true);
    await clean(page);
  } finally {
    await done();
  }
});

test('empty and failed: the empty text; a failed send reads Not sent with Retry and one assertive announcement (spec 7)', { skip }, async () => {
  const { page, sent, done } = await open();
  try {
    await openDialog(page, []);
    assert.equal((await q(page, '.dgs-empty')).hidden, false);
    assert.match((await q(page, '.dgs-empty')).text, /No decisions yet.*When the agent asks you something/);
    await items(page, [question('O-4', { state: 'failed' })], 2);
    await page.waitFor("document.querySelector('.dgs-item')", { what: 'a row' });
    await items(page, [question('O-4', { state: 'open' })], 3);
    await items(page, [question('O-4', { state: 'failed' })], 4);
    assert.equal(await page.evaluate("document.querySelector('.dgs-failed').textContent.trim()"), 'Not sent Retry');
    assert.equal(await page.evaluate("[...document.querySelectorAll('body > [aria-live=\"assertive\"]')].map((n) => n.textContent).join()"), 'Not sent');
    await click(page, '.dgs-dialog [data-act=retry]');
    assert.deepEqual(sent.filter((m) => m.type === 'digest.retry').map((m) => m.key), ['q:O-4']);
    await clean(page);
  } finally {
    await done();
  }
});

test('a newer revision freezes the shown row: no buttons act, the text stays, and the bar counts it (R-D5, AC-12)', { skip }, async () => {
  const { page, sent, done } = await open();
  try {
    await openDialog(page, [question('O-4')]);
    await items(page, [question('O-4', { rev: 'r2', text: 'A different question?' })], 2);
    assert.equal(await page.evaluate("document.querySelector('.dgs-summary-text').textContent"), 'Replaced by a newer version');
    assert.equal((await q(page, '.dgs-new')).text, '1 new. Show');
    assert.equal(await count(page, '[data-act=opt]'), 0);
    await click(page, '.dgs-new');
    assert.equal(await page.evaluate("document.querySelector('.dgs-text').textContent"), 'A different question?');
    assert.equal(sent.filter((m) => m.type === 'digest.answer').length, 0);
    await clean(page);
  } finally {
    await done();
  }
});

test('reduced motion: the dialog does not animate; at rest the page holds no digest DOM beyond the chip (AC-16)', { skip }, async () => {
  const { page, done } = await open();
  try {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await openDialog(page, [question('O-4')]);
    assert.equal(await page.evaluate("parseFloat(getComputedStyle(document.querySelector('.dgs-layer')).animationDuration)"), 0);
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await page.evaluate("document.querySelector('.dgs-layer').hidden = true, true");
    await page.evaluate("document.querySelector('.dgs-layer').hidden = false, true");
    assert.ok(await page.evaluate("parseFloat(getComputedStyle(document.querySelector('.dgs-layer')).animationDuration)") > 0, 'it fades in otherwise');
    await clean(page);
  } finally {
    await done();
  }
});
