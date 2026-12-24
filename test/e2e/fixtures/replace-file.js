'use strict';
// `replaceFile(from, to)`: a rename onto `to` for the fake CLI and the tests that write its state. Windows refuses a rename onto a file
// that another process has open for reading (a listing in flight), so it is tried again for about half a second. Copied next to
// fake-claude.js on Windows (build.js), so it needs nothing but Node.
const fs = require('fs');

const TRIES = 50;
const PAUSE_MS = 10;
const HELD_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

/** Rename `from` onto `to`, again while the target is held; throws the last error. */
function replaceFile(from, to, rename = fs.renameSync) {
  for (let left = TRIES; ; left -= 1) {
    try {
      rename(from, to);
      return;
    } catch (err) {
      if (left <= 1 || !HELD_CODES.has(err.code)) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PAUSE_MS);
    }
  }
}

module.exports = { replaceFile, TRIES };
