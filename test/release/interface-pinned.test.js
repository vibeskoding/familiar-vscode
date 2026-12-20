'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkInterfacePinned } = require('../../tools/release/interface-pinned');
const { readSnapshot } = require('../vscode/public-interface');
const { MANIFEST } = require('../vscode/fake-vscode');

const clone = (value) => JSON.parse(JSON.stringify(value));
const SNAPSHOT = readSnapshot();

test('the committed manifest is fully pinned: no problem and no warning, in release mode too', () => {
  for (const release of [true, false]) assert.deepEqual(checkInterfacePinned(MANIFEST, { release }), { problems: [], warnings: [] });
});

test('an id that the snapshot does not pin is a problem in release mode and a warning otherwise', () => {
  const manifest = clone(MANIFEST);
  manifest.contributes.commands.push({ command: 'familiar.unpinned', title: 'New' });
  manifest.contributes.configuration.properties['familiar.unpinnedSetting'] = { type: 'boolean' };
  const release = checkInterfacePinned(manifest, { release: true });
  assert.equal(release.warnings.length, 0);
  assert.equal(release.problems.length, 1);
  assert.match(release.problems[0], /2 public id\(s\) are not in test\/fixtures\/public-interface\.json: command familiar\.unpinned, setting familiar\.unpinnedSetting\. Run "node test\/vscode\/public-interface\.js --write"/);
  const dev = checkInterfacePinned(manifest, { release: false });
  assert.deepEqual(dev.problems, []);
  assert.equal(dev.warnings.length, 1);
  assert.equal(dev.warnings[0], release.problems[0]);
});

test('a new enum value of a pinned setting is an unpinned id too; a text-only change is not', () => {
  const manifest = clone(MANIFEST);
  manifest.contributes.configuration.properties['familiar.sortBy'].enum.push('sizeDesc');
  assert.match(checkInterfacePinned(manifest, { release: true }).problems[0], /setting familiar\.sortBy value "sizeDesc"/);
  const text = clone(MANIFEST);
  text.contributes.commands.forEach((c) => { c.title = `${c.title}!`; });
  assert.deepEqual(checkInterfacePinned(text, { release: true }), { problems: [], warnings: [] });
});

test('a long list is cut to 20 and counted', () => {
  const manifest = clone(MANIFEST);
  for (let i = 0; i < 25; i += 1) manifest.contributes.commands.push({ command: `familiar.extra${String(i).padStart(2, '0')}`, title: 'x' });
  const [message] = checkInterfacePinned(manifest, { release: true }).problems;
  assert.match(message, /^25 public id\(s\)/);
  assert.match(message, /familiar\.extra19 and 5 more\./);
  assert.doesNotMatch(message, /familiar\.extra20/);
});

test('removals are not this check: it only looks at what is unpinned', () => {
  const manifest = clone(MANIFEST);
  manifest.contributes.commands = manifest.contributes.commands.filter((c) => c.command !== 'familiar.stop');
  assert.deepEqual(checkInterfacePinned(manifest, { release: true, snapshot: SNAPSHOT }), { problems: [], warnings: [] });
});
