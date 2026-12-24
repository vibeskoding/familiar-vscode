'use strict';
// The YAML loader inside the bundled Mermaid library reads no alias: the build rewrites its alias reader, so no spelling of a source, and no
// rewrite of it by the library, can make aliases expand (renderers/mermaid/no-alias.js). A library in which the reader is not found is not built.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { refuseAliases, REFUSAL } = require('../../src/webview/renderers/mermaid/no-alias');
const build = require('../../src/webview/renderers/mermaid/build');

const LIBRARY = path.join(__dirname, '..', '..', 'node_modules', 'mermaid', 'dist', 'mermaid.min.js');
const READER = 'function ct(e){let k=e.input.charCodeAt(e.position);if(k!==42)return!1;k=e.input.charCodeAt(++e.position);return q(e,\'unidentified alias "\'+k)}';

test('the bundled library has one alias reader, and the build makes it refuse', () => {
  const source = fs.readFileSync(LIBRARY, 'utf8');
  const patched = refuseAliases(source);
  assert.equal(patched.split(`throw new Error(${JSON.stringify(REFUSAL)});`).length, 2);
  assert.equal(patched.length, source.length + `throw new Error(${JSON.stringify(REFUSAL)});`.length, 'nothing else changes');
  const [from, name, rewrite] = build.copy[0];
  assert.deepEqual([from, name, rewrite], ['node_modules/mermaid/dist/mermaid.min.js', 'mermaid.js', refuseAliases], 'the build writes the library through it');
});

test('a library whose reader is not found exactly once fails the build', () => {
  assert.match(refuseAliases(READER), /return!1;throw new Error\("YAML aliases are not drawn"\);k=/);
  for (const source of ['', 'var a=1', `${READER}${READER}`, READER.replace('!==42', '!==43'), `${READER};"unidentified alias"`]) {
    assert.throws(() => refuseAliases(source), /alias reader/, source.slice(0, 60));
  }
});
