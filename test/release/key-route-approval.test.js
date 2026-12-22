'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { checkKeyRouteApproval, APPROVAL_FILE } = require('../../tools/release/key-route-approval');
const { MANIFEST } = require('../vscode/fake-vscode');

const manifest = (key, terminal = false) => ({ contributes: { configuration: { properties: { 'familiar.cards.keyAnswers': { default: key }, 'familiar.cards.terminalSessions': { default: terminal } } } } });
const GOOD = 'Approved: 2027-01-05\nOwner: the owner\nConditions met: B5 dialog signatures; real-CLI contract test for CLI 2.1.360; dogfood period result: two weeks, no wrong answer.\n';
const reader = (text) => (file) => {
  assert.equal(file, path.join('/repo', APPROVAL_FILE), 'it reads docs/security/key-route-release-approval.md and nothing else');
  return text;
};
const run = (m, release, text) => checkKeyRouteApproval(m, { release, root: '/repo', read: reader(text) });

test('the committed manifest: both settings default on in the development line, and a release then needs the approval file', () => {
  assert.equal(MANIFEST.contributes.configuration.properties['familiar.cards.keyAnswers'].default, true);
  assert.equal(MANIFEST.contributes.configuration.properties['familiar.cards.terminalSessions'].default, true);
  assert.equal(MANIFEST.contributes.configuration.properties['familiar.cards.keyAnswers'].scope, 'machine');
});

test('default off: nothing to check, in release mode too (a missing file is not read)', () => {
  for (const release of [true, false]) assert.deepEqual(run(manifest(false), release, undefined), { problems: [], warnings: [] });
  assert.deepEqual(run(manifest(undefined), true, undefined), { problems: [], warnings: [] });
  assert.deepEqual(run({}, true, undefined), { problems: [], warnings: [] });
});

test('default on, no approval file: a problem in release mode that says exactly what to do, a warning otherwise', () => {
  const release = run(manifest(true), true, undefined);
  assert.equal(release.problems.length, 1);
  assert.match(release.problems[0], /familiar\.cards\.keyAnswers has "default": true but docs\/security\/key-route-release-approval\.md does not exist\./);
  assert.match(release.problems[0], /set "default": false/);
  assert.match(release.problems[0], /"Approved: YYYY-MM-DD" and "Owner: <name>"/);
  assert.match(release.problems[0], /B5 dialog signatures, a real-CLI contract test per CLI release, and the result of the dogfood period/);
  assert.match(release.problems[0], /Do not create that file without the owner's decision/);
  const dev = run(manifest(true), false, undefined);
  assert.deepEqual(dev.problems, []);
  assert.equal(dev.warnings[0], release.problems[0]);
});

test('default on with a complete approval file: no problem', () => {
  assert.deepEqual(run(manifest(true), true, GOOD).problems, []);
  assert.deepEqual(run(manifest(true), false, GOOD).warnings, []);
});

test('an incomplete file does not pass: each missing part is named', () => {
  const cases = [
    ['', ['a date line', 'an owner line', 'condition B5', 'real-CLI contract test', 'dogfood']],
    ['Approved: 2027-01-05\nOwner: x\nB5 dogfood', ['real-CLI contract test']],
    ['Approved: soon\nOwner: x\nB5 real-CLI contract test dogfood', ['a date line']],
    ['Approved: 2027-01-05\nOwner:\nB5 real-CLI contract test dogfood', ['an owner line']],
    ['Approved: 2027-01-05\nOwner: x\nreal-CLI contract test dogfood', ['condition B5']],
    ['Approved: 2027-01-05\nOwner: x\nB5 real-CLI contract test', ['condition "dogfood"']],
    ['Approved: 2027-1-5\nOwner: x\nB5 real-CLI contract test dogfood', ['a date line']],
  ];
  for (const [text, expected] of cases) {
    const { problems } = run(manifest(true), true, text);
    assert.equal(problems.length, 1, JSON.stringify(text));
    assert.match(problems[0], /exists but lacks:/);
    for (const part of expected) assert.ok(problems[0].includes(part), `${JSON.stringify(text)} names ${part}`);
  }
  // B5 inside another word does not count
  assert.equal(run(manifest(true), true, 'Approved: 2027-01-05\nOwner: x\nAB5C real-CLI contract test dogfood').problems.length, 1);
});

test('terminalSessions default on is a note only, in both modes; default off says nothing', () => {
  for (const release of [true, false]) {
    const on = run(manifest(false, true), release, undefined);
    assert.deepEqual(on.problems, []);
    assert.equal(on.warnings.length, 1);
    assert.match(on.warnings[0], /familiar\.cards\.terminalSessions defaults to true/);
  }
  assert.deepEqual(run(manifest(false, false), true, undefined), { problems: [], warnings: [] });
});

test('the real checkout: the approval file is absent, so the development manifest passes in CI and fails a release', () => {
  const dev = checkKeyRouteApproval(MANIFEST, { release: false });
  const release = checkKeyRouteApproval(MANIFEST, { release: true });
  assert.deepEqual(dev.problems, []);
  assert.ok(dev.warnings.some((w) => /key-route-release-approval\.md does not exist/.test(w)));
  assert.equal(release.problems.length, 1);
});

test('the preflight runs this check on every push and fails the release on its problems', () => {
  const source = require('fs').readFileSync(path.join(__dirname, '..', '..', 'tools', 'release', 'preflight.js'), 'utf8');
  assert.match(source, /require\('\.\/key-route-approval'\)/);
  assert.match(source, /checkKeyRouteApproval\(MANIFEST, \{ release: RELEASE \}\)[\s\S]*result\.problems\.forEach\(fail\)/);
  assert.match(source, /\n {2}checkKeyRoute\(\);/);
});
