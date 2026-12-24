'use strict';
// The Bookmarks pane in a real browser: the built page script and the panel's own policy, with the real host class behind it
// (BookmarkPanes, the store, the transcript reader on fake session files under .cache). Not a mock of the page. Skipped, with the
// reason, when no Chrome or Chromium is found. Every page closes with its test; the browser and the server stop in `after`.
// Set FAMILIAR_SHOTS=<folder> to also write a screenshot per width and state there (for design review).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');
const panelCopy = require('../../src/core/panel-copy');
const { Bookmarks } = require('../../src/core/bookmarks');
const { BookmarkReader } = require('../../src/core/bookmark-reader');
const { BookmarkPanes } = require('../../src/vscode/panel-bookmarks');
const { Router } = require('../../src/vscode/panel-router');
const browser = require('./browser');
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
  server = await browser.startServer();
  chrome = await browser.launchBrowser(executable);
});

test.after(async () => {
  if (chrome) await chrome.close();
  if (server) await server.close();
  cleanup();
});

const sid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const REPLIES = [
  '# Plan for the parser\nFirst **bold** step with `code` and a [link](https://example.test/a).\n\n- item one\n- item two\n\n```js\nconst x = 1;\n```',
  'Second reply, about the tests.',
  'Third reply, about the docs.',
];

/** A fake config folder with session `n` holding one reply per text; resolves the uuids of the replies. */
function writeSession(configDir, n, texts = REPLIES) {
  const tr = new Transcript();
  const idsOf = [];
  for (const text of texts) {
    tr.user('question');
    idsOf.push(tr.text(text));
  }
  const file = path.join(configDir, 'projects', '-work', `${sid(n)}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, tr.text_());
  return idsOf;
}

/** The pane's host, as the container builds it, behind `page`. `saved` are `[session, entryId]` pairs saved in this order. */
async function open({ width = 1000, height = 800, sessions = { 1: REPLIES }, saved, titles = {}, pane = true } = {}) {
  const configDir = tempDir('test-bmp-');
  const ids = {};
  for (const [n, texts] of Object.entries(sessions)) ids[n] = writeSession(configDir, Number(n), texts);
  const data = new Map();
  let clock = Date.now() - 120000;
  const bookmarks = new Bookmarks({ get: (k) => data.get(k), update: async (k, v) => { data.set(k, JSON.parse(JSON.stringify(v))); } }, { now: () => (clock += 10000) });
  for (const [n, index] of saved(ids)) await bookmarks.toggle(sid(n), typeof index === 'string' ? index : ids[n][index]);
  const page = await browser.openPage(chrome, server, { width, height });
  const entry = { state: { sessionId: sid(1), bookmarksOpen: false }, disposed: false, ready: true };
  const received = [];
  const panes = new BookmarkPanes({
    post: (e, message) => page.post(message).catch(() => undefined),
    bookmarks,
    reader: new BookmarkReader({ configDir }),
    titlesOf: (wanted) => new Map([...wanted].map((id) => [id, titles[id] || ''])),
    entries: () => [entry],
    openSession: async () => undefined,
  });
  const router = new Router();
  panes.attach(router);
  router.on('bookmarks.toggle', (e, msg) => { entry.state.bookmarksOpen = msg.open; panes.onPane(entry, msg.open); });
  const copy = panelCopy.transcriptCopy();
  let work = Promise.resolve();
  page.onMessage = (message) => {
    received.push(message);
    work = work.then(async () => {
      if (message.type === 'ready') {
        await page.post(protocol.message('init', { state: { v: 2, sessionId: sid(1), title: 'Docs sweep', bookmarksOpen: false, scroll: null }, diff: null, controls: { addDir: 'soon', newChat: 'soon' } }));
        await page.post(protocol.message('transcript.init', { epoch: 1, status: 'empty', n: 0, est: [], from: 0, items: [], copy, bookmarks: [], scroll: null, working: null }));
      } else if (message.type.startsWith('bookmarks.')) {
        await router.dispatch(entry, message);
      }
    }).catch((err) => { received.push({ type: 'host.error', message: String(err && err.stack) }); });
  };
  await browser.load(page);
  await page.waitFor("document.getElementById('title').textContent === 'Docs sweep'", { what: 'init' });
  if (pane) {
    await page.evaluate("document.getElementById('bookmark').click(), true");
    await page.waitFor("document.querySelector('.bm-row') || document.querySelector('.bm-empty:not([hidden])')", { what: 'the rows' });
    await settle(page);
  }
  return { page, ids, bookmarks, panes, received, idle: () => work, done: () => page.close() };
}

const text = (page, selector) => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.textContent.trim())`);
const count = (page, selector) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
const click = (page, selector, index = 0) => page.evaluate(`document.querySelectorAll(${JSON.stringify(selector)})[${index}].click(), true`);
const key = (page, selector, name) => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(name)}, bubbles: true, cancelable: true })), true`);
/** Wait until every row has its first line (they follow the rows, one session at a time). */
const settle = (page) => page.waitFor("!document.querySelector('.bm-row.pending')", { what: 'the first lines' });
const selectedFirst = (page) => page.evaluate("document.querySelector('.bm-row.selected .bm-first')?.textContent");
const focusedRef = (page) => page.evaluate("document.activeElement?.dataset?.ref || document.activeElement?.className || ''");

/** Our own code must not break the policy or throw. */
async function clean(page) {
  assert.deepEqual(await page.evaluate('window.__errors'), []);
  assert.deepEqual((await page.evaluate('window.__csp')).filter((v) => !/mermaid/.test(v)), []);
}

/** A theme for screenshots only: stand-in values for the `--vscode-*` variables the panel's tokens name. */
const THEME = {
  '--vscode-foreground': '#cccccc', '--vscode-descriptionForeground': '#9d9d9d', '--vscode-editor-background': '#1f1f1f', '--vscode-panel-border': '#2b2b2b',
  '--vscode-focusBorder': '#0078d4', '--vscode-toolbar-hoverBackground': '#2a2d2e', '--vscode-toolbar-activeBackground': '#3a3d3e', '--vscode-icon-foreground': '#c5c5c5',
  '--vscode-editorWidget-border': '#454545', '--vscode-textLink-foreground': '#4daafc', '--vscode-list-hoverBackground': '#2a2d2e', '--vscode-textCodeBlock-background': '#2b2b2b',
  '--vscode-font-family': 'sans-serif', '--vscode-font-size': '13px', '--vscode-editor-font-family': 'monospace',
};

async function shot(page, name) {
  if (!SHOTS) return;
  await page.evaluate(`Object.entries(${JSON.stringify(THEME)}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.frames();
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
}

