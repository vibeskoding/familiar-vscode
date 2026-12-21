'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { latestRcTag, regularTagsNewestFirst, isAllowedPath, sameButVersion, checkFinalAfterRc, gitCli, runCli } = require('../../tools/release/rc-to-final');
const { tempDir, cleanup } = require('../core/helpers');

const SCRIPT = path.resolve(__dirname, '..', '..', 'tools', 'release', 'rc-to-final.js');
const MANIFEST = (extra = {}) => JSON.stringify({ name: 'x', version: '0.9.0', dependencies: { a: '1.0.0' }, ...extra }, null, 2);

test.after(cleanup);

/**
 * A fake git: `changed` files between the tag and HEAD, `files` as { '<rev>:<file>': text }; `ancestor` is a boolean or a function of the
 * tag; `published` (is the tag's regular GitHub Release published) and `candidate` (is the tag's GitHub Release a published
 * pre-release) likewise, or a function that throws. No regular release is published by default, every candidate is.
 */
function fakeGit({ tags = ['v0.9.0'], ancestor = true, published = false, candidate = true, changed = [], files = {} } = {}) {
  const answer = (value, tag) => (typeof value === 'function' ? value(tag) : value);
  return { tags: () => tags, isAncestor: (tag) => answer(ancestor, tag), releasePublished: (tag) => answer(published, tag), candidatePublished: (tag) => answer(candidate, tag), changedFiles: () => changed, show: (rev, file) => { const t = files[`${rev}:${file}`]; if (t === undefined) throw new Error('missing'); return t; } };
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

test('the guard does not apply below 1.0.0, and a malformed version is refused', () => {
  for (const v of ['0.9.0', '0.9.1', '0.1.7', '0.9.99']) assert.equal(checkFinalAfterRc(v, fakeGit({ tags: [], changed: ['src/a.js'] })), undefined, v);
  assert.throws(() => checkFinalAfterRc('1.0', fakeGit()), /not plain/);
});

test('the guard applies to the first regular release at or above 1.0.0, not only to exactly 1.0.0 (appsec F2)', () => {
  for (const v of ['1.0.0', '1.0.1', '1.1.0', '2.0.0']) {
    assert.throws(() => checkFinalAfterRc(v, fakeGit({ changed: ['src/a.js'] })), /outside the allow-list.*src\/a\.js/, `${v} with a src change`);
    assert.throws(() => checkFinalAfterRc(v, fakeGit({ tags: [] })), /first regular release.*no tag v0\.9\.N/, `${v} without a candidate`);
    assert.equal(checkFinalAfterRc(v, fakeGit({ changed: ['CHANGELOG.md'] })), 'v0.9.0', `${v} with an allowed change`);
  }
});

test('a regular tag behind this commit with a published release ends the guard: later releases are not held to the candidate', () => {
  for (const tag of ['v1.0.0', 'v1.4.2', 'v2.0.0']) {
    assert.equal(checkFinalAfterRc('1.5.0', fakeGit({ tags: ['v0.9.0', tag], published: true, changed: ['src/a.js'] })), undefined, tag);
  }
  // A regular tag that is not behind this commit (another branch, or the release commit itself) does not end it, published or not.
  const notBehind = (tag) => tag.startsWith('v0.');
  assert.throws(() => checkFinalAfterRc('1.0.1', fakeGit({ tags: ['v0.9.0', 'v1.0.0'], ancestor: notBehind, published: true, changed: ['src/a.js'] })), /outside the allow-list/);
  // Look-alikes are not regular releases: a pre-release style tag, a v0 tag, a non-numeric tag.
  for (const tag of ['v1.0.0-rc.1', 'v0.8.0', 'v1', 'v1.0', 'v01.0.0', 'release-1.0.0']) {
    assert.throws(() => checkFinalAfterRc('1.0.1', fakeGit({ tags: ['v0.9.0', tag], published: true, changed: ['src/a.js'] })), /outside the allow-list/, tag);
  }
});

test('a regular tag whose release was refused or never published does not end the guard: 1.0.1 after a refused v1.0.0 is held to the candidate (T-2)', () => {
  const tags = ['v0.9.0', 'v1.0.0'];
  // v1.0.0 stayed in the repository after its release run was refused: no published release.
  assert.throws(() => checkFinalAfterRc('1.0.1', fakeGit({ tags, published: false, changed: ['src/a.js'] })), /outside the allow-list.*src\/a\.js.*v1\.0\.0: no published regular GitHub Release/);
  assert.equal(checkFinalAfterRc('1.0.1', fakeGit({ tags, published: false, changed: ['CHANGELOG.md'] })), 'v0.9.0', 'the same code as the candidate passes the guard itself');
  // A lookup that fails (no token, no network, 5xx) fails closed, and the message says why.
  const broken = () => { throw new Error('HTTP 502: Bad Gateway\nmore'); };
  assert.throws(() => checkFinalAfterRc('1.0.1', fakeGit({ tags, published: broken, changed: ['src/a.js'] })), /v1\.0\.0: could not be checked \(HTTP 502: Bad Gateway\)/);
  // The newest regular tags are looked up first, at most five, and the first published one ends the guard.
  const many = ['v0.9.0', ...Array.from({ length: 8 }, (_, i) => `v1.0.${i}`)];
  const asked = [];
  assert.equal(checkFinalAfterRc('1.0.9', fakeGit({ tags: many, published: (t) => { asked.push(t); return t === 'v1.0.6'; }, changed: ['src/a.js'] })), undefined);
  assert.deepEqual(asked, ['v1.0.7', 'v1.0.6']);
  asked.length = 0;
  assert.throws(() => checkFinalAfterRc('1.0.9', fakeGit({ tags: many, published: (t) => { asked.push(t); return false; }, changed: ['src/a.js'] })), /outside the allow-list/);
  assert.equal(asked.length, 5, 'bounded');
});

test('regularTagsNewestFirst orders by version number and ignores look-alikes', () => {
  assert.deepEqual(regularTagsNewestFirst(['v1.0.2', 'v1.10.0', 'v2.0.0', 'v1.9.9', 'v0.9.1', 'v1.0.0-rc.1', 'v01.0.0']), ['v2.0.0', 'v1.10.0', 'v1.9.9', 'v1.0.2']);
});

test('the candidate is the newest v0.9.N that is a strict ancestor; one that is not an ancestor is skipped (appsec F3)', () => {
  const tags = ['v0.9.0', 'v0.9.2', 'v0.9.99'];
  const notThe99 = (tag) => tag !== 'v0.9.99';
  assert.equal(checkFinalAfterRc('1.0.0', fakeGit({ tags, ancestor: notThe99, changed: ['CHANGELOG.md'] })), 'v0.9.2');
  assert.throws(() => checkFinalAfterRc('1.0.0', fakeGit({ tags, ancestor: notThe99, changed: ['src/a.js'] })), /differs from v0\.9\.2 outside the allow-list/);
  assert.throws(() => checkFinalAfterRc('1.0.0', fakeGit({ tags: ['v0.9.99'], ancestor: false })), /v0\.9\.99 is not an ancestor.*release commit itself/);
  assert.throws(() => checkFinalAfterRc('1.0.0', fakeGit({ tags: ['v0.9.1', 'v0.9.2'], ancestor: false })), /v0\.9\.2, v0\.9\.1 are not an ancestor/);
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

/** A stand-in for `gh`: `releases` maps a tag to the JSON of `gh release view`, `down` makes every call fail; records the calls. */
function fakeGh({ releases = {}, down = false } = {}) {
  const calls = [];
  const runGh = (args) => {
    calls.push(args);
    if (down) throw Object.assign(new Error('Command failed: gh release view'), { stderr: 'HTTP 401: Bad credentials' });
    const found = releases[args[2]];
    if (found === undefined) throw Object.assign(new Error('Command failed: gh release view'), { stderr: 'release not found' });
    return JSON.stringify(found);
  };
  return { runGh, calls };
}

const PRE = { isDraft: false, isPrerelease: true };
const REGULAR = { isDraft: false, isPrerelease: false };
/** The real git of `root` with a fake `gh`: v0.9.0 is a published pre-release unless `releases` says otherwise. */
const rcGit = (root, releases = { 'v0.9.0': PRE }) => gitCli(root, { runGh: fakeGh({ releases }).runGh, repo: 'owner/name' });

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
  assert.equal(checkFinalAfterRc('1.0.0', rcGit(root)), 'v0.9.0');

  write('package-lock.json', LOCK('1.0.0', { 'node_modules/a': { version: '9.9.9' } }));
  git('commit', '-q', '-a', '-m', 'bump a dependency');
  assert.throws(() => checkFinalAfterRc('1.0.0', rcGit(root)), /outside the allow-list.*package-lock\.json/);
  write('package-lock.json', LOCK('1.0.0'));
  git('commit', '-q', '-a', '-m', 'revert the dependency');
  assert.equal(checkFinalAfterRc('1.0.0', rcGit(root)), 'v0.9.0');

  git('mv', 'src/a.js', 'docs/a.js');
  git('commit', '-q', '-m', 'move out of src');
  assert.throws(() => checkFinalAfterRc('1.0.0', rcGit(root)), /outside the allow-list.*src\/a\.js/);
});

test('the command line fails closed when the releases cannot be looked up (no repository, token or gh)', () => {
  const { root, git, write } = repoAtRc();
  write('package.json', MANIFEST({ version: '1.0.0' }));
  git('commit', '-q', '-a', '-m', 'final');
  // A stand-in for `gh` that fails the way a runner without a token or network does: no real gh, process or network is ever reached.
  const calls = [];
  const runGh = (args) => { calls.push(args); throw Object.assign(new Error('Command failed: gh release view'), { stderr: 'HTTP 401: Bad credentials' }); };
  const { code, out, err } = runCli(['--root', root], { runGh });
  assert.equal(code, 1);
  assert.equal(out, '');
  assert.match(err, /^::error::Release candidate guard: .*published as a pre-release.*v0\.9\.0: could not be checked/);
  assert.ok(calls.length > 0 && calls.every((args) => args[0] === 'release' && args[1] === 'view'), 'only releases were looked up');
});

test('the command line runs as a program: exit 1 with ::error:: on a refusal, exit 0 and a line when the guard does not apply (no gh reached)', () => {
  const { root, git, write } = repoAtRc();
  // Below 1.0.0 the guard does not look at releases, so the real script needs no gh, token or network.
  write('package.json', MANIFEST({ version: '0.9.1' }));
  git('commit', '-q', '-a', '-m', 'next candidate');
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] });
  const ok = run('--root', root);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /0\.9\.1: the release-candidate guard does not apply/);
  const missing = run('--root', path.join(root, 'nowhere'));
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /^::error::Release candidate guard: /);
});

