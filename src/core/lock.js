'use strict';
// A lock per session that holds across processes (no `vscode` import). Two extension hosts (two windows, or an older
// copy that is still loaded) can react to the same chat-tab close; without a lock both start `claude --resume <id> --bg`
// and the conversation runs twice. The lock is one small file per session id in a folder of the OS temp directory.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const ids = require('./ids');
const { isOwnFolder } = require('./util');

const LOCK_FOLDER = 'familiar-locks';
const UNSAFE_NAME_CHARS = /[^A-Za-z0-9_-]/g;
// Longer than the 30 s the CLI is given to answer, so a lock never expires under a launch that is still running.
const STALE_MS = 60000;
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const TOKEN_BYTES = 8;
const NO_RELEASE = async () => undefined;

/** Who owns the locks: the user id on POSIX, the user name (reduced to safe characters) on Windows. */
function ownerOf() {
  return typeof process.getuid === 'function' ? String(process.getuid()) : os.userInfo().username.replace(UNSAFE_NAME_CHARS, '_');
}

/** The folder that holds the locks: `<os.tmpdir()>/familiar-locks-<user id>`, one folder per user, so a shared /tmp has no common path. */
function defaultDir() {
  return path.join(os.tmpdir(), `${LOCK_FOLDER}-${ownerOf()}`);
}

/** Create the lock file exclusively; false when it exists. */
async function create(file, body) {
  try {
    await fs.promises.writeFile(file, body, { flag: 'wx', mode: FILE_MODE });
    return true;
  } catch (err) {
    if (err.code === 'EEXIST') return false;
    throw err;
  }
}

/** True when the lock file is older than `staleMs` (by its modification time) or has vanished; a lock just created counts as young even before its text is written. */
async function isStale(file, staleMs, now) {
  try {
    return now() - (await fs.promises.stat(file)).mtimeMs > staleMs;
  } catch {
    return true;
  }
}

/** Remove the lock file only when it still holds `token`: a lock that went stale and was taken over is not ours to remove. Never throws. */
async function release(file, token) {
  try {
    if (JSON.parse(await fs.promises.readFile(file, 'utf8')).token === token) await fs.promises.rm(file, { force: true });
  } catch {
    // Already gone or unreadable: nothing of ours is left to remove.
  }
}

/**
 * Take the lock of `sessionId`. Resolves a `release()` function (idempotent, never throws) when this call holds it, and
 * `undefined` when another process holds it and it is younger than `staleMs`. A stale lock (its process died without
 * releasing) is replaced. The folder must be a real folder of this user (not a link another user planted in a shared
 * temp directory); when the lock cannot be used at all (folder unusable, disk full) the call goes ahead without one and
 * resolves a no-op release, because this lock is a second line of defence and must never block a session.
 * Two processes that both find the same stale lock in the same instant can both take it: the window is the time between
 * one read and one delete. O(1) file operations.
 */
async function acquire(sessionId, { dir = defaultDir(), staleMs = STALE_MS, now = Date.now, pid = process.pid } = {}) {
  if (!ids.isSessionId(sessionId)) throw new Error('Not a valid session id');
  const file = path.join(dir, sessionId.toLowerCase());
  const token = crypto.randomBytes(TOKEN_BYTES).toString('hex');
  const body = JSON.stringify({ pid, at: now(), token });
  try {
    await fs.promises.mkdir(dir, { recursive: true, mode: DIR_MODE });
    if (!await isOwnFolder(dir)) return NO_RELEASE;
    if (!await create(file, body)) {
      if (!await isStale(file, staleMs, now)) return undefined;
      await fs.promises.rm(file, { force: true });
      if (!await create(file, body)) return undefined;
    }
  } catch {
    return NO_RELEASE;
  }
  return () => release(file, token);
}

module.exports = { acquire, defaultDir, STALE_MS, LOCK_FOLDER };
