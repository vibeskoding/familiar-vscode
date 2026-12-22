'use strict';
// Which text is math: true and false positives of the delimiters, in the matchers and through the reply renderer.
const test = require('node:test');
const assert = require('node:assert/strict');
const { matchInline, matchBlock, bodyOf } = require('../../../../src/webview/renderers/math/syntax');
const { createRenderer } = require('../../../../src/webview/markdown');

const render = createRenderer((key) => key);
const formulas = (md) => [...render(md).matchAll(/<code class="math-tex">([\s\S]*?)<\/code>/g)].map((m) => m[1]);

test('math: each delimiter is found, with its source kept whole', () => {
  const cases = [
    ['a $x$ b', ['$x$']], ['($x$), $y_1$.', ['$x$', '$y_1$']], ['$E = mc^2$', ['$E = mc^2$']], ['$100$ items', ['$100$']],
    ['$2 x + 3$', ['$2 x + 3$']], ['$(x+1)^2$', ['$(x+1)^2$']], ['**$a$** and *$b$*', ['$a$', '$b$']], ['so \\(a^2\\) holds', ['\\(a^2\\)']],
    ['inline $$a+b$$ here', ['$$a+b$$']], ['$$\n\\sum_{i=1}^n i\n= 1\n$$', ['$$\n\\sum_{i=1}^n i\n= 1\n$$']], ['text\n\\[\nx^2 \\\\[2pt]\n\\]\nmore', ['\\[\nx^2 \\\\[2pt]\n\\]']],
    ['- item $α+β$ ✓ 数', ['$α+β$']], ['| a |\n|---|\n| $x$ |', ['$x$']], ['$\\$5 + x$', ['$\\$5 + x$']],
    ['x~y $a$ a_b $b$ no! $c$ [l] $d$ <t> $e$ `c` \\(f^2\\)', ['$a$', '$b$', '$c$', '$d$', '$e$', '\\(f^2\\)']],
  ];
  for (const [md, want] of cases) assert.deepEqual(formulas(md), want, md);
});

test('math: money, shell variables, code and literal brackets stay text', () => {
  const cases = [
    'It costs $5 and $10.', 'from $5-$10 a day', 'US$5 and US$10$', 'pay 5$ or 10$', '$5 (or so, 10$', 'echo $HOME and $PATH', '$HOME/$USER',
    '${A}:${B}', '$(pwd)/$(date)', '\\$x$ escaped', '\\$5 and \\$6', '`$x$` in code', '```\n$$x$$\n```', 'a $ x $ b', '$x\ny$',
    'see \\[1\\] and \\[sic\\]', 'call \\(optional\\) here', '$$', '$$$$', '$$ $$', '$$\nx\n\ny\n$$', 'an open $$\nx + 1', '$x `a` y$',
    'https://example.com/?a=$b',
  ];
  for (const md of cases) assert.deepEqual(formulas(md), [], md);
});

test('math: the holder holds escaped text only', () => {
  const html = render('$<img src=x onerror=alert(1)>$ and\n\n$$</code><script>x</script>$$');
  assert.ok(!/<img|<script/i.test(html), html);
  assert.equal(formulas('$a<b$')[0], '$a&lt;b$');
});

test('math: a block ends the paragraph before it, an unfinished one does not split it', () => {
  assert.match(render('lead\n$$x$$\ntail'), /^<p>lead<\/p>\n<div class="math math-block">/);
  assert.equal(render('lead\n$$x'), '<p>lead\n$$x</p>\n');
});

test('math: bodyOf takes the delimiters off', () => {
  assert.deepEqual(bodyOf('$$ a $$'), { tex: ' a ', display: true });
  assert.deepEqual(bodyOf('\\(a\\)'), { tex: 'a', display: false });
  assert.deepEqual(bodyOf('x^2'), { tex: 'x^2', display: false });
  assert.deepEqual(bodyOf('$'), { tex: '$', display: false });
  assert.equal(matchInline(''), undefined);
  assert.equal(matchBlock(''), undefined);
});

test('math: many unmatched delimiters and a very long formula take linear time', () => {
  const started = performance.now();
  render('$a '.repeat(20000));
  render('\\[ \n'.repeat(5000));
  render('text\n$$\n'.repeat(3000));
  assert.equal(formulas(`$${'x+'.repeat(200000)}x$`).length, 1);
  assert.ok(performance.now() - started < 5000, `${performance.now() - started} ms`);
});

test('math: a long paragraph of many tokens is not rescanned in script after each of them', () => {
  for (const piece of ['*a* ', '*a* US$ ', '*a* a$', '*a* \\\\ ', '*a* \\\\( ']) {
    const text = piece.repeat(Math.ceil(80000 / piece.length));
    const started = performance.now();
    render(text);
    assert.ok(performance.now() - started < 1000, `${piece}: ${performance.now() - started} ms`);
  }
});
