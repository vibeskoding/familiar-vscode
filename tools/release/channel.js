'use strict';
// Release channel: which Marketplace channel a version ships to, decided from the CHANGELOG heading of that version.
//
//   ## [1.2.3] - 2026-12-28                                    regular release
//   ## [0.9.0] - 2026-12-28 - pre-release: release candidate 1  pre-release (the text after the colon is the stage label)
//
// The Marketplace takes only major.minor.patch, so the stage (alpha, beta, release candidate) cannot be in the version;
// it lives in this heading, the GitHub Release title and the notes. Rules, all fail-closed:
//   1. The heading "## [<version>] - <YYYY-MM-DD>" must exist once. Anything after the date must be the marker above
//      (keyword case-insensitive, any spacing, a non-empty label); any other suffix is refused, so a typo such as
//      "pre release" can never publish as a regular release.
//   2. A marker on a version >= 1.0.0 is refused: no pre-release line after 1.0.0 is defined yet.
//   3. A marker on a version < 0.7.0 is refused: the pre-release lines start at 0.7 (alpha), then 0.8 (beta) and
//      0.9 (release candidate).
//   4. A version in [0.7.0, 1.0.0) without the marker is refused, so a candidate never reaches the regular channel.
//
// CLI: `node tools/release/channel.js [--root <dir>]` prints `version=`, `prerelease=`, `label=` and `title=` lines for
// $GITHUB_OUTPUT, or prints `::error::` and exits 1. Time O(lines of CHANGELOG), space O(1) besides the text.
const fs = require('fs');
const path = require('path');

const PRE_RELEASE_FIRST = [0, 7, 0];
const FINAL_FIRST = [1, 0, 0];
const MAX_LABEL_CHARS = 60;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const DATED_HEADING = /^## \[([^\]]+)\] - (\d{4}-\d{2}-\d{2})(.*)$/;
const MARKER = /^\s+-\s+pre-release\s*:\s*(\S.*)$/i;
const LABEL = new RegExp(`^[A-Za-z0-9][A-Za-z0-9 .,()+/_-]{0,${MAX_LABEL_CHARS - 1}}$`);

/** "1.2.3" to [1, 2, 3]; throws on anything that is not plain major.minor.patch (the only form the Marketplace takes). */
function parseVersion(text) {
  const m = VERSION.exec(String(text));
  if (!m) throw new Error(`version "${text}" is not plain major.minor.patch`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** Negative, zero or positive, like a comparator. */
function compareVersions(a, b) {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

const atLeast = (version, floor) => compareVersions(version, floor.join('.')) >= 0;

/** The dated entry of `version` in the CHANGELOG text: `{ date, preRelease, label }`. Throws when absent, repeated or malformed. */
function channelFor(changelog, version) {
  parseVersion(version);
  const entries = [];
  for (const raw of String(changelog).split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (!line.startsWith(`## [${version}]`)) continue;
    const m = DATED_HEADING.exec(line);
    if (!m || m[1] !== version) throw new Error(`CHANGELOG.md heading "${line}" is not "## [${version}] - YYYY-MM-DD" with an optional " - pre-release: <label>"`);
    entries.push(m);
  }
  if (entries.length === 0) throw new Error(`CHANGELOG.md has no dated "## [${version}]" entry`);
  if (entries.length > 1) throw new Error(`CHANGELOG.md has ${entries.length} "## [${version}]" entries; keep one`);
  const [, , date, rest] = entries[0];
  if (rest.trim() === '') return { date, preRelease: false, label: '' };
  const marker = MARKER.exec(rest.trimEnd());
  if (!marker) throw new Error(`CHANGELOG.md heading of ${version} has an unknown suffix "${rest.trim()}"; the only suffix is " - pre-release: <label>"`);
  const label = marker[1].trim();
  if (!LABEL.test(label)) throw new Error(`pre-release label "${label}" of ${version} must be 1 to ${MAX_LABEL_CHARS} characters of letters, digits, spaces and . , ( ) + / _ -`);
  return { date, preRelease: true, label };
}

/** Throws when this version may not ship in this channel (rules 2 to 4 above). */
function checkChannel(version, preRelease) {
  if (preRelease && atLeast(version, FINAL_FIRST)) {
    throw new Error(`${version} carries the pre-release marker, but a version >= 1.0.0 is a regular release: remove the marker (no pre-release line after 1.0.0 is defined yet)`);
  }
  if (preRelease && !atLeast(version, PRE_RELEASE_FIRST)) {
    throw new Error(`${version} carries the pre-release marker, but the pre-release lines start at 0.7.0 (alpha 0.7, beta 0.8, release candidate 0.9)`);
  }
  if (!preRelease && atLeast(version, PRE_RELEASE_FIRST) && !atLeast(version, FINAL_FIRST)) {
    throw new Error(`${version} is in the pre-release range (0.7.0 up to, not including, 1.0.0) but has no " - pre-release: <label>" marker, so it would reach the regular channel: add the marker, or release 1.0.0`);
  }
}

/** GitHub Release title: the stage label sits next to the version. */
const releaseTitle = (version, channel) => (channel.preRelease ? `Familiar ${version} (${channel.label})` : `Familiar ${version}`);

/** First line of the GitHub Release notes of a pre-release. */
const releaseNotice = (channel) => `> **Pre-release: ${channel.label}.** Published on the Marketplace and Open VSX pre-release channel; the regular channel is unchanged.`;

function main(argv) {
  const rootIndex = argv.indexOf('--root');
  const root = path.resolve(rootIndex >= 0 ? argv[rootIndex + 1] : process.cwd());
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const channel = channelFor(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'), version);
  checkChannel(version, channel.preRelease);
  process.stdout.write(`version=${version}\nprerelease=${channel.preRelease}\nlabel=${channel.label}\ntitle=${releaseTitle(version, channel)}\n`);
}

module.exports = { parseVersion, compareVersions, channelFor, checkChannel, releaseTitle, releaseNotice };

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`::error::Release channel: ${e.message}`);
    process.exit(1);
  }
}
