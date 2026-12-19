'use strict';
// Entry point VS Code calls inside the Extension Development Host (`--extensionTestsPath`): runs every `*.e2e.js` file of
// this folder with node:test, in this process (isolation `none`: a child process would not have the `vscode` module), one
// test at a time, and rejects when any test fails so the launcher exits non-zero.
// With isolation `none` the result stream never ends, so completion is counted instead: every file holds exactly one
// top-level `describe` per repetition (lib/repeat.js; only the main journeys file repeats), and the run is over when each
// of them has reported.
// reload.e2e.js is the exception: Reload Window ends this extension host, and the window starts a new one that runs the
// whole suite entry again. The test leaves a marker file before it reloads; with the marker, only that file runs (and is
// counted once), and failures that the first host wrote to results.txt are carried over, so the exit code covers both.
const fs = require('fs');
const path = require('path');
const { run: runTests } = require('node:test');
const { REPEAT } = require('../lib/repeat');

const TOP_LEVEL = 0;
const RELOAD_FILE = 'reload.e2e.js';
// Only the main journeys are repeated by FAMILIAR_E2E_REPEAT (the flake check); every other file registers one describe.
const REPEATED_FILE = 'familiar.e2e.js';
const INDENT = '  ';

/** One report line per finished test, indented by its depth; a failure adds its message. */
function line({ name, nesting, details }, failed) {
  const cause = failed && details.error && (details.error.cause || details.error);
  const head = `${INDENT.repeat(nesting)}${failed ? 'not ok' : 'ok'} ${name} (${Math.round(details.duration_ms)} ms)`;
  return failed ? `${head}\n${INDENT.repeat(nesting + 1)}${cause && cause.message ? cause.message : cause}` : head;
}

async function run() {
  const fixture = JSON.parse(process.env.FAMILIAR_E2E_FIXTURE);
  const reloaded = fs.existsSync(fixture.reloadMarker);
  const names = fs.readdirSync(__dirname).filter((f) => f.endsWith('.e2e.js')).sort((a, b) => (a === RELOAD_FILE) - (b === RELOAD_FILE) || a.localeCompare(b));
  const files = (reloaded ? [RELOAD_FILE] : names).map((f) => path.join(__dirname, f));
  const report = path.join(fixture.root, 'results.txt');
  const failures = reloaded && fs.existsSync(report) ? fs.readFileSync(report, 'utf8').split('\n').filter(Boolean) : [];
  const expected = reloaded ? 1 : names.reduce((sum, name) => sum + (name === REPEATED_FILE ? REPEAT : 1), 0);
  const stream = runTests({ files, concurrency: 1, isolation: 'none' });
  let finishedTopLevel = 0;
  const done = new Promise((resolve) => {
    const finish = (failed) => (data) => {
      console.log(line(data, failed));
      if (failed) {
        failures.push(data.name);
        fs.writeFileSync(report, failures.join('\n'));
      }
      if (data.nesting === TOP_LEVEL) finishedTopLevel += 1;
      if (finishedTopLevel === expected) resolve();
    };
    stream.on('test:pass', finish(false));
    stream.on('test:fail', finish(true));
  });
  stream.resume();
  await done;
  if (failures.length) throw new Error(`${failures.length} end-to-end test(s) failed: ${failures.join('; ')}`);
}

module.exports = { run };
