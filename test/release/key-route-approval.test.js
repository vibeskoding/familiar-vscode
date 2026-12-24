'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { checkKeyRouteApproval, plainText, APPROVAL_FILE, CLI_RANGE, KEY_ROUTE_FILES } = require('../../tools/release/key-route-approval');
const { MANIFEST } = require('../vscode/fake-vscode');

const manifest = (key, terminal = false) => ({ contributes: { configuration: { properties: { 'familiar.cards.keyAnswers': { default: key }, 'familiar.cards.terminalSessions': { default: terminal } } } } });
const GOOD = 'Approved: 2027-01-05\nOwner: the owner\nCommit: 0123abc\nCLI range: 2.1.348 to 2.2.0\nTerminal sessions: familiar.cards.terminalSessions default-on watching is accepted.\nConditions met: B5 dialog signatures; real-CLI contract test for CLI 2.1.360; dogfood period result: two weeks, no wrong answer.\n';
const reader = (text) => (file) => {
  assert.equal(file, path.join('/repo', APPROVAL_FILE), 'it reads docs/security/key-route-release-approval.md and nothing else');
  return text;
};
const okGit = () => '';
const run = (m, release, text, git = okGit) => checkKeyRouteApproval(m, { release, root: '/repo', read: reader(text), git });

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
  assert.match(release.problems[0], /"Approved: YYYY-MM-DD", "Owner: <name>", "Commit: <sha>" and "CLI range: 2\.1\.348 to 2\.2\.0"/);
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

test('the real checkout: the owner\'s approval file is complete and names the default-on settings', () => {
  // The commit it names is checked against git by the preflight of the release job (full history); CI's checkout is shallow.
  for (const release of [true, false]) {
    const found = checkKeyRouteApproval(MANIFEST, { release, git: okGit });
    assert.deepEqual(found.problems, []);
    assert.equal(found.warnings.length, 1, 'only the note that terminal sessions are watched by default');
    assert.match(found.warnings[0], /familiar\.cards\.terminalSessions defaults to true.*named in/);
  }
});

test('the preflight runs this check on every push and fails the release on its problems', () => {
  const source = require('fs').readFileSync(path.join(__dirname, '..', '..', 'tools', 'release', 'preflight.js'), 'utf8');
  assert.match(source, /require\('\.\/key-route-approval'\)/);
  assert.match(source, /checkKeyRouteApproval\(MANIFEST, \{ release: RELEASE \}\)[\s\S]*result\.problems\.forEach\(fail\)/);
  assert.match(source, /\n {2}checkKeyRoute\(\);/);
});

test('F-10d: the CLI range is the key table\'s version gate, read from the code', () => {
  assert.equal(CLI_RANGE, '2.1.348 to 2.2.0');
  for (const range of ['1.0.0 to 9.9.9', '2.1.348 to 2.3.0', '2.1.0 to 2.2.0', '2.1.348', '2.1.348 to 2.2.0 and more']) {
    const { problems } = run(manifest(true), true, BASE.replace('2.1.348 to 2.2.0', range));
    assert.equal(problems.length, 1, range);
    assert.match(problems[0], /CLI range: 2\.1\.348 to 2\.2\.0/);
  }
});

test('F-10c: plain lines only: a comment, a fence (backticks or tildes, even unclosed) or a line inside one is not an approval', () => {
  assert.equal(plainText('a\n<!--\nb\n-->\nc').replace(/\n+/g, ' '), 'a c');
  assert.equal(plainText('a\n<!-- never closed\nb'), 'a\n');
  assert.equal(plainText('a\n```\nb\n```\nc'), 'a\nc');
  assert.equal(plainText('a\n~~~~\nb\n~~~\nc\n~~~~\nd'), 'a\nd');
  assert.equal(plainText('a\n```\nb\n~~~\nc'), 'a');
  for (const wrapped of [`<!--\n${BASE}\n-->`, `\`\`\`\n${BASE}\n\`\`\``, `~~~\n${BASE}`, `<!-- ${BASE} -->`]) assert.equal(run(manifest(true), true, wrapped).problems.length, 1, wrapped.slice(0, 12));
  assert.equal(run(manifest(true), true, `# Approval\n\n${BASE}`).problems.length, 0);
});

