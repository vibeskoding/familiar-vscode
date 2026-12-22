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
const protocol = require('../../src/core/panel-protocol');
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
  server = await browser.startServer({ composer: true, cards: true });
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
  undoable: false, section: 'waiting', state: 'open', at: Date.now() - AGO, rev: `a1.${id}`, msg: 'a1', sends: [`${id}: yes`, `${id}: no`], canSend: true, ...extra,
});
const decision = (n, extra = {}) => ({
  key: `d:${n}`, kind: 'decision', n, text: `Use Mermaid ${n}`, choice: 'Mermaid', evidence: 'CLAUDE.md:42', undoable: true, section: 'decided', state: 'open',
  at: Date.now() - 5 * AGO, rev: `a0.${n}`, msg: 'a0', canSend: true, ...extra,
});
// The host's messages are built with the real protocol, so a shape the page would never receive fails here.
const counts = (page, waiting, decided, scanning = false, enabled = true) => page.post(protocol.message('digest.counts', { waiting, decided, scanning, enabled }));
const items = (page, rows, scanning = false) => page.post(protocol.message('digest.items', { rows, scanning }));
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
  await click(page, '#decisions');
  await page.waitFor("document.querySelector('.dgs-pop') && !document.querySelector('.dgs-pop').hidden", { what: 'the dialog' });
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

test('the header button: hidden at 0 and 0 (no slot), a count badge and a name while questions wait, quiet for decided only; no popover DOM at rest; the footer chip is gone (AC-1, AC-15)', { skip }, async () => {
  const { page, done } = await open();
  try {
    assert.equal(await page.evaluate("document.getElementById('decisions').hidden"), true);
    assert.equal(await page.evaluate("getComputedStyle(document.getElementById('decisions')).display"), 'none', 'a hidden button takes no slot');
    assert.equal(await count(page, '.dgs-pop, .dgs-item'), 0, 'nothing built at rest');
    assert.equal(await count(page, '#cmp-digest'), 0, 'no footer chip');
    await counts(page, 2, 58);
    const waiting = await page.evaluate(`(() => { const b = document.getElementById('decisions'); const r = b.getBoundingClientRect(); const badge = b.querySelector('.dec-badge'); return { hidden: b.hidden, label: b.getAttribute('aria-label'), title: b.title, popup: b.getAttribute('aria-haspopup'), w: r.width, h: r.height, badge: badge.textContent, badgeHidden: badge.hidden, kind: b.dataset.state }; })()`);
    assert.deepEqual([waiting.hidden, waiting.label, waiting.title, waiting.popup, waiting.badge, waiting.badgeHidden, waiting.kind], [false, 'Decisions: 2 waiting · 58 decided', 'Decisions: 2 waiting · 58 decided', 'dialog', '2', false, 'waiting']);
    assert.ok(waiting.w >= 28 && waiting.h >= 28, `a 28 box: ${waiting.w} x ${waiting.h}`);
    await shot(page, 'header-button');
    await counts(page, 0, 3);
    const quiet = await page.evaluate("(() => { const b = document.getElementById('decisions'); return [b.hidden, b.querySelector('.dec-badge').hidden, b.getAttribute('aria-label'), b.dataset.state]; })()");
    assert.deepEqual(quiet, [false, true, 'Decisions: nothing waiting · 3 decided', 'decided']);
    await counts(page, 0, 0);
    assert.equal(await page.evaluate("document.getElementById('decisions').hidden"), true);
    await clean(page);
  } finally {
    await done();
  }
});

