'use strict';
// The `version` job output of the release gate is validated before it is written (appsec L-4, CWE-1287): it comes from the channel
// step, which prints it only after channel.js parsed it, and the step that reads package.json first checks it with the same parser
// and writes no output. Text checks of the workflow, like no-cache.test.js; O(lines).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { tempDir, cleanup } = require('../core/helpers');

const RELEASE = path.resolve(__dirname, '..', '..', '.github', 'workflows', 'release.yml');
const yaml = fs.readFileSync(RELEASE, 'utf8');

test.after(cleanup);

/** The text of the step whose `- name:` line contains `name`, up to the next step. */
function stepText(name) {
  const lines = yaml.split('\n');
  const start = lines.findIndex((l) => /^\s*-\s+name:/.test(l) && l.includes(name));
  assert.notEqual(start, -1, `step "${name}" exists`);
  let end = start + 1;
  while (end < lines.length && !/^\s*-\s+name:/.test(lines[end]) && !/^\s{0,3}\S/.test(lines[end])) end++;
  return lines.slice(start, end).join('\n');
}

test('the gate job output "version" comes from the channel step, and no step writes it unvalidated', () => {
  assert.match(yaml, /^\s+version: \$\{\{ steps\.channel\.outputs\.version \}\}$/m);
  assert.doesNotMatch(yaml, /steps\.meta\./, 'nothing reads an output of the unvalidated step');
  assert.doesNotMatch(yaml, /echo\s+"?version=.*GITHUB_OUTPUT/, 'no inline write of version to the job output');
});

test('the step that reads package.json validates with the parser of channel.js first, and does not echo an invalid value', () => {
  const step = stepText('Verify package.json version');
  const parse = step.indexOf("parseVersion(require('./package.json').version)");
  assert.notEqual(parse, -1, 'uses parseVersion from tools/release/channel');
  assert.match(step, /require\('\.\/tools\/release\/channel'\)/);
  assert.ok(parse < step.indexOf('"$TAG" != '), 'validation comes before the tag comparison');
  assert.doesNotMatch(step, /GITHUB_OUTPUT/);
  assert.doesNotMatch(step.slice(0, step.indexOf('exit 1')), /\$\{?version\}?/, 'the failure message does not print the value');
});

test('channel.js prints version= only after validation: an invalid version prints nothing on stdout', () => {
  const root = tempDir('test-release-version-');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: '1.0.0\n::set-output name=x::y' }));
  fs.writeFileSync(path.join(root, 'CHANGELOG.md'), '## [1.0.0] - 2026-12-28\n');
  const script = path.resolve(__dirname, '..', '..', 'tools', 'release', 'channel.js');
  assert.throws(() => execFileSync('node', [script, '--root', root], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] }), (e) => e.status === 1 && e.stdout === '');
});
