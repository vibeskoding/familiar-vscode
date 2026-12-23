'use strict';
// Hostile replies that made the Markdown renderer do quadratic work (appsec, 2026-12-23): each input below took 1 to 9 s before the
// fix and takes milliseconds after it. The limits leave a large margin for a slow runner (FAMILIAR_BUDGET_FACTOR scales them). The
// address trim is also checked against marked's own loop, so the faster path changes no link.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Lexer } = require('marked');
const { createRenderer } = require('../../src/webview/markdown');
const { trimUrl, TABLE_CELLS } = require('../../src/webview/markdown-limits');
const { copy } = require('../../src/core/panel-copy');

const render = createRenderer((key, vars) => copy(key, vars));
const FACTOR = Number(process.env.FAMILIAR_BUDGET_FACTOR) || 1;
const LIMIT_MS = 500 * FACTOR;

const timed = (text) => {
  const start = process.hrtime.bigint();
  const html = render(text);
  return { html, ms: Number(process.hrtime.bigint() - start) / 1e6 };
};

/** marked's own trim: its back-pedal regex until nothing changes (O(length²); for the comparison only). */
function markedTrim(url) {
  const backpedal = new Lexer({ gfm: true }).tokenizer.rules.inline._backpedal;
  let before;
  let text = url;
  do {
    before = text;
    text = backpedal.exec(text)?.[0] ?? '';
  } while (before !== text);
  return text;
}

test('limits: a bare address is trimmed exactly as marked trims it', () => {
  const cases = ['https://a.b/c', 'https://a.b/c).', 'https://a.b/(c)', 'https://a.b/(c))', 'https://a.b/c&amp;', 'https://a.b/c&amp;.', 'https://a.b/x.&b;',
    'https://a.b/(c', 'https://a.b/c?!', 'www.a.b/"x"', 'https://a.b/&', 'https://a.b/&&a;', 'https://a.b/_*_', 'https://a.b/ü)', 'https://a.b/(&x;)', 'https://a.b/a;'];
  for (const url of cases) assert.equal(trimUrl(url), markedTrim(url), url);
  // Random addresses over the characters the regex treats specially.
  const alphabet = ['a', 'Z', '9', '(', ')', '&', ';', '.', ',', '?', '!', ':', '*', '_', "'", '"', '~', '/', '#', 'é'];
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let i = 0; i < 20000; i++) {
    let url = 'https://e.x/';
    const length = Math.floor(next() * 14);
    for (let j = 0; j < length; j++) url += alphabet[Math.floor(next() * alphabet.length)];
    assert.equal(trimUrl(url), markedTrim(url), url);
  }
});

test('limits: an address ending in thousands of punctuation marks is linked in linear time', () => {
  for (const tail of [')'.repeat(64000), '.)'.repeat(32000), '&a;'.repeat(21000)]) {
    const { html, ms } = timed(`see https://example.com/${tail}`);
    assert.ok(ms < LIMIT_MS, `${ms.toFixed(0)} ms for a tail of ${tail.slice(0, 3)}…`);
    assert.match(html, /data-url="https:\/\/example\.com\/"/);
  }
  assert.match(render('see https://example.com/a_(b)).'), /data-url="https:\/\/example\.com\/a_\(b\)"[^>]*>[^<]*<\/a>\)\./);
});

test('limits: a table whose header is far wider than its rows is shown as its source, under a note', () => {
  const header = (columns) => `|${'a|'.repeat(columns)}\n|${'-|'.repeat(columns)}\n`;
  const { html, ms } = timed(`${header(2000)}${'b\n'.repeat(2000)}`);
  assert.ok(ms < LIMIT_MS, `${ms.toFixed(0)} ms`);
  assert.doesNotMatch(html, /<table/);
  assert.match(html, /A table of 2000 columns and 2000 rows is too large to draw; here is its source\./);
  assert.match(html, /<figure class="code wrap" data-lang="markdown">[\s\S]*<code>\|a\|a\|/);
  // The source is all there: every row of the table is in the code box.
  assert.equal((html.match(/\nb/g) || []).length, 2000);
});

test('limits: tables up to the cell limit are drawn, one row more is source; text that is not a table stays text', () => {
  const columns = 1000;
  const table = (rows) => `|${'a|'.repeat(columns)}\n|${'-|'.repeat(columns)}\n${'b\n'.repeat(rows)}`;
  assert.equal(columns * 100, TABLE_CELLS);
  assert.match(render(table(100)), /<table>/);
  assert.match(render(table(101)), /too large to draw/);
  // A full table larger than the limit is content, not padding: drawn.
  const full = `|${'h|'.repeat(20)}\n|${'-|'.repeat(20)}\n${`|${'1|'.repeat(20)}\n`.repeat(6000)}`;
  assert.match(render(full), /<table>/);
  // Header and delimiter of different widths: marked does not see a table, and neither does the limit.
  const notTable = `|${'a|'.repeat(2000)}\n|-|\n${'b\n'.repeat(2000)}`;
  const html = render(notTable);
  assert.doesNotMatch(html, /<table|too large/);
  // Ordinary tables are unchanged.
  assert.match(render('| a | b |\n|---|---|\n| 1 | 2 |'), /<table><thead><tr><th class="align-center">a<\/th>/);
});

