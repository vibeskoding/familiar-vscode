'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { columnAlignment, CATEGORY_MAX } = require('../../src/webview/table-columns');
const { createRenderer } = require('../../src/webview/markdown');

const align = (header, ...values) => columnAlignment(header, values);

test('numbers and amounts go to the end, whatever their currency, unit, sign or parentheses', () => {
  for (const value of ['1', '-3', '1,204', '1.204', '12,345.67 USD', 'USD 12.00', 'Rp 1.000', '$5', '99.9%', '(1,200)', '(3.00) USD', '~8 ms', '>= 3'.replace('>= ', '≥'), '4 KiB', '-1.5 MB/s', '2×']) {
    assert.equal(align('Value', value), 'right', value);
  }
  assert.equal(align('Value', '1', '', '—', 'n/a', '2'), 'right', 'blank cells decide nothing');
});

test('a column with one cell that is not a number is not right aligned', () => {
  for (const value of ['1 of 4', '6a59721b', 'v1.2', '12 files changed', '3 then 4', '1,2,three']) assert.notEqual(align('Value', '1', value), 'right', value);
});

test('short categorical values, ids, dates and times are centred', () => {
  assert.equal(align('kind', 'bg', 'bg', 'interactive'), 'center');
  assert.equal(align('state', 'idle / blocked', 'busy'), 'center');
  assert.equal(align('Ready', 'yes', 'no'), 'center');
  assert.equal(align('When', '2026-12-23', '2026-12-23 05:08 +07:00'), 'center');
  assert.equal(align('At', '05:08', '17:30'), 'center');
  assert.equal(align('Ref', 'c6e0b4f4', 'Q-D1'), 'center');
  assert.equal(align('id', '— (pid 3427493)', 'fb4c5565'), 'center');
  assert.equal(align('PID', '3427493', '12'), 'center', 'digits under an id header are labels');
  assert.equal(align('Mode', 'auto', 'ask', 'auto'), 'center', 'repeating short values are a category');
});

test('prose, names and paths stay at the start', () => {
  assert.equal(align('name', 'edot/ap', 'spk12-bash'), '');
  assert.equal(align('Owner', 'alice', 'bob'), '', 'distinct words are names');
  assert.equal(align('cwd (relative)', 'vibes', 'vibes'), '');
  assert.equal(align('Where', 'src/a.js', 'src/a.js'), '');
  assert.equal(align('Where', '~/x', '~/x'), '');
  assert.equal(align('Change', 'Wrap long cells', 'ok'), '');
  assert.equal(align('state', 'x'.repeat(CATEGORY_MAX + 1)), '', 'one over the category length');
  assert.equal(align('state', 'x'.repeat(CATEGORY_MAX)), 'center', 'at the category length');
  assert.equal(align('Empty', '', '-'), '');
});

test('a long adversarial cell is classified in linear time', () => {
  const started = Date.now();
  for (const value of [`${'1,'.repeat(20000)}x`, `${'1 '.repeat(20000)}x`, `${'1'.repeat(40000)}x`]) align('n', value);
  assert.ok(Date.now() - started < 1000);
});

test('the renderer marks each cell; an alignment written in the Markdown wins, over the centred header too', () => {
  const render = createRenderer((key) => key);
  const html = render('| n | state | text | forced |\n|---|---|---|:--|\n| 1 | **ok** | `a` long prose here | 5 |');
  const classes = [...html.matchAll(/<(t[hd])(?: class="([\w -]+)")?>/g)].map((m) => `${m[1]}:${(m[2] || '').replace('align-', '')}`);
  assert.deepEqual(classes, ['th:center', 'th:center', 'th:center', 'th:left', 'td:right', 'td:center', 'td:long', 'td:left'], 'only the prose cell may wrap');
  assert.match(html, /<span class="nb"><code class="inline">a<\/code><\/span>/, 'a short chip stays whole');
  assert.doesNotMatch(render('`a`'), /class="nb"/, 'only in cells');
  assert.match(render(`| a |\n|---|\n| \`${'x'.repeat(25)}\` |`), /<td class="long"><code class="inline">/, 'a long chip may break');
  assert.match(render('| a |\n|---|\n| `src/webview/a.js` |'), /<td><span class="nb"><code class="inline">src\/<wbr>webview\/<wbr>a\.js</, 'so does a short path; it may break after a slash');
  assert.match(render('| a |\n|---|\n| `src/webview/renderers/data.js` |'), /<td class="long"><span class="parts"><code class="inline">/, 'a long path breaks between its parts');
});
