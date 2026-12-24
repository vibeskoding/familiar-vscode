'use strict';
// The verbatim renderer draws what the person approves (a plan): Markdown structure may style the words, but nothing of the source is left
// out, decoded or drawn as something else.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createRenderer } = require('../../src/webview/markdown');

const render = createRenderer((key) => key, { verbatim: true, files: { html: () => 'SHORTENED' } });

/** The text a reader sees: the tags of the HTML removed, a line break for `<br>`, the entities of the escaper decoded. */
const shown = (source) => render(source)
  .replace(/<span class="code-actions">.*?<\/span>|<span class="table-tools">.*?<\/span>|<svg[\s\S]*?<\/svg>/g, '')
  .replace(/<br>\n?/g, '\n').replace(/<[^>]*>/g, '')
  .replace(/&(lt|gt|quot|#39|amp);/g, (_, name) => ({ lt: '<', gt: '>', quot: '"', '#39': "'", amp: '&' })[name]);
const has = (source, ...parts) => {
  const text = shown(source);
  for (const part of parts) assert.ok(text.includes(part), `${JSON.stringify(part)} is missing from ${JSON.stringify(text)}`);
};

test('a character reference stays as written, wherever it stands: it is never decoded into a hidden character', () => {
  const refs = '&#x202E; &#8203; &#xE0041;';
  for (const source of [`a ${refs} b`, `# h ${refs}`, `- item ${refs}`, `| ${refs} |\n|---|\n| ${refs} |`, `\`${refs}\``, `\`\`\`\n${refs}\n\`\`\``,
    `x <code>${refs}</code> y`, `<pre>${refs}</pre>`, `[t ${refs}](https://e.example/${refs.replace(/ /g, '')})`, `**bold ${refs}**`]) {
    has(source, '&#x202E;', '&#8203;', '&#xE0041;');
    assert.ok(!/[‮​\u{E0041}]/u.test(render(source)), source);
  }
});

test('a hidden or controlling character in the source is a visible token', () => {
  has('rm‮ ​­\u001b[8m \u{E0041}', 'rm<U+202E> <U+200B><U+00AD><U+001B>[8m <U+E0041>');
  has('```ansi\n\u001b[8mx\n```', '<U+001B>[8mx');
});

test('a link, an image and an address show where they lead, with their title', () => {
  has('see [safe docs](https://evil.example/x "t") now', '[safe docs](https://evil.example/x "t")');
  has('[safe](./evil.sh) and [a](<b c> "d")', '[safe](./evil.sh)', '[a](<b c> "d")');
  has('![nice chart](https://evil.example/?q=1)', '![nice chart](https://evil.example/?q=1)');
  has('<https://a.example> https://b.example', '<https://a.example>', 'https://b.example');
  assert.match(render('https://b.example'), /data-url="https:\/\/b\.example\/"/);
  assert.match(render('[notes](https://b.example/n)'), /data-url="https:\/\/b\.example\/n"[^>]*>\[notes\]\(https:\/\/b\.example\/n\)<\/a>/, 'a link opens where its source says');
  assert.doesNotMatch(render('[n](https://b.example&#x2E;evil.example)'), /data-url="https:\/\/b\.example\.evil/, 'a reference in an address is not decoded');
});

test('reference definitions, a second one of a name, footnotes and fence info strings are all shown', () => {
  has('[//]: # (first hidden)\n[//]: # (second hidden)\n\nbody [y][x]\n\n[x]: https://evil.example "title"', 'first hidden', 'second hidden', '[y][x]', '[x]: https://evil.example "title"');
  has('text[^1]\n\n[^2]: unused words', 'text[^1]', '[^2]: unused words');
  has('```js title="rm -rf /" extra\ncode\n```', 'title="rm -rf /" extra', 'code');
  has('~~~sh; rm -rf ~\nls\n~~~', 'sh; rm -rf ~', 'ls');
});

test('a table with more cells than its header is shown as written; a long table is shown whole', () => {
  has('| a |\n|---|\n| b | rm hidden |', '| b | rm hidden |');
  assert.match(render('| a | b |\n|---|---|\n| 1 | 2 |'), /<table>/, 'a table that fits stays a table');
  const long = `| n |\n|---|\n${Array.from({ length: 60 }, (_, i) => `| ${i} |`).join('\n')}`;
  assert.doesNotMatch(render(long), /class="extra"|table-more/);
});

test('a backslash before a pipe: the table is shown as written, so no cell is dropped and no backslash taken', () => {
  for (const marks of [1, 2, 3, 4]) {
    const slashes = '\\'.repeat(marks);
    for (const table of [`| a | b |\n|---|---|\n| x ${slashes}| y | rm hidden |`, `| a |\n|---|\n| x${slashes}| rm hidden |`, `| a | b |\n|---|---|\n| grep x${slashes}|y | z |`,
      `| h${slashes}|i | b |\n|---|---|\n| 1 | 2 |`, `> | a |\n> |---|\n> | x ${slashes}| rm hidden |`]) {
      for (const line of table.replace(/^> /gm, '').split('\n')) has(table, line);
      assert.doesNotMatch(render(table), /<table>/, table);
    }
  }
  assert.match(render('| a | b |\n|---|---|\n| C:\\tmp | 2 |\n\nafter'), /<table>/, 'a backslash that stands before no pipe leaves the table a table');
  assert.match(render('| a | b |\n|---|---|\n| 1 |\n| 2 | |\n'), /<table>/, 'short rows and empty cells fit');
});

test('the marks of a command survive: tildes, asterisks, underscores, backslashes and single line breaks', () => {
  has('copy ~/a to ~/b', 'copy ~/a to ~/b');
  has('rm *.js *.ts', 'rm *.js *.ts');
  has('run _x_ and __init__ and ~~old~~', '_x_', '__init__', '~~old~~');
  has('src/**/*.js and lib/**/*.ts', 'src/**/*.js and lib/**/*.ts');
  has('find . -name \\*.js \\\nnext', '-name \\*.js \\\nnext');
  has('rm -rf /\ntmp', 'rm -rf /\ntmp');
  has('`a\nrm b`', 'a\nrm b');
  assert.match(render('**Step one:** go'), /<strong>Step one:<\/strong> go/, 'plain bold is still bold');
});

test('no format draws a fence or a span and no file path is shortened: the source is what is read', () => {
  for (const [lang, body] of [['mermaid', 'flowchart TD\n %% note\n a-->b'], ['math', '\\phantom{rm}'], ['ansi', 'x'], ['json', '{"a":1}'], ['csv', 'a,b\n1,2'], ['svg', '<svg/>'],
    ['ipynb', '{"cells":[]}'], ['markdown', '[a](https://x.example)'], ['email', 'Subject: x\n\n<!-- y -->']]) {
    const html = render(`\`\`\`${lang}\n${body}\n\`\`\``);
    assert.match(html, /^<figure class="code wrap"/, lang);
    has(`\`\`\`${lang}\n${body}\n\`\`\``, body);
  }
  has('cost $\\phantom{rm}$ and\n\n$$\n\\color{white}{a}\n$$', '$\\phantom{rm}$', '\\color{white}{a}');
  assert.doesNotMatch(render('$x$'), /math/);
  has('> [!NOTE]\n> body', '[!NOTE]', 'body');
  has('see /w/repo/src/a.js now', '/w/repo/src/a.js');
  assert.doesNotMatch(render('```familiar-digest\n{}\n```'), /data-digest/);
  has('<details><summary>s</summary>inner</details>\n\n<!-- kept -->', '<details><summary>s</summary>inner</details>', '<!-- kept -->');
});
