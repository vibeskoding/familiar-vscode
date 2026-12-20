'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { latestRcTag, isAllowedPath, sameButVersion, checkFinalAfterRc, gitCli } = require('../../tools/release/rc-to-final');
const { tempDir, cleanup } = require('../core/helpers');

const SCRIPT = path.resolve(__dirname, '..', '..', 'tools', 'release', 'rc-to-final.js');
const MANIFEST = (extra = {}) => JSON.stringify({ name: 'x', version: '0.9.0', dependencies: { a: '1.0.0' }, ...extra }, null, 2);

test.after(cleanup);

/** A fake git: `changed` files between the tag and HEAD, `files` as { '<rev>:<file>': text }. */
function fakeGit({ tags = ['v0.9.0'], ancestor = true, changed = [], files = {} } = {}) {
  return { tags: () => tags, isAncestor: () => ancestor, changedFiles: () => changed, show: (rev, file) => { const t = files[`${rev}:${file}`]; if (t === undefined) throw new Error('missing'); return t; } };
}

test('latestRcTag picks the highest v0.9.N numerically and ignores look-alikes', () => {
  assert.equal(latestRcTag(['v0.9.0', 'v0.9.10', 'v0.9.9', 'v0.1.7']), 'v0.9.10');
  assert.equal(latestRcTag(['v0.9.0-rc.1', 'v0.9', 'v0.9.x', 'v0.9.01', 'v0.8.9', 'v1.0.0', '0.9.0']), undefined);
  assert.equal(latestRcTag([]), undefined);
});

test('isAllowedPath: the allow-list, and nothing that escapes it', () => {
  for (const ok of ['CHANGELOG.md', 'README.md', 'docs/guide.md', 'docs/assets/a/b.png']) assert.equal(isAllowedPath(ok), true, ok);
  for (const bad of ['package.json', 'package-lock.json', 'src/core/model.js', 'media/icon.png', '.github/workflows/release.yml', 'tools/release/ci-gate.js', 'docs', 'docs.md', 'documents/a.md', 'docs/../src/a.js', '../docs/a.md', '/docs/a.md', 'SECURITY.md', 'readme.md', 'test/a.test.js', '.vscodeignore', 'LICENSE', 'NOTICE.md']) {
    assert.equal(isAllowedPath(bad), false, bad);
  }
});

test('sameButVersion ignores the version and nothing else', () => {
  assert.equal(sameButVersion(MANIFEST(), MANIFEST({ version: '1.0.0' })), true);
  assert.equal(sameButVersion(MANIFEST(), MANIFEST({ version: '1.0.0', dependencies: { a: '1.0.1' } })), false);
  assert.equal(sameButVersion(MANIFEST(), MANIFEST({ version: '1.0.0', engines: { vscode: '^1.99.0' } })), false);
  assert.equal(sameButVersion(MANIFEST(), MANIFEST({ version: '1.0.0', scripts: { x: 'y' } })), false);
  assert.equal(sameButVersion(MANIFEST(), '{'), false);
});

const LOCK = (root = '0.9.0', packages = {}) => JSON.stringify({ name: 'x', version: root, lockfileVersion: 3, packages: { '': { name: 'x', version: root, dependencies: { a: '1.0.0' } }, 'node_modules/a': { version: '1.0.0', integrity: 'sha512-AAAA' }, ...packages } }, null, 2);

test('sameButVersion on a lockfile ignores only the two root version fields', () => {
  assert.equal(sameButVersion(LOCK('0.9.0'), LOCK('1.0.0')), true);
  // A dependency's own version is not a root field.
  assert.equal(sameButVersion(LOCK('0.9.0'), LOCK('1.0.0', { 'node_modules/a': { version: '1.0.1', integrity: 'sha512-AAAA' } })), false);
  assert.equal(sameButVersion(LOCK('0.9.0'), LOCK('1.0.0', { 'node_modules/a': { version: '1.0.0', integrity: 'sha512-BBBB' } })), false);
  assert.equal(sameButVersion(LOCK('0.9.0'), LOCK('1.0.0', { 'node_modules/b': { version: '2.0.0' } })), false);
  const other = JSON.parse(LOCK('1.0.0'));
  other.packages[''].dependencies.a = '2.0.0';
  assert.equal(sameButVersion(LOCK('0.9.0'), JSON.stringify(other)), false);
  other.packages[''].dependencies.a = '1.0.0';
  other.lockfileVersion = 2;
  assert.equal(sameButVersion(LOCK('0.9.0'), JSON.stringify(other)), false);
});

test('the guard applies to 1.0.0 only', () => {
  for (const v of ['0.9.0', '0.9.1', '0.1.7', '1.0.1', '1.1.0']) assert.equal(checkFinalAfterRc(v, fakeGit({ tags: [], changed: ['src/a.js'] })), undefined, v);
  assert.throws(() => checkFinalAfterRc('1.0', fakeGit()), /not plain/);
});

test('1.0.0 with only allow-listed changes passes and names the compared tag', () => {
  const git = fakeGit({ tags: ['v0.9.0', 'v0.9.1'], changed: ['CHANGELOG.md', 'README.md', 'docs/guide.md', 'package-lock.json', 'package.json'], files: { 'v0.9.1:package.json': MANIFEST(), 'HEAD:package.json': MANIFEST({ version: '1.0.0' }), 'v0.9.1:package-lock.json': LOCK('0.9.1'), 'HEAD:package-lock.json': LOCK('1.0.0') } });
  assert.equal(checkFinalAfterRc('1.0.0', git), 'v0.9.1');
  assert.equal(checkFinalAfterRc('1.0.0', fakeGit({ changed: [] })), 'v0.9.0');
});

