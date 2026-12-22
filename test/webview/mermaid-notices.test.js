'use strict';
// LICENSES.txt must name everything inside the bundled Mermaid file: the list is read from the library's source maps, and a package
// without a licence text fails (the build and this test).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { bundledPackages, installed, licenseFile, notices, packageOf } = require('../../src/webview/renderers/mermaid/notices');
const build = require('../../src/webview/renderers/mermaid/build');

/** Bundled libraries that must be in the list, whatever the source maps say: a map that changes shape must not empty the check. */
const KNOWN = ['d3', 'd3-sankey', 'cytoscape', 'katex', 'dompurify', 'elkjs', 'lodash-es', 'marked', 'roughjs', 'dayjs', 'js-yaml', 'khroma', 'langium', 'chevrotain', 'dagre-d3-es'];

test('every package inside mermaid.min.js has a licence text in the build list', () => {
  const headings = new Set(build.licenses.map(([name]) => name.split(' ')[0]));
  const packages = bundledPackages();
  assert.ok(packages.length > 60, `only ${packages.length} bundled packages were read from the source maps`);
  assert.deepEqual(packages.filter(([name]) => !headings.has(name)), []);
  assert.deepEqual(KNOWN.filter((name) => !headings.has(name)), []);
  for (const [name, file] of build.licenses) {
    assert.ok(fs.readFileSync(file, 'utf8').trim().length > 100, `${name}: ${file} holds a licence text`);
  }
});

test('the EPL library names where its source is', () => {
  const [, file] = build.licenses.find(([name]) => name === 'elkjs, source code');
  assert.match(fs.readFileSync(file, 'utf8'), /https:\/\/github\.com\/kieler\/elkjs\/tree\/0\.12\.0/);
  assert.ok(bundledPackages().some(([name, version]) => name === 'elkjs' && version === '0.12.0'), 'the address names the bundled version');
});

test('every node_modules source of the bundle belongs to a listed package (nothing is skipped by the parser of the paths)', () => {
  const names = new Set(bundledPackages().map(([name]) => name));
  const map = JSON.parse(fs.readFileSync(path.join('node_modules', 'mermaid', 'dist', 'mermaid.min.js.map'), 'utf8'));
  const unlisted = map.sources.filter((s) => s.includes('node_modules/') && !names.has((packageOf(s) || [])[0]));
  assert.deepEqual(unlisted, []);
});

test('a bundled package with no licence text fails, also when only another major version is installed', () => {
  const folders = installed();
  assert.throws(() => notices([['not-a-real-package', '1.0.0']], folders), /no licence text for the bundled package not-a-real-package@1\.0\.0/);
  assert.throws(() => licenseFile('d3-array', '99.0.0', folders), /no licence text/);
});

test('package names and versions are read from the store paths of a source map', () => {
  assert.deepEqual(packageOf('../../node_modules/.pnpm/@iconify+utils@3.0.2/node_modules/@iconify/utils/lib/a.js'), ['@iconify/utils', '3.0.2']);
  assert.deepEqual(packageOf('../node_modules/.pnpm/d3-array@2.12.1/node_modules/d3-array/src/a.js'), ['d3-array', '2.12.1']);
  assert.deepEqual(packageOf('../node_modules/plain/index.js'), ['plain', '?']);
  assert.equal(packageOf('../src/logger.ts'), undefined);
});
