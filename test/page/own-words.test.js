'use strict';
// The code in a person's own words (src/webview/own-words.js), in a real browser: fenced blocks and backtick spans are drawn as in a reply on every
// surface that shows a message, everything else stays as typed, and a selection gives the typed characters. Skipped, with the reason, without a browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');
const { LONG_CHARS } = require('../../src/core/text-parts');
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

const F = '```';
const OWNER_LINE = `${F} tidak terender ${F}`;
const MIXED = `Look at \`npm test\` 日本語:\n${F}js\nconst a = '<img src=x onerror=alert(1)>';\n> not a quote \`x\`\n\n\n${F}\n\n**not bold** # no [link](https://example.test)\n- @src/a.js \`open\n> quoted \`\`b\`c\`\` end\n${OWNER_LINE}`;

async function open(fill, { width = 600, height = 900 } = {}) {
  const t = new Transcript();
  fill(t);
  const file = path.join(tempDir('test-own-words-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const stand = new StandIn({ file });
  const page = await browser.openPage(chrome, server, { width, height, theme: 'vscode-dark' });
  page.onMessage = stand.attach(page);
  await browser.load(page);
  await page.waitFor("document.querySelector('.tx-item[data-filled]') && document.getElementById('cmp-box')", { what: 'the items and the composer' });
  await page.evaluate(`Object.entries(${JSON.stringify({ ...DARK, '--vscode-textCodeBlock-background': '#2b2b2b' })}).forEach(([k, v]) => document.documentElement.style.setProperty(k, v)), true`);
  await page.settled();
  await page.frames();
  return { page, stand, done: () => page.close() };
}

const q = (page, expression) => page.evaluate(`(() => { const $ = (s) => document.querySelector(s); const all = (s) => [...document.querySelectorAll(s)]; return ${expression}; })()`);
const texts = (page, selector) => q(page, `all(${JSON.stringify(selector)}).map((e) => e.textContent)`);
/** What a selection of the whole element copies. */
const selected = (page, selector) => q(page, `(() => { const r = document.createRange(); r.selectNodeContents($(${JSON.stringify(selector)})); const s = getSelection(); s.removeAllRanges(); s.addRange(r); const text = s.toString(); s.removeAllRanges(); return text; })()`);
const deliver = (page, text) => q(page, `window.familiarTranscript.setDelivery('c1', 'queued', ${JSON.stringify(text)}), true`);

async function assertClean(page) {
  assert.deepEqual(await page.evaluate('window.__errors'), []);
  assert.deepEqual(await page.evaluate('window.__csp'), []);
}

async function assertMixed(page, box) {
  assert.deepEqual(await texts(page, `${box} code.inline`), ['npm test', 'b`c', 'tidak terender']);
  assert.deepEqual(await texts(page, `${box} figure.code pre code`), ["const a = '<img src=x onerror=alert(1)>';\n> not a quote `x`\n\n\n"]);
  assert.deepEqual(await texts(page, `${box} .code-lang`), ['js']);
  assert.deepEqual(await texts(page, `${box} .mention`), ['@src/a.js']);
  assert.equal(await q(page, `all(${JSON.stringify(`${box} blockquote`)}).length`), 1, 'only the line outside the block is a quote');
  assert.equal(await q(page, `all(${JSON.stringify(`${box} :is(strong, h1, li, a[data-url], img)`)}).length`), 0, 'no other Markdown and no markup from the text');
  assert.equal(await selected(page, box), MIXED, 'a selection gives what was typed');
  assert.equal(await q(page, `Math.max(...all(${JSON.stringify(`${box} .code-mark`)}).map((e) => e.getBoundingClientRect().height))`), 0, 'the fences and backticks take no room');
}

test('a sent and a waiting message draw blocks and spans of code, and everything else as typed', { skip }, async () => {
  const { page, done } = await open((t) => { t.user(MIXED); t.text('ok'); });
  try {
    await assertMixed(page, '.tx-item.user:not(.pending) .bubble-text');
    await deliver(page, MIXED);
    await assertMixed(page, '.tx-item.pending .bubble-text');
    await page.waitFor("[...document.querySelectorAll('.bubble-text figure.code')].every((f) => f.querySelector('code [class^=hljs]'))", { what: 'the colours of both blocks' });
    await assertClean(page);
  } finally {
    await done();
  }
});

test('the words of a search hit are marked in the code of a message too', { skip }, async () => {
  const { page, stand, done } = await open((t) => { t.user(MIXED); t.text('ok'); });
  try {
    await page.post({ type: 'transcript.reveal', epoch: stand.session.epoch, item: 0, terms: ['terender', 'const'] });
    await page.waitFor('[...CSS.highlights.values()].some((h) => h.size)', { what: 'the marked words' });
    assert.deepEqual(await q(page, "[...CSS.highlights.values()].flatMap((h) => [...h]).map((r) => [r.toString(), Boolean(r.startContainer.parentElement.closest('code'))])"), [['const', true], ['terender', true]]);
  } finally {
    await done();
  }
});

test("the owner's one line is inline code with the look a reply gives it, in a bubble of one line", { skip }, async () => {
  const { page, done } = await open((t) => { t.user(OWNER_LINE); t.text(OWNER_LINE); });
  try {
    const look = (selector) => q(page, `(() => { const e = $(${JSON.stringify(selector)}); const s = getComputedStyle(e); return [e.textContent, s.fontFamily, s.fontSize, s.color, s.paddingLeft, s.borderRadius]; })()`);
    const mine = await look('.bubble code.inline');
    assert.equal(mine[0], 'tidak terender');
    assert.deepEqual(mine, await look('.reply code.inline'));
    assert.equal(await selected(page, '.bubble-text'), OWNER_LINE);
    assert.equal(await q(page, "$('.bubble-text').getClientRects()[0].height - 2 * parseFloat(getComputedStyle($('.bubble')).paddingTop) <= parseFloat(getComputedStyle($('.bubble')).lineHeight)"), true);
  } finally {
    await done();
  }
});

test('a block of a message has the look, the buttons and the choices of a block of a reply', { skip }, async () => {
  const block = `${F}js src/a.js\nconst a = 1;\n${F}`;
  const { page, stand, done } = await open((t) => { t.user(block); t.text(block); });
  try {
    const look = (item) => q(page, `['figure.code', '.code-head', '.code-body', '.code-body code', '.code-wrap'].map((s) => { const c = getComputedStyle($('${item} ' + s)); return [c.fontFamily, c.fontSize, c.lineHeight, c.color, c.backgroundColor, c.padding, c.borderRadius, c.whiteSpace, c.borderTopWidth]; })`);
    assert.deepEqual(await look('.user'), await look('.reply'));
    await deliver(page, block);
    assert.deepEqual(await look('.pending'), await look('.reply'), 'also while it waits');
    await q(page, "window.familiarTranscript.removeDelivery('c1')");
    assert.deepEqual(await texts(page, '.user .code-lang'), await texts(page, '.reply .code-lang'));
    assert.deepEqual(await q(page, "['.user', '.reply'].map((i) => all(i + ' .code-actions button').map((b) => b.getAttribute('aria-label')))").then(([a, b]) => [a.length, a]), [3, await q(page, "all('.reply .code-actions button').map((b) => b.getAttribute('aria-label'))")]);
    const [top, bottom] = await q(page, "(() => { const b = $('.bubble').getBoundingClientRect(); const f = $('.bubble figure').getBoundingClientRect(); return [f.top - b.top, b.bottom - f.bottom]; })()");
    assert.equal(top, bottom, 'nothing but the padding of the bubble above and below');
    await q(page, "$('.user [data-code=wrap]').click()");
    assert.deepEqual(await q(page, "[$('.user figure').classList.contains('wrap'), $('.reply figure').classList.contains('wrap')]"), [false, true]);
    await q(page, "$('.user [data-code=open]').click()");
    for (const end = Date.now() + 10000; !stand.received.some((m) => m.type === 'code.open') && Date.now() < end;) await page.frames();
    assert.deepEqual(stand.received.filter((m) => m.type === 'code.open').map((m) => [m.text, m.language]), [['const a = 1;', 'js']]);
  } finally {
    await done();
  }
});

test('unmatched, empty and unclosed marks stay as typed; line ends of Windows are read', { skip }, async () => {
  const literal = [`${F}js\nnever closed`, 'it`s', '``', 'a `b\nc`', `${F}\nx\n~~~`, '````x````', '\\`a\\`'];
  const { page, done } = await open((t) => {
    for (const text of literal) { t.user(text); t.text('ok'); }
    t.user(`${F}\r\none\r\ntwo\r\n${F}\r\nthen \`x\`\r\nend`);
  }, { height: 1600 });
  try {
    await page.waitFor(`document.querySelectorAll('.bubble-text').length === ${literal.length + 1}`, { what: 'all messages' });
    assert.deepEqual((await texts(page, '.bubble-text')).slice(0, literal.length), literal);
    assert.deepEqual(await texts(page, '.bubble-text code'), ['one\ntwo', 'x']);
  } finally {
    await done();
  }
});

test('a diagram or a decision block in a message stays its source', { skip }, async () => {
  const { page, done } = await open((t) => { t.user(`${F}mermaid\ngraph TD; A-->B\n${F}\n${F}familiar-digest\n{}\n${F}`); });
  try {
    assert.deepEqual(await texts(page, '.bubble figure.code code'), ['graph TD; A-->B', '{}']);
    assert.equal(await q(page, "all('.bubble figure:not(.code), .bubble [data-digest]').length"), 0);
  } finally {
    await done();
  }
});

test('a picture token is a chip outside code and text inside it; the picture is shown either way', { skip }, async () => {
  const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } };
  const { page, done } = await open((t) => { t.add('user', { message: { role: 'user', content: [{ type: 'text', text: 'see `[Image #1]` and [Image #2]' }, image, image] } }); });
  try {
    assert.deepEqual(await texts(page, '.bubble-text .chip'), ['Image 2']);
    assert.deepEqual(await texts(page, '.chips .chip'), ['Image 1']);
    assert.deepEqual(await texts(page, '.bubble-text code.inline'), ['[Image #1]']);
  } finally {
    await done();
  }
});