test('1.0.0 is refused for a change outside the allow-list, naming the files', () => {
  assert.throws(() => checkFinalAfterRc('1.0.0', fakeGit({ changed: ['CHANGELOG.md', 'src/core/model.js', 'media/icon.png'] })), /outside the allow-list.*src\/core\/model\.js, media\/icon\.png/);
  assert.throws(() => checkFinalAfterRc('1.0.0', fakeGit({ changed: ['.github/workflows/release.yml'] })), /outside the allow-list/);
});

test('1.0.0 is refused when package-lock.json differs beyond its root version, or cannot be read', () => {
  const dep = { 'node_modules/a': { version: '1.0.1', integrity: 'sha512-AAAA' } };
  const files = { 'v0.9.0:package-lock.json': LOCK('0.9.0'), 'HEAD:package-lock.json': LOCK('1.0.0', dep) };
  assert.throws(() => checkFinalAfterRc('1.0.0', fakeGit({ changed: ['package-lock.json'], files })), /outside the allow-list.*package-lock\.json/);
  assert.throws(() => checkFinalAfterRc('1.0.0', fakeGit({ changed: ['package-lock.json'] })), /outside the allow-list.*package-lock\.json/);
  assert.equal(checkFinalAfterRc('1.0.0', fakeGit({ changed: ['package-lock.json'], files: { 'v0.9.0:package-lock.json': LOCK('0.9.0'), 'HEAD:package-lock.json': LOCK('1.0.0') } })), 'v0.9.0');
});

test('1.0.0 is refused when package.json differs beyond the version, or cannot be read', () => {
  const files = { 'v0.9.0:package.json': MANIFEST(), 'HEAD:package.json': MANIFEST({ version: '1.0.0', dependencies: { a: '2.0.0' } }) };
  assert.throws(() => checkFinalAfterRc('1.0.0', fakeGit({ changed: ['package.json'], files })), /outside the allow-list.*package\.json/);
  assert.throws(() => checkFinalAfterRc('1.0.0', fakeGit({ changed: ['package.json'] })), /outside the allow-list.*package\.json/);
});

test('1.0.0 is refused without a v0.9.N tag, or when the tag is not an ancestor', () => {
  assert.throws(() => checkFinalAfterRc('1.0.0', fakeGit({ tags: [] })), /no tag v0\.9\.N/);
  assert.throws(() => checkFinalAfterRc('1.0.0', fakeGit({ ancestor: false })), /not an ancestor/);
});

test('a long list of offending files is cut to 20 and counted', () => {
  const changed = Array.from({ length: 25 }, (_, i) => `src/f${i}.js`);
  assert.throws(() => checkFinalAfterRc('1.0.0', fakeGit({ changed })), /f19\.js and 5 more/);
});

/** A real repository under .cache: one commit tagged v0.9.0 holding package.json, CHANGELOG.md, src/ and docs/. */
function repoAtRc() {
  const root = tempDir('test-release-rc-');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] });
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); };
  git('init', '-q');
  write('package.json', MANIFEST());
  write('package-lock.json', LOCK('0.9.0'));
  write('CHANGELOG.md', 'old\n');
  write('src/a.js', 'a\n');
  write('docs/g.md', 'g\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'rc');
  git('tag', 'v0.9.0');
  return { root, git, write };
}

test('real git: allow-listed edits pass, a src edit, a rename out of src and a deletion are refused', () => {
  const { root, git, write } = repoAtRc();
  write('package.json', MANIFEST({ version: '1.0.0' }));
  write('package-lock.json', LOCK('1.0.0'));
  write('CHANGELOG.md', 'new\n');
  write('docs/g.md', 'g2\n');
  write('docs/new/x.md', 'x\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'final');
  assert.equal(checkFinalAfterRc('1.0.0', gitCli(root)), 'v0.9.0');
  const cli = () => execFileSync('node', [SCRIPT, '--root', root], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.match(cli(), /differs from v0\.9\.0 only in allow-listed files/);

  write('package-lock.json', LOCK('1.0.0', { 'node_modules/a': { version: '9.9.9' } }));
  git('commit', '-q', '-a', '-m', 'bump a dependency');
  assert.throws(() => checkFinalAfterRc('1.0.0', gitCli(root)), /outside the allow-list.*package-lock\.json/);
  write('package-lock.json', LOCK('1.0.0'));
  git('commit', '-q', '-a', '-m', 'revert the dependency');
  assert.equal(checkFinalAfterRc('1.0.0', gitCli(root)), 'v0.9.0');

  git('mv', 'src/a.js', 'docs/a.js');
  git('commit', '-q', '-m', 'move out of src');
  assert.throws(() => checkFinalAfterRc('1.0.0', gitCli(root)), /outside the allow-list.*src\/a\.js/);
  assert.throws(cli, (e) => e.status === 1 && /^::error::Release candidate guard: /.test(e.stderr));
});

test('real git: a tag that is not an ancestor is refused', () => {
  const { root, git, write } = repoAtRc();
  git('checkout', '-q', '--orphan', 'other');
  write('package.json', MANIFEST({ version: '1.0.0' }));
  git('add', '-A');
  git('commit', '-q', '-m', 'unrelated');
  assert.throws(() => checkFinalAfterRc('1.0.0', gitCli(root)), /not an ancestor/);
});