test('opening the pane: This session, oldest saved first, the first row selected, its full reply in transcript styles; the roles are right', { skip }, async () => {
  const { page, done } = await open({ saved: (ids) => [[1, 2], [1, 0], [1, 1]] });
  try {
    assert.equal(await selectedFirst(page), 'Third reply, about the docs.');
    assert.deepEqual(await text(page, '.bm-first'), ['Third reply, about the docs.', 'Plan for the parser', 'Second reply, about the tests.'], 'oldest saved first');
    assert.equal(await page.evaluate("document.querySelector('.bm-row').getAttribute('aria-selected')"), 'true');
    assert.equal(await count(page, '.bm-row[aria-selected="true"]'), 1);
    await page.waitFor("document.querySelector('.bm-detail .md')", { what: 'the detail' });
    assert.match((await text(page, '.bm-detail .md'))[0], /Third reply/);
    assert.deepEqual(await page.evaluate("[document.getElementById('pane').hidden, document.getElementById('bookmark').getAttribute('aria-pressed')]"), [false, 'true']);
    assert.ok((await text(page, '.bm-time')).every((s) => /^\d+m ago$|^now$/.test(s)), 'relative time at the right of each row');
    const roles = await page.evaluate(`({
      group: document.querySelector('.bm-scope').getAttribute('role'),
      radios: [...document.querySelectorAll('.bm-seg')].map((e) => [e.getAttribute('role'), e.getAttribute('aria-checked'), e.tabIndex]),
      list: [document.querySelector('.bm-list').getAttribute('role'), document.querySelector('.bm-list').getAttribute('aria-label')],
      options: [...document.querySelectorAll('.bm-row')].map((e) => [e.getAttribute('role'), e.tabIndex]),
      toggle: [document.querySelector('.bm-toggle').getAttribute('aria-pressed'), document.querySelector('.bm-toggle').getAttribute('aria-label')],
      detail: [document.querySelector('.bm-detail').tabIndex, document.querySelector('.bm-detail').getAttribute('aria-label')],
    })`);
    assert.equal(roles.group, 'radiogroup');
    assert.deepEqual(roles.radios, [['radio', 'true', 0], ['radio', 'false', -1]]);
    assert.deepEqual(roles.list, ['listbox', 'Bookmarks, oldest first']);
    assert.deepEqual(roles.options, [['option', 0], ['option', -1], ['option', -1]], 'roving tab stop');
    assert.deepEqual(roles.toggle, ['true', 'Remove bookmark']);
    assert.deepEqual(roles.detail, [0, 'Bookmarked reply']);
    await clean(page);
    await shot(page, 'this-1000');
  } finally {
    await done();
  }
});

