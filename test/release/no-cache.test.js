'use strict';
// The release path consumes no GitHub Actions cache. The weekly canary runs unpinned third-party code in the `main` cache
// scope; a tag-triggered job that restored a cache from that scope would build the published .vsix from files that code could
// have written (CWE-829). `actions/setup-node` caches by default when it sees a `packageManager` field, so every use turns
// the automatic cache off explicitly.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const RELEASE = path.resolve(__dirname, '..', '..', '.github', 'workflows', 'release.yml');
const indentOf = (line) => line.length - line.trimStart().length;

/** Problems in a workflow's text: any cache input, any actions/cache step, any setup-node without `package-manager-cache: false`. O(lines). */
function cacheProblems(yaml) {
  const lines = yaml.split('\n');
  const problems = [];
  lines.forEach((line, i) => {
    if (/^\s*#/.test(line)) return;
    if (/^\s*(?:-\s+)?(cache|cache-dependency-path)\s*:/.test(line)) problems.push(`line ${i + 1}: input "${line.trim()}"`);
    if (/^\s*(?:-\s+)?uses\s*:\s*['"]?actions\/cache(?:\/[\w-]+)?@/.test(line)) problems.push(`line ${i + 1}: step "${line.trim()}"`);
    if (!/^\s*(?:-\s+)?uses\s*:\s*['"]?actions\/setup-node@/.test(line)) return;
    const base = indentOf(line.replace(/^(\s*)-\s+/, '$1  '));
    const block = [];
    for (let j = i + 1; j < lines.length; j++) {
      if (!lines[j].trim() || /^\s*#/.test(lines[j])) continue;
      if (indentOf(lines[j]) < base) break;
      block.push(lines[j].trim());
    }
    if (!block.includes('package-manager-cache: false')) problems.push(`line ${i + 1}: setup-node without "package-manager-cache: false"`);
  });
  return problems;
}

const STEP = (withLines) => `jobs:\n  a:\n    steps:\n      - name: Set up Node.js\n        uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0\n        with:\n${withLines}\n      - run: echo next\n`;

test('release.yml uses no Actions cache and turns the setup-node cache off in every job', () => {
  const yaml = fs.readFileSync(RELEASE, 'utf8');
  assert.equal((yaml.match(/actions\/setup-node@/g) || []).length >= 3, true, 'the check sees the setup-node steps');
  assert.deepEqual(cacheProblems(yaml), []);
});

test('the check passes a setup-node step that turns the cache off', () => {
  assert.deepEqual(cacheProblems(STEP('          node-version: 22.x\n          package-manager-cache: false')), []);
});

test('the check catches each way a cache can come back', () => {
  assert.equal(cacheProblems(STEP('          node-version: 22.x\n          cache: npm\n          package-manager-cache: false')).length, 1, 'cache input');
  assert.equal(cacheProblems(STEP('          node-version: 22.x\n          package-manager-cache: false\n          cache-dependency-path: |\n            package-lock.json')).length, 1, 'cache-dependency-path');
  assert.equal(cacheProblems(STEP('          node-version: 22.x')).length, 1, 'setup-node without the switch');
  assert.equal(cacheProblems(STEP('          node-version: 22.x\n          package-manager-cache: true')).length, 1, 'switch set to true');
  assert.equal(cacheProblems(STEP('          node-version: 22.x\n          package-manager-cache: false').replace('- run: echo next', '- uses: actions/cache@0000000000000000000000000000000000000000 # v6.1.0')).length, 1, 'actions/cache step');
  assert.equal(cacheProblems(STEP('          node-version: 22.x\n          package-manager-cache: false').replace('- run: echo next', '- uses: actions/cache/restore@0000000000000000000000000000000000000000 # v6.1.0')).length, 1, 'actions/cache/restore step');
});

test('the check is not fooled by the switch of a later step or by comments', () => {
  const second = `${STEP('          node-version: 22.x')}      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0\n        with:\n          package-manager-cache: false\n`;
  assert.equal(cacheProblems(second).length, 1, 'the first step has no switch of its own');
  assert.deepEqual(cacheProblems(`# cache: npm\n${STEP('          node-version: 22.x\n          package-manager-cache: false')}`), []);
});