test('F-10a and F-10b: the default is read from an array configuration, from several objects and from configurationDefaults', () => {
  const prop = (value) => ({ type: 'boolean', default: value });
  const forms = [
    { contributes: { configuration: [{ properties: { 'familiar.cards.keyAnswers': prop(true) } }] } },
    { contributes: { configuration: [{ properties: { a: prop(false) } }, { properties: { 'familiar.cards.keyAnswers': prop(true) } }] } },
    { contributes: { configuration: { properties: { 'familiar.cards.keyAnswers': prop(false) } }, configurationDefaults: { 'familiar.cards.keyAnswers': true } } },
    { contributes: { configuration: [], configurationDefaults: { 'familiar.cards.keyAnswers': true } } },
  ];
  for (const m of forms) assert.equal(run(m, true, undefined).problems.length, 1, JSON.stringify(m).slice(0, 80));
  const off = [{ contributes: { configuration: [{ properties: { 'familiar.cards.keyAnswers': prop(false) } }] } }, { contributes: { configuration: 5, configurationDefaults: 'x' } }, { contributes: {} }];
  for (const m of off) assert.deepEqual(run(m, true, undefined).problems, [], JSON.stringify(m));
  const terminal = { contributes: { configuration: [{ properties: {} }], configurationDefaults: { 'familiar.cards.terminalSessions': true } } };
  assert.equal(run(terminal, true, undefined).problems.length, 1, 'terminalSessions through configurationDefaults is gated too');
});

test('the commit in the file must be in this repository, an ancestor of HEAD, with the key-route files unchanged since', () => {
  const calls = [];
  const gitWith = (fail) => (args) => {
    calls.push(args.join(' '));
    const key = args[0] === 'diff' ? 'diff' : args[0] === 'merge-base' ? 'ancestor' : 'known';
    const out = fail[key];
    if (out === 'exit') throw Object.assign(new Error('exit 1'), { status: 1 });
    if (out === 'missing') throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return typeof out === 'string' ? out : '';
  };
  assert.deepEqual(run(manifest(true), true, GOOD, gitWith({})).problems, []);
  assert.deepEqual(calls.slice(0, 3), ['cat-file -e 0123abc^{commit}', 'merge-base --is-ancestor 0123abc HEAD', `diff --name-only 0123abc HEAD -- ${KEY_ROUTE_FILES.join(' ')}`]);
  assert.match(run(manifest(true), true, GOOD, gitWith({ known: 'exit' })).problems[0], /commit 0123abc is not in this repository/);
  assert.match(run(manifest(true), true, GOOD, gitWith({ ancestor: 'exit' })).problems[0], /not an ancestor of HEAD/);
  assert.match(run(manifest(true), true, GOOD, gitWith({ diff: 'src/core/waiting-hint.js\n' })).problems[0], /key-route files changed after the approved commit 0123abc: src\/core\/waiting-hint\.js/);
  const noGit = run(manifest(true), true, GOOD, gitWith({ known: 'missing' }));
  assert.equal(noGit.problems.length, 1, 'F-13b: a release that cannot verify the approved commit does not pass');
  assert.match(noGit.problems[0], /could not be checked because git cannot run here \(the release job needs git and the full history/);
  assert.match(run(manifest(true), false, GOOD, gitWith({ known: 'missing' })).warnings.join('\n'), /git cannot run here/);
  assert.deepEqual(run(manifest(true), false, GOOD, gitWith({ known: 'missing' })).problems, []);
  const dev = run(manifest(true), false, GOOD, gitWith({ ancestor: 'exit' }));
  assert.deepEqual(dev.problems, []);
  assert.match(dev.warnings[0], /out of date/);
});

test('F-13: the release job checks out the full history, and the watched files include what decides a click', () => {
  const yml = require('fs').readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'release.yml'), 'utf8');
  const job = yml.slice(yml.indexOf('\n  package:'), yml.indexOf('\n  publish:'));
  assert.match(job, /actions\/checkout@[0-9a-f]{40}[^\n]*\n\s+with:\n(?:\s+#[^\n]*\n|\s+persist-credentials: false\n)*\s+fetch-depth: 0/);
  for (const file of ['src/vscode/input.js', 'src/core/input-frames.js', 'src/core/card-model.js', 'src/vscode/panel-cards.js']) assert.ok(KEY_ROUTE_FILES.includes(file), file);
  const indented = GOOD.split('\n').map((line) => `    ${line}`).join('\n');
  assert.equal(run(manifest(true), true, indented).problems.length, 1);
  assert.equal(run(manifest(true), true, GOOD.split('\n').map((line) => `\t${line}`).join('\n')).problems.length, 1);
});