test('header order and the slot rule at 320, 400, 600 and 900: the button sits right of the approvals shield and left of the bookmark, on the 30 pitch, and a hidden approvals or decisions button leaves no gap', { skip }, async () => {
  for (const width of [320, 400, 600, 900]) {
    const { page, done } = await open(width, 700);
    try {
      await page.post({ type: 'card.approvals', state: 'watching', route: 'hook', keys: true });
      await counts(page, 2, 1);
      await page.frames();
      const geo = () => page.evaluate(`(() => { const r = (id) => { const e = document.getElementById(id); const b = e.getBoundingClientRect(); return { hidden: e.hidden || getComputedStyle(e).display === 'none', left: b.left, right: b.right, cx: (b.left + b.right) / 2 }; };
        return { appr: r('approvals'), dec: r('decisions'), bm: r('bookmark'), scroll: document.documentElement.scrollWidth <= document.documentElement.clientWidth }; })()`);
      let g = await geo();
      assert.equal(g.scroll, true, `${width}: no horizontal scroll`);
      if (!g.appr.hidden) {
        assert.ok(g.appr.right <= g.dec.left + 0.5 && g.dec.right <= g.bm.left + 0.5, `${width}: approvals, decisions, bookmark in that order`);
        assert.ok(Math.abs(g.dec.cx - g.appr.cx - 30) <= 0.6, `${width}: decisions is 30 right of approvals: ${g.dec.cx - g.appr.cx}`);
      }
      assert.ok(Math.abs(g.bm.cx - g.dec.cx - 30) <= 0.6, `${width}: bookmark is 30 right of decisions: ${g.bm.cx - g.dec.cx}`);
      await counts(page, 0, 0);
      g = await geo();
      assert.equal(g.dec.hidden, true);
      const pitchHidden = g.bm.cx - g.appr.cx;
      assert.ok(Math.abs(pitchHidden - 30) <= 0.6, `${width}: hidden decisions leaves no slot (approvals to bookmark ${pitchHidden})`);
      await clean(page);
    } finally {
      await done();
    }
    // Approvals not named by the host yet (its button takes no room): the decisions button still sits on the 30 pitch before the bookmark.
    const plain = await open(width, 700);
    try {
      await counts(plain.page, 1, 0);
      await plain.page.frames();
      const g = await plain.page.evaluate("(() => { const c = (id) => { const b = document.getElementById(id).getBoundingClientRect(); return (b.left + b.right) / 2; }; return { dec: c('decisions'), bm: c('bookmark'), appr: getComputedStyle(document.getElementById('approvals')).display }; })()");
      assert.equal(g.appr, 'none');
      assert.ok(Math.abs(g.bm - g.dec - 30) <= 0.6, `${width}: without approvals the button keeps its 30 pitch to the bookmark: ${g.bm - g.dec}`);
    } finally {
      await plain.done();
    }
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
    await click(page, '#decisions');
    await page.waitFor("document.querySelector('.dgs-pop') && !document.querySelector('.dgs-pop').hidden", { what: 'the dialog' });
    assert.deepEqual(sent.filter((m) => m.type === 'digest.open').map((m) => m.open), [true]);
    assert.equal((await q(page, '.dgs-loading')).hidden, false, 'loading until the first rows');
    const rows = [question('O-9', { at: Date.now() - 20 * 60 * 1000 }), question('O-4'), question('O-1', { at: Date.now() - 50 * 3600 * 1000 }), decision(12), decision(7, { undoable: false }), question('O-0', { state: 'answered', section: 'earlier', answer: 'O-0: yes' })];
    await items(page, rows);
    await page.waitFor("document.querySelector('.dgs-item')", { what: 'rows' });
    const dialog = await page.evaluate(`(() => { const d = document.querySelector('.dgs-pop'); return { role: d.getAttribute('role'), modal: d.getAttribute('aria-modal'), by: document.getElementById(d.getAttribute('aria-labelledby')).textContent, desc: document.getElementById(d.getAttribute('aria-describedby')).textContent,
      headings: [...d.querySelectorAll('h2.dgs-section')].filter((h) => !h.parentElement.hidden).map((h) => h.textContent), inert: [...document.getElementById('panel').children].filter((c) => !c.classList.contains('dgs-layer') && !c.classList.contains('agt-layer') && !c.inert).length,
      order: [...d.querySelectorAll('.dgs-item')].map((n) => n.dataset.key), ages: [...d.querySelectorAll('.dgs-age')].map((n) => n.textContent), tip: d.querySelector('.dgs-age').title, loading: d.querySelector('.dgs-loading').hidden, summary: d.querySelector('.dgs-summary-line').textContent }; })()`);
    assert.equal(dialog.role, 'dialog');
    assert.equal(dialog.modal, null, 'a popover under its button, not a modal');
    assert.equal(dialog.by, 'Decisions');
    assert.equal(dialog.desc, '3 decisions waiting · 2 decided');
    assert.deepEqual(dialog.headings, ['Waiting for you (3)', 'Decided for you (2)', 'Earlier (1)']);
    assert.deepEqual(dialog.order, ['q:O-9', 'q:O-4', 'q:O-1', 'd:12', 'd:7', 'q:O-0'], 'the host order is kept');
    assert.match(dialog.ages[0], /20 min\. ago|20 min ago/);
    assert.match(dialog.ages[2], /2 days? ago/);
    assert.match(dialog.tip, /GMT|UTC/, 'the tooltip has the absolute time with the offset');
    assert.equal(dialog.loading, true);
    assert.match(await active(page), /^dgs-item:/, 'focus on the first waiting row, not on a button: a held key cannot press the recommended answer');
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
    await click(page, '.dgs-pop [data-act=draft]');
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
    await items(page, [question('O-3'), ...rows]);
    await page.frames();
    assert.deepEqual(await tops(), before, 'no row moved');
    const bar = await q(page, '.dgs-new');
    assert.equal(bar.hidden, false);
    assert.equal(bar.text, '1 new. Show');
    assert.equal(await count(page, '.dgs-item'), 2);
    await items(page, [question('O-3'), question('O-2', { state: 'answered', section: 'earlier', answer: 'O-2: yes', canSend: false }), question('O-1')]);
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
    assert.match(await active(page), /^dgs-item:/);
    await act(page, "document.querySelector('[data-key=\"q:O-2\"] [data-act=opt]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))");
    await items(page, [question('O-2', { state: 'sending' }), question('O-1')]);
    await items(page, [question('O-2', { state: 'answered', section: 'earlier', answer: 'O-2: yes', canSend: false }), question('O-1')]);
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

test('Esc, the close cross and a press outside close the popover and, for Esc and the cross, the focus returns to the header button; it is not a modal: nothing is inert and Tab leaving it closes it', { skip }, async () => {
  const { page, sent, done } = await open();
  try {
    await counts(page, 1, 0);
    for (const how of ['escape', 'close', 'outside']) {
      await page.evaluate("document.getElementById('decisions').focus(), true");
      await openDialog(page, [question('O-4')]);
      assert.equal(await page.evaluate("[...document.getElementById('panel').querySelectorAll('[inert]')].length"), 0, 'nothing is inert');
      if (how === 'escape') await key(page, '.dgs-pop [data-act=opt]', 'Escape');
      else if (how === 'close') await click(page, '.dgs-pop .dgs-close');
      else await act(page, "document.getElementById('column').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))");
      assert.equal(await page.evaluate("document.querySelector('.dgs-pop').hidden"), true, how);
      assert.equal(await page.evaluate("document.getElementById('decisions').getAttribute('aria-expanded')"), 'false');
      if (how !== 'outside') assert.equal(await active(page), 'decisions', `${how}: focus returns to the button`);
    }
    assert.deepEqual(sent.filter((m) => m.type === 'digest.open').map((m) => m.open), [true, false, true, false, true, false]);
    await openDialog(page, [question('O-4')]);
    await realKey(page, 'Tab');
    await realKey(page, 'Tab');
    await realKey(page, 'Tab');
    await realKey(page, 'Tab');
    await realKey(page, 'Tab');
    assert.equal(await page.evaluate("document.querySelector('.dgs-pop').hidden"), true, 'Tab out of the popover closes it');
    await clean(page);
  } finally {
    await done();
  }
});

test('Undo puts the text in the composer in two steps: one digest.undo message, no send; the host\'s composer.insert closes the dialog and the box takes the focus; Seen posts its own (AC-4, Q-D2)', { skip }, async () => {
  const { page, sent, done } = await open();
  try {
    await openDialog(page, [decision(3, { undoText: 'undo #3' })]);
    assert.equal(await page.evaluate("document.querySelector('.dgs-pop [data-act=undo]').title"), 'Sends: undo #3');
    await click(page, '.dgs-pop [data-act=undo]');
    assert.deepEqual(sent.map((m) => [m.type, m.key]).filter(([type]) => type !== 'digest.open'), [['digest.undo', 'd:3']], 'Undo posts the key only');
    assert.equal(await page.evaluate("document.querySelector('.dgs-pop').hidden"), false, 'the dialog stays until the host has put the text in the box');
    await page.post({ type: 'composer.insert', text: 'undo #3', focus: true });
    await page.frames();
    assert.equal(await page.evaluate("document.querySelector('.dgs-pop').hidden"), true, 'the dialog closes so the box can take focus');
    assert.equal(await page.evaluate("document.getElementById('cmp-text').value"), 'undo #3');
    assert.equal(await page.evaluate("document.activeElement.id"), 'cmp-text');
    await openDialog(page, [decision(3)]);
    await click(page, '.dgs-pop [data-act=seen]');
    assert.deepEqual(sent.filter((m) => m.type === 'digest.seen').map((m) => m.key), ['d:3']);
    await clean(page);
  } finally {
    await done();
  }
});

test('Something else... posts the key, closes the dialog and focuses the composer (spec 5.4)', { skip }, async () => {
  const { page, sent, done } = await open();
  try {
    await openDialog(page, [question('O-4')]);
    await click(page, '.dgs-pop [data-act=other]');
    assert.deepEqual(sent.filter((m) => m.type === 'digest.other').map((m) => m.key), ['q:O-4']);
    assert.equal(await page.evaluate("document.querySelector('.dgs-pop').hidden"), true);
    assert.equal(await page.evaluate("document.activeElement.id"), 'cmp-text');
    await clean(page);
  } finally {
    await done();
  }
});

test('scanning: Reading the session in the summary while the first scan runs, rows fill in, the empty text only after the scan (spec 7)', { skip }, async () => {
  const { page, done } = await open();
  try {
    await click(page, '#decisions');
    await page.waitFor("document.querySelector('.dgs-pop') && !document.querySelector('.dgs-pop').hidden", { what: 'the dialog' });
    await items(page, [], true);
    assert.equal((await q(page, '.dgs-loading')).hidden, false);
    assert.equal((await q(page, '.dgs-empty')).hidden, true, 'not empty while scanning');
    assert.equal((await q(page, '.dgs-summary-line')).text, 'Reading the session');
    await items(page, [question('O-4')]);
    await items(page, [question('O-4')], true);
    assert.equal((await q(page, '.dgs-loading')).hidden, true, 'the rows are there');
    await items(page, [question('O-4')], false);
    assert.equal((await q(page, '.dgs-summary-line')).text, '1 decision waiting · 0 decided');
    await clean(page);
  } finally {
    await done();
  }
});

test('window.familiarDigest.open() opens the dialog for the inline card\'s Open all', { skip }, async () => {
  const { page, sent, done } = await open();
  try {
    await act(page, 'window.familiarDigest.open()');
    assert.equal(await page.evaluate("document.querySelector('.dgs-pop').hidden"), false);
    assert.deepEqual(sent.map((m) => m.type), ['digest.open']);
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
    await page.waitFor("document.querySelector('.dgs-pop [data-act=text-toggle]')", { what: 'the cut text' });
    const state = await page.evaluate(`(() => ({ pwned: window.__pwned === 1, imgs: document.querySelectorAll('.dgs-pop img').length, buttons: document.querySelectorAll('[data-act=opt]').length, unsafe: document.querySelector('.dgs-unsafe').textContent, chips: [...document.querySelectorAll('.dgs-esc')].map((n) => n.textContent),
      scroll: document.documentElement.scrollWidth <= document.documentElement.clientWidth, dialog: (() => { const d = document.querySelector('.dgs-pop'); return d.scrollWidth <= d.clientWidth; })(), clamp: document.querySelector('.dgs-text').classList.contains('dgs-clamp'), toggle: !!document.querySelector('.dgs-pop [data-act=text-toggle]') }))()`);
    assert.equal(state.pwned, false);
    assert.equal(state.imgs, 0);
    assert.equal(state.buttons, 1, 'only the safe option is a button');
    assert.match(state.unsafe, /bad.*label/);
    assert.deepEqual(state.chips, ['U+202E'], 'the label shows a chip');
    assert.match(await page.evaluate("document.querySelector('.dgs-text').textContent"), /⟨U\+202E⟩/, 'a hidden character in the text is spelled out');
    assert.equal(state.scroll, true);
    assert.equal(state.dialog, true);
    assert.equal(state.clamp, false, 'cut by measure, not by CSS');
    assert.ok(await page.evaluate("document.querySelector('.dgs-text').textContent.length < 1000"), 'the 300 KB text is cut to 3 lines');
    assert.equal(state.toggle, true);
    await click(page, '.dgs-pop [data-act=text-toggle]');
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
    const state = await page.evaluate(`(() => { const small = [...document.querySelectorAll('.dgs-pop button')].filter((b) => !b.hidden && b.offsetParent).map((b) => { const r = b.getBoundingClientRect(); return { t: b.textContent.slice(0, 16), w: r.width, h: r.height }; }).filter((b) => b.w < 24 || b.h < 24);
      const d = document.querySelector('.dgs-pop'); const r = d.getBoundingClientRect(); return { small, scroll: document.documentElement.scrollWidth <= document.documentElement.clientWidth, inner: d.scrollWidth <= d.clientWidth, width: r.width, fits: r.right <= document.documentElement.clientWidth }; })()`);
    assert.deepEqual(state.small, []);
    assert.equal(state.scroll, true);
    assert.equal(state.inner, true);
    // The Agents shell's narrow rule (LC-333): the panel minus 16 below 568 px of panel, so 304 at 320.
    assert.ok(state.width <= 304 + 0.5 && state.fits, `dialog ${state.width}`);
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
    assert.equal((await q(page, '.dgs-pop [data-act=more-items]')).text, 'Show 50 more');
    await click(page, '.dgs-pop [data-act=more-items]');
    await click(page, '.dgs-pop [data-act=more-items]');
    assert.equal(await count(page, '.dgs-item'), 130);
    assert.equal((await q(page, '.dgs-block[data-section=waiting] [data-act=more-items]')).hidden, true);
    await click(page, '[data-key="q:O-0"] [data-act=more-options]');
    assert.equal(await count(page, '[data-key="q:O-0"] [data-act=opt]'), 24);
    assert.equal(await page.evaluate("document.querySelector('.dgs-pop').querySelectorAll('.dgs-item').length <= 130"), true);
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
    await items(page, [question('O-4', { state: 'failed' })]);
    await page.waitFor("document.querySelector('.dgs-item')", { what: 'a row' });
    await items(page, [question('O-4', { state: 'open' })]);
    await items(page, [question('O-4', { state: 'failed' })]);
    assert.equal(await page.evaluate("document.querySelector('.dgs-failed').textContent.trim()"), 'Not sent Retry');
    assert.equal(await page.evaluate("[...document.querySelectorAll('body > [aria-live=\"assertive\"]')].map((n) => n.textContent).join()"), 'Not sent');
    await click(page, '.dgs-pop [data-act=retry]');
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
    await items(page, [question('O-4', { rev: 'a2.O-4', msg: 'a2', text: 'A different question?' })]);
    assert.equal(await page.evaluate("document.querySelector('.dgs-summary-text').textContent"), 'Replaced by a newer version');
    assert.equal((await q(page, '.dgs-new')).text, '1 new. Show');
    assert.equal(await count(page, '[data-act=opt]'), 0);
    await click(page, '.dgs-new');
    assert.equal(await page.evaluate("document.querySelector('.dgs-text').textContent.trim()"), 'A different question?');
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
    assert.equal(await page.evaluate("parseFloat(getComputedStyle(document.querySelector('.dgs-pop')).animationDuration)"), 0);
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await page.evaluate("document.querySelector('.dgs-pop').hidden = true, true");
    await page.evaluate("document.querySelector('.dgs-pop').hidden = false, true");
    assert.ok(await page.evaluate("parseFloat(getComputedStyle(document.querySelector('.dgs-pop')).animationDuration)") > 0, 'it fades in otherwise');
    await clean(page);
  } finally {
    await done();
  }
});

const INTERACTIVE = new Set(['button', 'link', 'textbox', 'combobox', 'checkbox', 'radio', 'option', 'switch', 'menuitem', 'tab', 'searchbox', 'slider']);
const axNodes = async (page) => (await page.send('Accessibility.getFullAXTree')).nodes.filter((n) => !n.ignored).map((n) => ({ role: n.role && n.role.value, name: (n.name && n.name.value) || '', desc: (n.description && n.description.value) || '', props: Object.fromEntries((n.properties || []).map((p) => [p.name, p.value.value])) }));

async function realKey(page, name, modifiers = 0) {
  const codes = { Tab: 9, Enter: 13, Escape: 27, ArrowRight: 39, ArrowLeft: 37, ArrowDown: 40, Home: 36, End: 35 };
  const base = { key: name, code: name, windowsVirtualKeyCode: codes[name], modifiers };
  await page.send('Input.dispatchKeyEvent', name === 'Enter' ? { type: 'keyDown', text: '\r', ...base } : { type: 'rawKeyDown', ...base });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await page.frames();
}

test('accessibility tree: dialog, sections, option sets and every control have roles and names; no dangling or duplicate ids (AC-15, section 8.3)', { skip }, async () => {
  const { page, done } = await open();
  try {
    await counts(page, 2, 1);
    const chip = (await axNodes(page)).find((n) => n.role === 'button' && /^Decisions: 2 waiting/.test(n.name));
    assert.ok(chip, 'the chip is a named button');
    await openDialog(page, [question('O-4'), question('O-5', { canSend: false, why: 'waiting' }), decision(3), question('O-0', { state: 'answered', section: 'earlier', answer: 'O-0: yes' })]);
    const nodes = await axNodes(page);
    const dialog = nodes.find((n) => n.role === 'dialog');
    assert.equal(dialog.name, 'Decisions');
    assert.match(dialog.desc, /2 decisions waiting|1 decision waiting/);
    assert.deepEqual(nodes.filter((n) => n.role === 'heading' && /\(\d+\)$/.test(n.name)).map((n) => [n.name, n.props.level]), [['Waiting for you (2)', 2], ['Decided for you (1)', 2], ['Earlier (1)', 2]]);
    assert.deepEqual(nodes.filter((n) => INTERACTIVE.has(n.role) && !n.name.trim()), [], 'every control is named');
    const names = nodes.filter((n) => n.role === 'button').map((n) => n.name);
    assert.ok(names.includes('yes, recommended'), `an option names its label and that it is recommended: ${names.join(' | ')}`);
    assert.ok(names.includes('no'));
    assert.ok(names.includes('Something else…'));
    assert.ok(['Undo #3', 'Explain #3', 'Mark as seen #3', 'Explain O-4'].every((n) => names.includes(n)), names.join(' | '));
    assert.ok(nodes.some((n) => n.role === 'group' && n.name === 'Options for O-4'), 'the option set is a named group');
    assert.ok(nodes.some((n) => n.role === 'group' && /^O-4, Allow O-4\?/.test(n.name)), 'the item is a group labelled by its id and text');
    const disabled = nodes.find((n) => n.role === 'button' && n.name === 'yes, recommended' && n.props.disabled === true);
    assert.ok(disabled, 'a disabled option is exposed as disabled (and stays focusable)');
    assert.match(disabled.desc, /The session is waiting|Sends:/);
    const dangling = await page.evaluate(`(() => { const out = []; for (const e of document.querySelectorAll('[aria-controls], [aria-labelledby], [aria-describedby]')) for (const a of ['aria-controls', 'aria-labelledby', 'aria-describedby']) for (const id of (e.getAttribute(a) || '').split(/\\s+/).filter(Boolean)) if (!document.getElementById(id)) out.push(a + ' ' + id); const seen = new Set(); const dup = []; for (const e of document.querySelectorAll('[id]')) { if (seen.has(e.id)) dup.push(e.id); seen.add(e.id); } return { out, dup }; })()`);
    assert.deepEqual(dangling, { out: [], dup: [] });
    await clean(page);
  } finally {
    await done();
  }
});

test('real keys: Tab order, arrows move within the option set, Enter sends, Shift+Enter drafts, Esc closes and the focus returns (section 8.2)', { skip }, async () => {
  const { page, sent, done } = await open();
  try {
    await counts(page, 2, 0);
    await page.evaluate("document.getElementById('decisions').focus(), true");
    await realKey(page, 'Enter');
    await page.waitFor("document.querySelector('.dgs-pop') && !document.querySelector('.dgs-pop').hidden", { what: 'the dialog' });
    await items(page, [question('O-2'), question('O-1')]);
    await page.waitFor("document.querySelector('.dgs-item')", { what: 'rows' });
    assert.equal(await page.evaluate("document.activeElement.classList.contains('dgs-item')"), true, 'the dialog opens on the row, not on a button');
    await realKey(page, 'Tab');
    assert.equal(await page.evaluate("document.activeElement.dataset.fid"), 'explain', 'the meta line comes first');
    await realKey(page, 'Tab');
    assert.equal(await page.evaluate("document.activeElement.dataset.fid"), 'opt0');
    await realKey(page, 'ArrowRight');
    assert.equal(await page.evaluate("document.activeElement.dataset.fid"), 'opt1');
    assert.equal(await page.evaluate("document.querySelector('.dgs-sends').textContent"), 'Sends: O-2: no', 'the Sends line follows the focus');
    await realKey(page, 'End');
    assert.equal(await page.evaluate("document.activeElement.dataset.fid"), 'other');
    await realKey(page, 'Home');
    await realKey(page, 'Tab');
    assert.equal(await page.evaluate("document.activeElement.closest('.dgs-item').dataset.key"), 'q:O-1', 'one Tab stop per option set: the next Tab is the next row');
    await realKey(page, 'Tab');
    await realKey(page, 'Enter');
    assert.deepEqual(sent.filter((m) => m.type === 'digest.answer').map((m) => [m.key, m.option, m.mode]), [['q:O-1', 0, undefined]]);
    await realKey(page, 'ArrowRight');
    await new Promise((r) => setTimeout(r, 450));
    await realKey(page, 'Enter', 8);
    assert.deepEqual(sent.filter((m) => m.type === 'digest.answer').pop().mode, 'draft', 'Shift+Enter puts the text in the composer');
    await realKey(page, 'Escape');
    assert.equal(await page.evaluate("document.querySelector('.dgs-pop').hidden"), true);
    assert.equal(await page.evaluate("document.activeElement.id"), 'decisions');
    await clean(page);
  } finally {
    await done();
  }
});

const LIGHT = {
  '--vscode-foreground': '#3B3B3B', '--vscode-descriptionForeground': '#3B3B3B', '--vscode-editor-background': '#FFFFFF', '--vscode-quickInput-background': '#F8F8F8', '--vscode-editorWidget-background': '#F8F8F8',
  '--vscode-button-background': '#005FB8', '--vscode-button-foreground': '#FFFFFF', '--vscode-button-secondaryBackground': '#E5E5E5', '--vscode-button-secondaryForeground': '#3B3B3B',
  '--vscode-badge-background': '#CCCCCC', '--vscode-badge-foreground': '#3B3B3B', '--vscode-button-border': '#0000001a', '--vscode-focusBorder': '#005FB8', '--vscode-widget-border': '#E5E5E5',
  '--vscode-editorWidget-border': '#C8C8C8', '--vscode-panel-border': '#E5E5E5', '--vscode-textLink-foreground': '#005FB8',
};
const CONTRAST = `(() => {
  const parse = (c) => { if (c.startsWith('color(')) { const q = c.slice(c.indexOf('srgb') + 4, c.lastIndexOf(')')).split(/[ \\/]+/).filter(Boolean).map(Number); return [q[0] * 255, q[1] * 255, q[2] * 255, q.length > 3 ? q[3] : 1]; } const m = c.match(/rgba?\\(([^)]+)\\)/); const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
  const over = (f, b) => [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3])).concat(1);
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const surface = (el) => { let bg = [255, 255, 255, 1]; const chain = []; for (let e = el; e; e = e.parentElement) chain.push(e); for (const e of chain.reverse()) { const c = parse(getComputedStyle(e).backgroundColor); if (c[3] > 0) bg = over(c, bg); } return bg; };
  const out = {};
  const check = (name, sel) => { const el = document.querySelector(sel); if (!el) return; const bg = surface(el); const fg = over(parse(getComputedStyle(el).color), bg); const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x); out[name] = Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100; };
  check('recommended button', '.dgs-rec'); check('secondary button', '.dgs-btn:not(.dgs-rec):not(.dgs-outline)'); check('outlined button', '.dgs-outline'); check('item text', '.dgs-text'); check('muted age', '.dgs-age');
  check('muted id', '.dgs-id'); check('summary line', '.dgs-summary-line'); check('link', '.dgs-link'); check('Sends line', '.dgs-sends'); check('answered row', '.dgs-summary'); check('hidden char chip', '.dgs-esc'); check('new bar', '.dgs-new'); check('tag line', '.dgs-tagline .dgs-tag');
  return out;
})()`;

for (const [kind, theme, body] of [['dark', THEME, 'vscode-dark'], ['light', LIGHT, 'vscode-light']]) {
  test(`${kind} theme: every text of the dialog reaches 4.5:1 with the Visual Studio Code ${kind === 'dark' ? 'Dark' : 'Light'} Modern colours (1.4.3)`, { skip }, async () => {
    const { page, done } = await open();
    try {
      await page.evaluate(`document.body.className = ${JSON.stringify(body)}; Object.entries(${JSON.stringify(theme)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
      const rows = [question('O-4'), question('O-5', { options: [{ label: 'x', rec: false, safe: true }], sends: ['O-5: x'] }), decision(3, { tag: 'text' }), question('O-0', { state: 'answered', section: 'earlier', answer: 'O-0: yes' }), question('O-6', { text: 'hidden \u202E char' })];
      await openDialog(page, rows);
      await page.evaluate("document.querySelector('[data-key=\"q:O-4\"] [data-act=opt]').focus(), true");
      await items(page, [question('O-3'), ...rows]);
      const ratios = await page.evaluate(CONTRAST);
      assert.ok(Object.keys(ratios).length >= 10, JSON.stringify(ratios));
      for (const [name, ratio] of Object.entries(ratios)) assert.ok(ratio >= 4.5, `${kind}: ${name} ${ratio}:1`);
      await shot(page, `dialog-${kind}`);
      await clean(page);
    } finally {
      await done();
    }
  });
}

test('high contrast: the recommended button keeps an outline and the tag names it; forced colours keep the focus outline (spec 8.4)', { skip }, async () => {
  const { page, done } = await open();
  try {
    await page.evaluate("document.body.className = 'vscode-dark vscode-high-contrast'; document.documentElement.style.setProperty('--vscode-contrastActiveBorder', '#f38518'), true");
    await openDialog(page, [question('O-4')]);
    const state = await page.evaluate(`(() => { const r = document.querySelector('.dgs-rec'); const s = getComputedStyle(r); return { border: s.borderTopColor, width: s.borderTopWidth, tag: r.querySelector('.dgs-tag').textContent }; })()`);
    assert.equal(state.border, 'rgb(243, 133, 24)');
    assert.equal(state.width, '1px');
    assert.equal(state.tag, 'Recommended', 'not colour alone');
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
    await page.evaluate("document.querySelector('.dgs-rec').focus(), true");
    const outline = await page.evaluate("getComputedStyle(document.activeElement).outlineStyle + ' ' + getComputedStyle(document.activeElement).outlineWidth");
    assert.equal(outline, 'solid 1px');
    await shot(page, 'dialog-high-contrast');
    await clean(page);
  } finally {
    await done();
  }
});

test('the settled states read as one muted line each, and expand to the full question: answered, answered in the session, undo requested, Seen, replaced (spec 7)', { skip }, async () => {
  const { page, sent, done } = await open();
  try {
    const rows = [
      question('A', { state: 'answered', section: 'earlier', answer: 'A: yes', canSend: false }),
      question('B', { state: 'elsewhere', section: 'earlier', answer: 'custom words', canSend: false }),
      decision(3, { state: 'undone', section: 'earlier', answer: 'undo #3' }),
      decision(4, { state: 'seen', section: 'earlier' }),
      question('C', { state: 'superseded', section: 'earlier', canSend: false }),
    ];
    await openDialog(page, rows);
    const lines = await page.evaluate("[...document.querySelectorAll('.dgs-summary-text')].map((n) => n.textContent)");
    assert.deepEqual(lines, ['Answered: A: yes', 'Answered in the session: custom words', 'Undo requested', 'Replaced by a newer version']);
    assert.equal(await count(page, '.dgs-item:has(.dgs-summary) [data-act=opt], .dgs-item:has(.dgs-summary) [data-act=undo], .dgs-item:has(.dgs-summary) [data-act=seen]'), 0, 'a settled row offers no action');
    await click(page, '[data-key="q:B"] .dgs-summary');
    assert.equal(await page.evaluate("document.querySelector('[data-key=\"q:B\"] .dgs-expanded .dgs-text').textContent.trim()"), 'Allow B?');
    assert.equal(await count(page, '[data-key="q:B"] [data-act=opt]'), 0, 'expanded, still no buttons');
    await click(page, '[data-key="q:B"] .dgs-summary');
    assert.equal(await count(page, '[data-key="q:B"] .dgs-expanded'), 0);
    assert.equal(sent.filter((m) => m.type !== 'digest.open').length, 0);
    await shot(page, 'dialog-settled');
    await clean(page);
  } finally {
    await done();
  }
});

test('a queued row says so and offers nothing; a decision whose undo is on its way reads Sending (spec 7)', { skip }, async () => {
  const { page, done } = await open();
  try {
    await openDialog(page, [question('A', { state: 'queued', canSend: false }), question('B', { state: 'sending', canSend: false }), decision(3, { state: 'sending' })]);
    assert.equal(await page.evaluate("document.querySelector('[data-key=\"q:A\"] .dgs-state').textContent"), 'Queued until the agent is free');
    assert.equal(await count(page, '[data-key="q:A"] [data-act=opt]'), 0);
    assert.equal(await page.evaluate("document.querySelector('[data-key=\"d:3\"] .dgs-state').textContent"), 'Sending…');
    await click(page, '[data-key="q:A"]  .dgs-state');
    await clean(page);
  } finally {
    await done();
  }
});

test('a click carries the revision of the row as drawn: answer, Seen and Other post its rev; a replaced row offers no button to click (R-D13)', { skip }, async () => {
  const { page, sent, done } = await open();
  try {
    await openDialog(page, [question('O-4'), decision(3)]);
    await click(page, '[data-key="q:O-4"] [data-act=opt][data-i="1"]');
    await click(page, '.dgs-pop [data-act=seen]');
    await click(page, '[data-key="q:O-4"] [data-act=other]');
    assert.deepEqual(sent.filter((m) => m.type !== 'digest.open').map((m) => [m.type, m.key, m.rev, m.option]), [
      ['digest.answer', 'q:O-4', 'a1.O-4', 1], ['digest.seen', 'd:3', 'a0.3', undefined], ['digest.other', 'q:O-4', 'a1.O-4', undefined],
    ]);
    await openDialog(page, [question('O-5')]);
    const old = await page.evaluate("(() => { window.__old = document.querySelector('[data-key=\"q:O-5\"] [data-act=opt]'); return true; })()");
    assert.equal(old, true);
    await items(page, [question('O-5', { rev: 'a2.O-5', msg: 'a2', text: 'Changed?' })]);
    assert.equal(await count(page, '[data-key="q:O-5"] [data-act=opt]'), 0, 'the old buttons are gone');
    const before = sent.length;
    await act(page, "window.__old.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))");
    assert.equal(sent.length, before, 'a click on a node of the replaced row posts nothing');
    await click(page, '.dgs-new');
    await click(page, '[data-key="q:O-5"] [data-act=opt]');
    assert.deepEqual(sent.filter((m) => m.type === 'digest.answer').pop().rev, 'a2.O-5', 'after "N new" the new revision is clickable and carries its own rev');
    await clean(page);
  } finally {
    await done();
  }
});

test('with the digest off the chip is hidden and an open dialog closes; the count is not announced (counts.enabled)', { skip }, async () => {
  const { page, done } = await open();
  try {
    await counts(page, 2, 1);
    await openDialog(page, [question('O-4')]);
    await counts(page, 0, 0, false, false);
    assert.equal(await page.evaluate("document.querySelector('.dgs-pop').hidden"), true);
    assert.equal(await page.evaluate("document.getElementById('decisions').hidden"), true);
    await clean(page);
  } finally {
    await done();
  }
});

test('a stale row says "This changed. Review it again." under its options and stays clickable (host flag stale)', { skip }, async () => {
  const { page, sent, done } = await open();
  try {
    await openDialog(page, [question('O-4', { stale: true })]);
    assert.equal(await page.evaluate("document.querySelector('.dgs-stale').textContent"), 'This changed. Review it again.');
    await click(page, '[data-act=opt][data-i="0"]');
    assert.equal(sent.filter((m) => m.type === 'digest.answer').length, 1);
    await clean(page);
  } finally {
    await done();
  }
});

test('no limit on length: a 5,000-character key and id, a very long label and a very long answer are clamped with Show more, never cut (R4)', { skip }, async () => {
  const { page, sent, done } = await open(320, 700);
  try {
    const id = `ID${'x'.repeat(5000)}`;
    const label = 'L'.repeat(4000);
    const long = question(id, { options: [{ label, rec: false, safe: true }, { label: 'no', rec: false, safe: true }], sends: [`${id}: ${label}`, `${id}: no`] });
    const answer = 'A'.repeat(20000);
    const done1 = question('O-9', { state: 'answered', section: 'earlier', answer, canSend: false });
    await openDialog(page, [long, done1]);
    const state = await page.evaluate(`(() => { const item = document.querySelector('.dgs-item'); return { key: item.dataset.key.length, clampLabel: !!item.querySelector('.dgs-label.dgs-clamp'), toggle: !!item.querySelector('[data-act=labels-toggle]'), scroll: document.documentElement.scrollWidth <= document.documentElement.clientWidth, id: item.querySelector('.dgs-id').textContent.length }; })()`);
    assert.deepEqual([state.key > 5000, state.clampLabel, state.toggle, state.scroll, state.id > 5000], [true, true, true, true, true]);
    await click(page, '[data-act=labels-toggle]');
    assert.equal(await page.evaluate("document.querySelector('.dgs-label').textContent.length"), 4000, 'the whole label is there');
    assert.equal(await page.evaluate("!!document.querySelector('.dgs-label.dgs-clamp')"), false);
    await click(page, '[data-key="q:O-9"] .dgs-summary');
    assert.equal(await page.evaluate("document.querySelector('.dgs-answer').textContent.length < 2000"), true, 'cut to 3 lines');
    await click(page, '[data-act=answer-toggle]');
    assert.equal(await page.evaluate("document.querySelector('.dgs-answer').textContent.replace(/ Show less$/, '').length"), 20000, 'the whole answer');
    await click(page, '[data-act=opt][data-i="0"]');
    assert.equal(sent.filter((m) => m.type === 'digest.answer').pop().key.length > 5000, true);
    await clean(page);
  } finally {
    await done();
  }
});

test('a held Enter or Space (repeat) never activates a button; a first press still does', { skip }, async () => {
  const { page, sent, done } = await open();
  try {
    await openDialog(page, [question('O-4')]);
    await page.evaluate("document.querySelector('[data-act=opt][data-i=\"0\"]').focus(), true");
    const press = (name, repeat) => act(page, `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(name)}, repeat: ${repeat}, bubbles: true, cancelable: true }))`);
    await press('Enter', true);
    await press(' ', true);
    assert.equal(await page.evaluate("document.querySelector('[data-act=opt][data-i=\"0\"]') !== null && document.activeElement.dataset.fid"), 'opt0');
    assert.equal(sent.filter((m) => m.type === 'digest.answer').length, 0, 'repeats send nothing');
    assert.equal(await page.evaluate("(() => { const e = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true }); document.activeElement.dispatchEvent(e); return e.defaultPrevented; })()"), true, 'the repeat is prevented');
    await clean(page);
  } finally {
    await done();
  }
});

test('equal rows have equal heights whether or not one holds the focus or shows its Sends line; no focus ring is drawn on open, only after the keyboard is used (N-70)', { skip }, async () => {
  const { page, done } = await open();
  try {
    await openDialog(page, [question('O-1'), question('O-2'), question('O-3')]);
    const heights = () => page.evaluate("[...document.querySelectorAll('.dgs-item')].map((n) => n.getBoundingClientRect().height)");
    const rest = await heights();
    assert.equal(new Set(rest).size, 1, `rows equal at open: ${rest}`);
    const ring = () => page.evaluate("(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle + ' ' + s.outlineWidth; })()");
    assert.equal(await page.evaluate("document.activeElement.classList.contains('dgs-item')"), true);
    assert.match(await ring(), /^none/, 'no ring on open');
    await page.evaluate("document.querySelector('[data-act=opt][data-i=\"0\"]').focus(), true");
    assert.equal(new Set(await heights()).size, 1, 'a row showing its Sends line is as high as the others');
    await realKey(page, 'Tab');
    await realKey(page, 'Tab');
    assert.match(await ring(), /solid/, 'a ring after the keyboard is used');
    await clean(page);
  } finally {
    await done();
  }
});

test('the popover is anchored under the header button like the task list: right edge on the button when it fits, clamped inside the panel with its margin, at most 70 % of the panel high with an inner scroll (520 wide, narrower than the panel minus 16 at 320)', { skip }, async () => {
  for (const [width, height] of [[320, 600], [400, 700], [600, 700], [900, 800]]) {
    const { page, done } = await open(width, height);
    try {
      await counts(page, 2, 58);
      const rows = Array.from({ length: 40 }, (_, i) => decision(100 + i, { text: `Decision number ${i} with some words` }));
      await openDialog(page, [question('O-1'), ...rows]);
      const g = await page.evaluate(`(() => { const p = document.querySelector('.dgs-pop').getBoundingClientRect(); const b = document.getElementById('decisions').getBoundingClientRect(); const box = document.getElementById('panel').getBoundingClientRect(); const s = document.querySelector('.dgs-scroll');
        return { left: p.left, right: p.right, top: p.top, bottom: p.bottom, width: p.width, height: p.height, btnRight: b.right, btnBottom: b.bottom, boxLeft: box.left, boxRight: box.right, boxHeight: box.height, scrolls: s.scrollHeight > s.clientHeight, overflowY: getComputedStyle(s).overflowY }; })()`);
      assert.ok(g.top >= g.btnBottom, `${width}: under the button (${g.top} against ${g.btnBottom})`);
      assert.ok(g.left >= g.boxLeft + 8 - 0.5 && g.right <= g.boxRight - 8 + 0.5, `${width}: clamped inside the panel with its margin`);
      assert.ok(g.width <= 520 + 0.5 && g.width <= g.boxRight - g.boxLeft - 16 + 0.5, `${width}: width ${g.width}`);
      assert.ok(g.height <= 0.7 * g.boxHeight + 1, `${width}: at most 70 % high: ${g.height} of ${g.boxHeight}`);
      assert.equal(g.scrolls, true, `${width}: the list scrolls inside`);
      assert.equal(g.overflowY, 'auto');
      if (g.btnRight >= g.boxLeft + 8 + g.width) assert.ok(Math.abs(g.right - g.btnRight) <= 0.5, `${width}: right edges aligned on the button: ${g.right} against ${g.btnRight}`);
      else assert.ok(Math.abs(g.left - (g.boxLeft + 8)) <= 0.5, `${width}: clamped to the panel's left margin: ${g.left}`);
      await shot(page, `popover-${width}`);
      await clean(page);
    } finally {
      await done();
    }
  }
});

