'use strict';
// The Markdown renderer is the one place where transcript text becomes markup, so it is tested against hostile input: every tag
// and every attribute of the output must be on a closed list, no remote address may be loaded, and raw HTML must appear as text.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createRenderer, escapeHtml, langOf, tooDeep, TABLE_ROWS, MAX_NESTING } = require('../../src/webview/markdown');
const { copy } = require('../../src/core/panel-copy');

const render = createRenderer((key, vars) => copy(key, vars));

const ALLOWED_TAGS = new Set(['p', 'br', 'wbr', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'del', 'code', 'pre', 'a', 'ul', 'ol', 'li', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'div', 'figure', 'figcaption', 'span', 'button', 'svg', 'path', 'input', 'section', 'sup']);
const ALLOWED_ATTRS = new Set(['dir', 'data-digits', 'aria-haspopup', 'class', 'href', 'role', 'data-url', 'data-lang', 'data-md', 'data-act', 'data-rows', 'type', 'aria-label', 'aria-hidden', 'aria-expanded', 'title', 'hidden', 'start', 'width', 'height', 'viewBox', 'fill', 'focusable', 'd', 'disabled', 'checked', 'tabindex', 'data-fn', 'data-fn-id', 'data-fn-back', 'data-code', 'data-long', 'data-format', 'data-kind', 'aria-pressed', /* the outline icons of the header (panel-icons.js) */ 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'fill-rule', 'clip-rule']);

