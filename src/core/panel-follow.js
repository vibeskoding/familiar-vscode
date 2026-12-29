'use strict';
// Keeping a panel tab on its session when the session changes under it (no `vscode` import).
//  - `/clear` keeps the background job but gives it a new session id and a new transcript (spike SPK-P4, C2): the tab follows the JOB.
//  - `/cd <folder>` moves the transcript to the project folder of the new working folder (spike 4.3) and the session is listed under a
//    new job in that folder: the tab takes the new job and folder and finds the transcript again by session id, never by a cached path.
// Rows are the agent view's rows (`claude agents --json`): `{ id, kind, sessionId, cwd, ... }`.
const ids = require('./ids');
const { isJobRow } = require('./panel-newchat');
const { locateTranscript } = require('./transcript-file');

/** The background job behind the rows of one session: the first row that is one, else undefined. O(rows). */
function jobIdOf(rows) {
  const row = rows.find(isJobRow);
  return row ? row.id : undefined;
}

const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
const folderOf = (row) => (ids.isAbsolutePath(row.cwd) ? row.cwd : undefined);

/**
 * What changed under a tab that shows `{ jobId, sessionId, cwd }`, from the agent view's `rows` (one row per session, the live job of it):
 *  - the tab's job has another session id: `{ sessionId, jobId, cwd? }`, a `/clear`: the tab follows the job;
 *  - the tab's session is listed under another job or another working folder: `{ jobId?, cwd? }`, a `/cd` (Claude Code lists a new job of
 *    the session in the new folder): the tab keeps its session and takes the new job and folder;
 *  - else undefined.
 * Only rows of the agent view count (a row of the Projects scan has no `kind` and keeps the folder the transcript began in). O(rows).
 */
function changeOf({ jobId, sessionId, cwd }, rows) {
  const jobs = rows.filter(isJobRow);
  const byJob = jobs.find((r) => same(r.id, jobId));
  if (byJob && !same(byJob.sessionId, sessionId)) return { sessionId: byJob.sessionId, jobId: byJob.id, ...(folderOf(byJob) ? { cwd: folderOf(byJob) } : {}) };
  const bySession = jobs.find((r) => same(r.sessionId, sessionId));
  if (!bySession) return undefined;
  const change = {};
  if (!same(bySession.id, jobId)) change.jobId = bySession.id;
  if (folderOf(bySession) && bySession.cwd !== cwd) change.cwd = bySession.cwd;
  return Object.keys(change).length ? change : undefined;
}

module.exports = { jobIdOf, changeOf, locateTranscript };
