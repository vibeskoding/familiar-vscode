'use strict';
// Security review F-6: both digest settings change what a click on assistant-written text does or whether it draws at all, so a workspace
// (a cloned repository's .vscode/settings.json) must not set them. `answerMode` is machine scoped; `enabled` has no scope (window). FAILS on 69b4246.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8'));
const settings = Object.assign({}, ...[].concat(manifest.contributes.configuration).map((c) => c.properties));

for (const key of ['familiar.digest.answerMode', 'familiar.digest.enabled']) {
  test(`${key} is machine scoped, so a workspace cannot set it`, () => {
    assert.ok(settings[key], 'the setting exists');
    assert.equal(settings[key].scope, 'machine');
  });
}
