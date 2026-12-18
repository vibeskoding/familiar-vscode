'use strict';
// Unit tests of search.js: node --test test/
const test = require('node:test');
const assert = require('node:assert/strict');
const s = require('../../src/core/search');

test('normalize and tokenize drop case and accents', () => {
  assert.equal(s.normalize('Café RAPAT'), 'cafe rapat');
  assert.deepEqual(s.tokenize('  Request   ACCESS '), ['request', 'access']);
  assert.deepEqual(s.tokenize(''), []);
  assert.deepEqual(s.tokenize(undefined), []);
});

test('splitSentences on lines and sentence ends, markdown removed', () => {
  assert.deepEqual(s.splitSentences('**Satu.** Dua? Tiga!\n- Empat\n\n| Lima |'), ['Satu.', 'Dua?', 'Tiga!', 'Empat', 'Lima |']);
  assert.deepEqual(s.splitSentences('v1.0 tetap utuh'), ['v1.0 tetap utuh']);
  assert.deepEqual(s.splitSentences(''), []);
});

test('matchSentences: all words in one sentence, else the first word; long ones clipped', () => {
  const text = 'Modul request_access dibuat. PDF SOP-002 siap.\nAccess ditolak Pak Han.';
  assert.deepEqual(s.matchSentences(text, ['request_access']), ['Modul request_access dibuat.']);
  assert.deepEqual(s.matchSentences(text, ['pdf', 'sop-002']), ['PDF SOP-002 siap.']);
  assert.deepEqual(s.matchSentences(text, ['modul', 'ditolak']), ['Modul request_access dibuat.']);
  assert.deepEqual(s.matchSentences(text, ['zzz']), []);
  const long = `${'a '.repeat(200)}kata`;
  assert.equal(s.matchSentences(long, ['a'])[0].length, 240);
});

test('messageOf keeps prompts and replies only', () => {
  assert.deepEqual(s.messageOf({ type: 'user', message: { content: 'hai' } }), { role: 'you', text: 'hai' });
  assert.deepEqual(s.messageOf({ type: 'assistant', message: { content: [{ type: 'text', text: 'ok' }, { type: 'tool_use' }] } }), { role: 'claude', text: 'ok' });
  assert.equal(s.messageOf({ type: 'user', message: { content: [{ type: 'tool_result', content: 'x' }] } }), undefined);
  assert.equal(s.messageOf({ type: 'user', message: { content: '<command-name>/rename</command-name>' } }), undefined);
  assert.equal(s.messageOf({ type: 'user', isMeta: true, message: { content: 'meta' } }), undefined);
  assert.equal(s.messageOf({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'text', text: 'x' }] } }), undefined);
  assert.equal(s.messageOf({ type: 'summary' }), undefined);
  assert.equal(s.messageOf(null), undefined);
});

test('searchEntries: every word must appear; title-only match; more hits first; true and false positives', () => {
  const msg = (role, text) => ({ role, text, lower: s.normalize(text) });
  const entries = [
    { key: 'a', title: 'edot/request_access', messages: [msg('you', 'buatkan modul request_access'), msg('claude', 'Modul request_access sudah dibuat. Cek SOP-002.')] },
    { key: 'b', title: 'Modul request_access dan PDF SOP-002', messages: [msg('you', 'hai')] },
    { key: 'c', title: 'edot/finops', messages: [msg('claude', 'request ditolak'), msg('you', 'access lain hari')] },
    { key: 'd', title: 'kosong', messages: [] },
  ];
  const r = s.searchEntries(entries, 'request_access');
  assert.deepEqual(r.map((x) => x.key), ['a', 'b']);
  assert.equal(r[0].count, 2);
  assert.equal(r[0].hits[0].role, 'claude');
  assert.deepEqual(r[1].hits, []);
  // Words match anywhere in a word: request_access holds both; c has them in different messages (session match, no snippet).
  const spread = s.searchEntries(entries, 'request access');
  assert.deepEqual(spread.map((x) => x.key), ['a', 'b', 'c']);
  assert.deepEqual(spread[2].hits, []);
  assert.deepEqual(s.searchEntries(entries, 'REQUEST_ACCESS sop-002').map((x) => x.key), ['a', 'b']);
  assert.deepEqual(s.searchEntries(entries, 'tidakada'), []);
  assert.deepEqual(s.searchEntries(entries, '   '), []);
  assert.deepEqual(s.searchEntries([], 'x'), []);
});
