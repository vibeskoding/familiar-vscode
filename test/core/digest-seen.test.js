'use strict';
// Seen of the decision digest in the saved page state: tokens by key and revision, restored state cleaned, kept by parseState.
const test = require('node:test');
const assert = require('node:assert/strict');
const seen = require('../../src/core/digest-seen');
const protocol = require('../../src/core/panel-protocol');

const SESSION = '0f0e0d0c-0b0a-4908-8706-050403020100';
const base = (extra = {}) => ({ v: protocol.STATE_VERSION, title: 't', sessionId: SESSION, ...extra });

test('a token is the key at its revision: a newer revision of the same key is unseen again', () => {
  const set = seen.seenSet(seen.addSeen([], 'd:7', 'm1'));
  assert.equal(seen.isSeen(set, 'd:7', 'm1'), true);
  assert.equal(seen.isSeen(set, 'd:7', 'm2'), false);
  assert.equal(seen.isSeen(set, 'd:8', 'm1'), false);
  assert.equal(seen.isSeen(set, 'q:d:7', 'm1'), false, 'a question key is not a decision key');
});

test('add is idempotent and returns the same array when nothing changes', () => {
  const one = seen.addSeen([], 'd:1', 'r');
  assert.deepEqual(one, ['d:1@r']);
  assert.equal(seen.addSeen(one, 'd:1', 'r'), one);
  assert.deepEqual(seen.addSeen(one, 'd:2', 'r'), ['d:1@r', 'd:2@r']);
});

test('parse: non-arrays, non-strings, empty, duplicates and over-long tokens are dropped; Unicode and the longest token stay', () => {
  assert.deepEqual(seen.parseSeen(undefined), []);
  assert.deepEqual(seen.parseSeen('d:1@r'), []);
  assert.deepEqual(seen.parseSeen({ length: 1 }), []);
  assert.deepEqual(seen.parseSeen(['a@1', 7, null, '', 'a@1', 'b@2', 'é@3']), ['a@1', 'b@2', 'é@3']);
  const longest = 'x'.repeat(seen.MAX_TOKEN_CHARS);
  assert.deepEqual(seen.parseSeen([longest, `${longest}y`]), [longest]);
});

test('parse: no cap below the transport bound; the bound stops a corrupt state', () => {
  const many = Array.from({ length: 5000 }, (_, i) => `q:${i}@r`);
  assert.equal(seen.parseSeen(many).length, 5000);
  const corrupt = Array.from({ length: seen.MAX_SEEN + 10 }, (_, i) => `q:${i}@r`);
  assert.equal(seen.parseSeen(corrupt).length, seen.MAX_SEEN);
});

test('parseState keeps a clean digestSeen, drops a bad one, and leaves the field out when it is empty', () => {
  assert.deepEqual(protocol.parseState(base({ digestSeen: ['d:1@r', 3, 'd:1@r'] })).digestSeen, ['d:1@r']);
  assert.equal('digestSeen' in protocol.parseState(base()), false);
  assert.equal('digestSeen' in protocol.parseState(base({ digestSeen: [] })), false);
  assert.equal('digestSeen' in protocol.parseState(base({ digestSeen: 'x' })), false);
  assert.ok(protocol.parseState(base({ digestSeen: ['d:1@r'] })), 'the state is still accepted');
});
