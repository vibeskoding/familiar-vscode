'use strict';
// Which fenced block is rich text drawn as a document card (renderers/document): the fence word first; `text` and unlabeled content only when it is
// clearly prose. Node only: the drawn card is checked in test/page/copy-formats.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { documentKind } = require('../../../../src/webview/renderers/document/detect');
const { createRenderer } = require('../../../../src/webview/markdown');

const kind = (lang, text) => documentKind({ lang, info: lang, text });

const EMAIL = 'Subject: Your refund\n\nHi Dana,\n\nThank you for your patience. We approved your refund today.\n\nBest regards,\nSupport team';
const PROSE = 'Dear all,\n\nThe office closes at 17:00 on Friday. Please take your laptop home with you and switch off the lights.\n\nThanks,\nRio';
const HALO = 'Halo Budi,\n\nTerima kasih sudah menunggu dengan sabar. Pengembalian dana sudah kami setujui hari ini.\n\nSalam,\nTim';

test('the fence word decides first: email, letter and markdown are documents whatever they hold', () => {
  assert.equal(kind('email', 'x'), 'email');
  assert.equal(kind('letter', 'x'), 'letter');
  assert.equal(kind('markdown', '# A\n\n```js\n1\n```'), 'markdown');
  assert.equal(kind('md', ''), 'markdown');
});

test('text and txt are documents only when they are prose', () => {
  for (const word of ['text', 'txt']) {
    assert.equal(kind(word, PROSE), 'text', word);
    assert.equal(kind(word, HALO), 'text', word);
  }
  for (const code of [
    'error: connect ECONNREFUSED 127.0.0.1:5432\n    at TCPConnectWrap.afterConnect (node:net:1555:16)',
    '$ npm test\n> familiar@2.0.0 test\nAll of the tests of this package passed without any error today.',
    'src/\n├── core/\n│   └── model.js\n└── webview/',
    'const total = items.reduce((a, b) => a + b, 0);\nif (total > 10) { log(total); }',
    '2026-12-23T10:00:00Z INFO request id=4 status=200 took=3ms\n2026-12-23T10:00:01Z WARN retry id=5 status=503 took=9ms',
    '| a | b |\n|---|---|\n| 1 | 2 |',
    'key: value\nother: thing',
    'just a few words',
    '',
  ]) assert.equal(kind('text', code), undefined, JSON.stringify(code.slice(0, 40)));
});

test('unlabeled content is a document only when clearly prose, such as a Subject line or a greeting', () => {
  assert.equal(kind('', EMAIL), 'email');
  assert.equal(kind('', PROSE), 'letter');
  assert.equal(kind('', 'Subject: hello'), undefined, 'a header alone');
  assert.equal(kind('', 'The server restarted twice during the night. Nothing else was found in the logs of the host.'), undefined, 'prose without a sign of a message');
  assert.equal(kind('', 'Subject: x\n\nconst a = 1;\nexport default a;'), undefined);
});

test('another fence word is never a document, and an info string that is no plain word is left alone', () => {
  for (const word of ['js', 'bash', 'python', 'eml', 'mdx']) assert.equal(kind(word, EMAIL), undefined, word);
  assert.equal(documentKind({ lang: '', info: 'js:notes.js', text: EMAIL }), undefined);
});

test('the check of prose stays linear: blank and indented lines by the hundred thousand', () => {
  for (const text of ['    \n'.repeat(200000), '\n'.repeat(400000), `Hi you,\n${';    '.repeat(100000)}x`]) {
    const started = process.hrtime.bigint();
    assert.equal(kind('text', text), undefined);
    assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 1000, `${text.length} characters`);
  }
});

const render = createRenderer((key) => key);

test('a closed document fence is a card with a preview and its source; an open one stays a code box', () => {
  const html = render('```email\nSubject: <b>x</b>\n\nHello **there**\n```');
  assert.match(html, /<figure class="doc wrap" data-lang="email" data-doc="email" data-view="preview">/);
  assert.match(html, /<div class="md doc-preview">[\s\S]*<strong>there<\/strong>[\s\S]*<\/div><pre class="code-body doc-source"/);
  assert.doesNotMatch(html, /<b>x<\/b>/, 'raw HTML stays text');
  assert.match(render('```email\nSubject: x\n\nHello'), /<figure class="code wrap" data-lang="email">/);
});

test('a document inside a document stays a code box: the preview never recurses', () => {
  const html = render('````markdown\n```markdown\n# inner\n```\n````');
  assert.equal((html.match(/<figure class="doc /g) || []).length, 1);
  assert.match(html, /<figure class="code wrap" data-lang="markdown">/);
});
