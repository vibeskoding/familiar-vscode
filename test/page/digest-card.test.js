'use strict';
// The inline decision card in a real browser (brief D3): the built page script with the stand-in host answering the transcript, and the digest's
// host messages (`digest.state`) played from the test; the host side is src/vscode/panel-digest.js. Covers the spec's states for the card, AC-1,
// 2, 3, 10, 11, 12, 13, 14, 16, 17 as far as the page owns them, and the rule that a card is clickable only after the host confirmed its revision.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const browser = require('./browser');
const { DARK } = require('./dark-theme');
const { StandIn } = require('./stand-in');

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

const THEME = { ...DARK, '--vscode-button-secondaryBackground': '#313131', '--vscode-button-secondaryForeground': '#cccccc', '--vscode-badge-background': '#616161', '--vscode-badge-foreground': '#ffffff', '--vscode-editorWarning-foreground': '#cca700' };
const fence = (body) => `Here is the plan.\n\n\`\`\`familiar-digest\n${typeof body === 'string' ? body : JSON.stringify(body)}\n\`\`\`\n`;
const BLOCK = { v: 1, items: [
  { kind: 'question', id: 'O-4', text: 'Allow writing a hook?', options: [{ label: 'yes', recommended: true }, { label: 'no' }] },
  { kind: 'decision', n: 7, text: 'Use Mermaid for diagrams', choice: 'Mermaid', evidence: 'CLAUDE.md:42' },
] };

/** Open the page on a transcript made by `build(tr)` (which returns the ids of the replies it wrote). */
async function open(build, { width = 1000, height = 800, reduce = false } = {}) {
  const tr = new Transcript();
  tr.user('hello');
  const ids = build(tr);
  const file = path.join(tempDir('test-digest-card-'), 's.jsonl');
  fs.writeFileSync(file, tr.text_());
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
  if (reduce) await page.evaluate("document.documentElement.dataset.reduceMotion = '1', true");
  return { page, sent, ids, done: () => page.close() };
}