test('real git: a tag that is not an ancestor is refused', () => {
  const { root, git, write } = repoAtRc();
  git('checkout', '-q', '--orphan', 'other');
  write('package.json', MANIFEST({ version: '1.0.0' }));
  git('add', '-A');
  git('commit', '-q', '-m', 'unrelated');
  assert.throws(() => checkFinalAfterRc('1.0.0', rcGit(root)), /not an ancestor/);
});

test('real git: a v0.9.N tag on the release commit does not count, and the older ancestor candidate is compared (appsec F3)', () => {
  const { root, git, write } = repoAtRc();
  write('package.json', MANIFEST({ version: '1.0.0' }));
  write('src/a.js', 'changed after the candidate\n');
  git('commit', '-q', '-a', '-m', 'final with a src change');
  git('tag', 'v0.9.99');
  assert.throws(() => checkFinalAfterRc('1.0.0', rcGit(root)), /differs from v0\.9\.0 outside the allow-list.*src\/a\.js/);
  git('tag', '-d', 'v0.9.0');
  assert.throws(() => checkFinalAfterRc('1.0.0', rcGit(root)), /v0\.9\.99 is not an ancestor/);
  // An annotated tag on the release commit is no different.
  git('tag', '-a', '-m', 'rc', 'v0.9.100');
  assert.throws(() => checkFinalAfterRc('1.0.0', rcGit(root)), /not an ancestor/);
});

