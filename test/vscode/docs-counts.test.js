'use strict';
// The command and setting counts in the guide (docs/guide.md) and the changelog are the manifest's.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { MANIFEST, REPO } = require('./fake-vscode');

const commands = MANIFEST.contributes.commands.length;
const settings = Object.keys(MANIFEST.contributes.configuration.properties).length;
const read = (file) => fs.readFileSync(path.join(REPO, file), 'utf8');

test('the guide says how many commands the manifest contributes', () => {
  assert.match(read('docs/guide.md'), new RegExp(`Familiar adds ${commands} commands`));
});

test('the changelog gives the manifest\'s counts: in Unreleased when it states them, else in the entry of this version', () => {
  const parts = read('CHANGELOG.md').split(/^## \[/m);
  const counts = /\d+ commands and \d+ settings in total/;
  const unreleased = parts.find((part) => part.startsWith('Unreleased]'));
  const entry = unreleased && counts.test(unreleased) ? unreleased : parts.find((part) => part.startsWith(`${MANIFEST.version}]`));
  assert.ok(entry, `an entry for ${MANIFEST.version}`);
  assert.match(entry, new RegExp(`${commands} commands and ${settings} settings in total`));
});

test('the walkthrough names the settings count of the manifest', () => {
  assert.match(read('media/walkthrough/07-settings.md'), new RegExp(`Familiar has ${settings} settings`));
});
