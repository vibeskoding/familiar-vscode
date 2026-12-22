'use strict';
// File links in a real browser (docs/chat-panel/design/file-links.md): paths in prose, code chips, lists, tables, headings, user bubbles and tool
// descriptions are links; what is shown is relative to the session folder, what is posted is the path as written, what is copied is the original text.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');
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

async function open(transcript, { width = 600, height = 700, states } = {}) {
  const file = path.join(tempDir('test-filelinks-'), 's.jsonl');
  fs.writeFileSync(file, transcript.text_());
  const stand = new StandIn({ file, states });
  const page = await browser.openPage(chrome, server, { width, height });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelectorAll('.tx-item[data-filled]').length > 0", { what: 'the first items' });
  await page.frames();
  return { page, stand, done: () => page.close() };
}

const q = (page, expression) => page.evaluate(expression);
const sent = (stand, type) => stand.received.filter((m) => m.type === type);
const links = (page) => q(page, "[...document.querySelectorAll('.fpath')].map((e) => ({ tag: e.tagName, cls: e.className, text: e.textContent, path: e.dataset.path, orig: e.dataset.orig, line: e.dataset.line, col: e.dataset.col, title: e.title, kids: e.children.length }))");

function story() {
  const t = new Transcript();
  t.user('please fix src/webview/list.js:44 and ~/notes/todo.md');
  t.text([
    '# Plan for src/core/model.js',
    '',
    'Edit src/core/model.js:12:5 and `docs/chat-panel/design/decision-digest.md`, plus /w/repo/src/webview/list.js and ~/x/y.md; /etc/passwd stays absolute.',
    'Not paths: version 1.2.3, example.com, Node.js, e.g. this, and/or, https://example.com/a/b.js and me@example.com.',
    '',
    '- item with test/page/page.test.js#L10-20',
    '- item with `npm run build` and `../../../../etc/shadow`',
    '',
    '| file | note |',
    '|---|---|',
    '| package.json | root |',
    '| `/w/repo/media/panel/panel.js` | page |',
    '',
    '```',
    'src/in/fence.js should stay code',
    '```',
    '',
    'A [link to src/in/anchor.js](https://example.test/x) stays one link, and src\\u202e/bidi.js and \\\\host\\share\\a.txt are plain.',
  ].join('\n'));
  return t;
}

test('paths in prose, chips, lists, tables, headings and bubbles are links; negatives, fences and links are not', { skip }, async () => {
  const { page, done } = await open(story());
  try {
    const all = await links(page);
    const text = all.map((l) => l.orig);
    for (const want of ['src/webview/list.js:44', '~/notes/todo.md', 'src/core/model.js', 'src/core/model.js:12:5', 'docs/chat-panel/design/decision-digest.md', '/w/repo/src/webview/list.js', '~/x/y.md', '/etc/passwd',
      'test/page/page.test.js#L10-20', '../../../../etc/shadow', 'package.json', '/w/repo/media/panel/panel.js']) assert.ok(text.includes(want), `${want} is a link: ${text.join(' | ')}`);
    for (const not of ['1.2.3', 'example.com', 'Node.js', 'e.g.', 'and/or', 'https://example.com/a/b.js', 'me@example.com', 'npm run build', 'src/in/fence.js', 'src/in/anchor.js', '\\\\host\\share\\a.txt']) {
      assert.ok(!text.some((o) => o.includes(not)), `${not} is not a link`);
    }
    assert.equal(await q(page, "document.querySelectorAll('pre .fpath, a .fpath, .fpath .fpath').length"), 0);
    assert.ok(all.every((l) => l.kids === 0), 'one element per path, with no child elements');
    const chip = all.find((l) => l.orig === 'docs/chat-panel/design/decision-digest.md');
    assert.deepEqual([chip.tag, chip.cls], ['CODE', 'inline fpath']);
  } finally {
    await done();
  }
});

test('shown relative to the session folder, posted as written; the tooltip has the absolute path and the line', { skip }, async () => {
  const { page, done } = await open(story());
  try {
    const by = async (orig) => (await links(page)).find((l) => l.orig === orig);
    const inside = await by('/w/repo/src/webview/list.js');
    assert.deepEqual([inside.text, inside.path, inside.title], ['src/webview/list.js', '/w/repo/src/webview/list.js', '/w/repo/src/webview/list.js']);
    assert.equal((await by('~/x/y.md')).text, '~/x/y.md');
    assert.equal((await by('/etc/passwd')).text, '/etc/passwd');
    assert.equal((await by('../../../../etc/shadow')).text, '../../../../etc/shadow');
    const rel = await by('src/core/model.js:12:5');
    assert.deepEqual([rel.text, rel.path, rel.line, rel.col, rel.title], ['src/core/model.js:12:5', 'src/core/model.js', '12', '5', '/w/repo/src/core/model.js:12']);
    const home = await by('/w/repo/media/panel/panel.js');
    assert.equal(home.text, 'media/panel/panel.js');
  } finally {
    await done();
  }
});