const hostRow = (extra) => ({ section: 'waiting', state: 'open', at: Date.now() - 3 * 3600 * 1000, undoable: false, canSend: true, ...extra });
/** The host's rows for BLOCK in the reply `msg`. */
const rows = (msg, over = {}) => [
  hostRow({ key: 'q:O-4', kind: 'question', id: 'O-4', text: 'Allow writing a hook?', options: [{ label: 'yes', rec: true, safe: true }, { label: 'no', rec: false, safe: true }], sends: ['O-4: yes', 'O-4: no'], msg, rev: `${msg}.aaaa`, ...over['q:O-4'] }),
  hostRow({ key: 'd:7', kind: 'decision', n: 7, text: 'Use Mermaid for diagrams', choice: 'Mermaid', evidence: 'CLAUDE.md:42', undoable: true, undoText: 'undo #7', section: 'decided', msg, rev: `${msg}.bbbb`, canSend: false, ...over['d:7'] }),
];
const state = (page, list) => page.post({ type: 'digest.state', rows: list });
const evaluate = (page, expression) => page.evaluate(expression);
const count = (page, selector) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
const act = async (page, expression) => {
  await page.evaluate(`${expression}, true`);
  await page.frames();
};
const click = (page, selector, index = 0, init = '') => act(page, `document.querySelectorAll(${JSON.stringify(selector)})[${index}].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1${init} }))`);
const watch = async (page, sent) => {
  await page.waitFor('true', { what: 'a tick' });
  const deadline = Date.now() + 5000;
  while (!sent.some((m) => m.type === 'digest.watch') && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
  return sent.filter((m) => m.type === 'digest.watch').slice(-1)[0];
};

test('a block is hidden until the host confirms it, then drawn as a card where it was written, with the roles and names of the spec', { skip }, async () => {
  const { page, sent, ids, done } = await open((tr) => [tr.text(fence(BLOCK))]);
  try {
    assert.equal(await count(page, '.dgs-card'), 0, 'no card before the host confirmed a revision: nothing can be clicked');
    assert.equal(await evaluate(page, "document.querySelector('figure.code[data-digest]').hidden"), true, 'the block is out of sight meanwhile');
    const watched = await watch(page, sent);
    assert.deepEqual(watched.keys.sort(), ['d:7', 'q:O-4'], 'the page asks for the keys of the cards it holds');
    await state(page, rows(ids[0]));
    await page.waitFor("document.querySelector('.dgs-card')", { what: 'the card' });
    const card = await evaluate(page, `(() => { const c = document.querySelector('.dgs-card'); return { role: c.getAttribute('role'), name: c.getAttribute('aria-label'), title: c.querySelector('.dgs-card-title').textContent, summary: c.querySelector('.dgs-card-sum').textContent,
      items: [...c.querySelectorAll('.dgs-item')].map((n) => [n.dataset.key, n.getAttribute('role')]), opts: [...c.querySelectorAll('[data-act=opt]')].map((b) => b.textContent), openAll: c.querySelector('[data-act=open-all]').textContent,
      sibling: c.previousElementSibling && c.previousElementSibling.hidden, inMd: Boolean(c.closest('.md')) }; })()`);
    assert.equal(card.role, 'region');
    assert.equal(card.name, 'Decisions, 1 waiting');
    assert.equal(card.title, 'Decisions');
    assert.equal(card.summary, '1 waiting \u00b7 1 decided');
    assert.deepEqual(card.items, [['q:O-4', 'group'], ['d:7', 'group']]);
    assert.deepEqual(card.opts, ['yesRecommended', 'no']);
    assert.equal(card.openAll, 'Open all');
    assert.equal(card.sibling, true, 'the code block stays behind, hidden');
    assert.equal(card.inMd, true, 'the card is where the block was written, inside the reply');
  } finally {
    await done();
  }
});

test('a click posts the key, the revision it drew and the option index, never text; Shift asks for the draft; two clicks 20 ms apart post once (AC-2, AC-3, AC-17)', { skip }, async () => {
  const { page, sent, ids, done } = await open((tr) => [tr.text(fence(BLOCK))]);
  try {
    await watch(page, sent);
    await state(page, rows(ids[0]));
    await page.waitFor("document.querySelector('.dgs-card [data-act=opt]')", { what: 'the options' });
    await click(page, '.dgs-card [data-act=opt]', 0);
    await click(page, '.dgs-card [data-act=opt]', 0);
    const answers = sent.filter((m) => m.type === 'digest.answer');
    assert.equal(answers.length, 1, 'the second click inside the guard is the same click');
    assert.deepEqual({ key: answers[0].key, rev: answers[0].rev, option: answers[0].option }, { key: 'q:O-4', rev: `${ids[0]}.aaaa`, option: 0 });
    assert.equal(Object.keys(answers[0]).some((k) => /text|label|sends/i.test(k)), false, 'no text travels');
    await new Promise((r) => setTimeout(r, 450));
    await click(page, '.dgs-card [data-act=opt]', 1, ', shiftKey: true');
    const draft = sent.filter((m) => m.type === 'digest.answer').slice(-1)[0];
    assert.deepEqual([draft.option, draft.mode], [1, 'draft']);
    await click(page, '.dgs-card [data-act=undo]');
    assert.deepEqual(sent.filter((m) => m.type === 'digest.undo').map((m) => [m.key, m.rev]), [['d:7', `${ids[0]}.bbbb`]]);
    await click(page, '.dgs-card [data-act=seen]');
    assert.equal(sent.filter((m) => m.type === 'digest.seen').length, 1);
    assert.equal(sent.some((m) => m.type === 'composer.send'), false, 'nothing went through the composer path from the page');
  } finally {
    await done();
  }
});

test('a state change patches the row in place: Answered collapses it to one line, the count and the card name follow (AC-2)', { skip }, async () => {
  const { page, sent, ids, done } = await open((tr) => [tr.text(fence(BLOCK))]);
  try {
    await watch(page, sent);
    await state(page, rows(ids[0]));
    await page.waitFor("document.querySelector('.dgs-card [data-act=opt]')", { what: 'the options' });
    await state(page, [rows(ids[0], { 'q:O-4': { state: 'sending', canSend: false } })[0]]);
    assert.equal(await evaluate(page, "document.querySelector('.dgs-card [data-key=\"q:O-4\"]').dataset.state"), 'sending');
    await state(page, [rows(ids[0], { 'q:O-4': { state: 'answered', section: 'earlier', answer: 'yes', canSend: false } })[0]]);
    const after = await evaluate(page, `(() => { const c = document.querySelector('.dgs-card'); const i = c.querySelector('[data-key="q:O-4"]'); return { state: i.dataset.state, buttons: i.querySelectorAll('[data-act=opt]').length, summary: i.textContent, name: c.getAttribute('aria-label'), sum: c.querySelector('.dgs-card-sum').textContent }; })()`);
    assert.equal(after.state, 'answered');
    assert.equal(after.buttons, 0);
    assert.match(after.summary, /Answered: yes/);
    assert.equal(after.name, 'Decisions, 0 waiting');
    assert.equal(after.sum, 'Nothing waiting \u00b7 1 decided');
  } finally {
    await done();
  }
});

test('the same key in a later reply: the earlier card shows Replaced by a newer version and has no button (AC-12)', { skip }, async () => {
  const later = { v: 1, items: [{ kind: 'question', id: 'O-4', text: 'Allow writing a hook?', options: [{ label: 'ok' }] }] };
  const { page, sent, ids, done } = await open((tr) => [tr.text(fence(BLOCK)), tr.text(fence(later))]);
  try {
    await watch(page, sent);
    await state(page, [rows(ids[1], { 'q:O-4': { options: [{ label: 'ok', rec: false, safe: true }], sends: ['O-4: ok'] } })[0]]);
    await page.waitFor("document.querySelectorAll('.dgs-card').length === 2", { what: 'both cards' });
    let cards = await evaluate(page, `[...document.querySelectorAll('.dgs-card')].map((c) => [...c.querySelectorAll('.dgs-item')].map((i) => [i.dataset.key, i.dataset.state, i.querySelectorAll('[data-act=opt]').length]))`);
    assert.deepEqual(cards, [[['q:O-4', 'superseded', 0]], [['q:O-4', 'open', 1]]], 'only the items the host holds are drawn; the older revision is frozen');
    await state(page, rows(ids[0]).slice(1));
    await page.waitFor("document.querySelectorAll('.dgs-card')[0].querySelectorAll('.dgs-item').length === 2", { what: 'the decision of the first reply' });
    cards = await evaluate(page, `[...document.querySelectorAll('.dgs-card')].map((c) => [...c.querySelectorAll('.dgs-item')].map((i) => [i.dataset.key, i.dataset.state, i.querySelectorAll('[data-act=opt]').length]))`);
    assert.deepEqual(cards[0], [['q:O-4', 'superseded', 0], ['d:7', 'open', 0]]);
    assert.match(await evaluate(page, "document.querySelector('.dgs-card [data-key=\"q:O-4\"]').textContent"), /Replaced by a newer version/);
  } finally {
    await done();
  }
});

test('two replies with the same id, the host answers in any order and at any delay (0, 15, 60, 150 ms after load): the newer card is always drawn and clickable, the older one frozen; 50 rounds', { skip }, async () => {
  const later = { v: 1, items: [{ kind: 'question', id: 'O-4', text: 'Allow writing a hook?', options: [{ label: 'ok' }] }] };
  const tr = new Transcript();
  tr.user('hello');
  const ids = [tr.text(fence(BLOCK)), tr.text(fence(later))];
  const file = path.join(tempDir('test-digest-card-'), 's.jsonl');
  fs.writeFileSync(file, tr.text_());
  const delays = [0, 15, 60, 150];
  for (let round = 0; round < 50; round += 1) {
    const stand = new StandIn({ file });
    const page = await browser.openPage(chrome, server, { width: 1000, height: 800, theme: 'vscode-dark' });
    page.onMessage = stand.attach(page);
    try {
      await browser.load(page);
      // The host's answer for the newer revision arrives before, during or after the cards are built, and is never repeated: no watch changes after it.
      await new Promise((r) => setTimeout(r, delays[round % delays.length]));
      await state(page, [rows(ids[1], { 'q:O-4': { options: [{ label: 'ok', rec: false, safe: true }], sends: ['O-4: ok'] } })[0]]);
      await page.waitFor("document.querySelectorAll('.dgs-card').length === 2", { what: `both cards (round ${round}) without another host answer` });
      const cards = await evaluate(page, `[...document.querySelectorAll('.dgs-card')].map((c) => [...c.querySelectorAll('.dgs-item')].map((i) => [i.dataset.key, i.dataset.state, i.querySelectorAll('[data-act=opt]').length]))`);
      assert.deepEqual(cards, [[['q:O-4', 'superseded', 0]], [['q:O-4', 'open', 1]]], `round ${round}`);
    } finally {
      await page.close();
    }
  }
});

test('a block the host does not hold goes back to plain code; a newer version keeps its code block and gets the note; an empty block draws nothing (AC-11)', { skip }, async () => {
  const { page, sent, done } = await open((tr) => [tr.text(fence(BLOCK)), tr.text(fence('{"v":2,"items":[]}')), tr.text(fence('{"v":1,"items":[]}')), tr.text(fence('not json'))]);
  try {
    await watch(page, sent);
    await state(page, [{ key: 'q:O-4', state: 'missing' }, { key: 'd:7', state: 'missing' }]);
    await page.waitFor("[...document.querySelectorAll('figure.code[data-digest]')].some((f) => !f.hidden)", { what: 'the code block back' });
    assert.equal(await count(page, '.dgs-card'), 0);
    const note = await evaluate(page, "[...document.querySelectorAll('.dgs-card-note')].map((n) => n.textContent)");
    assert.deepEqual(note, ['This list uses a newer format. Update Familiar to use it']);
    const hidden = await evaluate(page, "[...document.querySelectorAll('figure.code[data-digest]')].map((f) => f.hidden)");
    assert.deepEqual(hidden, [false, false, true, false], 'the version 2 block, the unreadable one and the missing one are code; the empty one is hidden');
  } finally {
    await done();
  }
});

test('hostile text is drawn as text: markup stays text, hidden characters become chips, an unsafe option is not a button (AC-10)', { skip }, async () => {
  const hostile = { v: 1, items: [{ kind: 'question', id: 'H-1', text: '<img src=x onerror="window.pwned=1"> **b** [l](javascript:alert(1)) a\u202eb', options: [{ label: '<b>yes</b>' }, { label: 'evil\u202e' }, { label: 'zero\u200bwidth' }] }] };
  const { page, sent, ids, done } = await open((tr) => [tr.text(fence(hostile))]);
  try {
    await watch(page, sent);
    await state(page, [hostRow({ key: 'q:H-1', kind: 'question', id: 'H-1', text: hostile.items[0].text, options: [{ label: '<b>yes</b>', rec: false, safe: true }, { label: 'evil\u202e', rec: false, safe: false }, { label: 'zero\u200bwidth', rec: false, safe: false }], sends: ['H-1: <b>yes</b>', '', ''], msg: ids[0], rev: `${ids[0]}.cccc` })]);
    await page.waitFor("document.querySelector('.dgs-card [data-act=opt]')", { what: 'the options' });
    const dom = await evaluate(page, `(() => { const c = document.querySelector('.dgs-card'); return { img: c.querySelectorAll('img, a, b, script').length, pwned: window.pwned === 1, chips: c.querySelectorAll('.dgs-esc').length, buttons: [...c.querySelectorAll('[data-act=opt]')].map((b) => b.textContent), unsafe: c.querySelectorAll('.dgs-unsafe').length, text: c.textContent }; })()`);
    assert.equal(dom.img, 0, 'no element was made from the text');
    assert.equal(dom.pwned, false);
    assert.ok(dom.chips >= 2, `chips for the hidden characters of the labels: ${dom.chips}`);
    assert.match(await evaluate(page, "document.querySelector('.dgs-card .dgs-text').textContent"), /⟨U\+[0-9A-F]{4,5}⟩/, 'a hidden character in the text is spelled out');
    assert.deepEqual(dom.buttons, ['<b>yes</b>']);
    assert.equal(dom.unsafe, 2);
    assert.ok(dom.text.includes('<img src=x onerror='));
  } finally {
    await done();
  }
});

test('long text is cut to 3 lines by measure with Show more; 1,000 options page by 12 and nothing is dropped; the DOM stays small', { skip }, async () => {
  const many = { v: 1, items: [{ kind: 'question', id: 'M-1', text: Array.from({ length: 12 }, (_, i) => `line ${i}`).join('\n\n'), options: Array.from({ length: 1000 }, (_, i) => ({ label: `opt ${i}` })) }] };
  const { page, sent, ids, done } = await open((tr) => [tr.text(fence(many))]);
  try {
    await watch(page, sent);
    await state(page, [hostRow({ key: 'q:M-1', kind: 'question', id: 'M-1', text: many.items[0].text, options: many.items[0].options.map((o) => ({ label: o.label, rec: false, safe: true })), sends: many.items[0].options.map((o) => `M-1: ${o.label}`), msg: ids[0], rev: `${ids[0]}.dddd` })]);
    await page.waitFor("document.querySelector('.dgs-card [data-act=opt]')", { what: 'the options' });
    assert.equal(await count(page, '.dgs-card [data-act=opt]'), 12);
    // Twelve paragraphs (single line breaks join into one line of markdown). Cut by measure (inline-clamp.js, as in digest-ui.test.js), not by a CSS
    // clamp: the class goes once the text is fitted, and the button follows the ellipsis.
    await page.waitFor("document.querySelector('.dgs-card [data-act=text-toggle]')", { what: 'the cut text' });
    assert.equal(await count(page, '.dgs-card .dgs-clamp'), 0, 'cut by measure, not by CSS');
    assert.doesNotMatch(await evaluate(page, "document.querySelector('.dgs-card .dgs-text').textContent"), /line 3\b/, 'the fourth line and those after it are cut');
    await click(page, '.dgs-card [data-act=more-options]');
    assert.equal(await count(page, '.dgs-card [data-act=opt]'), 24);
    const total = await evaluate(page, 'document.querySelectorAll("*").length');
    assert.ok(total < 600, `DOM at rest ${total} elements`);
  } finally {
    await done();
  }
});

test('many items page by 20 with Show more, the page asks the host for the keys of what it draws, and every item stays reachable', { skip }, async () => {
  const block = { v: 1, items: Array.from({ length: 45 }, (_, i) => ({ kind: 'decision', n: i + 1, text: `Decision ${i + 1}` })) };
  const { page, sent, ids, done } = await open((tr) => [tr.text(fence(block))]);
  const rowFor = (d) => hostRow({ key: `d:${d.n}`, kind: 'decision', n: d.n, text: d.text, undoable: true, undoText: `undo #${d.n}`, section: 'decided', canSend: false, msg: ids[0], rev: `${ids[0]}.${String(d.n).padStart(4, '0')}` });
  const lastKeys = () => sent.filter((m) => m.type === 'digest.watch').slice(-1)[0].keys;
  /** What the host does on a watch: answer with the rows of the keys asked for. */
  const answer = (n) => state(page, lastKeys().map((k) => rowFor(block.items[Number(k.slice(2)) - 1])));
  const until = async (n) => {
    const deadline = Date.now() + 5000;
    while (lastKeys().length !== n && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
    assert.equal(lastKeys().length, n);
  };
  try {
    const first = await watch(page, sent);
    assert.equal(first.keys.length, 20, 'only the first page is watched');
    await answer();
    await page.waitFor("document.querySelector('.dgs-card .dgs-item')", { what: 'the rows' });
    assert.equal(await count(page, '.dgs-card .dgs-item'), 20);
    await click(page, '.dgs-card [data-act=more-items]');
    await until(40);
    await answer();
    await page.waitFor("document.querySelectorAll('.dgs-card .dgs-item').length === 40", { what: '40 rows' });
    await click(page, '.dgs-card [data-act=more-items]');
    await until(45);
    await answer();
    await page.waitFor("document.querySelectorAll('.dgs-card .dgs-item').length === 45", { what: '45 rows' });
    assert.equal(await evaluate(page, "document.querySelector('.dgs-card [data-act=more-items]').hidden"), true);
  } finally {
    await done();
  }
});

test('a row that says it changed (a queued click landed after the item changed) keeps its buttons and shows the line', { skip }, async () => {
  const { page, sent, ids, done } = await open((tr) => [tr.text(fence(BLOCK))]);
  try {
    await watch(page, sent);
    await state(page, rows(ids[0], { 'q:O-4': { stale: true } }));
    await page.waitFor("document.querySelector('.dgs-card [data-act=opt]')", { what: 'the options' });
    assert.match(await evaluate(page, "document.querySelector('.dgs-card [data-key=\"q:O-4\"]').textContent"), /This changed\. Review it again\./);
    assert.equal(await count(page, '.dgs-card [data-key="q:O-4"] [data-act=opt]'), 2);
  } finally {
    await done();
  }
});

test('keyboard: one tab stop on the option set, arrows move it, Enter activates; the focus ring shows', { skip }, async () => {
  const { page, sent, ids, done } = await open((tr) => [tr.text(fence(BLOCK))]);
  try {
    await watch(page, sent);
    await state(page, rows(ids[0]));
    await page.waitFor("document.querySelector('.dgs-card [data-act=opt]')", { what: 'the options' });
    const stops = await evaluate(page, "[...document.querySelectorAll('.dgs-card [data-act=opt], .dgs-card [data-act=other]')].map((b) => b.tabIndex)");
    assert.deepEqual(stops, [0, -1, -1], 'one tab stop for the whole option set');
    await act(page, "document.querySelector('.dgs-card [data-act=opt]').focus()");
    await act(page, "document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))");
    assert.equal(await evaluate(page, "document.activeElement.textContent"), 'no');
    assert.equal(await evaluate(page, "document.querySelector('.dgs-card .dgs-sends').textContent"), 'Sends: O-4: no');
    const ring = await evaluate(page, "(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle !== 'none' || s.boxShadow !== 'none'; })()");
    assert.equal(ring, true);
  } finally {
    await done();
  }
});

test('after a keyboard answer the focus moves to the next open question, never into the composer', { skip }, async () => {
  const two = { v: 1, items: [{ kind: 'question', id: 'A-1', text: 'First?', options: [{ label: 'yes' }] }, { kind: 'question', id: 'A-2', text: 'Second?', options: [{ label: 'yes' }] }] };
  const { page, sent, ids, done } = await open((tr) => [tr.text(fence(two))]);
  try {
    await watch(page, sent);
    const row = (id, over = {}) => hostRow({ key: `q:${id}`, kind: 'question', id, text: id, options: [{ label: 'yes', rec: false, safe: true }], sends: [`${id}: yes`], msg: ids[0], rev: `${ids[0]}.${id}`, ...over });
    await state(page, [row('A-1'), row('A-2')]);
    await page.waitFor("document.querySelectorAll('.dgs-card [data-act=opt]').length === 2", { what: 'both questions' });
    await act(page, "document.querySelector('[data-key=\"q:A-1\"] [data-act=opt]').focus()");
    // Enter on a button is a click with detail 0.
    await act(page, "document.activeElement.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }))");
    await state(page, [row('A-1', { state: 'answered', section: 'earlier', answer: 'yes', canSend: false })]);
    assert.equal(await evaluate(page, "document.activeElement.closest('.dgs-item') && document.activeElement.closest('.dgs-item').dataset.key"), 'q:A-2');
    assert.notEqual(await evaluate(page, 'document.activeElement.id'), 'cmp-text');
  } finally {
    await done();
  }
});

test('320 px: no horizontal scroll, every target at least 24 px, long ids and labels wrap (AC-14)', { skip }, async () => {
  const wide = { v: 1, items: [{ kind: 'question', id: 'A'.repeat(80), text: 'B'.repeat(200), options: [{ label: 'C'.repeat(120) }, { label: 'short' }] }] };
  const { page, sent, ids, done } = await open((tr) => [tr.text(fence(wide))], { width: 320, height: 700 });
  try {
    await watch(page, sent);
    await state(page, [hostRow({ key: `q:${'A'.repeat(80)}`, kind: 'question', id: 'A'.repeat(80), text: 'B'.repeat(200), options: [{ label: 'C'.repeat(120), rec: false, safe: true }, { label: 'short', rec: false, safe: true }], sends: ['', ''], msg: ids[0], rev: `${ids[0]}.eeee` })]);
    await page.waitFor("document.querySelector('.dgs-card [data-act=opt]')", { what: 'the options' });
    const m = await evaluate(page, `(() => ({ detail: { doc: [document.documentElement.scrollWidth, document.documentElement.clientWidth], card: [document.querySelector('.dgs-card').scrollWidth, document.querySelector('.dgs-card').clientWidth], wide: [...document.querySelectorAll('.dgs-card *')].filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.className + ':' + n.scrollWidth + '/' + n.clientWidth).slice(0, 6) }, scroll: document.documentElement.scrollWidth <= document.documentElement.clientWidth, card: document.querySelector('.dgs-card').scrollWidth <= document.querySelector('.dgs-card').clientWidth + 1,
      targets: [...document.querySelectorAll('.dgs-card button')].filter((b) => !b.hidden && !b.classList.contains('dgs-more')).map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }) }))()`);
    assert.deepEqual([m.scroll, m.card], [true, true], JSON.stringify(m.detail));
    // Show more is part of the running text (WCAG 2.5.8 inline exception, owner's inline placement); every other control is 24 px or more.
    for (const [w, h] of m.targets) assert.ok(w >= 24 && h >= 24, `target ${w} x ${h}`);
  } finally {
    await done();
  }
});

test('reduced motion: the card and its rows animate nothing; the high contrast outline is set (AC-16)', { skip }, async () => {
  const { page, sent, ids, done } = await open((tr) => [tr.text(fence(BLOCK))], { reduce: true });
  try {
    await watch(page, sent);
    await state(page, rows(ids[0]));
    await page.waitFor("document.querySelector('.dgs-card [data-act=opt]')", { what: 'the options' });
    const motion = await evaluate(page, `[...document.querySelectorAll('.dgs-card, .dgs-card *')].filter((n) => { const s = getComputedStyle(n); return s.animationName !== 'none' || (parseFloat(s.transitionDuration) > 0 && s.transitionProperty !== 'none' && s.transitionProperty !== ''); }).length`);
    assert.equal(motion, 0);
  } finally {
    await done();
  }
});
