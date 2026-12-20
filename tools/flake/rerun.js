#!/usr/bin/env node
'use strict';
// Reruns test files (or globs) N times in a row, one run at a time, and prints pass and fail counts and the first failure
// of each target. It finds a flaky test before CI does: a target is only "stable" after N consecutive green runs.
//
//   node tools/flake/rerun.js [--runs 20] [--cpus 0,1] [--timeout-ms 300000] <test file or glob>...
//
// Runs go through `nice -n 10` on Linux and macOS. `--cpus` pins them to those CPUs with `taskset` (Linux only) to
// imitate a slow hosted runner. Exit code: 0 when every run of every target passed, 1 when any failed or timed out,
// 2 for a usage error. Time: O(runs x targets) test runs; memory: the output of one run at a time.
const { spawnSync } = require('node:child_process');

const DEFAULT_RUNS = 20;
const DEFAULT_TIMEOUT_MS = 300000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const NICE_LEVEL = '10';
const FAILURE_CONTEXT_LINES = 14;
const FAILURE_LINE = /^\s*not ok \d+ /;

function parseArgs(argv) {
  const options = { runs: DEFAULT_RUNS, cpus: undefined, timeoutMs: DEFAULT_TIMEOUT_MS, targets: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--runs') options.runs = Number(argv[++i]);
    else if (arg === '--cpus') options.cpus = argv[++i];
    else if (arg === '--timeout-ms') options.timeoutMs = Number(argv[++i]);
    else if (arg.startsWith('--')) return { error: `unknown option ${arg}` };
    else options.targets.push(arg);
  }
  if (!Number.isInteger(options.runs) || options.runs < 1) return { error: '--runs must be a positive integer' };
  if (!Number.isInteger(options.timeoutMs) || options.timeoutMs < 1) return { error: '--timeout-ms must be a positive integer' };
  if (options.cpus !== undefined && !/^[0-9,-]+$/.test(options.cpus)) return { error: '--cpus must look like 0,1 or 0-3' };
  if (options.targets.length === 0) return { error: 'name at least one test file or glob' };
  return { options };
}

/** The command line for one run: `[taskset -c <cpus>] [nice -n 10] node --test --test-reporter=tap <target>`. */
function commandFor(target, { cpus }, platform = process.platform) {
  const command = [process.execPath, '--test', '--test-reporter=tap', target];
  const niced = platform === 'win32' ? command : ['nice', '-n', NICE_LEVEL, ...command];
  return cpus && platform === 'linux' ? ['taskset', '-c', cpus, ...niced] : niced;
}

/** The first failing test of a TAP text with its next lines (the error), or undefined when none failed. */
function firstFailure(output) {
  const lines = output.split('\n');
  const at = lines.findIndex((line) => FAILURE_LINE.test(line));
  return at < 0 ? undefined : lines.slice(at, at + FAILURE_CONTEXT_LINES).join('\n');
}

function runOnce(target, options) {
  const [program, ...args] = commandFor(target, options);
  const started = Date.now();
  const result = spawnSync(program, args, { encoding: 'utf8', timeout: options.timeoutMs, killSignal: 'SIGKILL', maxBuffer: MAX_OUTPUT_BYTES });
  const output = `${result.stdout || ''}\n${result.stderr || ''}`;
  const timedOut = result.error && result.error.code === 'ETIMEDOUT';
  const failed = result.status !== 0;
  let detail;
  if (timedOut) detail = `timed out after ${options.timeoutMs} ms`;
  else if (result.error) detail = `could not run: ${result.error.message}`;
  else if (failed) detail = firstFailure(output) || `exit status ${result.status}\n${output.trim().split('\n').slice(-FAILURE_CONTEXT_LINES).join('\n')}`;
  return { ok: !failed && !result.error, ms: Date.now() - started, detail };
}

function main(argv) {
  const parsed = parseArgs(argv);
  if (parsed.error) {
    console.error(`rerun: ${parsed.error}`);
    return 2;
  }
  const { options } = parsed;
  let allGreen = true;
  for (const target of options.targets) {
    let passed = 0;
    let first;
    let totalMs = 0;
    for (let run = 1; run <= options.runs; run += 1) {
      const result = runOnce(target, options);
      totalMs += result.ms;
      if (result.ok) passed += 1;
      else if (!first) first = { run, detail: result.detail };
    }
    const failed = options.runs - passed;
    allGreen = allGreen && failed === 0;
    console.log(`${failed === 0 ? 'PASS' : 'FAIL'} ${target}: ${passed}/${options.runs} green, ${failed} failed, ${Math.round(totalMs / options.runs)} ms per run`);
    if (first) console.log(`  first failure, run ${first.run}:\n${first.detail.split('\n').map((l) => `    ${l}`).join('\n')}`);
  }
  return allGreen ? 0 : 1;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { parseArgs, commandFor, firstFailure };
