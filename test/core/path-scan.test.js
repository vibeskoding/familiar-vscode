'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { scanPaths, pathOf, codePathOf, displayPath, absoluteOf } = require('../../src/core/path-scan');

const found = (text) => scanPaths(text).map((h) => text.slice(h.start, h.end));

test('positives: relative, absolute, home, directories, bare names, Windows', () => {
  const cases = [
    ['src/core/model.js', ['src/core/model.js']],
    ['open ./x and ../y/z.ts now', ['./x', '../y/z.ts']],
    ['docs/chat-panel/design/decision-digest.md', ['docs/chat-panel/design/decision-digest.md']],
    ['see test/page/page.test.js:120.', ['test/page/page.test.js:120']],
    ['file.js#L10-20', ['file.js#L10-20']],
    ['at src/a.js:12:5, then', ['src/a.js:12:5']],
    ['/home/u/proj/src/a.js', ['/home/u/proj/src/a.js']],
    ['/etc/passwd', ['/etc/passwd']],
    ['~/notes/todo.md', ['~/notes/todo.md']],
    ['the src/core/ folder', ['src/core/']],
    ['edit package.json, README.md and Dockerfile.', ['package.json', 'README.md', 'Dockerfile']],
    ['C:\\Users\\me\\a.js:12', ['C:\\Users\\me\\a.js:12']],
    ['C:/work/b.ts', ['C:/work/b.ts']],
    ['src\\core\\a.js', ['src\\core\\a.js']],
    ['(see src/a.js)', ['src/a.js']],
    ['"src/a.js"', ['src/a.js']],
    ['app/[id]/page.tsx', ['app/[id]/page.tsx']],
    ['src/core', ['src/core']],
    ['.gitignore', ['.gitignore']],
    ['../../../../etc/shadow', ['../../../../etc/shadow']],
  ];
  for (const [text, want] of cases) assert.deepStrictEqual(found(text), want, text);
});

test('negatives: versions, hosts, URLs, emails, decimals, abbreviations, prose', () => {
  const cases = ['1.2.3', 'v2.0', '3.14', 'example.com', 'https://example.com/a/b.js', 'github.com/vibeskoding/repo', 'me@example.com', 'e.g.', 'i.e.', 'and/or', 'I/O', 'TCP/IP',
    '24/7', 'Node.js', 'Next.js', 'end of sentence.', '/clear', '/help', 'a.b', '#L10', ':12', 'x:y', 'localhost:3000', 'git@github.com:a/b.git', '1/2', '', ' ', '...', '~', '/'];
  for (const text of cases) assert.deepStrictEqual(found(text), [], text);
});

test('trailing punctuation is not part of the path', () => {
  for (const tail of ['.', ',', ';', ':', '!', '?', ')', ']', '"', "'"]) {
    assert.deepStrictEqual(found(`see src/a.js${tail}`), ['src/a.js'], tail);
  }
  assert.deepStrictEqual(found('src/a.js:12:'), ['src/a.js:12']);
});

test('line, column and suffix are parsed', () => {
  assert.deepStrictEqual(scanPaths('src/a.js:12:5')[0], { start: 0, end: 13, path: 'src/a.js', suffix: ':12:5', line: 12, col: 5 });
  assert.strictEqual(scanPaths('a/b.js#L10-20')[0].line, 10);
  assert.strictEqual(scanPaths('a/b.js#L10C3')[0].col, 3);
  assert.strictEqual(scanPaths('README.md#install')[0].line, undefined);
  assert.strictEqual(scanPaths('README.md#install')[0].path, 'README.md');
  assert.strictEqual(scanPaths('C:\\a\\b.js:7')[0].line, 7);
});

test('refused forms: UNC, device, control, bidi, NUL', () => {
  for (const text of ['\\\\host\\share\\a.txt', '\\\\?\\C:\\x\\a.txt', '\\\\.\\pipe\\x', '//host/share/a.txt', 'src/a\u0000.js', 'src/a\u202e.js', 'src/\u200ea.js', 'src/a\u001b.js']) {
    assert.deepStrictEqual(found(text), [], JSON.stringify(text));
  }
});

test('pathOf accepts only a whole path', () => {
  assert.strictEqual(pathOf('src/a.js').path, 'src/a.js');
  assert.strictEqual(pathOf('  src/a.js:3 ').line, 3);
  assert.strictEqual(pathOf('npm run build src/a.js'), undefined);
  assert.strictEqual(pathOf('src/a.js,'), undefined);
  assert.strictEqual(pathOf('foo'), undefined);
});