test('copy returns the text the transcript wrote, not the display form', { skip }, async () => {
  const { page, done } = await open(story());
  try {
    const copied = await q(page, `(() => {
      const p = [...document.querySelectorAll('.md p')].find((e) => e.textContent.includes('Edit '));
      const range = document.createRange();
      range.selectNodeContents(p);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      const data = new DataTransfer();
      document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
      return { text: data.getData('text/plain'), shown: p.textContent };
    })()`);
    assert.ok(copied.shown.includes('src/webview/list.js') && !copied.shown.includes('/w/repo/src/webview/list.js'), 'the page shows the short form');
    assert.ok(copied.text.includes('/w/repo/src/webview/list.js'), `the copy has the original: ${copied.text}`);
    assert.ok(copied.text.includes('src/core/model.js:12:5'));
  } finally {
    await done();
  }
});

test('a click posts file.open with the path as written; Enter and Space on the focused link do the same', { skip }, async () => {
  const { page, stand, done } = await open(story());
  try {
    await q(page, "[...document.querySelectorAll('.fpath')].find((e) => e.dataset.orig === 'src/core/model.js:12:5').click()");
    await q(page, "[...document.querySelectorAll('.fpath')].find((e) => e.dataset.orig === '/w/repo/src/webview/list.js').click()");
    await page.frames();
    assert.deepEqual(sent(stand, 'file.open').map((m) => [m.path, m.line, m.col]), [['src/core/model.js', 12, 5], ['/w/repo/src/webview/list.js', undefined, undefined]]);
    await q(page, "(() => { const e = [...document.querySelectorAll('.fpath')].find((x) => x.dataset.orig === '~/x/y.md'); e.focus(); return document.activeElement === e; })()");
    for (const key of ['Enter', ' ']) await q(page, `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }))`);
    await page.frames();
    assert.deepEqual(sent(stand, 'file.open').slice(2).map((m) => m.path), ['~/x/y.md', '~/x/y.md']);
    for (const message of sent(stand, 'file.open')) assert.equal(protocol.parseInbound({ v: 1, ...message }).ok, true, 'every message fits the host schema');
  } finally {
    await done();
  }
});

test('a path in a tool row description is a link; a click opens the path and does not also toggle the row', { skip }, async () => {
  const t = new Transcript();
  t.user('read it');
  const c = t.tool('Bash', { command: 'cat src/core/model.js' });
  t.result(c.id, 'line');
  t.text('done');
  const { page, stand, done } = await open(t);
  try {
    await page.waitFor("document.querySelectorAll('.group-head').length > 0", { what: 'the group' });
    await q(page, `(() => { for (const g of document.querySelectorAll('.group-head[aria-expanded="false"]')) g.click(); return true; })()`);
    await page.waitFor("document.querySelectorAll('.row .desc').length > 0", { what: 'the row' });
    assert.deepEqual(await q(page, "[...document.querySelectorAll('.row .desc .fpath')].map((e) => [e.dataset.path, e.textContent])"), [['src/core/model.js', 'src/core/model.js']]);
    const before = await q(page, "document.querySelector('.row .chev') ? document.querySelector('.row .chev').getAttribute('aria-expanded') : 'none'");
    await q(page, "document.querySelector('.row .desc .fpath').click()");
    await page.frames();
    assert.deepEqual(sent(stand, 'file.open').map((m) => m.path), ['src/core/model.js']);
    assert.equal(await q(page, "document.querySelector('.row .chev') ? document.querySelector('.row .chev').getAttribute('aria-expanded') : 'none'"), before, 'the row did not toggle');
  } finally {
    await done();
  }
});

test('hover and focus ask the host whether the path exists; a missing path is underlined dotted, others are not', { skip }, async () => {
  const { page, stand, done } = await open(story(), { states: { 'src/core/model.js': 'missing' } });
  try {
    await q(page, "[...document.querySelectorAll('.fpath')].find((e) => e.dataset.orig === 'src/core/model.js:12:5').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))");
    await q(page, "[...document.querySelectorAll('.fpath')].find((e) => e.dataset.orig === '~/x/y.md').dispatchEvent(new FocusEvent('focusin', { bubbles: true }))");
    await page.waitFor("document.querySelectorAll('.fpath[data-state]').length >= 2", { what: 'the stat answers' });
    assert.deepEqual(sent(stand, 'file.stat').map((m) => m.path), ['src/core/model.js', '~/x/y.md']);
    const styles = await q(page, "[...document.querySelectorAll('.fpath[data-state]')].map((e) => [e.dataset.path, e.dataset.state, getComputedStyle(e).textDecorationStyle, getComputedStyle(e).textDecorationLine])");
    const model = styles.filter((s) => s[0] === 'src/core/model.js');
    assert.ok(model.length >= 1 && model.every((s) => s[1] === 'missing' && s[2] === 'dotted' && s[3].includes('underline')));
    const fine = styles.find((s) => s[0] === '~/x/y.md');
    assert.deepEqual([fine[1], fine[3]], ['exists', 'none']);
    const again = sent(stand, 'file.stat').length;
    await q(page, "document.querySelector('.fpath').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))");
    await q(page, "document.querySelector('.fpath').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))");
    await page.frames();
    assert.ok(sent(stand, 'file.stat').length <= again + 1, 'a path already asked about is not asked again at once');
  } finally {
    await done();
  }
});