test('the detail uses the transcript styles: Markdown, a code block with its copy button, a link that opens only through the host', { skip }, async () => {
  const { page, received, idle, done } = await open({ saved: () => [[1, 0]] });
  try {
    await page.waitFor("document.querySelector('.bm-detail .md')", { what: 'the detail' });
    assert.equal(await count(page, '.bm-detail .md h1'), 1);
    assert.equal(await count(page, '.bm-detail .md strong'), 1);
    assert.equal(await count(page, '.bm-detail .md li'), 2);
    assert.equal(await count(page, '.bm-detail figure.code'), 1);
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.bm-detail .md p')).fontSize"), await page.evaluate("getComputedStyle(document.body).fontSize"));
    await click(page, '.bm-detail a[data-url]');
    await click(page, '.bm-detail [data-act="code-copy"]');
    await page.frames();
    assert.ok(received.some((m) => m.type === 'transcript.link' && m.url === 'https://example.test/a'));
    assert.ok(received.some((m) => m.type === 'transcript.clip' && m.text === 'const x = 1;'));
    await idle();
    await clean(page);
  } finally {
    await done();
  }
});

test('hostile reply text never becomes markup in the pane', { skip }, async () => {
  const evil = 'Hi <img src=x onerror="window.__pwned=1"> <script>window.__pwned=2</script> [x](javascript:window.__pwned=3) ![t](https://evil.test/p.png)';
  const { page, done } = await open({ sessions: { 1: [evil] }, saved: () => [[1, 0]] });
  try {
    await page.waitFor("document.querySelector('.bm-detail .md')", { what: 'the detail' });
    assert.equal(await count(page, '.bm-detail img, .bm-detail script, .bm-detail [onerror], .bm-detail a[data-url]'), 0);
    assert.equal(await page.evaluate('window.__pwned === undefined'), true);
    assert.match((await text(page, '.bm-detail .md'))[0], /<img src=x onerror=/);
    assert.match((await text(page, '.bm-first'))[0], /^Hi <img/, 'a row shows it as text too');
    await clean(page);
  } finally {
    await done();
  }
});

test('choosing a row selects it and shows its text; the keyboard moves the selection and the focus (arrows, Home, End), one tab stop', { skip }, async () => {
  const { page, done } = await open({ saved: () => [[1, 0], [1, 1], [1, 2]] });
  try {
    await click(page, '.bm-row', 1);
    await page.waitFor("document.querySelector('.bm-detail').textContent.includes('Second reply')", { what: 'the second text' });
    assert.equal(await selectedFirst(page), 'Second reply, about the tests.');
    assert.equal(await count(page, '.bm-row.selected'), 1);
    await page.evaluate("document.querySelector('.bm-row.selected').focus(), true");
    await key(page, '.bm-list', 'ArrowDown');
    assert.equal(await selectedFirst(page), 'Third reply, about the docs.');
    assert.match(await focusedRef(page), /^b\d+$/, 'the focus moves with the selection');
    await key(page, '.bm-list', 'ArrowDown');
    assert.equal(await selectedFirst(page), 'Third reply, about the docs.', 'the end holds');
    await key(page, '.bm-list', 'Home');
    assert.equal(await selectedFirst(page), 'Plan for the parser');
    await key(page, '.bm-list', 'End');
    assert.equal(await selectedFirst(page), 'Third reply, about the docs.');
    await key(page, '.bm-list', 'ArrowUp');
    await page.waitFor("document.querySelector('.bm-detail').textContent.includes('Second reply')", { what: 'the detail follows the keyboard' });
    assert.equal(await page.evaluate("document.querySelectorAll('.bm-row[tabindex=\"0\"]').length"), 1);
    assert.equal(await page.evaluate("document.querySelector('.bm-row[tabindex=\"0\"]').classList.contains('selected')"), true);
    await clean(page);
  } finally {
    await done();
  }
});