test('the item text is inline Markdown through the panel renderer: bold, code chips and links are drawn, a link posts transcript.link, and hostile markup stays text (no img, no script, no inline handler)', { skip }, async () => {
  const { page, sent, done } = await open();
  try {
    const raw = [];
    page.onMessage = ((previous) => (m) => { raw.push(m); previous(m); })(page.onMessage);
    await openDialog(page, [decision(92, { text: '**Footer menu hides the version.** The `globalStorage/cli` folder, see [the docs](https://example.com/a). <img src=x onerror="window.__pwned=1"> <script>window.__pwned=2</script>', choice: 'A **bold** choice' })]);
    const state = await page.evaluate(`(() => { const t = document.querySelector('.dgs-pop .dgs-text'); const a = t.querySelector('a[data-url]'); return {
      strong: t.querySelector('strong') && t.querySelector('strong').textContent, code: t.querySelector('code.inline') && t.querySelector('code.inline').textContent, link: a && [a.textContent, a.dataset.url, a.getAttribute('href')],
      imgs: document.querySelectorAll('.dgs-pop img').length, scripts: document.querySelectorAll('.dgs-pop script').length, handlers: document.querySelectorAll('.dgs-pop [onerror], .dgs-pop [onclick]').length, pwned: window.__pwned,
      literal: t.textContent.includes('<img src=x') && t.textContent.includes('<script>'), choice: document.querySelector('.dgs-pop .dgs-line strong') && document.querySelector('.dgs-pop .dgs-line strong').textContent,
      tags: [...document.querySelectorAll('.dgs-pop .dgs-md *')].map((e) => e.tagName.toLowerCase()).filter((v, i, all) => all.indexOf(v) === i).sort() }; })()`);
    assert.equal(state.strong, 'Footer menu hides the version.');
    assert.equal(state.code, 'globalStorage/cli');
    assert.deepEqual(state.link, ['the docs', 'https://example.com/a', '#']);
    assert.deepEqual([state.imgs, state.scripts, state.handlers, state.pwned], [0, 0, 0, undefined]);
    assert.equal(state.literal, true, 'raw HTML is shown as literal text');
    assert.equal(state.choice, 'bold');
    assert.ok(state.tags.every((tag) => ['p', 'strong', 'em', 'code', 'a', 'span', 'ul', 'ol', 'li'].includes(tag)), `only inline tags: ${state.tags}`);
    await click(page, '.dgs-pop .dgs-text a[data-url]');
    assert.deepEqual(raw.filter((m) => m.type === 'transcript.link').map((m) => m.url), ['https://example.com/a']);
    await clean(page);
  } finally {
    await done();
  }
});

