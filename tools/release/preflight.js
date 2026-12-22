'use strict';
// Release preflight: the checks that only the Marketplace or a reader would otherwise catch after a tag. CI runs it on
// every push (`npm run preflight`); the release workflow runs it with FAMILIAR_PREFLIGHT_RELEASE=1 before it publishes,
// which also requires that this version is not on the Marketplace or Open VSX yet. It exits 1 and lists every problem.
// Network: the Marketplace query API, Open VSX, and each README image or badge (GET, 15 s timeout each).
// Time O(badges) requests, space O(README).
const fs = require('fs');
const path = require('path');
const { channelFor, checkChannel } = require('./channel');
const { checkInterfacePinned } = require('./interface-pinned');
const { checkKeyRouteApproval, defaultsToTrue } = require('./key-route-approval');
const { recordProblems } = require('./dialog-contract-record');

const ROOT = path.resolve(__dirname, '..', '..');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const ID = `${MANIFEST.publisher}.${MANIFEST.name === 'familiar-vscode' ? 'familiar' : MANIFEST.name}`;
const TIMEOUT_MS = 15000;
const RELEASE = process.env.FAMILIAR_PREFLIGHT_RELEASE === '1';
// https://code.visualstudio.com/api/references/extension-manifest#approved-badges (read 2026-12-21).
const APPROVED_BADGE_HOSTS = ['api.travis-ci.com', 'app.fossa.io', 'badge.buildkite.com', 'badge.fury.io', 'badgen.net', 'badges.frapsoft.com',
  'badges.gitter.im', 'cdn.travis-ci.com', 'ci.appveyor.com', 'circleci.com', 'cla.opensource.microsoft.com', 'codacy.com', 'codeclimate.com',
  'codecov.io', 'coveralls.io', 'david-dm.org', 'deepscan.io', 'dev.azure.com', 'docs.rs', 'flat.badgen.net', 'github.com', 'gitlab.com',
  'godoc.org', 'goreportcard.com', 'img.shields.io', 'isitmaintained.com', 'marketplace.visualstudio.com', 'nodesecurity.io',
  'opencollective.com', 'snyk.io', 'travis-ci.com', 'visualstudio.com', 'vsmarketplacebadges.dev'];
// Words a badge service draws when it no longer serves or cannot find what was asked.
const BROKEN_BADGE = /retired|deprecated|not found|invalid|inaccessible|no longer/i;
const DISCLAIMER = 'Familiar is an independent, unofficial extension. It is not affiliated with, endorsed by, or sponsored by Anthropic. Claude and Claude Code are trademarks of Anthropic PBC.';

const problems = [];
const fail = (msg) => problems.push(msg);
const warnings = [];
/** A network failure (timeout, refused, 5xx): fatal in release mode, where nothing may ship unchecked; a CI warning otherwise. */
const unreachable = (msg) => (RELEASE ? fail(msg) : warnings.push(msg));

async function get(url, options = {}) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
  return { status: res.status, type: res.headers.get('content-type') || '', body: await res.text() };
}

/** The extension as the Marketplace lists it now: display name and published versions. */
async function marketplace() {
  const res = await get('https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json;api-version=7.2-preview.1' },
    body: JSON.stringify({ filters: [{ criteria: [{ filterType: 7, value: ID }] }], flags: 1 }),
  });
  const ext = JSON.parse(res.body).results[0].extensions[0];
  return { displayName: ext.displayName, versions: ext.versions.map((v) => v.version) };
}

async function checkIdentity() {
  const published = await marketplace();
  if (RELEASE && published.versions.includes(MANIFEST.version)) fail(`version ${MANIFEST.version} is already on the Marketplace`);
  // The Marketplace refuses display names it finds too similar to others (0.1.5: "Familiar for Visual Studio Code"), and
  // says so only at publish. A display name that differs from the published one is a release decision, not a detail.
  if (MANIFEST.displayName !== published.displayName && process.env.FAMILIAR_ALLOW_DISPLAY_NAME !== MANIFEST.displayName) {
    fail(`displayName "${MANIFEST.displayName}" differs from the published "${published.displayName}"; the Marketplace may refuse it at publish. Keep the published name, or set FAMILIAR_ALLOW_DISPLAY_NAME to the new name after checking it`);
  }
  if (/\b(VS ?Code|Visual Studio|Claude|Anthropic)\b/i.test(MANIFEST.displayName)) fail(`displayName "${MANIFEST.displayName}" holds a third-party product name`);
  if (!RELEASE) return;
  const ovsx = await get(`https://open-vsx.org/api/${MANIFEST.publisher}/familiar/${MANIFEST.version}`);
  if (ovsx.status === 200) fail(`version ${MANIFEST.version} is already on Open VSX`);
}