test('the scope toggle: All sessions lists every bookmark newest first with two-line rows; arrows switch; reopening starts on This session', { skip }, async () => {
  const { page, done } = await open({ sessions: { 1: REPLIES, 2: ['Reply in the other session'] }, titles: { [sid(1)]: 'Docs sweep', [sid(2)]: 'Other session' }, saved: () => [[1, 0], [2, 0], [1, 1]] });
  try {
    assert.equal(await count(page, '.bm-row'), 2, 'this session only');
    await click(page, '.bm-seg', 1);
    await page.waitFor("document.querySelectorAll('.bm-row.two').length === 3", { what: 'all sessions' });
    await settle(page);
    assert.deepEqual(await text(page, '.bm-row .bm-first'), ['Second reply, about the tests.', 'Reply in the other session', 'Plan for the parser'], 'newest saved first');
    assert.deepEqual(await text(page, '.bm-row .bm-title'), ['Docs sweep', 'Other session', 'Docs sweep']);
    assert.ok((await text(page, '.bm-row .bm-time')).every((s) => /^\u00b7 \d\d:\d\d$/.test(s)), 'a middle dot and hh:mm for today');
    assert.deepEqual(await page.evaluate("[...document.querySelectorAll('.bm-seg')].map((e) => e.getAttribute('aria-checked'))"), ['false', 'true']);
    assert.equal(await page.evaluate("document.querySelector('.bm-list').getAttribute('aria-label')"), 'Bookmarks in all sessions, newest first');
    await shot(page, 'all-1000');
    await page.evaluate("document.querySelectorAll('.bm-seg')[1].focus(), true");
    await key(page, '.bm-scope', 'ArrowLeft');
    await page.waitFor("document.querySelectorAll('.bm-row.two').length === 0 && document.querySelectorAll('.bm-row').length === 2", { what: 'back to this session' });
    assert.equal(await page.evaluate("document.activeElement.dataset.scope"), 'this', 'the focus stays on the toggle');
    await click(page, '.bm-seg', 1);
    await page.waitFor("document.querySelectorAll('.bm-row.two').length === 3", { what: 'all sessions again' });
    await click(page, '#pane-close');
    await click(page, '#bookmark');
    await page.waitFor("document.querySelectorAll('.bm-row').length === 2 && document.querySelectorAll('.bm-row.two').length === 0", { what: 'reopened on This session' });
    await clean(page);
  } finally {
    await done();
  }
});

test('removal: the row goes, the next row is selected and focused, the bar offers Undo for 8 seconds; Undo returns the row to its place', { skip }, async () => {
  const { page, bookmarks, done } = await open({ saved: () => [[1, 0], [1, 1], [1, 2]] });
  try {
    await click(page, '.bm-row', 1);
    await page.waitFor("document.querySelector('.bm-detail').textContent.includes('Second reply')", { what: 'the second text' });
    await click(page, '.bm-toggle');
    await page.waitFor("!document.querySelector('.bm-undo').hidden", { what: 'the undo bar' });
    assert.deepEqual(await text(page, '.bm-first'), ['Plan for the parser', 'Third reply, about the docs.']);
    assert.equal(await selectedFirst(page), 'Third reply, about the docs.', 'the next row took its place');
    assert.match(await focusedRef(page), /^b\d+$/, 'the focus moved to that row');
    assert.deepEqual(await text(page, '.bm-undo'), ['Bookmark removedUndo'], 'the text and the Undo link');
    assert.equal(await bookmarks.all().length, 2);
    await shot(page, 'undo-1000');
    await click(page, '.bm-undo-button');
    await page.waitFor("document.querySelectorAll('.bm-row').length === 3", { what: 'the row back' });
    await settle(page);
    assert.deepEqual(await text(page, '.bm-first'), ['Plan for the parser', 'Second reply, about the tests.', 'Third reply, about the docs.'], 'the original place');
    assert.equal(await page.evaluate("document.querySelector('.bm-undo').hidden"), true);
    await clean(page);
  } finally {
    await done();
  }
});

