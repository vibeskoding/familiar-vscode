'use strict';
// Guard for the step from the last release candidate to the first regular release. The candidate soaked in the pre-release
// channel; the first regular release (1.0.0, but also 1.0.1 or 1.1.0 when 1.0.0 was skipped) must be that same code with a
// new version string. Rule, for the first regular version at or above 1.0.0 (a version below 1.0.0 passes, and so does any later
// regular release: one that has an earlier tag v1.* or higher as a strict ancestor WITH a published GitHub Release that is neither
// a draft nor a pre-release; a tag alone proves nothing, a refused release run leaves its tag behind, and a release that cannot be
// looked up counts as not published, so the guard applies):
//   1. The candidate is the newest v0.9.N (by N) that is a STRICT ancestor of the commit being released AND has a published GitHub
//      Release that is a pre-release and not a draft: a tag alone proves nothing, a refused release run leaves its tag behind
//      (appsec L-2), and a release that cannot be looked up counts as not published. A tag v0.9.N on the release commit itself does
//      not count: it would compare the commit with itself and pass any change (appsec F3).
//   2. Every file that differs between that tag and the commit (renames shown as delete plus add) must be on the
//      allow-list: CHANGELOG.md, README.md, anything under docs/, package.json when it differs only in its top-level
//      "version", and package-lock.json when it differs only in its two root version fields ("version" and
//      packages[""].version). Anything else (src/, media/, .github/, tools/, a dependency in either manifest) refuses
//      the release: tag another candidate, soak it, then release. esbuild bundles dependencies into the shipped file,
//      which is why a lockfile change is not allowed.
//
// CLI: `node tools/release/rc-to-final.js [--root <dir>]` reads the version from package.json and compares with HEAD. The release
// lookup is `gh release view` (repository from GITHUB_REPOSITORY, token in GH_TOKEN; `contents: read` is enough).
// Time O(tags + changed files), space the same; every git and gh call has a 30 s timeout.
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
const MAX_RELEASE_CHECKS = 5;
const NOT_PUBLISHED = 'no published regular GitHub Release';
const NOT_PUBLISHED_RC = 'no published pre-release GitHub Release (missing, a draft, or not marked pre-release)';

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

/** The regular tags (v1.0.0 and up), highest first. */
function regularTagsNewestFirst(tags) {
  const parsed = tags.map((t) => ({ tag: t, m: REGULAR_TAG.exec(t) })).filter((x) => x.m).map((x) => ({ tag: x.tag, v: [Number(x.m[1]), Number(x.m[2]), Number(x.m[3])] }));
  return parsed.sort((a, b) => b.v[0] - a.v[0] || b.v[1] - a.v[1] || b.v[2] - a.v[2]).map((x) => x.tag);
}

/** The trailing note that lists the tags behind the commit that did not count, or nothing. */
const noteOf = (unconfirmed) => (unconfirmed.length > 0 ? ` (tags behind this commit that do not count: ${unconfirmed.join('; ')})` : '');

/** First line of an error, for a one-line note. */
const firstLine = (e) => String(e.message).split('\n')[0];

/**
 * The newest regular tag behind the commit whose release is published (the guard is then over), or undefined. The `unconfirmed`
 * notes collect each tag that did not end it. At most MAX_RELEASE_CHECKS lookups.
 */
function publishedRegularBehind(tags, git, unconfirmed) {
  for (const tag of regularTagsNewestFirst(tags).filter((t) => git.isAncestor(t)).slice(0, MAX_RELEASE_CHECKS)) {
    try {
      if (git.releasePublished(tag)) return tag;
      unconfirmed.push(`${tag}: ${NOT_PUBLISHED}`);
    } catch (e) {
      unconfirmed.push(`${tag}: could not be checked (${firstLine(e)})`);
    }
  }
  return undefined;
}

/**
 * The newest v0.9.N behind the commit whose release is published as a pre-release; `behind` counts the candidate tags that are
 * ancestors (zero tells "not an ancestor" from "never published"). Lookups only for ancestors, at most MAX_RELEASE_CHECKS.
 */
function soakedCandidate(candidates, git, unconfirmed) {
  let behind = 0;
  for (const tag of candidates) {
    if (!git.isAncestor(tag)) continue;
    behind += 1;
    try {
      if (git.candidatePublished(tag)) return { rc: tag, behind };
      unconfirmed.push(`${tag}: ${NOT_PUBLISHED_RC}`);
    } catch (e) {
      unconfirmed.push(`${tag}: could not be checked (${firstLine(e)})`);
    }
    if (behind >= MAX_RELEASE_CHECKS) break;
  }
  return { rc: undefined, behind };
}

/**
 * `git` is { tags(): string[], isAncestor(tag): boolean, releasePublished(tag): boolean, candidatePublished(tag): boolean,
 * changedFiles(tag): string[], show(rev, file): string }. `isAncestor` is strict: a tag on the commit being released is not an
 * ancestor of it. `releasePublished` is true only for a published GitHub Release of the tag that is neither a draft nor a
 * pre-release; `candidatePublished` only for one that is a pre-release and not a draft. Both may throw (no token, no network),
 * which counts as not published.
 * Returns the tag compared against, or undefined when the guard does not apply; throws when the release is refused.
 * At most one `isAncestor` call per tag and MAX_RELEASE_CHECKS lookups of each kind; each is bounded by its timeout.
 */