test('compact rows: one meta line (id, age, muted tag) with small icon buttons at its right, the text cut to 3 lines with Show more after the ellipsis, a tight pitch, dividers, no boxed buttons and no pill (owner, 2026-12-22)', { skip }, async () => {
  const { page, sent, done } = await open(900, 800);
  try {
    const long = 'Footer menu shows only the version, right aligned like the reference. The Familiar version moved to the tooltip. The reason is the 1:1 rule by default. To undo it, ask for the Familiar version to show again in the footer. '.repeat(2);
    const plain = { choice: undefined, evidence: undefined };
    const rows = [decision(92, { tag: 'text', text: long, ...plain }), decision(91, { tag: 'text', text: 'One short line.', ...plain }), decision(90, { text: 'Second short line.', ...plain })];
    await openDialog(page, rows);
    await page.waitFor("document.querySelector('.dgs-pop [data-act=text-toggle]')", { what: 'the cut text' });
    const g = await page.evaluate(`(() => { const items = [...document.querySelectorAll('.dgs-pop .dgs-item')]; const box = (e) => e.getBoundingClientRect();
      const first = items[0]; const meta = first.querySelector('.dgs-meta'); const acts = [...first.querySelectorAll('.dgs-act')]; const text = first.querySelector('.dgs-text'); const more = first.querySelector('[data-act=text-toggle]'); const tag = first.querySelector('.dgs-tagtext');
      const lh = parseFloat(getComputedStyle(text).lineHeight) || 20;
      return { heights: items.map((i) => box(i).height), metaTop: box(meta).top, actsTop: acts.map((a) => box(a).top), actsH: acts.map((a) => box(a).height), actBorder: acts.map((a) => getComputedStyle(a).borderTopWidth + ' ' + getComputedStyle(a).backgroundColor), textLines: Math.round(box(text).height / lh),
        textClamped: getComputedStyle(text).webkitLineClamp, moreInLine: more && text.contains(more) && box(more).bottom <= box(text).bottom + 2 && box(more).top >= box(text).bottom - 2 * lh, moreHidden: more && more.hidden, tagBg: tag && getComputedStyle(tag).backgroundColor, tagPad: tag && getComputedStyle(tag).paddingLeft, tagSize: tag && [box(tag).height, box(meta).height],
        metaId: first.querySelector('.dgs-meta .dgs-id').textContent, metaAge: !!first.querySelector('.dgs-meta .dgs-age'), pills: document.querySelectorAll('.dgs-pop .dgs-tagline, .dgs-pop .dgs-actions').length, actsOpacity: getComputedStyle(items[1].querySelector('.dgs-acts')).opacity, focusedOpacity: getComputedStyle(first.querySelector('.dgs-acts')).opacity }; })()`);
    assert.equal(g.metaId, '#92');
    assert.equal(g.metaAge, true);
    assert.ok(g.actsTop.every((top) => Math.abs(top - g.metaTop) <= 4), `Undo and Seen are on the meta line: ${g.actsTop} against ${g.metaTop}`);
    assert.ok(g.actsH.every((h) => h === 24), `small buttons: ${g.actsH}`);
    assert.ok(g.actBorder.every((b) => b.startsWith('0px')), `icons, not boxed: ${g.actBorder}`);
    assert.equal(g.pills, 0, 'no boxed action row and no tag pill');
    assert.equal(g.tagBg, 'rgba(0, 0, 0, 0)', 'the tag is muted text, not a filled pill');
    assert.equal(g.tagPad, '0px');
    assert.ok(g.textLines <= 3, `at most 3 lines: ${g.textLines}`);
    assert.equal(g.moreHidden, false);
    assert.equal(g.moreInLine, true, 'Show more is on the last line, inside the text');
        assert.ok(g.heights[1] <= 56 && g.heights[2] <= 56, `a one-line row is tight: ${g.heights}`);
    assert.equal(g.actsOpacity, '1', 'the icons show at rest: a green check has to be seen');
    await click(page, '.dgs-pop [data-act=text-toggle]');
    assert.equal(await page.evaluate("document.querySelector('.dgs-pop .dgs-text').classList.contains('dgs-clamp')"), false);
    assert.equal(await page.evaluate("document.querySelector('.dgs-pop [data-act=text-toggle]').textContent"), 'Show less');
    await shot(page, 'rows-compact');
    await clean(page);
  } finally {
    await done();
  }
});