test('removing the last row of the list moves the focus to the scope toggle and shows the empty state; removing the only one shows "No bookmarks yet"', { skip }, async () => {
  const { page, done } = await open({ saved: () => [[1, 0]] });
  try {
    await click(page, '.bm-toggle');
    await page.waitFor("document.querySelector('.bm-empty:not([hidden])')", { what: 'the empty state' });
    assert.deepEqual(await text(page, '.bm-empty-title'), ['No bookmarks yet']);
    assert.deepEqual(await text(page, '.bm-empty-hint'), ['Use the bookmark icon under a reply to keep it here.']);
    assert.equal(await page.evaluate("document.activeElement.dataset.scope"), 'this');
    assert.equal(await count(page, '.bm-show-all'), 0, 'nothing is saved anywhere: no button');
    assert.equal(await page.evaluate("document.querySelector('.bm-detail-wrap').hidden"), true);
    assert.equal(await page.evaluate("document.querySelector('.bm-undo').hidden"), false, 'the removal can still be undone');
    await click(page, '.bm-undo-button');
    await page.waitFor("document.querySelectorAll('.bm-row').length === 1", { what: 'the undo' });
    await clean(page);
  } finally {
    await done();
  }
});

test('the undo bar hides itself after 8 seconds (still there at 7, gone at 9)', { skip }, async () => {
  const { page, done } = await open({ saved: () => [[1, 0], [1, 1]] });
  try {
    await click(page, '.bm-toggle');
    await page.waitFor("!document.querySelector('.bm-undo').hidden", { what: 'the undo bar' });
    await new Promise((r) => setTimeout(r, 7000));
    assert.equal(await page.evaluate("document.querySelector('.bm-undo').hidden"), false);
    await new Promise((r) => setTimeout(r, 2000));
    assert.equal(await page.evaluate("document.querySelector('.bm-undo').hidden"), true);
  } finally {
    await done();
  }
});

test('empty states: nothing in this session while others exist offers "Show all sessions", which switches the scope', { skip }, async () => {
  const { page, done } = await open({ sessions: { 1: REPLIES, 2: ['Other reply'] }, saved: () => [[2, 0]], titles: { [sid(2)]: 'Other session' } });
  try {
    assert.deepEqual(await text(page, '.bm-empty-title'), ['No bookmarks in this session yet']);
    assert.deepEqual(await text(page, '.bm-show-all'), ['Show all sessions']);
    assert.equal(await count(page, '.bm-row'), 0);
    await shot(page, 'empty-scope-1000');
    await click(page, '.bm-show-all');
    await page.waitFor("document.querySelectorAll('.bm-row.two').length === 1", { what: 'all sessions' });
    assert.equal(await page.evaluate("document.activeElement.dataset.scope"), 'all');
    assert.equal(await page.evaluate("document.querySelector('.bm-empty').hidden"), true);
    await clean(page);
  } finally {
    await done();
  }
});

test('gone replies and sessions: the row says so in muted text, the detail says so, Show is off for a gone session, the row can be removed', { skip }, async () => {
  const { page, done } = await open({
    sessions: { 1: REPLIES }, titles: { [sid(1)]: 'Docs sweep' },
    saved: () => [[1, 0], [1, 'no-longer-there'], [9, 'x']],
  });
  try {
    await click(page, '.bm-seg', 1);
    await page.waitFor("document.querySelectorAll('.bm-row.two').length === 3 && !document.querySelector('.bm-row.pending')", { what: 'every row read' });
    assert.deepEqual(await text(page, '.bm-row .bm-first'), ['Session no longer available', 'Response no longer available', 'Plan for the parser']);
    assert.equal(await count(page, '.bm-row.gone'), 2);
    assert.equal(await count(page, '.bm-row.dead'), 1);
    assert.equal(await page.evaluate("getComputedStyle(document.querySelector('.bm-row.dead')).cursor"), 'default', 'not a pointer target');
    assert.equal(await page.evaluate("document.querySelector('.bm-show').getAttribute('aria-disabled')"), 'true', 'the first (newest) row is the gone session');
    assert.deepEqual(await text(page, '.bm-detail'), ['Session no longer available']);
    await click(page, '.bm-row', 1);
    assert.deepEqual(await text(page, '.bm-detail'), ['Response no longer available']);
    assert.equal(await page.evaluate("document.querySelector('.bm-show').getAttribute('aria-disabled')"), 'false', 'a gone reply still opens its session');
    await click(page, '.bm-toggle');
    await page.waitFor("document.querySelectorAll('.bm-row').length === 2", { what: 'the gone row removed' });
    await shot(page, 'gone-1000');
    await clean(page);
  } finally {
    await done();
  }
});

