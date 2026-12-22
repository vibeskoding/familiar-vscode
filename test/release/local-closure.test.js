'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { localClosure } = require('../../tools/release/local-closure');
const { KEY_ROUTE_FILES, KEY_ROUTE_ENTRIES } = require('../../tools/release/key-route-approval');
const { COVERED } = require('../../tools/release/dialog-contract-record');

const ROOT = path.resolve(__dirname, '..', '..');

/** A checkout of `files` (path to text) for the walk. */
const walk = (files, entries) => localClosure(entries, { root: '/r', read: (file) => files[path.relative('/r', file).split(path.sep).join('/')] });

test('the walk follows chains and cycles, and the barrel only for the names taken from it', () => {
  const files = {
    'src/core/index.js': "module.exports = {\n  host: require('./host'),\n  'tree-view': require('./tree-view'),\n  other: require('./other'),\n};",
    'src/core/host.js': "require('./util');",
    'src/core/util.js': "require('./host'); require('fs');",
    'src/core/tree-view.js': '',
    'src/core/other.js': '',
    'src/vscode/a.js': "const { host } = require('../core');",
    'src/vscode/b.js': "const core = require('../core');",
  };
  assert.deepEqual(walk(files, ['src/vscode/a.js']), ['src/core/host.js', 'src/core/index.js', 'src/core/util.js', 'src/vscode/a.js']);
  assert.deepEqual(walk(files, ['src/vscode/b.js']).filter((f) => f.startsWith('src/core/')).length, 5);
});

test('every local module a key-route file loads is watched, so none can change after the approval without voiding it', () => {
  for (const file of KEY_ROUTE_ENTRIES) assert.ok(KEY_ROUTE_FILES.includes(file), file);
  for (const file of KEY_ROUTE_FILES.filter((f) => f !== 'src/core/index.js')) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    for (const [, spec] of text.matchAll(/require\('(\.{1,2}\/[^']+)'\)/g)) {
      const target = path.posix.join(path.posix.dirname(file), spec);
      if (target === 'src/core') continue;
      assert.ok([target, `${target}.js`].some((f) => KEY_ROUTE_FILES.includes(f)), `${file} loads ${spec}, which is not watched`);
    }
  }
  for (const name of ['util', 'agents-side', 'hook-protocol', 'open-calls', 'call-tracker', 'dialog-signatures', 'dialog-reader', 'screen-snapshot', 'screen-reply', 'attach-screen', 'stream-launch', 'session-size']) {
    assert.ok(KEY_ROUTE_FILES.includes(`src/core/${name}.js`), name);
  }
});

test('the contract record is bound to the matcher, the reader and all they load', () => {
  for (const name of ['dialog-signatures', 'dialog-reader', 'attach-screen', 'screen-reply', 'waiting-hint', 'attach-plan']) assert.ok(COVERED.includes(`src/core/${name}.js`), name);
  assert.ok(COVERED.includes('tools/release/dialog-contract.js'));
});
