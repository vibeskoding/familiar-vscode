'use strict';
// `claude --resume <id> --bg` (no `vscode` import). Checked on CLI 2.1.348 and 2.1.357 (2026-12-24): a session the CLI keeps a job record of
// keeps its saved options (--name, --effort, --model), so ANY flag starts an empty copy under a new id, and with no flag the session itself
// is continued.
const ids = require('./ids');
const sources = require('./sources');

/** The job id the CLI gives a session's own job: the first eight characters of the session id. */
const ownJobId = (sessionId) => sessionId.slice(0, 8);

/** True when the CLI keeps a job record of the session, listed (`rows`) or on disk. O(rows) plus one bounded read. */
async function hasJobRecord(rows, sessionId, configDir) {
  if (!ids.isSessionId(sessionId)) return false;
  if (rows.some((r) => r.kind === 'background' && r.sessionId === sessionId)) return true;
  const read = await sources.readJobState(configDir, ownJobId(sessionId));
  return Boolean(read) && (read.job.sessionId === sessionId || read.job.resumeSessionId === sessionId);
}

module.exports = { hasJobRecord };