test('Show in session posts the row\'s ref and nothing else; a disabled Show posts nothing', { skip }, async () => {
  const { page, received, idle, done } = await open({ sessions: { 1: REPLIES }, saved: () => [[1, 0], [9, 'x']] });
  try {
    await click(page, '.bm-show');
    await page.frames();
    await idle();
    const shows = received.filter((m) => m.type === 'bookmarks.show');
    assert.equal(shows.length, 1);
    assert.deepEqual(Object.keys(shows[0]).sort(), ['ref', 'type', 'v']);
    assert.match(shows[0].ref, /^b\d+$/);
    await click(page, '.bm-seg', 1);
    await page.waitFor("document.querySelectorAll('.bm-row.two').length === 2 && !document.querySelector('.bm-row.pending')", { what: 'every row read' });
    await page.evaluate("document.querySelector('.bm-row.dead').click(), true");
    await click(page, '.bm-show');
    await idle();
    assert.equal(received.filter((m) => m.type === 'bookmarks.show').length, 1, 'a gone session cannot be shown');
    await clean(page);
  } finally {
    await done();
  }
});

test('narrow panel (320 px): the pane covers the chat; Show in session closes it for This session and leaves it for All sessions; nothing overflows sideways', { skip }, async () => {
  const { page, done } = await open({ width: 320, height: 640, sessions: { 1: REPLIES, 2: ['Other'] }, saved: () => [[1, 0], [2, 0]] });
  try {
    const box = await page.evaluate(`(() => { const p = document.getElementById('pane').getBoundingClientRect(); const b = document.querySelector('.body').getBoundingClientRect(); return { pane: p.width, body: b.width, pos: getComputedStyle(document.getElementById('pane')).position, scrollX: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }; })()`);
    assert.equal(box.pos, 'absolute', 'below 640 px the pane covers the chat');
    assert.equal(Math.round(box.pane), Math.round(box.body));
    assert.ok(box.scrollX <= box.client, 'no sideways scroll');
    await shot(page, 'this-320');
    await click(page, '.bm-seg', 1);
    await page.waitFor("document.querySelectorAll('.bm-row.two').length === 2", { what: 'all sessions' });
    await shot(page, 'all-320');
    await click(page, '.bm-show');
    await page.frames();
    assert.equal(await page.evaluate("document.getElementById('pane').hidden"), false, 'All sessions: the pane stays');
    await click(page, '.bm-seg', 0);
    await page.waitFor("document.querySelectorAll('.bm-row.two').length === 0 && document.querySelectorAll('.bm-row').length === 1", { what: 'this session' });
    await click(page, '.bm-show');
    await page.waitFor("document.getElementById('pane').hidden", { what: 'the pane closed to show the reply' });
    await clean(page);
  } finally {
    await done();
  }
});

