'use strict';
// What Copy link puts on the clipboard (src/core/link-copy.js): a web address as its real target, a path as the absolute path with its line, and
// the relative path as the second choice only for a path inside the session folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const { copyTargets, contextText, LINE_MAX } = require('../../src/core/link-copy');

const where = { cwd: '/w/repo', home: '/home/u' };

test('a web address copies the address itself, never a label, and has no relative form', () => {
  assert.deepEqual(copyTargets({ url: 'https://example.test/a?b=1#c' }, where), { kind: 'url', full: 'https://example.test/a?b=1#c' });
  assert.deepEqual(copyTargets({ url: 'https://例え.テスト/パス' }), { kind: 'url', full: 'https://例え.テスト/パス' });
});

test('an empty or missing target copies nothing', () => {
  assert.equal(copyTargets({ url: '' }, where), undefined);
  assert.equal(copyTargets({ path: '' }, where), undefined);
  assert.equal(copyTargets({}, where), undefined);
  assert.equal(copyTargets(undefined, where), undefined);
});

test('a relative path inside the session folder copies the absolute path, with the relative one second', () => {
  assert.deepEqual(copyTargets({ path: 'src/a.js' }, where), { kind: 'file', full: '/w/repo/src/a.js', relative: 'src/a.js' });
  assert.deepEqual(copyTargets({ path: '/w/repo/src/a.js' }, where), { kind: 'file', full: '/w/repo/src/a.js', relative: 'src/a.js' });
  assert.deepEqual(copyTargets({ path: './src/ü 名.md' }, where), { kind: 'file', full: '/w/repo/src/ü 名.md', relative: 'src/ü 名.md' });
});

test('the line, and the column with it, follow the path in both forms', () => {
  assert.deepEqual(copyTargets({ path: 'src/a.js', line: '12' }, where), { kind: 'file', full: '/w/repo/src/a.js:12', relative: 'src/a.js:12' });
  assert.deepEqual(copyTargets({ path: 'src/a.js', line: '12', col: '5' }, where), { kind: 'file', full: '/w/repo/src/a.js:12:5', relative: 'src/a.js:12:5' });
  assert.equal(copyTargets({ path: 'src/a.js', line: '1' }, where).full, '/w/repo/src/a.js:1');
  assert.equal(copyTargets({ path: 'src/a.js', line: String(LINE_MAX) }, where).full, `/w/repo/src/a.js:${LINE_MAX}`);
});

test('a line that is not a positive whole number in range is left out, and a column without a line too', () => {
  for (const line of ['0', '-1', '1.5', 'x', '', String(LINE_MAX + 1), undefined]) {
    assert.equal(copyTargets({ path: 'src/a.js', line }, where).full, '/w/repo/src/a.js', `line ${line}`);
  }
  assert.equal(copyTargets({ path: 'src/a.js', col: '5' }, where).full, '/w/repo/src/a.js');
  assert.equal(copyTargets({ path: 'src/a.js', line: '3', col: '0' }, where).full, '/w/repo/src/a.js:3');
});

test('a path outside the session folder has no relative form', () => {
  assert.deepEqual(copyTargets({ path: '~/notes/todo.md' }, where), { kind: 'file', full: '/home/u/notes/todo.md' });
  assert.deepEqual(copyTargets({ path: '/etc/hosts', line: '2' }, where), { kind: 'file', full: '/etc/hosts:2' });
  assert.deepEqual(copyTargets({ path: '../other/x.js' }, where), { kind: 'file', full: '/w/other/x.js' });
  assert.deepEqual(copyTargets({ path: '/w/repository/x.js' }, where), { kind: 'file', full: '/w/repository/x.js' });
});

test('without a session folder a relative path stays as written, once', () => {
  assert.deepEqual(copyTargets({ path: 'src/a.js', line: '4' }, {}), { kind: 'file', full: 'src/a.js:4' });
  assert.deepEqual(copyTargets({ path: 'src/a.js' }), { kind: 'file', full: 'src/a.js' });
});

test('a Windows session folder joins with its own separator', () => {
  assert.deepEqual(copyTargets({ path: 'src\\a.js', line: '7' }, { cwd: 'C:\\w\\repo' }), { kind: 'file', full: 'C:\\w\\repo\\src\\a.js:7', relative: 'src/a.js:7' });
});

test('the context menu reads only a non-empty string from the field it names', () => {
  assert.equal(contextText({ familiarCopy: 'https://x.test/', webview: 'familiar.panel' }, 'familiarCopy'), 'https://x.test/');
  assert.equal(contextText({ familiarCopyRelative: 'src/a.js' }, 'familiarCopyRelative'), 'src/a.js');
  assert.equal(contextText({ familiarCopy: '' }, 'familiarCopy'), undefined);
  assert.equal(contextText({ familiarCopy: 5 }, 'familiarCopy'), undefined);
  assert.equal(contextText({ familiarCopy: { toString: () => 'x' } }, 'familiarCopy'), undefined);
  assert.equal(contextText({ other: 'x' }, 'familiarCopy'), undefined);
  assert.equal(contextText(undefined, 'familiarCopy'), undefined);
  assert.equal(contextText(null, 'familiarCopy'), undefined);
  assert.equal(contextText('familiarCopy', 'familiarCopy'), undefined);
});