/** Every tag of `html` with its attributes; a `<` that does not start a well-formed tag fails the test. */
function tags(html) {
  const found = [];
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[a-zA-Z-]+(?:="[^"]*")?)*)\s*(\/?)>/g;
  let last = 0;
  let m;
  while ((m = re.exec(html))) {
    assert.ok(!/[<]/.test(html.slice(last, m.index).replace(/&lt;/g, '')), `a raw < outside a tag: ${html.slice(last, m.index).slice(-60)}`);
    last = re.lastIndex;
    found.push({ name: m[2], close: m[1] === '/', attrs: [...m[3].matchAll(/\s+([a-zA-Z-]+)(?:="([^"]*)")?/g)].map((a) => [a[1], a[2]]) });
  }
  assert.ok(!/[<]/.test(html.slice(last)), 'a raw < after the last tag');
  return found;
}

function assertClosedList(html) {
  for (const tag of tags(html)) {
    assert.ok(ALLOWED_TAGS.has(tag.name), `tag ${tag.name} is not allowed in: ${html.slice(0, 200)}`);
    for (const [name, value] of tag.attrs) {
      assert.ok(ALLOWED_ATTRS.has(name), `attribute ${name} is not allowed on ${tag.name}`);
      assert.ok(!/^on/i.test(name), `an event handler: ${name}`);
      if (name === 'href') assert.equal(value, '#', 'an anchor never navigates by itself');
      if (name === 'data-url') assert.match(value, /^(https?:\/\/|mailto:)/, 'only a checked address is carried');
    }
  }
  assert.ok(!/<(img|iframe|script|style|link|object|embed|svg[^>]*onload)/i.test(html.replace(/<svg class="icon"[^>]*>/g, '')), 'no remote-loading or active element');
}

const HOSTILE = [
  '<script>alert(1)</script>',
  'text <img src=x onerror=alert(1)> more',
  '![alt](https://evil.test/track.png)',
  '![](javascript:alert(1))',
  '<iframe src="https://evil.test"></iframe>',
  '[click](javascript:alert(1))',
  '[click](JAVASCRIPT:alert(1))',
  '[click](  javascript:alert(1))',
  '[click](data:text/html;base64,PHNjcmlwdD4=)',
  '[click](vscode://anthropic.claude-code/open?x=1)',
  '[click](command:workbench.action.reloadWindow)',
  '[a](https://user:pw@evil.test/)',
  '[a](https://ok.test/x "title with \\" quote")',
  '<a href="javascript:alert(1)">x</a>',
  '<svg onload=alert(1)><circle/></svg>',
  '<style>body{display:none}</style>',
  '<details open ontoggle=alert(1)>',
  '`<img src=x onerror=alert(1)>`',
  '```html\n<script>alert(1)</script>\n```',
  '```"><img src=x onerror=alert(1)>\ncode\n```',
  '```js onload=alert(1)\ncode\n```',
  '| a | b |\n|---|---|\n| <script>alert(1)</script> | [x](javascript:alert(1)) |',
  '# <img src=x onerror=alert(1)>',
  '> <b onmouseover=alert(1)>quote</b>',
  '- [ ] <input onfocus=alert(1) autofocus>',
  '<https://ok.test/a?b=1&c=2>',
  '<javascript:alert(1)>',
  '&lt;script&gt;alert(1)&lt;/script&gt; &#60;script&#62;',
  '\u202e<script>alert(1)</script>',
  '<!-- comment --><script>alert(1)</script>',
  '[ref]: javascript:alert(1)\n\n[x][ref]',
  '<math><mi xlink:href="javascript:alert(1)">x</mi></math>',
];

test('hostile input: every tag and attribute of the output is on the closed list, with no remote load and no event handler', () => {
  for (const source of HOSTILE) assertClosedList(render(source));
});

test('raw HTML is shown as literal text, never as markup', () => {
  const html = render('Hello <b>bold</b> and <script>alert(1)</script>');
  assert.match(html, /&lt;b&gt;bold&lt;\/b&gt;/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script/i);
});

test('an image is never loaded: its alt text is shown', () => {
  const html = render('![diagram of the flow](https://evil.test/p.png)');
  assert.doesNotMatch(html, /<img|src=/);
  assert.match(html, /diagram of the flow/);
});

test('links: http, https and mailto become inert anchors with the checked address; anything else is only its text', () => {
  const ok = render('[x](https://a.test/p?q=1&r=2)');
  assert.match(ok, /<a class="link" href="#" role="link" title="https:\/\/a\.test\/p\?q=1&amp;r=2" data-url="https:\/\/a\.test\/p\?q=1&amp;r=2">x<\/a>/);
  assert.match(render('[m](mailto:a@b.test)'), /data-url="mailto:a@b\.test"/);
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'https://u:p@a.test/']) {
    const html = render(`[label](${bad})`);
    assert.doesNotMatch(html, /<a /, bad);
    assert.match(html, /label/);
  }
});

test('code: the fence word is a plain word or nothing; the code is escaped; the copy button names itself', () => {
  assert.equal(langOf('js'), 'js');
  assert.equal(langOf('JS title="x"'), 'js');
  assert.equal(langOf('"><img'), '');
  assert.equal(langOf(''), '');
  assert.equal(langOf('x'.repeat(25)), '');
  const html = render('```js\nlet a = "<b>" && 1;\n```');
  assert.match(html, /<figure class="code wrap" data-lang="js">/);
  assert.match(html, /let a = &quot;&lt;b&gt;&quot; &amp;&amp; 1;/);
  assert.match(html, /aria-label="Copy code"/);
  assert.match(render('```\nplain\n```'), /<figure class="code wrap"><figcaption/);
});

test('a mermaid fence is a diagram figure with its source as escaped text and no copy button of its own yet', () => {
  const html = render('```mermaid\ngraph TD; A-->B;\n```');
  assert.match(html, /<figure class="diagram"[^>]*><pre class="diagram-source"><code>graph TD; A--&gt;B;<\/code><\/pre><\/figure>/);
  assert.doesNotMatch(html, /class="code wrap"/);
});

test('a mermaid fence that is still open (a streaming reply, a cut message) is marked data-open; a closed one, with backticks or tildes, is not', () => {
  assert.match(render('```mermaid\ngraph TD; A-->B;'), /<figure class="diagram" data-lang="mermaid" data-open>/);
  assert.match(render('text\n\n```mermaid\ngraph TD;\n``'), /<figure class="diagram" data-lang="mermaid" data-open>/);
  assert.doesNotMatch(render('```mermaid\ngraph TD; A-->B;\n```'), /data-open/);
  assert.doesNotMatch(render('~~~mermaid\ngraph TD;\n~~~'), /data-open/);
  assert.doesNotMatch(render('````mermaid\ngraph TD;\n```\n````'), /data-open/);
  assert.match(render('````mermaid\ngraph TD;\n```'), /data-open/, 'a shorter fence does not close it');
  assert.doesNotMatch(render('```mermaid\n```'), /data-open/, 'an empty closed fence');
});

test('fenceClosed: the closing line needs the opening character, at least its length and nothing after it', () => {
  const { fenceClosed } = require('../../src/webview/markdown');
  assert.equal(fenceClosed('```mermaid\nA\n```'), true);
  assert.equal(fenceClosed('```mermaid\nA\n```\n'), true);
  assert.equal(fenceClosed('```mermaid\nA\n~~~'), false);
  assert.equal(fenceClosed('```mermaid\nA\n``` x'), false);
  assert.equal(fenceClosed('```mermaid'), false);
  assert.equal(fenceClosed(''), false);
  assert.equal(fenceClosed(undefined), false);
});

test('a paragraph that is one bold phrase is a lead-in line; bold inside a longer line or with other text is not', () => {
  assert.equal(render('**Lead in**'), '<p class="lead-in"><strong>Lead in</strong></p>\n');
  assert.equal(render('**Lead in** and more'), '<p><strong>Lead in</strong> and more</p>\n');
  assert.equal(render('**a** **b**'), '<p><strong>a</strong> <strong>b</strong></p>\n');
  assert.equal(render('_not bold_'), '<p><em>not bold</em></p>\n');
});

test('inline code is escaped and keeps its class', () => {
  assert.match(render('use `a < b && c`'), /<code class="inline">a &lt; b &amp;&amp; c<\/code>/);
});

test('TRN-A2 and TL F-10: a table of 50 body rows draws all of them and no Show all; 51 draw 50 and keep the rest as text (no DOM) behind Show all 51 rows', () => {
  const table = (n) => `| h1 | h2 |\n|---|--:|\n${Array.from({ length: n }, (_, i) => `| r${i} | ${i} |`).join('\n')}\n`;
  const at50 = render(table(TABLE_ROWS));
  assert.equal((at50.match(/<tr/g) || []).length, TABLE_ROWS + 1, 'header plus 50 rows');
  assert.doesNotMatch(at50, /table-more|class="extra"|data-more/);
  const at51 = render(table(TABLE_ROWS + 1));
  assert.equal((at51.match(/<tr/g) || []).length, TABLE_ROWS + 1, 'still 50 body rows in the markup');
  assert.match(at51, /data-act="table-more" data-rows="51" data-more="&lt;tr class=&quot;extra&quot;&gt;[^"]*r50[^"]*" aria-expanded="false">Show all 51 rows</);
  const big = render(table(10000));
  assert.equal((big.match(/<tr/g) || []).length, TABLE_ROWS + 1, 'a table of 10,000 rows adds no more elements than one of 51');
  assert.match(big, /Show all 10000 rows/);
});

test('a table carries its whole Markdown source for Copy as Markdown, escaped in the attribute, and keeps its alignment', () => {
  const html = render('| a | b |\n|:-:|--:|\n| "1" | <x> |\n');
  assert.match(html, /data-md="\| a \| b \|\n\|:-:\|--:\|\n\| &quot;1&quot; \| &lt;x&gt; \|"/);
  assert.match(html, /<th class="align-center">a<\/th><th class="align-right">b<\/th>/);
  assert.match(html, /<button type="button" class="icon-button table-copy" data-act="table-copy" aria-label="Copy table" title="Copy table">/);
});

test('ordinary Markdown still works: lists, nested lists, emphasis, quotes, headings, task items as text', () => {
  const html = render('# T\n\n- a\n  - b\n- **c** *d* ~~e~~\n\n> q\n\n1. one\n2. two\n\n- [x] done\n- [ ] todo');
  assert.match(html, /<h1>T<\/h1>/);
  assert.match(html, /<ul dir="auto">\n<li>a<ul dir="auto">\n<li>b<\/li>/);
  assert.match(html, /<strong>c<\/strong> <em>d<\/em> <del>e<\/del>/);
  assert.match(html, /<blockquote dir="auto">/);
  assert.match(html, /<ol dir="auto">/);
  assert.match(html, /<li class="task"><input type="checkbox" class="task-box" disabled checked>done<\/li>/);
  assert.match(html, /<li class="task"><input type="checkbox" class="task-box" disabled>todo<\/li>/);
  assertClosedList(html);
});

test('an image is never loaded and never linked: remote, data: and javascript: addresses all give muted alt text only', () => {
  for (const source of ['![x](https://evil.test/p.png)', '![x](data:image/png;base64,AAAA)', '![x](javascript:alert(1))', '![x](https://evil.test/p.png "t")', '![x][r]\n\n[r]: https://evil.test/p.png']) {
    const html = render(source);
    assert.match(html, /<span class="image-alt">x<\/span>/, source);
    assert.doesNotMatch(html, /<img|<a |data-url|src=|evil\.test|data:image/, source);
    assertClosedList(html);
  }
  assert.match(render('![](https://evil.test/p.png)'), /<span class="image-alt">https:\/\/evil\.test\/p\.png<\/span>/, 'no alt text: the address is shown as text, not loaded');
});

test('raw HTML image tags are shown as literal text, never as elements', () => {
  for (const source of ['<img src="https://evil.test/p.png">', 'a <img src=x onerror=alert(1)> b', '<picture><source srcset="https://evil.test/p.png"></picture>']) {
    const html = render(source);
    assert.doesNotMatch(html, /<img|<picture|<source/i, source);
    assert.match(html, /&lt;(img|picture)/, source);
    assertClosedList(html);
  }
});

test('footnotes: a reference with a note is a numbered link, notes follow in order of first use; one without a note stays text', () => {
  const html = render('B[^b] then A[^a] and B again[^b] and lost[^zz].\n\n[^a]: Note **A**.\n[^b]: Note B\n    continued.\n');
  assert.match(html, /B<sup class="fn-ref"><a class="link fn-link" href="#" role="link" data-fn="b" aria-label="Footnote 1" title="Footnote 1">1<\/a><\/sup>/);
  assert.match(html, /A<sup class="fn-ref"><a [^>]*data-fn="a"[^>]*>2<\/a>/);
  assert.equal((html.match(/data-fn="b"/g) || []).length, 2);
  assert.match(html, /lost\[\^zz\]/);
  assert.match(html, /<section class="footnotes"><ol><li data-fn-id="b" tabindex="-1">Note B\s*continued\.\s*<a class="link fn-back"[^>]*data-fn-back="b"[^>]*>/);
  assert.ok(html.indexOf('data-fn-id="b"') < html.indexOf('data-fn-id="a"'));
  assert.doesNotMatch(html, /\[\^a\]:/);
  assertClosedList(html);
  assert.doesNotMatch(render('plain text [^1]'), /footnotes|fn-ref/);
});

test('footnotes: state does not leak between renders, and hostile names stay escaped', () => {
  render('x[^1]\n\n[^1]: one');
  assert.doesNotMatch(render('no notes here'), /footnotes/);
  const html = render('x[^"><img]\n\n[^"><img]: n');
  assertClosedList(html);
});

test('empty and odd input never throws; Unicode passes through; escapeHtml covers the five characters', () => {
  assert.equal(render(''), '');
  assert.doesNotThrow(() => render('\u0000\u0001 ```'));
  assert.match(render('héllo 世界 \u{1F600}'), /héllo 世界 \u{1F600}/u);
  assert.equal(escapeHtml(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;');
});

test('appsec F-1: a reply that would overflow the parser (thousands of nested quote marks) is shown as plain escaped text, never thrown', () => {
  for (const source of ['> '.repeat(5000), '- '.repeat(5000), '> - '.repeat(3000), `${' '.repeat(300)}x`, '1. '.repeat(4000)]) {
    let html;
    assert.doesNotThrow(() => { html = render(source); }, source.slice(0, 12));
    assert.match(html, /^<p class="md-fallback">/);
    assertClosedList(html);
  }
  assert.match(render('> '.repeat(5000)), /&gt; &gt; &gt;/);
});

test('appsec F-1: an exception inside the parser also falls back to escaped text (any failure of one reply leaves the rest drawn)', () => {
  const failing = createRenderer((k) => k, { parse: () => { throw new RangeError('Maximum call stack size exceeded'); } });
  assert.equal(failing('some **text** <b>x</b>'), '<p class="md-fallback">some **text** &lt;b&gt;x&lt;/b&gt;</p>\n');
});

test('nesting within the limit still parses (32 levels of quotes, a normal nested list)', () => {
  assert.match(render('> '.repeat(MAX_NESTING) + 'x'), /<blockquote dir="auto">/);
  assert.match(render('- a\n  - b\n    - c'), /<ul dir="auto">/);
  assert.equal(tooDeep('> '.repeat(MAX_NESTING)), false);
  assert.equal(tooDeep('> '.repeat(MAX_NESTING + 1)), true);
});

test('appsec F-5: a link carries its real destination in its title (the normalised address, an internationalised host as punycode)', () => {
  const html = render('[https://github.com/org/repo](https://github.example-login.test/x) and [apple](https://\u0430pple.com/)');
  assert.match(html, /title="https:\/\/github\.example-login\.test\/x" data-url="https:\/\/github\.example-login\.test\/x">https:\/\/github\.com\/org\/repo<\/a>/);
  assert.match(html, /title="https:\/\/xn--pple-43d\.com\/"/);
});

test('file links: paths in prose, chips, headings, lists and cells go to the files seam; fences, links and images do not', () => {
  const files = { html: (hit, orig, chip) => `<F${chip ? ' chip' : ''} p="${hit.path}">${orig}</F>` };
  const render = createRenderer((k) => k, { files });
  const html = render([
    '# See src/a.js',
    '',
    'Edit src/b.js:3, `src/c.js` and `npm run x`; not 1.2.3.',
    '',
    '- item docs/d.md',
    '',
    '| f |',
    '|---|',
    '| src/e.js |',
    '',
    '```',
    'src/fence.js',
    '```',
    '',
    '[label src/link.js](https://example.test) then src/after.js',
    '',
    '![src/image.png](x.png)',
  ].join('\n'));
  // A cell may break after a slash (`<wbr>`): no character of its text.
  assert.ok(html.includes('src/<wbr>e.js'));
  const found = [...html.replaceAll('<wbr>', '').matchAll(/<F( chip)? p="([^"]+)">([^<]+)<\/F>/g)].map((m) => [Boolean(m[1]), m[2], m[3]]);
  assert.deepEqual(found, [[false, 'src/a.js', 'src/a.js'], [false, 'src/b.js', 'src/b.js:3'], [true, 'src/c.js', 'src/c.js'], [false, 'docs/d.md', 'docs/d.md'], [false, 'src/e.js', 'src/e.js'], [false, 'src/after.js', 'src/after.js']]);
  assert.ok(html.includes('<code class="inline">npm run x</code>'));
  assert.ok(html.includes('src/fence.js') && !html.includes('p="src/fence.js"'));
});

test('character references: outside code each is its character, once; code, an unknown name and a bare ampersand stay as written; nothing becomes markup', () => {
  const inner = (source) => render(source).trim().replace(/^<p>|<\/p>$/g, '');
  const cases = [
    ['a &amp; b', 'a &amp; b'], ['&lt;tag&gt;', '&lt;tag&gt;'], ['&#8364;&#x20AC;', '\u20ac\u20ac'], ['&nbsp;x', '\u00a0x'], ['&copy; 2026', '&copy; 2026'], ['&quot;&apos;', '&quot;&#39;'],
    ['&amp;copy;', '&amp;copy;'], ['&amp;lt;', '&amp;lt;'], ['&#0;&#xD800;&#9999999;', '\ufffd\ufffd\ufffd'],
    ['`&amp;`', '<code class="inline">&amp;amp;</code>'], ['AT&T, R&D; a&b', 'AT&amp;T, R&amp;D; a&amp;b'], ['&copy', '&amp;copy'],
    ['&#60;img src=x onerror=alert(1)&#62;', '&lt;img src=x onerror=alert(1)&gt;'], ['&lt;script&gt;alert(1)&lt;/script&gt;', '&lt;script&gt;alert(1)&lt;/script&gt;'],
  ];
  for (const [source, html] of cases) {
    assert.equal(inner(source), html, source);
    assertClosedList(render(source));
  }
  assert.match(render('[x](https://a.test/?p=1&amp;q=2)'), /data-url="https:\/\/a\.test\/\?p=1&amp;q=2"/, 'an address holds the character, escaped once');
  assert.doesNotMatch(render('[x](&#106;avascript:alert(1))'), /data-url/);
  const files = { html: (hit, orig) => `<F p="${hit.path}">${orig}</F>` };
  assert.match(createRenderer((k) => k, { files })('see &lt;src/a.js&gt;'), /&lt;<F p="src\/a\.js">src\/a\.js<\/F>&gt;/, 'a path between references is found');
  assert.ok(createRenderer((k) => k, { verbatim: true })('a &amp; b').includes('&amp;amp;'), 'a plan shows its source');
  const long = '&amp;&copy;'.repeat(50000);
  const started = Date.now();
  render(long);
  assert.ok(Date.now() - started < 3000, 'linear');
});

test('a numbered list says how many digits its longest number has, from three on', () => {
  const digits = (source) => (/<ol[^>]*data-digits="(\d+)"/.exec(render(source)) || [])[1];
  assert.deepEqual(['1. a', '99. a', '99. a\n100. b', '999. a', '999. a\n1000. b', '10000. a', '999999999. a\n1. b', '- a'].map(digits), [undefined, undefined, '3', '3', '4', '5', '10', undefined]);
  assert.match(render('5. a'), /<ol start="5" dir="auto">/);
});

test('file links: without the seam the output is the same as before', () => {
  assert.ok(!createRenderer((k) => k)('Edit src/b.js and `src/c.js`').includes('fpath'));
});
