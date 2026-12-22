'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { checkKeyRouteApproval, APPROVAL_FILE } = require('../../tools/release/key-route-approval');
const { MANIFEST } = require('../vscode/fake-vscode');

const manifest = (key, terminal = false) => ({ contributes: { configuration: { properties: { 'familiar.cards.keyAnswers': { default: key }, 'familiar.cards.terminalSessions': { default: terminal } } } } });
const GOOD = 'Approved: 2027-01-05\nOwner: the owner\nCommit: 0123abc\nCLI range: 2.1.348 to 2.2.0\nTerminal sessions: familiar.cards.terminalSessions default-on watching is accepted.\nConditions met: B5 dialog signatures; real-CLI contract test for CLI 2.1.360; dogfood period result: two weeks, no wrong answer.\n';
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
  assert.match(release.problems[0], /"Approved: YYYY-MM-DD", "Owner: <name>", "Commit: <sha>" and "CLI range: <from> to <below>"/);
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

const BASE = 'Approved: 2027-01-05\nOwner: x\nCommit: abcdef1\nCLI range: 2.1.348 to 2.2.0\nB5 real-CLI contract test dogfood\n';

test('an incomplete file does not pass: each missing part is named', () => {
  const cases = [
    ['', ['a date line', 'an owner line', 'a commit line', 'a CLI line', 'condition B5', 'real-CLI contract test', 'dogfood']],
    [BASE.replace('real-CLI contract test ', ''), ['real-CLI contract test']],
    [BASE.replace('2027-01-05', 'soon'), ['a date line']],
    [BASE.replace('2027-01-05', '2027-1-5'), ['a date line']],
    [BASE.replace('Owner: x', 'Owner:'), ['an owner line']],
    [BASE.replace('Commit: abcdef1\n', ''), ['a commit line']],
    [BASE.replace('abcdef1', 'xyz'), ['a commit line']],
    [BASE.replace('CLI range: 2.1.348 to 2.2.0\n', ''), ['a CLI line']],
    [BASE.replace('2.1.348 to 2.2.0', '2.1.348'), ['a CLI line']],
    [BASE.replace('B5 ', ''), ['condition B5']],
    [BASE.replace(' dogfood', ''), ['condition "dogfood"']],
  ];
  for (const [text, expected] of cases) {
    const { problems } = run(manifest(true), true, text);
    assert.equal(problems.length, 1, JSON.stringify(text));
    assert.match(problems[0], /exists but lacks:/);
    for (const part of expected) assert.ok(problems[0].includes(part), `${JSON.stringify(text)} names ${part}`);
  }
  assert.deepEqual(run(manifest(true), true, BASE).problems, []);
  // B5 inside another word does not count
  assert.equal(run(manifest(true), true, BASE.replace('B5 ', 'AB5C ')).problems.length, 1);
});

test('terminalSessions default on must be named in the approval file (L-8): a problem in a release, a warning otherwise; named, only a note', () => {
  const UNNAMED = GOOD.replace(/^Terminal sessions:.*\n/m, '');
  for (const [key, text] of [[false, undefined], [false, 'Approved: x'], [true, UNNAMED]]) {
    const named = run(manifest(key, true), true, key ? GOOD : 'Approved: 2027-01-05 familiar.cards.terminalSessions accepted');
    assert.deepEqual(named.problems, [], `${key}: named`);
    assert.match(named.warnings[0], /familiar\.cards\.terminalSessions defaults to true.*\(named in docs\/security\/key-route-release-approval\.md\)/);
    const unnamed = run(manifest(key, true), true, text);
    assert.match(unnamed.problems.join('\n'), /familiar\.cards\.terminalSessions defaults to true: approval requests of terminal sessions are watched from the first run, after a one-time information notice, but docs\/security\/key-route-release-approval\.md does not name familiar\.cards\.terminalSessions\. Either set "default": false/);
    const dev = run(manifest(key, true), false, text);
    assert.deepEqual(dev.problems, []);
    assert.ok(dev.warnings.some((w) => /does not name familiar\.cards\.terminalSessions/.test(w)));
  }
  assert.deepEqual(run(manifest(false, false), true, undefined), { problems: [], warnings: [] });
});

test('the real checkout: the approval file is absent, so the development manifest passes in CI and fails a release', () => {
  const dev = checkKeyRouteApproval(MANIFEST, { release: false });
  const release = checkKeyRouteApproval(MANIFEST, { release: true });
  assert.deepEqual(dev.problems, []);
  assert.ok(dev.warnings.some((w) => /key-route-release-approval\.md does not exist/.test(w)));
  assert.equal(release.problems.length, 2, 'keyAnswers and terminalSessions are both unapproved');
});

test('the preflight runs this check on every push and fails the release on its problems', () => {
  const source = require('fs').readFileSync(path.join(__dirname, '..', '..', 'tools', 'release', 'preflight.js'), 'utf8');
  assert.match(source, /require\('\.\/key-route-approval'\)/);
  assert.match(source, /checkKeyRouteApproval\(MANIFEST, \{ release: RELEASE \}\)[\s\S]*result\.problems\.forEach\(fail\)/);
  assert.match(source, /\n {2}checkKeyRoute\(\);/);
});