test('a new session folder changes what is shown, not what is posted; the notice is inline, announced and dismissable', { skip }, async () => {
  const { page, stand, done } = await open(story());
  try {
    await page.post(protocol.message('file.paths', { cwd: '/w/repo/src', home: '/home/u' }));
    await page.frames();
    const list = (await links(page)).find((l) => l.orig === '/w/repo/src/webview/list.js');
    assert.deepEqual([list.text, list.path], ['webview/list.js', '/w/repo/src/webview/list.js']);
    await page.post(protocol.message('file.notice', { kind: 'missing', path: '/w/repo/src/gone.js' }));
    await page.waitFor("document.querySelector('.tx-notice') && !document.querySelector('.tx-notice').hidden", { what: 'the notice' });
    assert.equal(await q(page, "document.querySelector('.tx-notice').textContent"), 'Not found: gone.js');
    assert.equal(await q(page, "document.querySelector('.tx-notice').getAttribute('role')"), 'status');
    await page.post(protocol.message('file.notice', { kind: 'pending', path: 'src/new.js' }));
    await page.frames();
    assert.equal(await q(page, "document.querySelector('.tx-notice').textContent"), 'Not created yet: src/new.js');
    await q(page, "document.querySelector('.tx-notice-close').click()");
    assert.equal(await q(page, "document.querySelector('.tx-notice').hidden"), true);
    assert.equal(sent(stand, 'file.open').length, 0);
  } finally {
    await done();
  }
});

test('hostile text becomes no markup and no link: an element in a path, a script, a bidi override', { skip }, async () => {
  const t = new Transcript();
  t.user('x');
  t.text('Look at src/<img src=x onerror=alert(1)>/a.js and `src/<b>x</b>.js` and "src/a.js<script>alert(1)</script>"');
  const { page, done } = await open(t);
  try {
    assert.equal(await q(page, "document.querySelectorAll('.md img, .md script, .md b').length"), 0);
    const all = await links(page);
    assert.ok(all.every((l) => !/[<>]/.test(l.path)), JSON.stringify(all.map((l) => l.path)));
  } finally {
    await done();
  }
});

test('DOM budget: a reply with 200 paths costs one element per path and nothing else', { skip }, async () => {
  const t = new Transcript();
  t.user('x');
  t.text(Array.from({ length: 200 }, (_, n) => `src/m${n}/file${n}.js`).join(' '));
  const { page, done } = await open(t);
  try {
    assert.equal(await q(page, "document.querySelectorAll('.md .fpath').length"), 200);
    assert.equal(await q(page, "document.querySelectorAll('.md p *').length"), 200, 'no wrapper, no icon, no extra element');
    assert.equal(await q(page, "document.querySelectorAll('.md .fpath[role=link][tabindex=\"0\"]').length"), 200);
    assert.equal(await q(page, "document.querySelectorAll('.md [href^=\"file:\"], .md a .fpath').length"), 0, 'no file: address anywhere');
  } finally {
    await done();
  }
});

test('a path in prose rests in the link colour with no underline; a chip keeps its own colour', { skip }, async () => {
  const { page, done } = await open(story());
  try {
    const looks = await q(page, "(() => { document.body.style.setProperty('--familiar-link', 'rgb(1, 2, 3)'); const prose = [...document.querySelectorAll('span.fpath')][0]; const chip = document.querySelector('code.fpath'); const c = (e) => getComputedStyle(e); return { prose: c(prose).color, around: c(prose.parentElement).color, proseLine: c(prose).textDecorationLine, chip: c(chip).color, plainChip: c(document.querySelector('code.inline:not(.fpath)')).color }; })()");
    assert.notEqual(looks.prose, looks.around, 'not the text colour');
    assert.equal(looks.prose, 'rgb(1, 2, 3)', 'the link colour role');
    assert.equal(looks.chip, looks.plainChip, 'a chip path keeps the chip colour');
    assert.equal(looks.proseLine, 'none');
  } finally {
    await done();
  }
});