test('real git and a fake gh: 1.0.1 is held to the candidate until v1.0.0 has a published regular release', () => {
  const { root, git, write } = repoAtRc();
  write('package.json', MANIFEST({ version: '1.0.0' }));
  git('commit', '-q', '-a', '-m', 'release 1.0.0 (refused by the gate, the tag stays)');
  git('tag', 'v1.0.0');
  write('package.json', MANIFEST({ version: '1.0.1' }));
  write('src/a.js', 'new code after the refused release\n');
  git('commit', '-q', '-a', '-m', 'bump to 1.0.1');
  const check = (gh) => checkFinalAfterRc('1.0.1', gitCli(root, { runGh: gh.runGh, repo: 'owner/name' }));

  const none = fakeGh({ releases: { 'v0.9.0': PRE } });
  assert.throws(() => check(none), /outside the allow-list.*src\/a\.js.*v1\.0\.0: no published regular GitHub Release/);
  assert.deepEqual(none.calls, [['release', 'view', 'v1.0.0', '--repo', 'owner/name', '--json', 'isDraft,isPrerelease'], ['release', 'view', 'v0.9.0', '--repo', 'owner/name', '--json', 'isDraft,isPrerelease']]);

  for (const [what, release] of [['a pre-release', { isDraft: false, isPrerelease: true }], ['a draft', { isDraft: true, isPrerelease: false }], ['an answer without the fields', {}]]) {
    assert.throws(() => check(fakeGh({ releases: { 'v0.9.0': PRE, 'v1.0.0': release } })), /outside the allow-list/, what);
  }
  assert.throws(() => check(fakeGh({ down: true })), /v1\.0\.0: could not be checked \(Command failed: gh release view\)/, 'a token or network failure fails closed');

  assert.equal(check(fakeGh({ releases: { 'v0.9.0': PRE, 'v1.0.0': REGULAR } })), undefined, 'published: the guard is over');
});