test('display: relative inside the project, ~ under home, absolute elsewhere, relative untouched', () => {
  const where = { cwd: '/home/u/proj', home: '/home/u' };
  assert.strictEqual(displayPath('/home/u/proj/src/core/model.js', where), 'src/core/model.js');
  assert.strictEqual(displayPath('/home/u/proj', where), '.');
  assert.strictEqual(displayPath('/home/u/other/x.md', where), '~/other/x.md');
  assert.strictEqual(displayPath('/etc/passwd', where), '/etc/passwd');
  assert.strictEqual(displayPath('/home/u/projx/a.js', where), '~/projx/a.js');
  assert.strictEqual(displayPath('src/a.js', where), 'src/a.js');
  assert.strictEqual(displayPath('../../../../etc/shadow', where), '../../../../etc/shadow');
  assert.strictEqual(displayPath('/home/u/proj/../other/a.js', where), '~/other/a.js');
  assert.strictEqual(displayPath('~/x/y.js', where), '~/x/y.js');
  assert.strictEqual(displayPath('/home/u/proj/a.js', {}), '/home/u/proj/a.js');
});

test('display: Windows paths compare without case and with either separator', () => {
  const where = { cwd: 'C:\\Work\\Proj', home: 'C:\\Users\\me' };
  assert.strictEqual(displayPath('c:\\work\\proj\\src\\a.js', where), 'src/a.js');
  assert.strictEqual(displayPath('C:/Work/Proj/src/a.js', where), 'src/a.js');
  assert.strictEqual(displayPath('C:\\Users\\me\\n.md', where), '~/n.md');
  assert.strictEqual(displayPath('D:\\x\\a.js', where), 'D:\\x\\a.js');
});

test('absoluteOf joins a relative path to the cwd lexically', () => {
  const where = { cwd: '/home/u/proj', home: '/home/u/' };
  assert.strictEqual(absoluteOf('src/a.js', where), '/home/u/proj/src/a.js');
  assert.strictEqual(absoluteOf('../b.js', where), '/home/u/b.js');
  assert.strictEqual(absoluteOf('~/n.md', where), '/home/u/n.md');
  assert.strictEqual(absoluteOf('/etc/x', where), '/etc/x');
  assert.strictEqual(absoluteOf('src\\a.js', { cwd: 'C:\\W' }), 'C:\\W\\src\\a.js');
});

test('linear time on hostile 1,000,000-character inputs', () => {
  const inputs = ['a/'.repeat(500000), 'a.'.repeat(500000), '/'.repeat(1000000), 'x:'.repeat(500000), ' ./a'.repeat(250000), '['.repeat(1000000), 'a.js,'.repeat(200000), ':1'.repeat(500000), '\\'.repeat(1000000), '#L1'.repeat(333333)];
  for (const text of inputs) {
    const t0 = process.hrtime.bigint();
    scanPaths(text);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    assert.ok(ms < 1500, `${text.slice(0, 8)} took ${ms} ms`);
  }
});

test('security: words of many closing brackets are scanned in linear time and a bracketed route keeps its bracket', () => {
  const text = `${'some words of prose '.repeat(10000)}${` ${']'.repeat(32000)}`.repeat(6)}`;
  const started = performance.now();
  scanPaths(text);
  assert.ok(performance.now() - started < 500, `${Math.round(performance.now() - started)} ms`);
  assert.equal(scanPaths('see src/[id] here')[0].path, 'src/[id]');
});

test('codePathOf: inline code takes any one word with a slash (the host decides whether it exists); no URL, network form, prose or bare word', () => {
  for (const yes of ['src/vscode', 'docs/chat-panel', 'tools/release', 'a\\b', 'src/core/model.js:12', 'README.md', 'node_modules/@types/node']) assert.ok(codePathOf(yes), yes);
  assert.equal(codePathOf('src/core/model.js:12').line, 12);
  for (const no of ['https://example.com/a', 'git@host:a/b.git', '//host/share', '\\\\host\\share', 'npm run build', 'src', '/', '//', './', 'a/b\u202e', 'localhost:3000/x', '']) {
    const hit = codePathOf(no);
    assert.equal(hit, undefined, JSON.stringify(no));
  }
  const started = Date.now();
  codePathOf(`${'a/'.repeat(10000)}x`);
  codePathOf('/'.repeat(30000));
  assert.ok(Date.now() - started < 500);
});

test('a glob is plain text, in prose and in inline code; the path next to it is still found', () => {
  for (const glob of ['out/a_*_v1.16.*', 'src/*', 'src/**/*.js', 'logs/app?.log', '~/Downloads/x_*/']) {
    assert.equal(codePathOf(glob), undefined, glob);
    assert.deepEqual(scanPaths(`see ${glob} now`), [], glob);
  }
  assert.deepEqual(scanPaths('see *src/a.js* and src/b.js').map((hit) => hit.path), ['src/a.js', 'src/b.js']);
});