test('the queue draws code on one line', { skip }, async () => {
  const { page, done } = await open((t) => t.user('hello'));
  try {
    await page.post({ type: 'queue.items', items: [OWNER_LINE, `run:\n${F}sh\nls  -l\npwd\n${F}\n\nthen [Image #1]`, `open ${F}\n x`].map((text, i) => ({ id: `i${i}`, text, files: [] })) });
    await page.waitFor("document.querySelectorAll('.qi').length === 3", { what: 'the queue' });
    assert.deepEqual(await texts(page, '.qi-text'), ['tidak terender', 'run: ls -l pwd then Image 1', `open ${F} x`]);
    assert.deepEqual(await texts(page, '.qi-text code.inline'), ['tidak terender', 'ls -l pwd']);
    assert.deepEqual(await q(page, "all('.qi').map((e) => e.getBoundingClientRect().height)"), [36, 36, 36]);
    assert.equal(await q(page, "$('.qi').title"), OWNER_LINE, 'the tooltip has the characters as typed');
    await assertClean(page);
  } finally {
    await done();
  }
});

test('the pinned prompt draws code, also of a block longer than the bar holds', { skip }, async () => {
  const long = Array.from({ length: 80 }, (_, n) => `line ${n}`).join('\n\n');
  const code = Array.from({ length: 60 }, (_, n) => `> step ${n}`).join('\n');
  const cases = [
    [`> about \`it\`\nrun ${OWNER_LINE} now`, ['it', 'tidak terender'], 2],
    ['`a` `b` `c` d', ['a', 'b', 'c'], 0],
    [`why?\n${F}\n${code}\n${F}`, undefined, 0],
  ];
  for (const [prompt, chips, lines] of cases) {
    const { page, done } = await open((t) => { t.user(prompt); t.text(long); }, { height: 500 });
    try {
      await q(page, "$('#tx-scroller').scrollTop = 900");
      await page.waitFor("!document.getElementById('tx-pinned').hidden && document.querySelector('.pinned-text')", { what: 'the pinned prompt' });
      assert.doesNotMatch(await q(page, "$('.pinned-text').textContent"), /`/);
      assert.equal(await q(page, "all('.pinned-text > :is(.pinned-quote, .pinned-rest)').length"), lines);
      const shown = await texts(page, '.pinned-text code.inline');
      if (chips) assert.deepEqual(shown, chips);
      else assert.match(shown[0], /^> step 0 > step 1 .*\u2026$/);
      assert.equal(await q(page, "Boolean($('.pinned-chev'))"), !chips, 'a chevron only when the prompt is cut');
    } finally {
      await done();
    }
  }
});

test('a long message drawn in parts keeps a block whole and copies as typed', { skip }, async () => {
  const prose = Array.from({ length: 90 }, (_, i) => `${i} ${'some words to fill the line with. '.repeat(6)}\n\n`).join('');
  const body = Array.from({ length: 700 }, (_, i) => `line(${i});\n`).join('\n');
  const text = `${prose}${F}js\n${body}${F}\n\n${prose}${OWNER_LINE}`;
  assert.ok(text.length > LONG_CHARS);
  const { page, done } = await open((t) => t.user(text));
  try {
    await page.waitFor("document.querySelector('.bubble.clampable .long-part')", { what: 'the long message' });
    await q(page, "$('.bubble-chev').click()");
    // A selection draws the parts it reaches over.
    await q(page, "getSelection().selectAllChildren($('.bubble-text'))");
    await page.waitFor("document.querySelectorAll('.bubble figure.code').length === 1", { what: 'the block' });
    assert.equal(await q(page, 'getSelection().toString()'), text, 'the whole message, across its parts');
    assert.equal(await q(page, "$('.bubble figure.code code').textContent"), body.replace(/\n$/, ''));
    assert.deepEqual(await texts(page, '.bubble code.inline'), ['tidak terender']);
  } finally {
    await done();
  }
});

test('a collapsed message with a block is two lines high and expands to all of it', { skip }, async () => {
  const block = `${F}js\n${Array.from({ length: 20 }, (_, i) => `line(${i});`).join('\n')}\n${F}`;
  const { page, done } = await open((t) => { t.user(`look:\n${block}`); t.text('ok'); t.user(block); }, { width: 320 });
  try {
    await page.waitFor("document.querySelectorAll('.bubble.clampable').length === 2", { what: 'two collapsed messages' });
    const heights = () => q(page, "all('.bubble-text').map((e) => e.getBoundingClientRect().height)");
    for (const height of await heights()) assert.ok(height >= 30 && height <= 60, `collapsed: ${height}`);
    await q(page, "all('.bubble-chev').forEach((b) => b.click())");
    for (const height of await heights()) assert.ok(height > 380, `expanded: ${height}`);
    assert.equal(await q(page, 'document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways scroll at 320 px');
  } finally {
    await done();
  }
});

test('the question on the side and the rewind confirmation draw the code of the message', { skip }, async () => {
  const { page, stand, done } = await open((t) => { t.user('hello'); t.text('ok'); });
  try {
    const items = [{ id: 1, q: `why ${OWNER_LINE}?`, a: 'a', err: null }, { id: 2, q: `and\n${F}js\nlet b;\n${F}`, a: 'b', err: null }];
    await page.post(protocol.message('sq.state', { open: true, items, pending: null, reason: null, undo: false }));
    await page.waitFor("document.querySelector('.sq-question')", { what: 'the question' });
    assert.deepEqual(await texts(page, '.sq-question figure.code code'), ['let b;']);
    assert.deepEqual(await texts(page, '.sq-earlier code.inline'), ['tidak terender']);
    await page.post({ type: 'transcript.rewindAsk', epoch: stand.session.epoch, item: 0, text: `do\n${F}\none\ntwo\n${F}\n${OWNER_LINE} <b>`, later: 1, edits: false, ready: true });
    await page.waitFor("document.querySelector('.rw-quote')", { what: 'the rewind confirmation' });
    assert.deepEqual(await texts(page, '.rw-quote code.inline'), ['one\ntwo', 'tidak terender']);
    assert.equal(await q(page, "all('.rw-quote b, .rw-quote button').length"), 0);
    await assertClean(page);
  } finally {
    await done();
  }
});

/** Set a waiting message of `text` and lay the page out; resolves how long that took, in ms. */
const deliverTime = (page, expression) => q(page, `(() => { const text = ${expression}; const from = performance.now(); window.familiarTranscript.setDelivery('c1', 'queued', text); document.body.offsetHeight; return Math.round(performance.now() - from); })()`);

test('a waiting message with tens of thousands of spans or blocks is drawn at once, in parts, and copies whole', { skip }, async () => {
  const { page, done } = await open((t) => t.user('hello'));
  try {
    const cases = { lines: "'some words `name` and more words here, see it.\\n'.repeat(40000)", 'one line': "'`a` '.repeat(9999)", blocks: `'${F}\\nx\\n${F}\\n'.repeat(3000)` };
    for (const [name, text] of Object.entries(cases)) {
      const ms = await deliverTime(page, text);
      assert.ok(ms < 1500, `${name}: ${ms} ms`);
      assert.ok(await q(page, "all('.pending .long-part').length") > 4, `${name}: in parts`);
      await q(page, "window.familiarTranscript.removeDelivery('c1')");
    }
    const text = `${'word `a` and\n'.repeat(600)}${F}js\nconst b = 1;\n${F}`;
    await deliver(page, text);
    await page.waitFor("document.querySelector('.pending .long-part figure.code [class^=hljs]')", { what: 'the colours in a part' });
    await q(page, "getSelection().selectAllChildren($('.pending .bubble-text'))");
    await page.waitFor("document.querySelectorAll('.pending code.inline').length === 600", { what: 'every part' });
    assert.equal(await q(page, 'getSelection().toString()'), text);
    await assertClean(page);
  } finally {
    await done();
  }
});

test('a queue row of tens of thousands of blocks or spans is drawn at once', { skip }, async () => {
  const { page, done } = await open((t) => t.user('hello'));
  try {
    for (const [id, text] of [['a', `${F}\n${F}\n`.repeat(20000)], ['b', '`a` '.repeat(40000)], ['c', 'a `b`\n'.repeat(20000)]]) {
      const from = Date.now();
      await page.post({ type: 'queue.items', items: [{ id, text, files: [] }] });
      await page.waitFor(`document.querySelector('.qi[data-id="${id}"]')`, { what: 'the row', ms: 30000 });
      assert.ok(Date.now() - from < 2000, `${id}: ${Date.now() - from} ms`);
    }
    assert.match(await q(page, "$('.qi-text').textContent"), /^a b a b /);
  } finally {
    await done();
  }
});

test('blank lines of a block and blanks around a path in a span are drawn and copied', { skip }, async () => {
  const blank = `a\n${F}\n\n${F}\nb`;
  const tail = `${F}\nx\n\n${F}`;
  const spaced = 'x ` src/a.js` y';
  const { page, done } = await open((t) => { t.user(blank); t.text('ok'); t.user(tail); t.text('ok'); t.user(spaced); });
  try {
    const boxes = '.tx-item.user .bubble-text';
    const copies = await q(page, `all('${boxes}').map((b) => { getSelection().selectAllChildren(b); return getSelection().toString(); })`);
    assert.deepEqual(copies, [blank, tail, spaced]);
    const [one, two] = await q(page, "all('.user .code-body code').map((c) => { const r = document.createRange(); r.selectNodeContents(c); return Math.round(c.parentElement.getBoundingClientRect().height); })");
    assert.equal(two - one, 18, 'the block of one blank line is one line high, the other two');
    assert.ok(one >= 18 + 16);
    assert.deepEqual(await q(page, "(() => { const c = all('.user code.inline').pop(); return [c.textContent, c.querySelector('.fpath').dataset.path]; })()"), [' src/a.js', 'src/a.js']);
  } finally {
    await done();
  }
});

test('control characters of a huge block are shown as tokens and copied as typed: the button, a selection and a part of one', { skip }, async () => {
  const code = `\u001b[32m <U+001B> "ok" \u0000 \u200b end\n`.repeat(2500);
  const text = `${F}txt\n${code}${F}`;
  for (const item of ['.user', '.reply']) {
    const { page, stand, done } = await open((t) => { if (item === '.user') t.user(text); else t.text(text); });
    try {
      await page.waitFor(`document.querySelector('${item} .code-chunk')`, { what: 'the block' });
      if (item === '.user') await q(page, "$('.bubble-chev').click()");
      assert.ok((await q(page, `$('${item} .code-chunk').textContent`)).startsWith('<U+001B>[32m <U+001B> "ok" <U+0000> <U+200B> end\n'), item);
      const copyOf = (range) => q(page, `(() => { const r = document.createRange(); const code = $('${item} .code-body code'); ${range}; const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        const data = new DataTransfer(); code.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true })); return data.getData('text/plain') || s.toString(); })()`);
      assert.equal((await copyOf('r.selectNodeContents(code)')).trimEnd(), code.trimEnd(), `${item}: the whole block`);
      const part = "const w = document.createTreeWalker(code, 4); let n = w.nextNode(); while (!n.data.includes('[32m')) n = w.nextNode(); r.setStart(n, n.data.indexOf('[32m')); r.setEnd(n, n.data.indexOf('end'))";
      assert.equal(await copyOf(part), '[32m <U+001B> "ok" \u0000 \u200b ', `${item}: a part of a chunk`);
      await q(page, `$('${item} .code-copy').click()`);
      await page.waitFor(`document.querySelector('${item} .code-copy[data-state="ok"]')`, { what: 'the check mark' });
      assert.equal(stand.calls.clips.at(-1).trimEnd(), code.trimEnd(), `${item}: the button`);
    } finally {
      await done();
    }
  }
});

/** What Ctrl+C of a selection of the whole element copies, once every part of it is drawn. */
async function copied(page, selector) {
  await q(page, `getSelection().selectAllChildren($(${JSON.stringify(selector)}))`);
  await page.waitFor(`[...document.querySelectorAll('${selector} .long-part')].every((e) => e.childNodes.length)`, { what: 'every part' });
  return q(page, `(() => { const data = new DataTransfer(); $(${JSON.stringify(selector)}).dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true })); return data.getData('text/plain') || getSelection().toString(); })()`);
}

test('a line of more code than one part holds is copied as one line, stays quoted, and opens nothing where it is cut', { skip }, async () => {
  const line = '`a` '.repeat(600).trimEnd();
  const texts = [`x\n${line}\ny`, `> ${line}\nreply`, `${'`a`'.repeat(250)}> not a quote ${line}`];
  const { page, done } = await open((t) => t.user('hello'));
  try {
    for (const [n, text] of texts.entries()) {
      await deliver(page, text);
      assert.equal(await copied(page, '.pending .bubble-text'), text, `text ${n}`);
      assert.ok(await q(page, "all('.pending .long-part').length") > 2);
      const quoted = await q(page, "all('.pending code.inline').filter((e) => e.closest('blockquote')).length");
      assert.equal(quoted, n === 1 ? 600 : 0, `text ${n}: quoted spans`);
      await q(page, "window.familiarTranscript.removeDelivery('c1')");
    }
  } finally {
    await done();
  }
});

test('a side question with tens of thousands of spans is drawn at once, in parts, every part when it is selected', { skip }, async () => {
  const { page, done } = await open((t) => t.user('hello'));
  try {
    const ask = (question) => page.post(protocol.message('sq.state', { open: true, items: [{ id: question.length, q: question, a: 'b', err: null }], pending: null, reason: null, undo: false }));
    for (const count of [10000, 40000]) {
      const from = Date.now();
      await ask('some `name` words\n'.repeat(count));
      await page.waitFor("document.querySelectorAll('.sq-question .long-part').length > 4", { what: 'the parts' });
      await page.frames();
      assert.ok(Date.now() - from < 2500, `${count}: ${Date.now() - from} ms`);
    }
    const text = `${'some `name` words\n'.repeat(600)}${F}js\nlet b;\n${F}`;
    await ask(text);
    await page.waitFor(`document.querySelectorAll('.sq-question .long-part').length === 3`, { what: 'the short question' });
    await page.waitFor("document.querySelector('.sq-question figure.code [class^=hljs]')", { what: 'the colours' });
    await copied(page, '.sq-question');
    assert.equal(await q(page, "all('.sq-question code.inline').length"), 600);
    await assertClean(page);
  } finally {
    await done();
  }
});
