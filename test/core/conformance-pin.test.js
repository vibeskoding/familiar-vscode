'use strict';
// The vendored conformance corpus is byte-exact with the pinned source commit (test/fixtures/conformance/README.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ROOT, PINNED, loadCorpus, listCovered, corpusDigest, sha256 } = require('./conformance-corpus');

const PINNED_CORPUS_SHA256 = PINNED.corpusSha256;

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

test('corpus: the suites and cases recounted from the files match the pinned totals', () => {
  const suites = loadCorpus();
  assert.equal(suites.length, PINNED.suites);
  assert.equal(suites.length, listCovered().filter((f) => /^cases\/[^/]+\.json$/.test(f)).length, 'one suite per cases/*.json file');
  for (const suite of suites) assert.ok(suite.cases.length > 0, `${suite.function} has cases`);
  assert.equal(suites.reduce((n, s) => n + s.cases.length, 0), PINNED.cases);
});
