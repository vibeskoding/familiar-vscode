'use strict';
// Entry point VS Code calls inside the Extension Development Host (`--extensionTestsPath`): runs every `*.e2e.js` file of
// this folder with node:test, in this process (isolation `none`: a child process would not have the `vscode` module), one
// test at a time, and rejects when any test fails so the launcher exits non-zero.
// With isolation `none` the result stream never ends, so completion is counted instead: every file holds exactly one
// top-level `describe` per repetition (lib/repeat.js; only the main journeys file repeats), and the run is over when each
// of them has reported.
const fs = require('fs');
const path = require('path');
const { run: nodeRun } = require('node:test');
const { run: node20Run } = require('../lib/node20-runner');
const { roundsOf } = require('../lib/repeat');
const { trace } = require('../lib/trace');

const TOP_LEVEL = 0;
// `run({ isolation: 'none' })` exists from Node 22; the extension host of VS Code 1.94 runs Node 20, where lib/node20-runner.js does the same job.
const MIN_NODE_FOR_ISOLATION_NONE = 22;
const runTests = Number(process.versions.node.split('.')[0]) >= MIN_NODE_FOR_ISOLATION_NONE ? nodeRun : node20Run;
// Only the main journeys are repeated by FAMILIAR_E2E_REPEAT (the flake check), and with FAMILIAR_E2E_ONLY the repeatable files
// selected (lib/repeat.js); every other file registers one describe.
// Reload Window cannot be tested from here: it ends this extension host, and the window then quits because the host that
// ran the tests is gone. test/e2e/reload-check.js drives a second window from the launcher instead.
const INDENT = '  ';
// Bound of one test or hook (the longest, an unanswered notice that hides by itself, takes about 15 s): a hang fails it.
const TEST_TIMEOUT_MS = 120000;

/** One report line per finished test, indented by its depth; a failure adds its message. */
function line(data, failed) {
  const { name, nesting, details } = data;
  const cause = failed && details.error && (details.error.cause || details.error);
  const skipped = data.skip ? ` # SKIP ${data.skip === true ? '' : data.skip}` : '';
  const head = `${INDENT.repeat(nesting)}${failed ? 'not ok' : 'ok'} ${name} (${Math.round(details.duration_ms)} ms)${skipped}`;
  return failed ? `${head}\n${INDENT.repeat(nesting + 1)}${cause && cause.message ? cause.message : cause}` : head;
}

async function run() {
  const fixture = JSON.parse(process.env.FAMILIAR_E2E_FIXTURE);
  const only = process.env.FAMILIAR_E2E_ONLY;
  // The dialog suite (../dialog-suite) runs in a window without a test runner flag, so VS Code can show real modal dialogs: the extension in
  // fixtures/dialog-runner calls this with FAMILIAR_E2E_SUITE_DIR, a report name and a log file the launcher prints afterwards.
  const dir = process.env.FAMILIAR_E2E_SUITE_DIR || __dirname;
  const logFile = process.env.FAMILIAR_E2E_LOG_FILE;
  const names = fs.readdirSync(dir).filter((f) => f.endsWith('.e2e.js') && (!only || only.split(',').some((part) => f.includes(part)))).sort();
  const files = names.map((f) => path.join(dir, f));
  const report = path.join(fixture.root, process.env.FAMILIAR_E2E_REPORT || 'results.txt');
  const failures = [];
  const expected = names.reduce((sum, name) => sum + roundsOf(name), 0);
  trace(fixture.root, `suite: entry reached, ${names.length} file(s)`);
  const stream = runTests({ files, concurrency: 1, isolation: 'none', timeout: TEST_TIMEOUT_MS });
  let finishedTopLevel = 0;
  const done = new Promise((resolve) => {
    const finish = (failed) => (data) => {
      console.log(line(data, failed));
      if (logFile) fs.appendFileSync(logFile, `${line(data, failed)}\n`);
      if (data.nesting === TOP_LEVEL) trace(fixture.root, `suite: ${failed ? 'failed' : 'finished'} ${data.name}`);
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
