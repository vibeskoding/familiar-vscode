'use strict';
// Release preflight check: every public id of the manifest (commands, settings, views, containers, colours, context keys, and
// setting values) is in the committed snapshot test/fixtures/public-interface.json. The unit test only prints an id that is not
// pinned yet, so development stays green; a release must not ship one, because it would enter 1.x without being pinned or listed
// in docs/stability.md (review of WP05, W5-3). In a release this is a problem; otherwise it is a warning.
// Time O(size of the manifest + snapshot).
const { describe, compare, readSnapshot } = require('../../test/vscode/public-interface');

const MAX_LISTED = 20;

/**
 * `{ problems, warnings }` for `manifest` against `snapshot` (default: the committed one). `release` makes an unpinned id a problem.
 */
function checkInterfacePinned(manifest, { release = false, snapshot = readSnapshot() } = {}) {
  const { added } = compare(snapshot, describe(manifest));
  if (added.length === 0) return { problems: [], warnings: [] };
  const shown = added.slice(0, MAX_LISTED).join(', ');
  const more = added.length > MAX_LISTED ? ` and ${added.length - MAX_LISTED} more` : '';
  const message = `${added.length} public id(s) are not in test/fixtures/public-interface.json: ${shown}${more}. Run "node test/vscode/public-interface.js --write" and list them in docs/stability.md`;
  return release ? { problems: [message], warnings: [] } : { problems: [], warnings: [message] };
}

module.exports = { checkInterfacePinned };