/** The dated CHANGELOG entry of this version (a regular heading, or one with the pre-release marker), and its channel rules. */
function checkChangelog() {
  if (!RELEASE) return;
  try {
    checkChannel(MANIFEST.version, channelFor(fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8'), MANIFEST.version).preRelease);
  } catch (e) {
    fail(e.message);
  }
}

/** Public ids that the snapshot does not pin yet: a problem in release mode, a warning otherwise. */
function checkInterface() {
  const result = checkInterfacePinned(MANIFEST, { release: RELEASE });
  result.problems.forEach(fail);
  warnings.push(...result.warnings);
}

/** The key route of the approval cards may default to on in development, but not in a release without the owner's written approval (tools/release/key-route-approval.js). */
function checkKeyRoute() {
  const result = checkKeyRouteApproval(MANIFEST, { release: RELEASE });
  result.problems.forEach(fail);
  warnings.push(...result.warnings);
  if (!defaultsToTrue(MANIFEST, 'familiar.cards.keyAnswers')) return;
  // The real-CLI contract test of the dialog signatures, per CLI version they list.
  if (RELEASE) recordProblems().forEach(fail);
  else warnings.push(...recordProblems());
}

/** Every image of the README (Markdown and <img>): an approved host, or a file of this checkout; and it must draw. */
async function checkReadme() {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  if (!readme.includes(DISCLAIMER)) fail('README.md lacks the trademark disclaimer');
  if (!/What it reads|What it sends/.test(readme)) fail('README.md lacks the data disclosures the Marketplace agreement asks for');
  const images = [...readme.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g), ...readme.matchAll(/<img[^>]+src=["']([^"']+)["']/g)].map((m) => m[1]);
  for (const src of images) {
    if (!/^https?:\/\//.test(src)) {
      if (!fs.existsSync(path.join(ROOT, src))) fail(`README image ${src} does not exist`);
      if (/\.svg$/i.test(src)) fail(`README image ${src} is an SVG file; the Marketplace refuses SVG images that are not badges`);
      continue;
    }
    const host = new URL(src).hostname;
    if (/raw\.githubusercontent\.com|github\.com\/.*\/raw\//.test(src) && src.includes(MANIFEST.repository.url.replace(/^.*github\.com\//, '').replace(/\.git$/, ''))) {
      fail(`README image ${src} points at a branch of this repository; use a relative path so it shows the file of the commit being read`);
    }
    if (!APPROVED_BADGE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) fail(`README image host ${host} is not an approved badge provider (${src})`);
    try {
      const res = await get(src);
      if (res.status >= 500) unreachable(`README image ${src} answers ${res.status}`);
      else if (res.status !== 200 || !/^image\//.test(res.type)) fail(`README image ${src} answers ${res.status} ${res.type}`);
      else if (/svg/.test(res.type) && BROKEN_BADGE.test(res.body.replace(/<[^>]+>/g, ' '))) fail(`README badge ${src} draws "${(res.body.replace(/<[^>]+>/g, ' ').match(BROKEN_BADGE) || [''])[0]}"`);
    } catch (e) {
      unreachable(`README image ${src} cannot be fetched: ${e.message}`);
    }
  }
}

(async () => {
  checkChangelog();
  checkInterface();
  checkKeyRoute();
  await checkReadme();
  try {
    await checkIdentity();
  } catch (e) {
    unreachable(`the Marketplace or Open VSX could not be asked: ${e.message}`);
  }
  for (const w of warnings) console.log(`::warning::Release preflight: ${w}`);
  if (problems.length) {
    console.error(`Release preflight${RELEASE ? ' (release)' : ''} for ${ID} ${MANIFEST.version}: ${problems.length} problem(s)`);
    for (const p of problems) console.error(`- ${p}`);
    process.exit(1);
  }
  console.log(`Release preflight${RELEASE ? ' (release)' : ''} for ${ID} ${MANIFEST.version}: OK`);
})().catch((e) => { console.error(`Release preflight could not run: ${e.message}`); process.exit(1); });
