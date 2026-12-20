'use strict';
// Guard for the step from the last release candidate to the first regular release. The candidate soaked in the pre-release
// channel; the first regular release (1.0.0, but also 1.0.1 or 1.1.0 when 1.0.0 was skipped) must be that same code with a
// new version string. Rule, for the first regular version at or above 1.0.0 (a version below 1.0.0, and any later regular
// release, that is one that has an earlier tag v1.* or higher as a strict ancestor, passes):
//   1. The candidate is the newest v0.9.N (by N) that is a STRICT ancestor of the commit being released. A tag v0.9.N on the
//      release commit itself does not count: it would compare the commit with itself and pass any change (appsec F3).
//   2. Every file that differs between that tag and the commit (renames shown as delete plus add) must be on the
//      allow-list: CHANGELOG.md, README.md, anything under docs/, package.json when it differs only in its top-level
//      "version", and package-lock.json when it differs only in its two root version fields ("version" and
//      packages[""].version). Anything else (src/, media/, .github/, tools/, a dependency in either manifest) refuses
//      the release: tag another candidate, soak it, then release. esbuild bundles dependencies into the shipped file,
//      which is why a lockfile change is not allowed.
//
// CLI: `node tools/release/rc-to-final.js [--root <dir>]` reads the version from package.json and compares with HEAD.
// Time O(tags + changed files), space the same; every git call has a 30 s timeout.
const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { compareVersions } = require('./channel');

const FIRST_REGULAR = [1, 0, 0];
const RC_TAG = /^v0\.9\.(0|[1-9]\d*)$/;
const REGULAR_TAG = /^v([1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const ALLOWED_FILES = new Set(['CHANGELOG.md', 'README.md']);
const ALLOWED_DIR = 'docs/';
const GIT_TIMEOUT_MS = 30000;
const MAX_LISTED = 20;

/** The tags v0.9.N, highest N first. O(t log t) in the tags. */
function rcTagsNewestFirst(tags) {
  const numbered = tags.filter((t) => RC_TAG.test(t)).map((t) => ({ tag: t, n: Number(RC_TAG.exec(t)[1]) }));
  return numbered.sort((a, b) => b.n - a.n).map((entry) => entry.tag);
}

/** The tag v0.9.N with the highest N, or undefined. */
function latestRcTag(tags) {
  return rcTagsNewestFirst(tags)[0];
}

/** True for a path that may differ between the last candidate and 1.0.0 (package.json is judged by content). */
function isAllowedPath(file) {
  const normal = path.posix.normalize(file);
  if (normal.startsWith('../') || normal.startsWith('/')) return false;
  return ALLOWED_FILES.has(normal) || normal.startsWith(ALLOWED_DIR);
}

/** The manifest without its own version fields: the top-level "version" and, in a lockfile, packages[""].version. */
function withoutRootVersion(text) {
  const manifest = JSON.parse(text);
  delete manifest.version;
  if (manifest.packages && manifest.packages['']) delete manifest.packages[''].version;
  return manifest;
}

/** True when two package.json (or package-lock.json) texts differ at most in the root version fields; unparsable counts as different. */
function sameButVersion(before, after) {
  try {
    assert.deepStrictEqual(withoutRootVersion(before), withoutRootVersion(after));
    return true;
  } catch {
    return false;
  }
}

/** package.json and package-lock.json may differ only in the root version; unreadable or deleted counts as different. */
function manifestDiffersOnlyInVersion(git, rc, file) {
  try {
    return sameButVersion(git.show(rc, file), git.show('HEAD', file));
  } catch {
    return false;
  }
}

/**
 * `git` is { tags(): string[], isAncestor(tag): boolean, changedFiles(tag): string[], show(rev, file): string }.
 * `isAncestor` is strict: a tag on the commit being released is not an ancestor of it.
 * Returns the tag compared against, or undefined when the guard does not apply; throws when the release is refused.
 * One `isAncestor` call per v0.9.N or v1+ tag at most; every call is bounded by the git timeout.
 */
function checkFinalAfterRc(version, git) {
  if (compareVersions(version, FIRST_REGULAR.join('.')) < 0) return undefined;
  const tags = git.tags();
  // A regular release that is already behind this commit means the soak was done for the first one: later releases pass.
  if (tags.some((t) => REGULAR_TAG.test(t) && git.isAncestor(t))) return undefined;
  const candidates = rcTagsNewestFirst(tags);
  if (candidates.length === 0) throw new Error(`${version} is the first regular release and needs a published release candidate: no tag v0.9.N exists. Release and soak 0.9.x first`);
  const rc = candidates.find((t) => git.isAncestor(t));
  if (!rc) throw new Error(`${candidates.join(', ')} ${candidates.length === 1 ? 'is' : 'are'} not an ancestor of this commit (a tag on the release commit itself does not count); ${version} must be built on the soaked candidate`);
  const outside = git.changedFiles(rc).filter((file) => {
    if (file === 'package.json' || file === 'package-lock.json') return !manifestDiffersOnlyInVersion(git, rc, file);
    return !isAllowedPath(file);
  });
  if (outside.length > 0) {
    const shown = outside.slice(0, MAX_LISTED).join(', ');
    const more = outside.length > MAX_LISTED ? ` and ${outside.length - MAX_LISTED} more` : '';
    throw new Error(`${version} differs from ${rc} outside the allow-list (version fields of package.json and package-lock.json, CHANGELOG.md, README.md, docs/**): ${shown}${more}. Tag and soak another candidate instead`);
  }
  return rc;
}

/** The real git of the checkout at `root`. */
function gitCli(root) {
  const run = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  return {
    tags: () => run(['tag', '--list', 'v*']).split('\n').filter(Boolean),
    isAncestor(tag) {
      try {
        // A tag on HEAD itself is its own ancestor to git; here it is not one.
        if (run(['rev-parse', `refs/tags/${tag}^{commit}`]).trim() === run(['rev-parse', 'HEAD']).trim()) return false;
        run(['merge-base', '--is-ancestor', `refs/tags/${tag}`, 'HEAD']);
        return true;
      } catch (e) {
        if (e.status === 1) return false;
        throw e;
      }
    },
    changedFiles: (tag) => run(['diff', '--name-only', '--no-renames', '-z', `refs/tags/${tag}`, 'HEAD']).split('\0').filter(Boolean),
    show: (rev, file) => run(['show', `${rev === 'HEAD' ? 'HEAD' : `refs/tags/${rev}`}:${file}`]),
  };
}

module.exports = { latestRcTag, rcTagsNewestFirst, isAllowedPath, sameButVersion, checkFinalAfterRc, gitCli };

if (require.main === module) {
  try {
    const i = process.argv.indexOf('--root');
    const root = path.resolve(i >= 0 ? process.argv[i + 1] : process.cwd());
    const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
    const rc = checkFinalAfterRc(version, gitCli(root));
    console.log(rc ? `${version} differs from ${rc} only in allow-listed files` : `${version}: the release-candidate guard does not apply`);
  } catch (e) {
    console.error(`::error::Release candidate guard: ${e.message}`);
    process.exit(1);
  }
}
