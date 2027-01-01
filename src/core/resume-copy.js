'use strict';
// `claude --resume <id> --bg` and the copies it can make (no `vscode` import). Checked on CLI 2.1.348 and 2.1.357 (2026-12-24): a session
// the CLI keeps a job record of keeps its saved options (--name, --effort, --model), so ANY flag starts an empty copy under a new id, and
// with no flag the session itself is continued. A session whose process is alive can be copied too. 2.1.357 marks a copy's record with
// `copiedFromSessionId`.
const ids = require('./ids');
const sources = require('./sources');
const { locateTranscript } = require('./panel-follow');

/** A record's creation time may be this much before the time taken just before the launch (rounding, a clock step). */
const CLOCK_SLACK_MS = 1000;

/** The job id the CLI gives a session's own job: the first eight characters of the session id. */
const ownJobId = (sessionId) => sessionId.slice(0, 8);

/** The id of the job record the CLI keeps of the session, listed (`rows`) or on disk, or undefined. O(rows) plus one bounded read. */
async function jobRecordId(rows, sessionId, configDir) {
  if (!ids.isSessionId(sessionId)) return undefined;
  const listed = rows.find((r) => r.kind === 'background' && r.sessionId === sessionId);
  if (listed) return listed.id || ownJobId(sessionId);
  const read = await sources.readJobState(configDir, ownJobId(sessionId));
  return read && (read.job.sessionId === sessionId || read.job.resumeSessionId === sessionId) ? ownJobId(sessionId) : undefined;
}

/** True when the CLI keeps a job record of the session. */
const hasJobRecord = async (rows, sessionId, configDir) => Boolean(await jobRecordId(rows, sessionId, configDir));

/**
 * Undefined unless job `id`, the one a launch for `sessionId` named, holds another session, which makes it a copy; then `{ empty }`.
 * `empty` says the launch made it and it holds nothing, so `claude rm` loses nothing: its id was not listed before (`known`), it was
 * created at or after `since`, its record says it was copied from `sessionId`, it has no worktree of its own (`claude rm` would delete
 * that) and no project folder has a transcript of it. O(rows + project folders).
 */
async function copyOf(id, sessionId, { rows, known, since, configDir }) {
  if (!ids.isJobId(id)) return undefined;
  const read = await sources.readJobState(configDir, id);
  const job = read ? read.job : {};
  const row = rows.find((r) => r.id === id);
  const other = [job.sessionId, row && row.sessionId].find((x) => x && x !== sessionId);
  if (!other) return undefined;
  const made = !known.has(id) && Date.parse(job.createdAt) >= since - CLOCK_SLACK_MS;
  const marked = job.copiedFromSessionId === sessionId && job.sessionId === other && !job.worktreePath;
  return { empty: made && marked && ids.isSessionId(other) && !await locateTranscript(other, { configDir }) };
}

module.exports = { jobRecordId, hasJobRecord, copyOf };
