'use strict';
// The README is the Marketplace page, and it stood still from 2.2.0 to 2.5.2 while six releases added features (owner, 2027-01-01). So a version
// whose CHANGELOG entry adds something is released only when the README and the guide changed since the release before it, and no user document is
// released with an open `<!-- CHECK` mark (a line written before its feature was finished).
// Time O(size of the CHANGELOG and the user documents) and two git calls.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const GIT_TIMEOUT_MS = 15000;
/** What a user reads first, and where every feature is described. */
const MUST_FOLLOW = Object.freeze(['README.md', 'docs/guide.md']);
const FOLDERS = Object.freeze(['docs', 'media/walkthrough']);
const OPEN_MARK = '<!-- CHECK';

/** The text of the entry of `version` in the CHANGELOG, without its heading; '' when there is none. */
function entryOf(changelog, version) {
  const [, ...entries] = changelog.split(/^## \[/m);
  const entry = entries.find((text) => text.startsWith(`${version}]`));
  return entry ? entry.slice(entry.indexOf('\n') + 1) : '';
}

/** Whether the entry lists something under `### Added`. */
const adds = (entry) => /^### Added\s*\n+- /m.test(entry);

/** The user documents of the checkout: the README, and the Markdown files directly in FOLDERS. */
const userDocs = (root) => ['README.md', ...FOLDERS.flatMap((dir) => fs.readdirSync(path.join(root, dir)).filter((name) => name.endsWith('.md')).map((name) => `${dir}/${name}`))];

const defaultGit = (root) => (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] });

/** The files of MUST_FOLLOW that are the same as at the release before `version`, and its tag. Throws when git or the tag is missing. */
function unchangedSince(version, git) {
  const tag = git(['describe', '--tags', '--abbrev=0', '--match', 'v*', '--exclude', `v${version}`, 'HEAD']).trim();
  const changed = git(['diff', '--name-only', tag, 'HEAD', '--', ...MUST_FOLLOW]).split('\n');
  return { tag, files: MUST_FOLLOW.filter((file) => !changed.includes(file)) };
}

/** `{ problems, warnings }`: problems in release mode, the same as warnings otherwise. `read(file)`, `docs` and `git(args)` are test seams. */
function checkDocsCurrent(version, { release = false, root = ROOT, read = (file) => fs.readFileSync(path.join(root, file), 'utf8'), docs = userDocs(root), git = defaultGit(root) } = {}) {
  const found = docs.filter((file) => read(file).includes(OPEN_MARK)).map((file) => `${file} still has a "${OPEN_MARK}" mark: check the line against the finished feature and remove the mark`);
  if (adds(entryOf(read('CHANGELOG.md'), version))) {
    try {
      const { tag, files } = unchangedSince(version, git);
      found.push(...files.map((file) => `${file} has not changed since ${tag}, but ${version} adds features: describe them there, or write "<!-- Reviewed for ${version} -->" in it when nothing there needs a change`));
    } catch {
      found.push('whether the README and the guide follow the code could not be checked: git, the full history and the tag of the release before are needed');
    }
  }
  return release ? { problems: found, warnings: [] } : { problems: [], warnings: found };
}

module.exports = { checkDocsCurrent, entryOf, adds, userDocs, MUST_FOLLOW };
