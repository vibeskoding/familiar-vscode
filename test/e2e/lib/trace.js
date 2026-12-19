'use strict';
// Breadcrumbs of a run: one timestamped line per stage appended to `<run folder>/progress.log`. When a window hangs, the last
// line says how far it got; the launcher prints the file when its watchdog fires and CI uploads it with the other logs.
const fs = require('fs');
const path = require('path');

/** Appends `message` to the progress log of the run folder `root`; never throws (a breadcrumb must not fail a test). */
function trace(root, message) {
  try {
    fs.appendFileSync(path.join(root, 'progress.log'), `${new Date().toISOString()} ${message}\n`);
  } catch {
    // The run folder is gone: nothing to record.
  }
}

module.exports = { trace };