test('wide panel: the pane is 362 px beside the chat; more than five rows scroll inside a list of five (160 px) while the detail keeps the rest; All sessions stops at four', { skip }, async () => {
  const replies = Array.from({ length: 8 }, (_, i) => `Reply number ${i + 1} with some words`);
  const { page, done } = await open({ width: 1190, height: 700, sessions: { 1: replies }, saved: (ids) => ids[1].map((_, i) => [1, i]) });
  try {
    const geometry = () => page.evaluate(`(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const l = document.querySelector('.bm-list');
      return { pane: r('#pane').width, list: l.clientHeight, scrollable: l.scrollHeight > l.clientHeight, detail: r('.bm-detail').height, detailTop: r('.bm-detail-wrap').top, listBottom: r('.bm-list').bottom, column: r('#column').width, pos: getComputedStyle(document.getElementById('pane')).position };
    })()`);
    const g = await geometry();
    assert.equal(Math.round(g.pane), 362);
    assert.equal(g.pos, 'static');
    assert.equal(g.list, 160, 'five rows of 32');
    assert.equal(g.scrollable, true);
    assert.equal(await page.evaluate("(() => { const l = document.querySelector('.bm-list'); return l.offsetWidth - l.clientWidth; })()"), 5, 'a 5 wide scrollbar, not the native one (LC-125)');
    assert.ok(g.detail > 60, `the detail keeps the rest (${g.detail})`);
    assert.ok(g.detailTop >= g.listBottom, 'the detail is under the list');
    await shot(page, 'many-1190');
    await click(page, '.bm-seg', 1);
    await page.waitFor("document.querySelectorAll('.bm-row.two').length === 8", { what: 'all sessions' });
    assert.equal((await geometry()).list, 192, 'four rows of 48');
    await page.evaluate("document.querySelector('.bm-row:last-child').click(), true");
    await page.waitFor("document.querySelector('.bm-row.selected') === document.querySelector('.bm-row:last-child')", { what: 'the last row selected' });
    await key(page, '.bm-list', 'Home');
    assert.equal(await page.evaluate("document.querySelector('.bm-list').scrollTop"), 0, 'the selected row is scrolled into view');
    await clean(page);
  } finally {
    await done();
  }
});

test('a title and a first line that are too long are cut on one line each; the title shortens before the time', { skip }, async () => {
  const long = `${'wordy '.repeat(40)}end`;
  const { page, done } = await open({ width: 700, sessions: { 1: [long] }, titles: { [sid(1)]: 'T'.repeat(300) }, saved: () => [[1, 0]] });
  try {
    await click(page, '.bm-seg', 1);
    await page.waitFor("document.querySelector('.bm-row.two') && !document.querySelector('.bm-row.pending')", { what: 'all sessions' });
    const m = await page.evaluate(`(() => {
      const row = document.querySelector('.bm-row.two').getBoundingClientRect();
      const first = document.querySelector('.bm-first');
      const title = document.querySelector('.bm-title').getBoundingClientRect();
      const time = document.querySelector('.bm-meta .bm-time').getBoundingClientRect();
      return { row: row.height, firstH: first.getBoundingClientRect().height, firstText: first.textContent.length, scroll: first.scrollWidth > first.clientWidth, titleRight: title.right, timeLeft: time.left, timeRight: time.right, rowRight: row.right };
    })()`);
    assert.equal(m.row, 44);
    assert.ok(m.firstH < 30, 'one line');
    assert.ok(m.firstText <= 120, `a first line of 120 characters at most (${m.firstText})`);
    assert.ok(m.titleRight <= m.timeLeft + 1, 'the title ends before the time');
    assert.ok(m.timeRight <= m.rowRight, 'the time stays inside the row');
    await clean(page);
  } finally {
    await done();
  }
});

test('Escape closes the pane and returns the focus to the header button; the close cross does the same; a message for a closed pane is ignored', { skip }, async () => {
  const { page, done } = await open({ saved: () => [[1, 0]] });
  try {
    await page.evaluate("document.querySelector('.bm-row').focus(), true");
    await key(page, '#pane', 'Escape');
    await page.waitFor("document.getElementById('pane').hidden", { what: 'the pane closed' });
    assert.equal(await page.evaluate("document.activeElement.id"), 'bookmark');
    await page.post({ type: 'bookmarks.removed', token: 'u1' });
    await page.frames();
    assert.equal(await page.evaluate("document.querySelector('.bm-undo').hidden"), true, 'no undo bar for a closed pane');
    await clean(page);
  } finally {
    await done();
  }
});

