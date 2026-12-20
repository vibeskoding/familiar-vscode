'use strict';
// Removing a scratch folder on Windows: another process (VS Code's file watcher, PowerShell's policy probe, an antivirus
// scan) can hold a file for a moment, or add one while the folder is being emptied, so a single pass fails with EBUSY,
// ENOTEMPTY or EPERM. Node retries exactly those codes for a recursive removal, with a linear backoff of RETRY_DELAY_MS
// longer on each try (https://nodejs.org/docs/latest-v22.x/api/fs.html#fsrmsyncpath-options, read 2026-12-21). Worst
// case wait: RETRY_DELAY_MS * MAX_RETRIES * (MAX_RETRIES + 1) / 2 = 5.5 s, then the error is thrown. Nothing else is retried.
const fs = require('fs');
const path = require('path');

const MAX_RETRIES = 10;
const RETRY_DELAY_MS = 100;

/** Remove `target` and everything below it; a missing target is fine. Throws when a lock outlasts the retries. */
function removeTree(target) {
  fs.rmSync(target, { recursive: true, force: true, maxRetries: MAX_RETRIES, retryDelay: RETRY_DELAY_MS });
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
 * Like `removeTree`, for a test's cleanup: what a lock keeps stays under the git-ignored `.cache` rather than failing a test
 * that passed. Use `removeTree` where leftovers would change what the next test sees.
 */
function removeTreeBestEffort(target) {
  try {
    removeTree(target);
  } catch {
    // best effort, see above
  }
}

module.exports = { removeTree, emptyTree, removeTreeBestEffort, MAX_RETRIES, RETRY_DELAY_MS };
