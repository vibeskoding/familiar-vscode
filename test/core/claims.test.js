'use strict';
// The claims that make a message typed at most once: who has one, and when an old one goes (src/core/auto-compact-claims.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cleanup, tempDir } = require('./helpers');
const { createClaims } = require('../../src/core/auto-compact-claims');

test.after(cleanup);
const SID = '00000000-0000-4000-8000-000000000001';

for (const [name, make] of [['in a folder', () => createClaims(tempDir('test-claims-'))], ['in memory', () => createClaims(undefined)]]) {
  test(`a claim is seen until it is given back (${name})`, async () => {
    const claims = make();
    assert.equal(await claims.has(SID, 'a'), false);
    assert.equal(await claims.take(SID, 'a'), 'ours');
    assert.equal(await claims.has(SID, 'a'), true);
    assert.equal(await claims.has(SID, 'b'), false);
    await claims.release(SID, 'a');
    assert.equal(await claims.has(SID, 'a'), false);
  });
}

test('a folder that cannot be read counts as claimed: only a free claim lets something be typed', async () => {
  const file = path.join(tempDir('test-claims-'), 'file');
  fs.writeFileSync(file, '');
  assert.equal(await createClaims(file).has(SID, 'a'), process.platform !== 'win32');
});

test('old claims go, young ones and other files stay', async () => {
  const dir = tempDir('test-claims-');
  const claims = createClaims(dir);
  await claims.take(SID, 'old');
  const [old] = fs.readdirSync(dir);
  fs.utimesSync(path.join(dir, old), 1, 1);
  await claims.take(SID, 'young');
  fs.writeFileSync(path.join(dir, 'note.txt'), '');
  fs.utimesSync(path.join(dir, 'note.txt'), 1, 1);
  await claims.sweep(60000);
  assert.equal(await claims.has(SID, 'old'), false);
  assert.equal(await claims.has(SID, 'young'), true);
  assert.ok(fs.existsSync(path.join(dir, 'note.txt')));
  await createClaims(undefined).sweep(1);
  await createClaims(path.join(dir, 'absent')).sweep(1);
});
