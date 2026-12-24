'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { recordProblems, codeDigest, RECORD_FILE, KINDS } = require('../../tools/release/dialog-contract-record');
const { CASES, wrongCli } = require('../../tools/release/dialog-contract');

const root = path.join('/', 'r');
const sources = (text) => () => text;
const passed = Object.fromEntries(KINDS.map((kind) => [kind, 'pass']));

/** The problems with `record` for 2.1.348, the covered files all reading `code`. */
function problems(record, { code = 'a', versions = ['2.1.348'] } = {}) {
  const read = (file) => (file === path.join(root, RECORD_FILE) ? record && JSON.stringify(record) : code);
  return recordProblems({ root, read, versions });
}
const digest = codeDigest(root, sources('a'));

test('the contract drives exactly the kinds the record requires', () => {
  assert.deepEqual(Object.keys(CASES).sort(), [...KINDS].sort());
});

test('a passing run on the present code is accepted', () => {
  assert.deepEqual(problems({ '2.1.348': { code: digest, kinds: passed } }), []);
});

test('no record, a run on other code, a failed or missing kind, and a version outside the key table are problems', () => {
  assert.match(problems(undefined)[0], /no real-CLI contract test is recorded for CLI 2\.1\.348/);
  assert.match(problems({ '2.1.348': { code: digest, kinds: passed } }, { code: 'b' })[0], /other signature code/);
  assert.match(problems({ '2.1.348': { code: digest, kinds: { ...passed, plan: 'the dialog did not match' } } })[0], /did not pass for: plan/);
  assert.match(problems({ '2.1.348': { code: digest } })[0], /did not pass for: bash/);
  assert.match(problems({ '2.1.348': { code: digest, kinds: passed } }, { versions: ['2.1.348', '2.1.355'] })[0], /2\.1\.355/);
  assert.match(problems({}, { versions: ['2.2.0'] })[0], /outside the range/);
});

test('line endings of a checkout do not change the digest', () => {
  assert.equal(codeDigest(root, sources('a\r\nb')), codeDigest(root, sources('a\nb')));
});

test('a session that another CLI version served is not a run of the version under test', () => {
  const record = (version) => JSON.stringify({ type: 'user', version });
  assert.equal(wrongCli(`{"type":"mode"}\n${record('2.1.357')}\n{"half`, '2.1.357'), undefined);
  assert.equal(wrongCli(record('2.1.357'), '2.1.348'), 'the session ran CLI 2.1.357, not 2.1.348');
  assert.equal(wrongCli('{"type":"mode"}\n', '2.1.348'), 'the session ran CLI undefined, not 2.1.348');
});