test('keyboard: Tab reaches Undo and Seen of a row, Enter on Undo posts digest.undo, and the actions are not tab stops that hide (opacity only)', { skip }, async () => {
  const { page, sent, done } = await open();
  try {
    await openDialog(page, [decision(3)]);
    assert.equal(await page.evaluate("document.activeElement.classList.contains('dgs-item')"), true);
    await realKey(page, 'Tab');
    assert.equal(await page.evaluate("document.activeElement.dataset.act"), 'undo');
    assert.equal(await page.evaluate("getComputedStyle(document.activeElement.closest('.dgs-acts')).opacity"), '1');
    await realKey(page, 'Tab');
    assert.equal(await page.evaluate("document.activeElement.dataset.act"), 'explain');
    await realKey(page, 'Tab');
    assert.equal(await page.evaluate("document.activeElement.dataset.act"), 'seen');
    await realKey(page, 'Tab', 8);
    await realKey(page, 'Tab', 8);
    await realKey(page, 'Enter');
    assert.deepEqual(sent.filter((m) => m.type === 'digest.undo').map((m) => [m.key, m.rev]), [['d:3', 'a0.3']]);
    await clean(page);
  } finally {
    await done();
  }
});

const LONG = 'Mindmap stays as source with a one line note and is not widened to full Mermaid, because the light library does not load it. '.repeat(3);
const darkButtons = (page) => page.evaluate("document.body.classList.replace('vscode-light', 'vscode-dark'), Object.entries({ '--vscode-button-secondaryBackground': '#313233', '--vscode-button-secondaryForeground': '#cccccc', '--vscode-widget-border': '#3c3c3c', '--vscode-input-background': '#313131', '--vscode-charts-green': '#40a34d', '--vscode-editor-findMatchHighlightBackground': '#ea5c0055' }).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true");

