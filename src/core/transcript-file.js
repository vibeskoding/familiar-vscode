'use strict';
// Where a session's transcript is (no `vscode` import). Claude Code keeps it under the project folder of the folder the conversation runs in,
// which is not always the folder the session is listed with: the job worked in a worktree, or a `/cd` moved it. So a transcript that is not where
// the listing says is looked for by its session id, here and nowhere else, before anything calls the session empty.
const fs = require('fs');
const path = require('path');
const host = require('./host');
const ids = require('./ids');
const model = require('./model');
const { mapLimit } = require('./util');

const LOOKUP_CONCURRENCY = 16;
const TAIL_BYTES = 262144;

/** `<projects folder>\0<session id>` -> the file found there outside the hinted folder. One entry per such session; each is checked again before use. */
const found = new Map();

/** Transcript file of a session started in `cwd`; undefined for an invalid session id or folder. `p` is the path flavour (path.win32 for a Windows layout). */
function transcriptOf(sessionId, cwd, configDir = host.configDir(), p = path) {
  if (!ids.isSessionId(sessionId) || !ids.isAbsolutePath(cwd, p)) return undefined;
  return p.join(configDir, 'projects', model.encodeProjectDir(cwd), `${sessionId}.jsonl`);
}

/** True for an error that says there is nothing at a path; any other one (no permission, a busy file) leaves that unknown. */
const isMissing = (e) => Boolean(e) && (e.code === 'ENOENT' || e.code === 'ENOTDIR');

/** True when `file` is a plain file, false when nothing or something else is there; rejects when that cannot be told. One lstat. */
async function isPlainFile(file, fsApi) {
  try {
    return (await fsApi.promises.lstat(file)).isFile();
  } catch (e) {
    if (isMissing(e)) return false;
    throw e;
  }
}

/** The file of `sessionId` among all project folders, or undefined; rejects when none was found but a folder could not be read. One readdir plus one lstat per folder. */
async function scan(sessionId, base, fsApi) {
  const dirs = await fsApi.promises.readdir(base).catch((e) => { if (isMissing(e)) return []; throw e; });
  let unread;
  const hits = await mapLimit(dirs, LOOKUP_CONCURRENCY, async (dir) => {
    const file = path.join(base, dir, `${sessionId}.jsonl`);
    return await isPlainFile(file, fsApi).catch((e) => { unread = unread || e; return false; }) ? file : undefined;
  });
  const hit = hits.find(Boolean);
  if (!hit && unread) throw unread;
  return hit;
}

/**
 * The transcript of `sessionId`: under the project folder of `hint` when it is there, else in the one project folder that holds a plain file of that
 * name. Undefined when none does; rejects when that cannot be told, so a read error is never taken for "no message was sent". `fsApi` is the `fs`
 * module or a stand-in (tests). Time: one lstat, two for a session found elsewhere before, else one readdir plus one lstat per project folder (16 at a time).
 */
async function findTranscript(sessionId, { configDir = host.configDir(), hint, fsApi = fs } = {}) {
  if (!ids.isSessionId(sessionId)) return undefined;
  const guess = transcriptOf(sessionId, hint, configDir);
  if (guess && await isPlainFile(guess, fsApi)) return guess;
  const base = path.join(configDir, 'projects');
  const key = `${base}\0${sessionId}`;
  const known = found.get(key);
  if (known && await isPlainFile(known, fsApi)) return known;
  const file = await scan(sessionId, base, fsApi);
  if (file) found.set(key, file);
  else found.delete(key);
  return file;
}

/** `findTranscript` for a caller that needs the file or nothing: undefined also when it cannot be told. */
const locateTranscript = (sessionId, options) => findTranscript(sessionId, options).catch(() => undefined);

/**
 * `{ conversation, cwd }`: whether the session has at least one turn on disk, and the folder the CLI can resume it in: `cwd` when the transcript is kept
 * under it, else the folder its records name for the project folder that does keep it. The lookup plus one bounded tail read.
 */
async function conversationOf(sessionId, cwd, configDir = host.configDir()) {
  const file = await locateTranscript(sessionId, { configDir, hint: cwd });
  const tail = file ? await host.readTail(file, TAIL_BYTES).catch(() => '') : '';
  const kept = file && file !== transcriptOf(sessionId, cwd, configDir)
    ? model.cwdForProjectDir(path.basename(path.dirname(file)), model.extractCwds(tail), process.platform === 'win32') : undefined;
  return { conversation: Boolean(model.lastTurn(tail)), cwd: kept || cwd };
}

module.exports = { transcriptOf, findTranscript, locateTranscript, conversationOf, isMissing };
