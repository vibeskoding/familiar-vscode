'use strict';
// Removing a scratch folder on Windows: another process (VS Code's file watcher, PowerShell's policy probe, an antivirus
// scan) can hold a file for a moment, or add one while the folder is being emptied, so a single pass fails with EBUSY,
// ENOTEMPTY or EPERM. Node retries exactly those codes for a recursive removal, with a linear backoff of RETRY_DELAY_MS
// longer on each try (https://nodejs.org/docs/latest-v22.x/api/fs.html#fsrmsyncpath-options, read 2026-12-21). Worst
// case wait: RETRY_DELAY_MS * MAX_RETRIES * (MAX_RETRIES + 1) / 2 = 5.5 s, then the error is thrown. Nothing else is retried.
const fs = require('fs');
const path = require('path');

// What a watcher or a scan holding a file for a moment makes the OS report. EBUSY and ENOTEMPTY (a file added while the folder is
// emptied) are tolerated everywhere; EPERM and EACCES only on Windows, where Windows reports a file it still treats as in use that
// way. On Linux and macOS they are permission mistakes of the test, not locks. Only these are tolerated by `removeTreeBestEffort`.
const LOCK_CODES_EVERYWHERE = ['EBUSY', 'ENOTEMPTY'];
const LOCK_CODES_WINDOWS = ['EPERM', 'EACCES'];

/** The error codes that mean a lock on `platform` (default: this one). */
function lockCodes(platform = process.platform) {
  return new Set(platform === 'win32' ? [...LOCK_CODES_EVERYWHERE, ...LOCK_CODES_WINDOWS] : LOCK_CODES_EVERYWHERE);
}

const MAX_RETRIES = 10;
const RETRY_DELAY_MS = 100;

/** Remove `target` and everything below it; a missing target is fine. Throws when a lock outlasts the retries. */
function removeTree(target) {
  fs.rmSync(target, { recursive: true, force: true, maxRetries: MAX_RETRIES, retryDelay: RETRY_DELAY_MS });
}

/**
 * The same removal without blocking the event loop, for code that runs inside the extension host (the E2E `reset()`): the
 * synchronous retry sleeps the thread between tries, and a process that holds the file may be the extension host itself, which
 * then cannot let go while it sleeps. `fs.promises.rm` takes the same bounded retry options and yields between tries.
 */
async function removeTreeAsync(target) {
  await fs.promises.rm(target, { recursive: true, force: true, maxRetries: MAX_RETRIES, retryDelay: RETRY_DELAY_MS });
}

/** `emptyTree` without blocking the event loop; the entries are removed one after the other, each bounded. O(n) in the entries. */
async function emptyTreeAsync(dir) {
  let entries;
  try {
    entries = await fs.promises.readdir(dir);
  } catch (e) {
    if (e.code === 'ENOENT') return;
    throw e;
  }
  for (const entry of entries) await removeTreeAsync(path.join(dir, entry));
}

/**
 * Remove what is inside `dir` and keep `dir` itself: a folder that a file watcher or the extension under test has open is never
 * removed and recreated, which is where Windows reports ENOTEMPTY or EBUSY (CI runs 50503470322 and 50683807130). A missing
 * `dir` is fine. Each entry is removed with `removeTree`. O(n) in the entries of `dir`.
 */
function emptyTree(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch (e) {
    if (e.code === 'ENOENT') return;
    throw e;
  }
  for (const entry of entries) removeTree(path.join(dir, entry));
}

/**
 * Like `removeTree`, for a test's cleanup: what a lock keeps (`lockCodes`, after the retries) stays under the
 * git-ignored `.cache`, with a warning that names the leftover folder, rather than failing a test that passed. Any other error
 * is thrown: a child process or handle the test left behind, or a permission mistake, must not pass silently.
 * Use `removeTree` where leftovers would change what the next test sees.
 */
function removeTreeBestEffort(target) {
  try {
    removeTree(target);
  } catch (e) {
    if (!lockCodes().has(e.code)) throw e;
    process.emitWarning(`could not remove ${target} (${e.code}); left behind`, { code: 'FAMILIAR_TEST_LEFTOVER' });
  }
}

module.exports = { removeTree, removeTreeAsync, emptyTree, emptyTreeAsync, removeTreeBestEffort, lockCodes, MAX_RETRIES, RETRY_DELAY_MS };
