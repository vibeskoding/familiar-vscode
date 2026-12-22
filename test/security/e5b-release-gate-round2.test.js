'use strict';
// E5b independent security review, round 11 (fix/approvals-gate 2f12dd4): what the hardened release gate still lets through. Tests marked F-13x
// assert the SECURE behaviour and FAIL until fixed; the controls must stay green. Time O(1). No product code is changed here.
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkKeyRouteApproval, plainText, KEY_ROUTE_FILES, CLI_RANGE } = require('../../tools/release/key-route-approval');

const KEY = 'familiar.cards.keyAnswers';
const TERMINAL = 'familiar.cards.terminalSessions';
const manifest = { contributes: { configuration: { properties: { [KEY]: { default: true }, [TERMINAL]: { default: true } } } } };
const GOOD = ['Approved: 2026-12-22', 'Owner: ifundeasy', 'Commit: abcdef1', `CLI range: ${CLI_RANGE}`, 'B5 dialog signatures: done', 'real-CLI contract test: green', 'dogfood: two weeks', TERMINAL].join('\n');
const okGit = () => '';
const run = (text, git = okGit) => checkKeyRouteApproval(manifest, { release: true, root: '/x', read: () => text, git });

test('control: a complete file with a commit that git accepts passes; a commit git does not know, or that is not an ancestor, or that is out of date, is a problem', () => {
  assert.equal(run(GOOD).problems.length, 0);
  const status = (code) => Object.assign(new Error('git'), { status: code });
  assert.ok(run(GOOD, () => { throw status(1); }).problems.length > 0, 'unknown commit');
  assert.ok(run(GOOD, (args) => { if (args[0] === 'merge-base') throw status(1); return ''; }).problems.length > 0, 'not an ancestor');
  assert.ok(run(GOOD, (args) => (args[0] === 'diff' ? 'src/core/waiting-hint.js\n' : '')).problems.length > 0, 'key-route file changed since');
});

test('control: comments, fences and an unclosed comment or fence hide nothing into an approval', () => {
  assert.ok(run(`<!--\n${GOOD}\n-->`).problems.length > 0);
  assert.ok(run(`\`\`\`\n${GOOD}\n\`\`\``).problems.length > 0);
  assert.ok(run(`<!-- never closed\n${GOOD}`).problems.length > 0);
  assert.ok(run(`~~~\n${GOOD}`).problems.length > 0);
  assert.equal(plainText('a\n<!-- x -->\nb'), 'a\n\nb');
});

test('F-13a LOW: an indented code block (four spaces or a tab) is not an approval either', () => {
  const indented = GOOD.split('\n').map((line) => `    ${line}`).join('\n');
  assert.ok(run(indented).problems.length > 0, 'the line patterns accept any leading white space');
});

test('F-13b LOW: git that cannot run is a warning in a release; it must be a problem (the release job must have git and the full history)', () => {
  const spawnFailure = () => { throw Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' }); };
  const result = run(GOOD, spawnFailure);
  assert.ok(result.problems.length > 0, 'a release that cannot verify the approved commit would pass');
});

test('F-13c LOW: the files whose change voids the approval include the ones that decide what a click may do', () => {
  for (const file of ['src/vscode/input.js', 'src/core/input-frames.js', 'src/core/card-model.js', 'src/vscode/panel-cards.js']) {
    assert.ok(KEY_ROUTE_FILES.includes(file), `${file} is not watched: the setting reader, the frame table, grantLocked and the answer dispatch can change after approval`);
  }
});
