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
    assert.equal(Boolean(await claims.read(SID, 'a')), false);
    assert.equal(await claims.take(SID, 'a'), 'ours');
    assert.equal(Boolean(await claims.read(SID, 'a')), true);
    assert.equal(Boolean(await claims.read(SID, 'b')), false);
    await claims.release(SID, 'a');
    assert.equal(Boolean(await claims.read(SID, 'a')), false);
  });
}

test('a folder that cannot be read counts as claimed: only a free claim lets something be typed', async () => {
  const file = path.join(tempDir('test-claims-'), 'file');
  fs.writeFileSync(file, '');
  assert.deepEqual(await createClaims(file).read(SID, 'a'), {});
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
  assert.equal(Boolean(await claims.read(SID, 'old')), false);
  assert.equal(Boolean(await claims.read(SID, 'young')), true);
  assert.ok(fs.existsSync(path.join(dir, 'note.txt')));
  await createClaims(undefined).sweep(1);
  await createClaims(path.join(dir, 'absent')).sweep(1);
});

test('a claim says when it was made and that it is over, to every window', async () => {
  const dir = tempDir('test-claims-');
  const [one, other] = [createClaims(dir), createClaims(dir)];
  await one.take(SID, 'a', { at: 5 });
  assert.equal((await other.read(SID, 'a')).at, 5);
  await one.finish(SID, 'a');
  assert.equal((await other.read(SID, 'a')).done, true);
  await one.finish(SID, 'never claimed');
  assert.equal((await other.read(SID, 'never claimed')).done, true);
  assert.equal(await other.take(SID, 'a'), 'taken');
});

test('a folder that cannot be written: this window remembers its claim, and no other id counts as free', async () => {
  const file = path.join(tempDir('test-claims-'), 'file');
  fs.writeFileSync(file, '');
  const claims = createClaims(file);
  assert.equal(await claims.take(SID, 'a', { at: 7 }), 'unavailable');
  assert.equal((await claims.read(SID, 'a')).at, 7);
  assert.equal(await claims.take(SID, 'a'), 'taken');
  assert.deepEqual(await claims.read(SID, 'b'), {});
});