function checkFinalAfterRc(version, git) {
  if (compareVersions(version, FIRST_REGULAR.join('.')) < 0) return undefined;
  const tags = git.tags();
  // A regular release that is published and behind this commit means the soak was done for the first one: later releases pass.
  // A tag whose release was refused (red CI, a marker) is left in the repository and proves nothing.
  const unconfirmed = [];
  if (publishedRegularBehind(tags, git, unconfirmed)) return undefined;
  const candidates = rcTagsNewestFirst(tags);
  if (candidates.length === 0) throw new Error(`${version} is the first regular release and needs a published release candidate: no tag v0.9.N exists. Release and soak 0.9.x first${noteOf(unconfirmed)}`);
  const { rc, behind } = soakedCandidate(candidates, git, unconfirmed);
  const note = noteOf(unconfirmed);
  if (behind === 0) throw new Error(`${candidates.join(', ')} ${candidates.length === 1 ? 'is' : 'are'} not an ancestor of this commit (a tag on the release commit itself does not count); ${version} must be built on the soaked candidate${note}`);
  if (!rc) throw new Error(`${version} must be built on a release candidate that was published as a pre-release, and none of the tags v0.9.N behind this commit was${note}. Publish and soak a candidate first`);
  const outside = git.changedFiles(rc).filter((file) => {
    if (file === 'package.json' || file === 'package-lock.json') return !manifestDiffersOnlyInVersion(git, rc, file);
    return !isAllowedPath(file);
  });
  if (outside.length > 0) {
    const shown = outside.slice(0, MAX_LISTED).join(', ');
    const more = outside.length > MAX_LISTED ? ` and ${outside.length - MAX_LISTED} more` : '';
    throw new Error(`${version} differs from ${rc} outside the allow-list (version fields of package.json and package-lock.json, CHANGELOG.md, README.md, docs/**): ${shown}${more}. Tag and soak another candidate instead${note}`);
  }
  return rc;
}

/** `gh <args>` with the token of the environment; stdout. Bounded by the git timeout. */
function runGhCli(args, root) {
  return execFileSync('gh', args, { cwd: root, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

/**
 * The real git of the checkout at `root`, and `gh` for the releases (`runGh(args, root)` returns stdout; replaceable in tests).
 * `repo` (owner/name, default GITHUB_REPOSITORY) names the repository whose releases count.
 */
function gitCli(root, { runGh = runGhCli, repo = process.env.GITHUB_REPOSITORY } = {}) {
  const run = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  /** 'regular', 'prerelease' or 'other' (draft, missing fields) for the Release of `tag`; 'none' when there is none; throws on any other failure. */
  const releaseState = (tag) => {
    let out;
    try {
      out = runGh(['release', 'view', tag, ...(repo ? ['--repo', repo] : []), '--json', 'isDraft,isPrerelease'], root);
    } catch (e) {
      if (/release not found/i.test(`${e.stderr || ''}${e.message || ''}`)) return 'none';
      throw e;
    }
    const release = JSON.parse(out);
    if (release.isDraft !== false) return 'other';
    if (release.isPrerelease === false) return 'regular';
    return release.isPrerelease === true ? 'prerelease' : 'other';
  };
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
    releasePublished: (tag) => releaseState(tag) === 'regular',
    candidatePublished: (tag) => releaseState(tag) === 'prerelease',
    changedFiles: (tag) => run(['diff', '--name-only', '--no-renames', '-z', `refs/tags/${tag}`, 'HEAD']).split('\0').filter(Boolean),
    show: (rev, file) => run(['show', `${rev === 'HEAD' ? 'HEAD' : `refs/tags/${rev}`}:${file}`]),
  };
}

/**
 * The command line: `{ code, out, err }` instead of printing and exiting, so that a test can drive it with a stand-in `runGh` and no
 * process, `gh` or network. `argv` is the argument list after the script name; `cwd` the folder `--root` defaults to.
 */
function runCli(argv, { cwd = process.cwd(), runGh = runGhCli } = {}) {
  try {
    const i = argv.indexOf('--root');
    const root = path.resolve(i >= 0 ? argv[i + 1] : cwd);
    const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
    const rc = checkFinalAfterRc(version, gitCli(root, { runGh }));
    return { code: 0, out: rc ? `${version} differs from ${rc} only in allow-listed files` : `${version}: the release-candidate guard does not apply`, err: '' };
  } catch (e) {
    return { code: 1, out: '', err: `::error::Release candidate guard: ${e.message}` };
  }
}

module.exports = { latestRcTag, rcTagsNewestFirst, regularTagsNewestFirst, isAllowedPath, sameButVersion, checkFinalAfterRc, gitCli, runCli };

if (require.main === module) {
  const { code, out, err } = runCli(process.argv.slice(2));
  if (out) console.log(out);
  if (err) console.error(err);
  process.exit(code);
}
