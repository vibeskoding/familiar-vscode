'use strict';
// The Claude Code CLI versions Familiar was tested with, and what `claude --version` says about the installed one (no
// `vscode` import). There is no hard minimum (owner decision D5, 2026-12-21): another version is reported, never refused.

/** The CLI versions covered by the contract fixtures, the real-CLI CI job or the real-CLI canaries and reply preview run by hand; the only list. */
const TESTED_CLI_VERSIONS = Object.freeze(['2.1.348', '2.1.353', '2.1.357']);
/** Seconds the version probe waits for the CLI: `claude --version` answers at once, so a long wait is a failure. */
const PROBE_TIMEOUT_MS = 10000;
// `2.1.353 (Claude Code)`: a dotted version, then end of line or a space. At most 32 characters of pre-release suffix.
const VERSION_LINE = /^\s*(\d{1,4}\.\d{1,4}\.\d{1,4}(?:-[0-9A-Za-z.]{1,32})?)(?:\s|$)/;
const ERROR_CODE = /^[A-Z][A-Z0-9_]{1,40}$/;

/** The version in the first line of `claude --version` output, or undefined when the output does not start with one. */
function parseVersion(output) {
  const match = VERSION_LINE.exec(String(output === undefined || output === null ? '' : output).split('\n', 1)[0]);
  return match ? match[1] : undefined;
}

const isTested = (version) => TESTED_CLI_VERSIONS.includes(version);

/** The numbers of a dotted version: `[major, minor, patch]`, or undefined. */
const numbersOf = (version) => {
  const found = /^(\d+)\.(\d+)\.(\d+)/.exec(String(version));
  return found ? found.slice(1, 4).map(Number) : undefined;
};

/** The highest of the tested versions. */
const highestTested = (versions = TESTED_CLI_VERSIONS) => [...versions].sort((a, b) => {
  const [x, y] = [numbersOf(a), numbersOf(b)];
  return (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);
}).pop();

/**
 * Version drift (FC-MNU-10): true when `version` has a higher major or minor number than the highest tested one; a higher patch alone is not
 * drift, and a lower or unreadable version is not either. O(1).
 */
function isDrift(version, versions = TESTED_CLI_VERSIONS) {
  const [now, top] = [numbersOf(version), numbersOf(highestTested(versions))];
  if (!now || !top) return false;
  return now[0] > top[0] || (now[0] === top[0] && now[1] > top[1]);
}

/** `2.1.348 and 2.1.353` (any number of versions: commas, then `and`). */
const testedText = (versions = TESTED_CLI_VERSIONS) => (versions.length < 2
  ? versions.join('')
  : `${versions.slice(0, -1).join(', ')} and ${versions[versions.length - 1]}`);

/** The one-line notice for an installed version outside the tested list. */
const untestedNotice = (version) => `Familiar was tested with Claude Code CLI ${testedText()}; yours is ${version}. `
  + 'Familiar keeps working with it, but a feature may show less detail or not work.';

/**
 * The class of a failure, never its message (a message can hold a path or text of the CLI): the error's own code when it is an
 * upper-case code such as `ENOENT` or `ETIMEDOUT`, `EXIT_<n>` for a program that exited with status n, else `UNKNOWN`.
 */
function errorClass(err) {
  const code = err && err.code;
  if (typeof code === 'string' && ERROR_CODE.test(code)) return code;
  if (Number.isInteger(code)) return `EXIT_${code}`;
  return 'UNKNOWN';
}

/**
 * Run the version probe: `run()` resolves the output of `claude --version`. Resolves `{ ok: true, version, tested }`, or
 * `{ ok: false, code }` when the call failed or its output holds no version. Never rejects. O(output).
 */
async function probeVersion(run) {
  let output;
  try {
    output = await run();
  } catch (err) {
    return { ok: false, code: errorClass(err) };
  }
  const version = parseVersion(output);
  return version ? { ok: true, version, tested: isTested(version) } : { ok: false, code: 'NO_VERSION' };
}

/** The first CLI version with the `promptCacheTtl` setting (https://code.claude.com/docs/en/prompt-caching.md, read 2026-12-22). */
const CACHE_TTL_SETTING_FROM = Object.freeze([2, 1, 242]);

/** True when `version` has the `promptCacheTtl` setting; an unreadable or missing version is not supported (the choice is then not offered). O(1). */
function supportsCacheTtl(version) {
  const found = numbersOf(version);
  if (!found) return false;
  for (let i = 0; i < CACHE_TTL_SETTING_FROM.length; i += 1) if (found[i] !== CACHE_TTL_SETTING_FROM[i]) return found[i] > CACHE_TTL_SETTING_FROM[i];
  return true;
}

/** True when `version` is at least `[major, minor, patch]`; false for an unreadable or missing version. O(1). */
function atLeast(version, from) {
  const found = numbersOf(version);
  if (!found) return false;
  for (let i = 0; i < from.length; i += 1) if (found[i] !== from[i]) return found[i] > from[i];
  return true;
}

module.exports = { atLeast, supportsCacheTtl, TESTED_CLI_VERSIONS, PROBE_TIMEOUT_MS, parseVersion, isTested, highestTested, isDrift, testedText, untestedNotice, errorClass, probeVersion };