test('the page keeps working when the host sends an unknown row, a stale list or garbage: it ignores them', { skip }, async () => {
  const { page, done } = await open({ saved: () => [[1, 0]] });
  try {
    await page.post({ type: 'bookmarks.rows', scope: 'all', rev: 99, total: 5, rows: [] });
    await page.post({ type: 'bookmarks.first', scope: 'this', rev: 0, items: [{ ref: 'zzz', first: 'stray', state: 'ok' }] });
    await page.post({ type: 'bookmarks.text', ref: 'zzz', state: 'ok', md: 'stray', cut: false });
    await page.post({ type: 'bookmarks.nonsense' });
    await page.frames();
    assert.deepEqual(await text(page, '.bm-first'), ['Plan for the parser']);
    assert.doesNotMatch((await text(page, '.bm-detail'))[0], /stray/);
    await clean(page);
  } finally {
    await done();
  }
});

test('Show in session end to end: the host sends the entry index, the transcript scrolls to the reply and flashes it for 1.5 s, and the pane stays open', { skip }, async () => {
  const configDir = tempDir('test-bmp-');
  const tr = new Transcript();
  const replies = [];
  for (let n = 1; n <= 30; n += 1) {
    tr.user(`Question ${n}`);
    replies.push(tr.text(`Reply ${n}\n\n${'A long paragraph of words. '.repeat(40)}`));
  }
  const file = path.join(configDir, 'projects', '-work', `${sid(1)}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, tr.text_());
  const data = new Map();
  const bookmarks = new Bookmarks({ get: (k) => data.get(k), update: async (k, v) => { data.set(k, JSON.parse(JSON.stringify(v))); } });
  await bookmarks.toggle(sid(1), replies[2]);
  const page = await browser.openPage(chrome, server, { width: 1000, height: 700 });
  const stand = new StandIn({ file });
  const handle = stand.attach(page);
  const entry = { state: { sessionId: sid(1), bookmarksOpen: true }, disposed: false, ready: true, tx: { inited: true, session: stand.session } };
  const panes = new BookmarkPanes({
    post: (e, message) => page.post(message).catch(() => undefined),
    bookmarks,
    reader: new BookmarkReader({ configDir, live: () => stand.session }),
    titlesOf: () => new Map(),
    entries: () => [entry],
    openSession: async () => undefined,
  });
  const router = new Router();
  panes.attach(router);
  let work = Promise.resolve();
  page.onMessage = (message) => {
    if (message.type.startsWith('bookmarks.')) work = work.then(() => router.dispatch(entry, message));
    else handle(message);
  };
  try {
    await browser.load(page);
    await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
    await page.evaluate("document.getElementById('bookmark').click(), true");
    await page.waitFor("document.querySelector('.bm-row.selected')", { what: 'the row' });
    assert.ok(await page.evaluate("document.getElementById('tx-scroller').scrollTop") > 1000, 'the list starts at the end of the long transcript');
    await click(page, '.bm-show');
    await page.waitFor("document.querySelector('.tx-item.tx-flash')", { ms: 8000, what: 'the highlight' });
    assert.equal(await page.evaluate("document.querySelector('.tx-item.tx-flash').dataset.i"), String(2 * 2 + 1), 'the third reply is entry 5 (user, reply, ...)');
    assert.match((await text(page, '.tx-item.tx-flash .md'))[0], /^Reply 3/);
    assert.equal(await page.evaluate("document.getElementById('pane').hidden"), false, 'the pane stays open beside the chat');
    await page.waitFor("!document.querySelector('.tx-item.tx-flash')", { ms: 4000, what: 'the highlight to end' });
    await work;
    await clean(page);
  } finally {
    await page.close();
  }
});

test('"Show all rows" of a long table in a bookmarked reply adds the rows, and "Show fewer" hides them again', { skip }, async () => {
  const table = `| n |\n| - |\n${Array.from({ length: 70 }, (_, i) => `| row ${i + 1} |`).join('\n')}`;
  const { page, done } = await open({ sessions: { 1: [table] }, saved: () => [[1, 0]] });
  try {
    await page.waitFor("document.querySelector('.bm-detail [data-act=\"table-more\"]')", { what: 'the table' });
    const shown = () => count(page, '.bm-detail tbody tr:not([hidden])');
    assert.equal(await shown(), 50);
    await click(page, '.bm-detail [data-act="table-more"]');
    assert.equal(await shown(), 70);
    await click(page, '.bm-detail [data-act="table-more"]');
    assert.equal(await shown(), 50);
    await clean(page);
  } finally {
    await done();
  }
});
