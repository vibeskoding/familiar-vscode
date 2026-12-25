'use strict';
// `npm run test:unit`: every unit test file, in two passes. A file that measures time (it holds a clock reading) runs in the second pass, one
// file at a time, so no other test process competes with it for a core: a limit such as "redacted within 1 s" was missed on a 4-core runner
// with three files running at once. The rest run first, with Node's own concurrency. Both passes always run; the exit code is 1 when one failed.
// Complexity: O(total size of the test files) to choose.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const PATTERNS = Object.freeze(['test/core/*.test.js', 'test/vscode/*.test.js', 'test/webview/*.test.js', 'test/webview/renderers/**/*.test.js',
  'test/release/*.test.js', 'test/tools/*.test.js', 'test/smoke/*.test.js', 'test/e2e/*.test.js', 'test/security/*.test.js']);
const CLOCK = /performance\.now\(|process\.hrtime|process\.cpuUsage\(|\bcpuMs\(|\bbestCpuMs\(|Date\.now\(\) - \w/;
/** A hang guard for one pass, not a target. */
const PASS_TIMEOUT_MS = 20 * 60 * 1000;

/** `{ shared, alone }`: every unit test file of `root` once, as paths with forward slashes, by whether it reads a clock. */
function plan(root = ROOT) {
  const files = [...new Set(PATTERNS.flatMap((pattern) => fs.globSync(pattern, { cwd: root })))].map((file) => file.split(path.sep).join('/')).sort();
  const timed = (file) => CLOCK.test(fs.readFileSync(path.join(root, file), 'utf8'));
  const alone = files.filter(timed);
  const set = new Set(alone);
  return { shared: files.filter((file) => !set.has(file)), alone };
}

/** One `node --test` run of `files`; true when it passed. */
function run(files, flags) {
  if (!files.length) return false; // no file found is a broken pattern, not a pass
  const done = spawnSync(process.execPath, ['--test', ...flags, ...files], { cwd: ROOT, stdio: 'inherit', timeout: PASS_TIMEOUT_MS });
  return done.status === 0;
}

if (require.main === module) {
  const { shared, alone } = plan();
  const passed = [run(shared, []), run(alone, ['--test-concurrency=1'])];
  process.exitCode = passed.every(Boolean) ? 0 : 1;
}

module.exports = { plan };
