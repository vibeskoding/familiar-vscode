'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { checkDocsCurrent, entryOf, adds, userDocs } = require('../../tools/release/docs-current');

const entry = (version, body) => `## [${version}] - 2027-01-01\n\nA summary.\n\n${body}\n`;
const ADDED = '### Added\n\n- A new thing.\n';
const FIXED = '### Fixed\n\n- An old thing.\n';
const changelog = (body) => `# Changelog\n\n## [Unreleased]\n\n${entry('2.5.3', body)}\n${entry('2.5.2', ADDED)}`;
/** git as the check calls it: the tag before, then the files that changed since it. */
const gitWith = (changed, calls = []) => (args) => {
  calls.push(args);
  return args[0] === 'describe' ? 'v2.5.2\n' : `${changed.join('\n')}\n`;
};
const run = ({ body = ADDED, changed = [], files = {}, release = true, git = gitWith(changed) } = {}) => checkDocsCurrent('2.5.3', {
  release, git, docs: ['README.md', 'docs/guide.md'], read: (file) => (file === 'CHANGELOG.md' ? changelog(body) : files[file] || 'text'),
});

test('a version that adds features needs a changed README and a changed guide', () => {
  assert.deepEqual(run({ changed: ['README.md', 'docs/guide.md'] }), { problems: [], warnings: [] });
  const one = run({ changed: ['docs/guide.md'] }).problems;
  assert.equal(one.length, 1);
  assert.match(one[0], /^README\.md has not changed since v2\.5\.2, but 2\.5\.3 adds features/);
  assert.equal(run().problems.length, 2);
});

test('outside a release the same finding is a warning', () => {
  const { problems, warnings } = run({ release: false });
  assert.deepEqual([problems.length, warnings.length], [0, 2]);
});

test('a version that only fixes needs no change, and git is not asked', () => {
  const calls = [];
  assert.deepEqual(run({ body: FIXED, git: gitWith([], calls) }), { problems: [], warnings: [] });
  assert.deepEqual(calls, []);
});

test('the tag of the version itself is not the release before it', () => {
  const calls = [];
  run({ git: gitWith(['README.md', 'docs/guide.md'], calls) });
  assert.deepEqual(calls[0].slice(-3), ['--exclude', 'v2.5.3', 'HEAD']);
});

test('an open CHECK mark is a problem, also in a version that only fixes', () => {
  const { problems } = run({ body: FIXED, files: { 'docs/guide.md': 'a <!-- CHECK: plan card --> b' } });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^docs\/guide\.md still has a/);
});

test('without git or the tag a release does not pass', () => {
  const git = () => { throw new Error('no git'); };
  assert.equal(run({ git }).problems.length, 1);
});

test('the entry is the one of the version, and an empty Added heading adds nothing', () => {
  assert.match(entryOf(changelog(FIXED), '2.5.3'), /An old thing/);
  assert.doesNotMatch(entryOf(changelog(FIXED), '2.5.3'), /A new thing/);
  assert.equal(entryOf(changelog(FIXED), '2.5'), '');
  assert.equal(adds('### Added\n\n### Fixed\n\n- x\n'), false);
});

test('the user documents are the README, the docs pages and the walkthrough, not the design folders', () => {
  const docs = userDocs(path.resolve(__dirname, '..', '..'));
  for (const file of ['README.md', 'docs/guide.md', 'docs/faq.md', 'media/walkthrough/02-start-session.md']) assert.ok(docs.includes(file), file);
  assert.ok(!docs.some((file) => file.startsWith('docs/chat-panel/')));
});
