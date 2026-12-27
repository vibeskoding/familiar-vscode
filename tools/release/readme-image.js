'use strict';
// One remote image or badge of the README, as the release preflight judges it. Two different things can go wrong:
//   a problem: the README is wrong (the host is not an approved badge provider, the address answers 4xx or something that is not an image,
//     or the badge draws that it is retired or not found);
//   a warning: the badge service is down (no answer in time, a refused connection, 5xx). It says nothing about the README, also at a release:
//     the 2.2.0 release run stopped because img.shields.io timed out and answered HTTP 520.
// Time O(body) per image, one request.
// https://code.visualstudio.com/api/references/extension-manifest#approved-badges (read 2026-12-21).
const APPROVED_BADGE_HOSTS = ['api.travis-ci.com', 'app.fossa.io', 'badge.buildkite.com', 'badge.fury.io', 'badgen.net', 'badges.frapsoft.com',
  'badges.gitter.im', 'cdn.travis-ci.com', 'ci.appveyor.com', 'circleci.com', 'cla.opensource.microsoft.com', 'codacy.com', 'codeclimate.com',
  'codecov.io', 'coveralls.io', 'david-dm.org', 'deepscan.io', 'dev.azure.com', 'docs.rs', 'flat.badgen.net', 'github.com', 'gitlab.com',
  'godoc.org', 'goreportcard.com', 'img.shields.io', 'isitmaintained.com', 'marketplace.visualstudio.com', 'nodesecurity.io',
  'opencollective.com', 'snyk.io', 'travis-ci.com', 'visualstudio.com', 'vsmarketplacebadges.dev'];
// Words a badge service draws when it no longer serves or cannot find what was asked.
const BROKEN_BADGE = /retired|deprecated|not found|invalid|inaccessible|no longer/i;
const FIRST_SERVER_ERROR = 500;

/**
 * `{ problems, warnings }` for the image at the absolute address `src`. `get(src)` resolves `{ status, type, body }` and rejects when there
 * is no answer.
 */
async function checkRemoteImage(src, get) {
  const problems = [];
  const warnings = [];
  const host = new URL(src).hostname;
  if (!APPROVED_BADGE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) problems.push(`README image host ${host} is not an approved badge provider (${src})`);
  try {
    const res = await get(src);
    const drawn = res.body.replace(/<[^>]+>/g, ' ');
    if (res.status >= FIRST_SERVER_ERROR) warnings.push(`README image ${src} answers ${res.status}`);
    else if (res.status !== 200 || !/^image\//.test(res.type)) problems.push(`README image ${src} answers ${res.status} ${res.type}`);
    else if (/svg/.test(res.type) && BROKEN_BADGE.test(drawn)) problems.push(`README badge ${src} draws "${drawn.match(BROKEN_BADGE)[0]}"`);
  } catch (e) {
    warnings.push(`README image ${src} cannot be fetched: ${e.message}`);
  }
  return { problems, warnings };
}

module.exports = { checkRemoteImage };
