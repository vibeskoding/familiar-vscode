'use strict';
// The related-test selector (tools/test/related.js): which unit, page and end-to-end files a change runs, when it runs everything, and which
// commit it compares with. Selection cases read this checkout; git cases use a scratch repository under .cache/.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('../core/helpers');
const { select, partOf, resolveBase, releaseBase } = require('../../tools/test/related');
const { windowsOf } = require('../e2e/run');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const MANIFEST = read('package.json');
const edited = (text, edit) => {
  const json = JSON.parse(text);
  edit(json);
  return JSON.stringify(json);
};

/** The selection for `changed`; `before` maps a file to its text at the base. */
const pick = (changed, before = {}) => select({ changed, before: (file) => before[file] });

test.after(cleanup);

test('a base that cannot be determined runs everything', () => {
  const all = select({ changed: null });
  assert.match(all.full, /base/);
  assert.ok(all.unit.length > 300 && all.page.length > 100);
  assert.equal(all.e2e, 'all');
});

test('dependencies, the lockfile and the build or test-runner configuration run everything', () => {
  const cases = [
    [['package.json'], { 'package.json': edited(MANIFEST, (m) => { m.devDependencies.esbuild = '0.0.1'; }) }],
    [['package.json'], { 'package.json': edited(MANIFEST, (m) => { m.scripts.build = 'other'; }) }],
    [['package-lock.json'], { 'package-lock.json': edited(read('package-lock.json'), (m) => { m.packages['node_modules/esbuild'].version = '0.0.1'; }) }],
    [['esbuild.js'], {}],
    [['src/webview/renderers/math/build.js'], {}],
    [['tools/test/unit.js'], {}],
  ];
  for (const [changed, before] of cases) assert.ok(pick(changed, before).full, changed[0]);
});

test('a workflow or selector change runs the release tool tests, not everything', () => {
  for (const file of ['.github/workflows/ci.yml', 'tools/test/related.js']) {
    const got = pick([file]);
    assert.equal(got.full, undefined, file);
    assert.ok(got.unit.includes('test/release/ci-gate.test.js') && got.unit.includes('test/tools/related.test.js'), file);
    assert.ok(!got.unit.includes('test/core/trash.test.js'), file);
    assert.deepEqual([got.page, got.e2e], [[], []], file);
  }
  const added = pick(['package.json'], { 'package.json': edited(MANIFEST, (m) => { delete m.scripts['test:related']; }) });
  assert.equal(added.full, undefined, 'a new script is not runner configuration');
});

test('a version bump alone runs neither everything nor the VS Code tests', () => {
  const got = pick(['package.json', 'package-lock.json'], {
    'package.json': edited(MANIFEST, (m) => { m.version = '0.0.1'; }),
    'package-lock.json': edited(read('package-lock.json'), (m) => { m.version = '0.0.1'; m.packages[''].version = '0.0.1'; }),
  });
  assert.equal(got.full, undefined);
  assert.ok(!got.unit.includes('test/vscode/panel.test.js'), 'panel.test.js meets package.json only through the fake vscode');
  assert.deepEqual(got.e2e, []);
  assert.deepEqual(got.page, []);
});

test('a core module selects the tests that load it, no page test, and its end-to-end suites', () => {
  const got = pick(['src/core/trash.js']);
  assert.equal(got.full, undefined);
  assert.ok(got.unit.includes('test/core/trash.test.js'));
  assert.ok(got.unit.includes('test/smoke/smoke.test.js'));
  assert.ok(!got.unit.includes('test/core/diffstat.test.js'));
  assert.deepEqual(got.page, []);
  assert.ok(got.e2e.includes('remove-restore') && got.e2e.includes('sync-delete') && got.e2e.includes('panel-smoke'));
  assert.ok(!got.e2e.includes('panel-digest'));
});

test('a source a test loads by path (path.join, not a literal require) still selects it', () => {
  assert.ok(pick(['src/vscode/deletion.js']).unit.includes('test/vscode/deletion.test.js'));
  assert.ok(pick(['src/vscode/panel.js']).unit.includes('test/vscode/panel.test.js'), 'through the harness that loads extension.js');
});

test('a webview feature selects its page tests and the page guards; the page shell selects every page test', () => {
  const composer = pick(['media/panel/composer.js']);
  assert.ok(composer.page.includes('test/page/composer-left.test.js'));
  assert.ok(composer.page.includes('test/page/ui-standard.test.js') && composer.page.includes('test/page/page.test.js'));
  assert.ok(!composer.page.includes('test/page/drawio-page.test.js'));
  assert.ok(composer.e2e.includes('panel-send'));
  const all = pick(['media/panel/panel.css']).page.length;
  assert.ok(all > 100);
  assert.equal(pick(['src/webview/transcript.js']).page.length, all);
  assert.equal(pick(['src/webview/dom.js']).page.length, all, 'no page test carries its name: all of them');
});

test('documents select only the tests that read them and are never reported as unmapped', () => {
  const got = pick(['README.md', 'docs/testing-e2e.md', 'CHANGELOG.md']);
  assert.equal(got.full, undefined);
  assert.deepEqual(got.page, []);
  assert.deepEqual(got.e2e, []);
  assert.deepEqual(got.unmapped, []);
  assert.ok(!got.unit.includes('test/core/trash.test.js'));
});

test('a changed file no test relates to is reported', () => {
  const stray = ['unrelated', 'bin'].join('.');
  assert.deepEqual(pick([stray]).unmapped, [stray]);
  assert.deepEqual(pick([]), { full: undefined, unit: [], page: [], e2e: [], unmapped: [] });
});

