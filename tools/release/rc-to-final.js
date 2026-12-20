'use strict';
// Guard for the step from the last release candidate to 1.0.0. The candidate soaked in the pre-release channel; the
// regular 1.0.0 must be that same code with a new version string. Rule, for version 1.0.0 only (other versions pass):
//   1. A tag v0.9.N must exist (the latest by N), and it must be an ancestor of the commit being released.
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
const { parseVersion } = require('./channel');

const FINAL_VERSION = '1.0.0';
const RC_TAG = /^v0\.9\.(0|[1-9]\d*)$/;
const ALLOWED_FILES = new Set(['CHANGELOG.md', 'README.md']);
const ALLOWED_DIR = 'docs/';
const GIT_TIMEOUT_MS = 30000;
const MAX_LISTED = 20;

/** The tag v0.9.N with the highest N, or undefined. */
function latestRcTag(tags) {
  const numbered = tags.filter((t) => RC_TAG.test(t)).map((t) => ({ tag: t, n: Number(RC_TAG.exec(t)[1]) }));
  return numbered.sort((a, b) => b.n - a.n)[0]?.tag;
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
 * Returns the tag compared against, or undefined when the guard does not apply; throws when the release is refused.
 */
function checkFinalAfterRc(version, git) {
  parseVersion(version);
  if (version !== FINAL_VERSION) return undefined;
  const rc = latestRcTag(git.tags());
  if (!rc) throw new Error(`${FINAL_VERSION} needs a published release candidate: no tag v0.9.N exists. Release and soak 0.9.x first`);
  if (!git.isAncestor(rc)) throw new Error(`${rc} is not an ancestor of this commit; ${FINAL_VERSION} must be built on the soaked candidate`);
  const outside = git.changedFiles(rc).filter((file) => {
    if (file === 'package.json' || file === 'package-lock.json') return !manifestDiffersOnlyInVersion(git, rc, file);
    return !isAllowedPath(file);
  });
  if (outside.length > 0) {
    const shown = outside.slice(0, MAX_LISTED).join(', ');
    const more = outside.length > MAX_LISTED ? ` and ${outside.length - MAX_LISTED} more` : '';
    throw new Error(`${FINAL_VERSION} differs from ${rc} outside the allow-list (version fields of package.json and package-lock.json, CHANGELOG.md, README.md, docs/**): ${shown}${more}. Tag and soak another candidate instead`);
  }
  return rc;
}

/** The real git of the checkout at `root`. */
function gitCli(root) {
  const run = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  return {
    tags: () => run(['tag', '--list', 'v0.9.*']).split('\n').filter(Boolean),
    isAncestor(tag) {
      try {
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

module.exports = { latestRcTag, isAllowedPath, sameButVersion, checkFinalAfterRc, gitCli };

if (require.main === module) {
  try {
    const i = process.argv.indexOf('--root');
    const root = path.resolve(i >= 0 ? process.argv[i + 1] : process.cwd());
    const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
    const rc = checkFinalAfterRc(version, gitCli(root));
    console.log(rc ? `${FINAL_VERSION} differs from ${rc} only in allow-listed files` : `${version}: the release-candidate guard does not apply`);
  } catch (e) {
    console.error(`::error::Release candidate guard: ${e.message}`);
    process.exit(1);
  }
}