test('limits: plain text cut into many pieces is lexed in linear time', () => {
  const inputs = {
    'open brackets': '[a'.repeat(32000), 'open images': '![['.repeat(21000), underscores: '_a'.repeat(32000),
    paragraphs: 'a\n\n'.repeat(43000), 'interrupted paragraphs': 'a\n# h\n'.repeat(21000), 'quoted paragraphs': '> a\n>\n'.repeat(21000),
  };
  for (const [name, text] of Object.entries(inputs)) {
    const { ms } = timed(text);
    assert.ok(ms < LIMIT_MS, `${name}: ${ms.toFixed(0)} ms`);
  }
});

test('limits: thousands of footnotes are numbered in linear time, in order of first use', () => {
  const n = 30000;
  let text = '';
  for (let i = 0; i < n; i++) text += `[^${i}] `;
  text += '[^0]\n\n';
  for (let i = 0; i < n; i++) text += `[^${i}]: x\n`;
  const { html, ms } = timed(text);
  assert.ok(ms < 3 * LIMIT_MS, `${ms.toFixed(0)} ms`);
  assert.match(html, /data-fn="29999"[^>]*>30000<\/a>/);
  assert.match(html, /data-fn="0"[^>]*>1<\/a><\/sup><\/p>/);
});

test('limits: a long run of spaces with no line break after it is searched once', () => {
  for (const text of [`a${' '.repeat(64000)}b`, `${' '.repeat(4000)}x`.repeat(16), `a${' '.repeat(64000)}$x$ and  \nnext $y$`]) {
    const { html, ms } = timed(text);
    assert.ok(ms < LIMIT_MS, `${ms.toFixed(0)} ms for ${text.length} characters`);
    if (text.includes('$x$')) assert.equal((html.match(/math-tex/g) || []).length, 2);
  }
});

test('limits: math and footnotes still cut a paragraph where a block starts, and a glued $ still is no formula', () => {
  assert.match(render('lead\n$$x$$\ntail'), /^<p>lead<\/p>\n<div class="math math-block">/);
  assert.match(render('text[^1]\n[^1]: note'), /<section class="footnotes">/);
  assert.doesNotMatch(render('US$5 and US$10$'), /math-tex/);
  assert.match(render('_a_ $x$ www.a.b $y$ a@b.co $z$'), /(?:math-tex[\s\S]*){3}/);
  assert.doesNotMatch(render('a$x$'), /math-tex/);
});

test('limits: an address ending in thousands of `;`, or in a long name before them, is trimmed in linear time', () => {
  for (const tail of [';'.repeat(64000), `&${'a'.repeat(32000)}${';'.repeat(32000)}`]) {
    const { html, ms } = timed(`see https://example.com/${tail}`);
    assert.ok(ms < LIMIT_MS, `${ms.toFixed(0)} ms for a tail of ${tail.slice(0, 3)}…`);
    assert.match(html, /data-url="https:\/\/example\.com\/"/);
  }
  for (const url of ['https://e.x/a;;;', 'https://e.x/&a;;', 'https://e.x/b&a1;', 'https://e.x/&;', 'https://e.x/&&a;']) assert.equal(trimUrl(url), markedTrim(url), url);
});

test('limits: many tables just under the limit share one budget per reply', () => {
  const table = (columns, rows) => `|${'a|'.repeat(columns)}\n|${'-|'.repeat(columns)}\n${'b\n'.repeat(rows)}`;
  for (const [columns, rows] of [[316, 316], [200, 400]]) {
    const { html, ms } = timed(Array.from({ length: 32 }, () => table(columns, rows)).join('\n'));
    assert.ok(ms < LIMIT_MS, `${columns} x ${rows}: ${ms.toFixed(0)} ms`);
    // The first table fits the budget and is drawn; the rest are source.
    assert.equal((html.match(/<table>/g) || []).length, 1, `${columns} x ${rows}`);
    assert.equal((html.match(/too large to draw/g) || []).length, 31);
  }
  // The budget is per reply: the next reply draws its table again, and full tables never spend it.
  assert.match(render(table(316, 316)), /<table>/);
  const full = `|${'h|'.repeat(20)}\n|${'-|'.repeat(20)}\n${`|${'1|'.repeat(20)}\n`.repeat(300)}`;
  assert.equal((render(Array.from({ length: 30 }, () => full).join('\n')).match(/<table>/g) || []).length, 30);
});