test('test files, harness and fixtures', () => {
  assert.deepEqual(pick(['test/core/trash.test.js']).unit, ['test/core/trash.test.js']);
  assert.deepEqual(pick(['test/e2e/suite/states.e2e.js']).e2e, ['states']);
  assert.equal(pick(['test/e2e/run.js']).e2e, 'all');
  assert.ok(pick(['test/page/browser.js']).page.length > 100);
  assert.ok(pick(['test/fixtures/digest/schema.json']).unit.some((file) => file.startsWith('test/core/digest')));
});

test('end-to-end window selection accepts reload in a list', () => {
  assert.deepEqual(windowsOf(undefined), { suite: true, reload: true });
  assert.deepEqual(windowsOf('reload'), { suite: false, reload: true });
  assert.deepEqual(windowsOf('states.e2e,reload'), { suite: true, reload: true });
  assert.deepEqual(windowsOf('states'), { suite: true, reload: false });
});

/** A scratch repository: tags v1.0.0, v1.2.0 and v1.10.0 behind HEAD, v2.0.0 on HEAD. */
function history() {
  const dir = tempDir('related-git-');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-q', '-b', 'main');
  const shas = ['v1.0.0', 'v1.2.0', 'v1.10.0', 'v2.0.0'].map((tag, i) => {
    fs.writeFileSync(path.join(dir, `f${i}`), tag);
    git('add', '.');
    git('commit', '-q', '-m', tag);
    git('tag', tag);
    return git('rev-parse', 'HEAD');
  });
  return { dir, shas };
}

test('the base of a run: a given commit, or nothing when it cannot be known', () => {
  const { dir, shas } = history();
  assert.equal(resolveBase({ root: dir, given: shas[1] }), shas[1]);
  for (const given of ['', '0'.repeat(40), 'f'.repeat(40), '--output=x']) assert.equal(resolveBase({ root: dir, given }), null, given);
  assert.equal(resolveBase({ root: dir, given: undefined }), null, 'no origin/main to compare with');
});

test('the release base is the newest published v* tag strictly behind HEAD', () => {
  const { dir, shas } = history();
  assert.equal(releaseBase({ root: dir, published: () => true }), shas[2], 'v1.10.0, not v1.2.0 and not the tag on HEAD');
  assert.equal(releaseBase({ root: dir, published: (tag) => tag !== 'v1.10.0' }), shas[1], 'a refused release leaves its tag behind');
  assert.equal(releaseBase({ root: dir, published: () => false }), null);
  assert.equal(releaseBase({ root: dir, published: () => { throw new Error('no token'); } }), null);
});

test('the parts of a CI run hold every test exactly once, and a part that is not understood stops the run', () => {
  const all = select({ changed: null });
  for (const name of ['ci.yml', 'ci-macos.yml']) {
    const yaml = read(`.github/workflows/${name}`);
    const parts = /^ +part: \[(.+)\]$/m.exec(yaml)[1].split(', ').map((part) => partOf(all, part));
    assert.deepEqual(parts.flatMap((part) => part.unit).sort(), [...all.unit].sort(), name);
    assert.deepEqual(parts.flatMap((part) => part.page).sort(), [...all.page].sort(), name);
    assert.match(yaml, /FAMILIAR_TEST_PART: \$\{\{ matrix\.part \}\}\n\s+run: npm run test:related\n/, name);
  }
  const release = read('.github/workflows/release.yml');
  const shared = ['unit', .../^ +part: \[(.+)\]$/m.exec(release)[1].split(', ')].map((part) => partOf(all, part));
  assert.deepEqual([shared.flatMap((part) => part.unit).sort(), shared.flatMap((part) => part.page).sort()], [[...all.unit].sort(), [...all.page].sort()]);
  assert.match(release, /FAMILIAR_TEST_PART: unit\n\s+run: npm run test:related\n/);
  assert.match(release, /FAMILIAR_TEST_PART: \$\{\{ matrix\.part \}\}\n\s+run: npm run test:related\n/);
  assert.match(release, /needs: \[gate, package, page-tests\]/, 'nothing is published before every part passed');
  for (const unset of [undefined, '']) assert.deepEqual(partOf(all, unset), { unit: all.unit, page: all.page });
  assert.deepEqual(partOf({ unit: ['u'], page: ['p'] }, 'page 2/3'), { unit: [], page: [] });
  for (const wrong of ['page', 'units', 'page 0/3', 'page 4/3', 'page 1/0', 'page 1/3 ', 'page 1/3\n', 'unit, page 1/3']) assert.throws(() => partOf(all, wrong), /FAMILIAR_TEST_PART/, wrong);
});

test('every workflow that tests runs the related tests against a full history', () => {
  for (const name of ['ci.yml', 'ci-macos.yml']) {
    const yaml = read(`.github/workflows/${name}`);
    assert.match(yaml, /npm run test:related\n/, name);
    assert.match(yaml, /npm run test:related:e2e/, name);
    assert.doesNotMatch(yaml, /run: (xvfb-run.*)?npm (test|run test:e2e)$/m, name);
    assert.equal(yaml.match(/fetch-depth: 0/g).length, 2, name);
    assert.equal(yaml.match(/FAMILIAR_TEST_BASE: \$\{\{ github\.event\.pull_request\.base\.sha \|\| github\.event\.before \}\}/g).length, 3, name);
  }
  const release = read('.github/workflows/release.yml');
  assert.match(release, /node tools\/test\/related\.js base --release >> "\$GITHUB_OUTPUT"/);
  assert.equal(release.match(/FAMILIAR_TEST_BASE: \$\{\{ needs\.gate\.outputs\.test_base \}\}\n\s+FAMILIAR_TEST_PART: .+\n\s+run: npm run test:related\n/g).length, 2);
  assert.equal(path.isAbsolute(ROOT), true);
});
