'use strict';
// What an installed CLI version turns off (no `vscode` import), and the one line that says so. Each feature reads the screen of a session and
// has its own list of verified versions; on a platform whose screen cannot be read they are off for every version, so no version is to blame there.
const cliversion = require('./cliversion');
const { SIGNED_VERSIONS } = require('./dialog-signatures');
const { READABLE } = require('./session-screen');

/** The version-gated features, as the line names them: rewind-screen.js, dialog-reader.js and panel-stream.js hold the gates. */
const FEATURES = Object.freeze([
  { name: 'Rewind', versions: SIGNED_VERSIONS },
  { name: 'card buttons that type into a waiting session', versions: SIGNED_VERSIONS },
  { name: 'the line-by-line reply', versions: cliversion.TESTED_CLI_VERSIONS },
]);

/** The line for CLI `version`, or undefined when there is nothing to tell. O(1). */
function versionNotice(version, platform = process.platform) {
  const off = READABLE.includes(platform) ? FEATURES.filter((f) => !f.versions.includes(version)).map((f) => f.name) : [];
  if (off.length) {
    return `Familiar has not verified Claude Code ${version} yet, so ${cliversion.testedText(off)} ${off.length > 1 ? 'are' : 'is'} off until a Familiar update.`;
  }
  return cliversion.isTested(version) ? undefined : cliversion.untestedNotice(version);
}

module.exports = { versionNotice };