test('L-2: the candidate must have a published pre-release GitHub Release; a refused or draft one does not count', () => {
  const changed = ['CHANGELOG.md'];
  assert.equal(checkFinalAfterRc('1.0.0', fakeGit({ changed, candidate: true })), 'v0.9.0', 'published pre-release: passes');
  assert.throws(() => checkFinalAfterRc('1.0.0', fakeGit({ changed, candidate: false })), /published as a pre-release.*v0\.9\.0: no published pre-release GitHub Release/, 'never published, refused, draft or a regular release');
  assert.throws(() => checkFinalAfterRc('1.0.0', fakeGit({ changed, candidate: () => { throw new Error('HTTP 502: Bad Gateway\nmore'); } })), /v0\.9\.0: could not be checked \(HTTP 502: Bad Gateway\)/, 'a failed lookup fails closed');
  // A refused newest candidate is skipped; the older published one is the base, and the changes since it are judged as before.
  const only2 = (tag) => tag === 'v0.9.2';
  const tags = ['v0.9.2', 'v0.9.4'];
  assert.equal(checkFinalAfterRc('1.0.0', fakeGit({ tags, candidate: only2, changed })), 'v0.9.2');
  assert.throws(() => checkFinalAfterRc('1.0.0', fakeGit({ tags, candidate: only2, changed: ['src/a.js'] })), /differs from v0\.9\.2 outside the allow-list.*v0\.9\.4: no published pre-release/);
  // The lookups are bounded and only made for ancestors.
  const asked = [];
  const many = Array.from({ length: 8 }, (_, i) => `v0.9.${i}`);
  assert.throws(() => checkFinalAfterRc('1.0.0', fakeGit({ tags: many, candidate: (t) => { asked.push(t); return false; } })), /published as a pre-release/);
  assert.deepEqual(asked, ['v0.9.7', 'v0.9.6', 'v0.9.5', 'v0.9.4', 'v0.9.3']);
  asked.length = 0;
  assert.throws(() => checkFinalAfterRc('1.0.0', fakeGit({ tags: many, ancestor: false, candidate: (t) => { asked.push(t); return true; } })), /not an ancestor/);
  assert.deepEqual(asked, [], 'no lookup for a tag that is not behind the commit');
});

test('L-2 with real git and a fake gh: published pre-release, never published, draft, regular and lookup failure', () => {
  const { root, git, write } = repoAtRc();
  write('package.json', MANIFEST({ version: '1.0.0' }));
  write('CHANGELOG.md', 'new\n');
  git('commit', '-q', '-a', '-m', 'final');
  const check = (releases) => checkFinalAfterRc('1.0.0', rcGit(root, releases));
  assert.equal(check({ 'v0.9.0': PRE }), 'v0.9.0', 'a published pre-release');
  assert.throws(() => check({}), /published as a pre-release.*v0\.9\.0: no published pre-release GitHub Release/, 'refused or never published: release not found');
  assert.throws(() => check({ 'v0.9.0': { isDraft: true, isPrerelease: true } }), /v0\.9\.0: no published pre-release/, 'a draft');
  assert.throws(() => check({ 'v0.9.0': REGULAR }), /v0\.9\.0: no published pre-release/, 'a regular release instead of a pre-release');
  assert.throws(() => check({ 'v0.9.0': {} }), /v0\.9\.0: no published pre-release/, 'an answer without the fields');
  const down = fakeGh({ down: true });
  assert.throws(() => checkFinalAfterRc('1.0.0', gitCli(root, { runGh: down.runGh, repo: 'owner/name' })), /v0\.9\.0: could not be checked \(Command failed: gh release view\)/, 'a token or network failure fails closed');
});

test('no test starts the real gh: a runner without a token or network would make it slow or fail (CI run 50731474545)', () => {
  const found = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js') && full !== __filename && /\b(execFile|spawn|exec)(Sync)?\(\s*['"`]gh['"`]/.test(fs.readFileSync(full, 'utf8'))) found.push(path.relative(path.resolve(__dirname, '..'), full));
    }
  };
  walk(path.resolve(__dirname, '..'));
  assert.deepEqual(found, [], 'use a stand-in runGh (fakeGh) instead');
});