test('at 320, 600 and 900 px: Show more follows the ellipsis on the third line, the actions are icons, and a seen check is green', { skip }, async () => {
  for (const width of [320, 600, 900]) {
    const { page, done } = await open(width, 700);
    try {
      await darkButtons(page);
      await openDialog(page, [decision(92, { tag: 'text', text: LONG, state: 'seen' }), decision(91, { tag: 'text', text: `**${LONG.trim()}** with a \`code\` chip` }), decision(90, { text: 'Short.' })]);
      await page.waitFor("document.querySelectorAll('.dgs-pop [data-act=text-toggle]').length === 2", { what: 'the cut texts' });
      const found = await page.evaluate(`(() => [...document.querySelectorAll('.dgs-pop .dgs-text')].filter((t) => t.querySelector('[data-act=text-toggle]')).map((t) => {
        const more = t.querySelector('[data-act=text-toggle]'); const lh = parseFloat(getComputedStyle(t).lineHeight) || 16; const box = t.getBoundingClientRect(); const m = more.getBoundingClientRect();
        const before = more.previousSibling.previousSibling; const prev = before.nodeType === 3 ? before : before.lastChild; const range = document.createRange(); range.setStart(prev, Math.max(0, prev.data.trimEnd().length - 1)); range.setEnd(prev, prev.data.trimEnd().length); const last = range.getBoundingClientRect();
        return { lines: box.height / lh <= 3.3, sameLine: Math.abs((m.top + m.height / 2) - (last.top + last.height / 2)) < lh / 2, after: m.left - last.right, ellipsis: (prev.data.trimEnd() + more.textContent).includes('…'), label: more.textContent, size: parseFloat(getComputedStyle(more).fontSize) <= parseFloat(getComputedStyle(t).fontSize) };
      }))()`);
      for (const f of found) {
        assert.deepEqual([f.lines, f.sameLine, f.ellipsis, f.label, f.size], [true, true, true, 'Show more', true], `${width} px: ${JSON.stringify(f)}`);
        assert.ok(f.after >= -1 && f.after < 12, `${width} px: the button follows the ellipsis (${f.after})`);
      }
      const seen = await page.evaluate(`(() => { const item = document.querySelector('[data-key="d:92"]'); const b = item.querySelector('[data-act=seen]'); return [getComputedStyle(item).opacity, getComputedStyle(b).color, b.getAttribute('aria-label'), b.getAttribute('aria-disabled'), !!item.querySelector('.dgs-summary'), [...item.querySelectorAll('.dgs-acts button')].map((x) => x.dataset.act), b.textContent]; })()`);
      assert.deepEqual(seen, ['1', 'rgb(64, 163, 77)', 'Seen #92', 'true', false, ['undo', 'explain', 'seen'], ''], 'a seen decision is a full, readable row with a green check');
      assert.equal(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
      assert.equal(await page.evaluate("[...document.querySelectorAll('.dgs-pop .dgs-meta')].every((m) => Math.abs(m.querySelector('.dgs-acts').getBoundingClientRect().top - m.querySelector('.dgs-id').getBoundingClientRect().top) < 12)"), true, `${width} px: the actions are on the meta line`);
      await shot(page, `decisions-${width}`);
      await click(page, '[data-key="d:91"] [data-act=text-toggle]');
      assert.equal(await page.evaluate("(() => { const t = document.querySelector('[data-key=\"d:91\"] .dgs-text'); const more = t.querySelector('[data-act=text-toggle]'); return more.textContent === 'Show less' && t.textContent.includes('chip') && more === t.lastElementChild.lastChild; })()"), true, 'open: the whole text, Show less at its end');
      await page.evaluate("document.querySelector('[data-key=\"d:91\"] [data-act=text-toggle]').focus(), true");
      await page.send('Emulation.setDeviceMetricsOverride', { width: width + 40, height: 700, deviceScaleFactor: 1, mobile: false });
      await page.frames();
      await page.frames();
      assert.equal(await page.evaluate("document.activeElement.dataset.fid"), 'text-toggle', 'a refit after a width change keeps the focus on the button');
      await clean(page);
    } finally {
      await done();
    }
  }
});

test('search: number, text and reason, without case or accents; counts, highlights, opens a cut match, covers rows beyond the first page; Esc clears, then closes', { skip }, async () => {
  const { page, done } = await open(600, 800);
  try {
    await darkButtons(page);
    const rows = Array.from({ length: 70 }, (_, i) => decision(100 - i, { text: `Choice number ${i}` }));
    rows[1] = decision(99, { text: `${LONG}The zebra hides past the cut.` });
    rows[65] = decision(35, { text: 'Deep down', evidence: 'Décision Über alles' });
    rows.push(question('O-9', { state: 'answered', section: 'earlier', answer: 'O-9: yes', text: 'A quiet question' }));
    await openDialog(page, rows);
    const type = async (value) => {
      await page.evaluate(`(() => { const q = document.querySelector('.dgs-query'); q.value = ${JSON.stringify(value)}; q.dispatchEvent(new Event('input', { bubbles: true })); })(), true`);
      await page.frames();
    };
    const view = () => page.evaluate(`(() => ({ keys: [...document.querySelectorAll('.dgs-pop .dgs-item')].map((n) => n.dataset.key), found: document.querySelector('.dgs-found').textContent, marks: CSS.highlights.has('familiar-dgs-hit') ? [...CSS.highlights.get('familiar-dgs-hit')].map((r) => r.toString()) : [] }))()`);
    assert.equal((await view()).keys.includes('d:35'), false, 'not drawn yet: it is past the first page');
    await type('uber DECISION');
    let now = await view();
    assert.deepEqual([now.keys, now.found], [['d:35'], '1 of 71']);
    assert.deepEqual(now.marks.sort(), ['Décision', 'Über']);
    await type('#97');
    assert.deepEqual((await view()).keys, ['d:97']);
    await type('zebra');
    await page.waitFor("document.querySelector('.dgs-pop [data-act=text-toggle]')", { what: 'the opened text' });
    // A row is fitted after it gets its layout, which draws its text anew; the marks follow.
    await page.waitFor("[...(CSS.highlights.get('familiar-dgs-hit') || [])].some((r) => r.toString() === 'zebra')", { what: 'the mark in the fitted text' });
    await page.frames();
    await page.frames();
    now = await view();
    assert.deepEqual([now.keys, now.marks], [['d:99'], ['zebra']]);
    assert.equal(await page.evaluate("document.querySelector('.dgs-pop [data-act=text-toggle]').textContent"), 'Show less', 'a match in the cut part opens the text');
    await shot(page, 'decisions-search-600');
    await type('quiet');
    assert.equal(await page.evaluate("!!document.querySelector('[data-key=\"q:O-9\"] .dgs-expanded')"), true, 'a settled row opens to show its match');
    await type('nothing like this');
    assert.deepEqual(await page.evaluate("[document.querySelectorAll('.dgs-pop .dgs-item').length, document.querySelector('.dgs-found').textContent, [...document.querySelectorAll('.dgs-empty')].filter((e) => !e.hidden).map((e) => e.textContent)]"), [0, '0 of 71', ['No decisions match']]);
    await key(page, '.dgs-query', 'Escape');
    assert.deepEqual(await page.evaluate("[document.querySelector('.dgs-query').value, document.querySelector('.dgs-pop').hidden, document.querySelector('.dgs-found').textContent, document.querySelectorAll('.dgs-pop .dgs-item').length > 40]"), ['', false, '', true], 'the first Esc clears');
    assert.equal((await view()).marks.length, 0);
    await key(page, '.dgs-query', 'Escape');
    assert.equal(await page.evaluate("document.querySelector('.dgs-pop').hidden"), true, 'the next closes');
    await clean(page);
  } finally {
    await done();
  }
});

test('Explain: on every decision and waiting question; one click posts the key and revision; the row says Asked and the button is off until then', { skip }, async () => {
  const { page, sent, done } = await open();
  try {
    await openDialog(page, [question('O-4'), decision(3), decision(2, { state: 'undone', section: 'earlier' })]);
    await click(page, '[data-key="d:2"] .dgs-summary');
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.dgs-pop .dgs-item')].map((i) => [i.dataset.key, [...i.querySelectorAll('.dgs-acts button')].map((b) => b.dataset.act)])"),
      [['q:O-4', ['explain']], ['d:3', ['undo', 'explain', 'seen']], ['d:2', ['explain']]]);
    assert.equal(await page.evaluate("document.querySelector('[data-key=\"d:3\"] [data-act=explain]').title"), 'Explain');
    await click(page, '[data-key="d:3"] [data-act=explain]');
    assert.deepEqual(sent.filter((m) => m.type === 'digest.explain').map((m) => [m.key, m.rev]), [['d:3', 'a0.3']]);
    await items(page, [question('O-4'), decision(3, { asked: true }), decision(2, { state: 'undone', section: 'earlier' })]);
    await page.waitFor("document.querySelector('.dgs-asked')", { what: 'Asked' });
    assert.deepEqual(await page.evaluate("(() => { const i = document.querySelector('[data-key=\"d:3\"]'); return [i.querySelector('.dgs-asked').textContent, i.querySelector('[data-act=explain]').getAttribute('aria-disabled')]; })()"), ['Asked', 'true']);
    await click(page, '[data-key="d:3"] [data-act=explain]');
    assert.equal(sent.filter((m) => m.type === 'digest.explain').length, 1, 'no second request while one is awaited');
    await shot(page, 'decisions-asked');
    await items(page, [question('O-4'), decision(3), decision(2, { state: 'undone', section: 'earlier' })]);
    await page.waitFor("!document.querySelector('.dgs-asked')", { what: 'the reply arrived' });
    await clean(page);
  } finally {
    await done();
  }
});
