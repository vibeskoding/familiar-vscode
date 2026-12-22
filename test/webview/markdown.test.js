'use strict';
// The Markdown renderer is the one place where transcript text becomes markup, so it is tested against hostile input: every tag
// and every attribute of the output must be on a closed list, no remote address may be loaded, and raw HTML must appear as text.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createRenderer, escapeHtml, langOf, TABLE_ROWS } = require('../../src/webview/markdown');
const { copy } = require('../../src/core/panel-copy');

const render = createRenderer((key, vars) => copy(key, vars));

const ALLOWED_TAGS = new Set(['p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'del', 'code', 'pre', 'a', 'ul', 'ol', 'li', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'div', 'figure', 'figcaption', 'span', 'button', 'svg', 'path']);
const ALLOWED_ATTRS = new Set(['class', 'href', 'role', 'data-url', 'data-lang', 'data-md', 'data-act', 'data-rows', 'type', 'aria-label', 'aria-hidden', 'aria-expanded', 'title', 'hidden', 'start', 'width', 'height', 'viewBox', 'fill', 'focusable', 'd']);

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
  assert.doesNotMatch(html, /<img|evil\.test/);
  assert.match(html, /diagram of the flow/);
});

test('links: http, https and mailto become inert anchors with the checked address; anything else is only its text', () => {
  const ok = render('[x](https://a.test/p?q=1&r=2)');
  assert.match(ok, /<a class="link" href="#" role="link" data-url="https:\/\/a\.test\/p\?q=1&amp;r=2">x<\/a>/);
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
  assert.match(html, /<figure class="code" data-lang="js">/);
  assert.match(html, /let a = &quot;&lt;b&gt;&quot; &amp;&amp; 1;/);
  assert.match(html, /aria-label="Copy code"/);
  assert.match(render('```\nplain\n```'), /<figure class="code"><figcaption/);
});

test('a mermaid fence is a diagram figure with its source as escaped text and no copy button of its own yet', () => {
  const html = render('```mermaid\ngraph TD; A-->B;\n```');
  assert.match(html, /<figure class="diagram"[^>]*><pre class="diagram-source"><code>graph TD; A--&gt;B;<\/code><\/pre><\/figure>/);
  assert.doesNotMatch(html, /class="code"/);
});

test('inline code is escaped and keeps its class', () => {
  assert.match(render('use `a < b && c`'), /<code class="inline">a &lt; b &amp;&amp; c<\/code>/);
});

test('TRN-A2: a table of 50 body rows draws all of them and no Show all; 51 draw 50 and offer Show all 51 rows (TABLE_ROWS boundary)', () => {
  const table = (n) => `| h1 | h2 |\n|---|--:|\n${Array.from({ length: n }, (_, i) => `| r${i} | ${i} |`).join('\n')}\n`;
  const at50 = render(table(TABLE_ROWS));
  assert.equal((at50.match(/<tr/g) || []).length, TABLE_ROWS + 1, 'header plus 50 rows');
  assert.doesNotMatch(at50, /table-more|class="extra"/);
  const at51 = render(table(TABLE_ROWS + 1));
  assert.equal((at51.match(/<tr class="extra" hidden>/g) || []).length, 1);
  assert.match(at51, /data-act="table-more" data-rows="51" aria-expanded="false">Show all 51 rows</);
  const at120 = render(table(120));
  assert.equal((at120.match(/<tr class="extra" hidden>/g) || []).length, 70);
  assert.match(at120, /Show all 120 rows/);
});

test('a table carries its whole Markdown source for Copy as Markdown, escaped in the attribute, and keeps its alignment', () => {
  const html = render('| a | b |\n|:-:|--:|\n| "1" | <x> |\n');
  assert.match(html, /data-md="\| a \| b \|\n\|:-:\|--:\|\n\| &quot;1&quot; \| &lt;x&gt; \|"/);
  assert.match(html, /<th class="align-center">a<\/th><th class="align-right">b<\/th>/);
  assert.match(html, /<span>Copy as Markdown<\/span>/);
});

test('ordinary Markdown still works: lists, nested lists, emphasis, quotes, headings, task items as text', () => {
  const html = render('# T\n\n- a\n  - b\n- **c** *d* ~~e~~\n\n> q\n\n1. one\n2. two\n\n- [x] done\n- [ ] todo');
  assert.match(html, /<h1>T<\/h1>/);
  assert.match(html, /<ul>\n<li>a<ul>\n<li>b<\/li>/);
  assert.match(html, /<strong>c<\/strong> <em>d<\/em> <del>e<\/del>/);
  assert.match(html, /<blockquote>/);
  assert.match(html, /<ol>/);
  assert.match(html, /\[x\] done/);
  assert.match(html, /\[ \] todo/);
});

test('empty and odd input never throws; Unicode passes through; escapeHtml covers the five characters', () => {
  assert.equal(render(''), '');
  assert.doesNotThrow(() => render('\u0000\u0001 ```'));
  assert.match(render('héllo 世界 \u{1F600}'), /héllo 世界 \u{1F600}/u);
  assert.equal(escapeHtml(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;');
});
