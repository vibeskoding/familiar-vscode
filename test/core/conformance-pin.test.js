'use strict';
// The vendored conformance corpus is byte-exact with the pinned source commit (test/fixtures/conformance/README.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ROOT, listCovered, corpusDigest, sha256 } = require('./conformance-corpus');

// Update together with the README of the corpus folder when a new corpus is adopted.
const PINNED_CORPUS_SHA256 = '7170c02b827dff856a467952ba74359cf9f5bd9a8fe3f1db90fe28d62536b42a';

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'MANIFEST.json'), 'utf8'));
const hashed = listCovered().map((rel) => ({ path: rel, sha256: sha256(fs.readFileSync(path.join(ROOT, rel))) }));

test('corpus: the files on disk hash to the pinned corpusSha256', () => {
  assert.equal(corpusDigest(hashed), PINNED_CORPUS_SHA256);
});

test('corpus: MANIFEST.json lists exactly the files on disk with their hashes', () => {
  assert.deepEqual(manifest.files, hashed);
  assert.equal(manifest.corpusSha256, PINNED_CORPUS_SHA256);
});

test('corpus: a changed byte, a missing file and an extra file change the digest', () => {
  const [first, ...rest] = hashed;
  assert.notEqual(corpusDigest([{ ...first, sha256: sha256(Buffer.from('x')) }, ...rest]), PINNED_CORPUS_SHA256);
  assert.notEqual(corpusDigest(rest), PINNED_CORPUS_SHA256);
  assert.notEqual(corpusDigest([...hashed, { path: 'cases/extra.json', sha256: sha256(Buffer.from('')) }]), PINNED_CORPUS_SHA256);
});
