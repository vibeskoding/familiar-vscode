'use strict';
// Unit tests of search.js: node --test test/
const test = require('node:test');
const assert = require('node:assert/strict');
const s = require('../../src/core/search');

test('normalize and tokenize drop case and accents', () => {
  assert.equal(s.normalize('Café REPORT'), 'cafe report');
  assert.deepEqual(s.tokenize('  Request   ACCESS '), ['request', 'access']);
  assert.deepEqual(s.tokenize(''), []);
  assert.deepEqual(s.tokenize(undefined), []);
});

test('splitSentences on lines and sentence ends, markdown removed', () => {
  assert.deepEqual(s.splitSentences('**One.** Two? Three!\n- Four\n\n| Five |'), ['One.', 'Two?', 'Three!', 'Four', 'Five |']);
  assert.deepEqual(s.splitSentences('v1.0 stays whole'), ['v1.0 stays whole']);
  assert.deepEqual(s.splitSentences(''), []);
});

test('matchSentences: all words in one sentence, else the first word; long ones clipped', () => {
  const text = 'Module export_report built. PDF DOC-002 ready.\nAccess denied by Ms Doe.';
  assert.deepEqual(s.matchSentences(text, ['export_report']), ['Module export_report built.']);
  assert.deepEqual(s.matchSentences(text, ['pdf', 'doc-002']), ['PDF DOC-002 ready.']);
  assert.deepEqual(s.matchSentences(text, ['module', 'denied']), ['Module export_report built.']);
  assert.deepEqual(s.matchSentences(text, ['zzz']), []);
  const long = `${'a '.repeat(200)}word`;
  assert.equal(s.matchSentences(long, ['a'])[0].length, 240);
});

test('messageOf keeps prompts and replies only', () => {
  assert.deepEqual(s.messageOf({ type: 'user', message: { content: 'hi' } }), { role: 'you', text: 'hi' });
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
    { key: 'a', title: 'acme/export_report', messages: [msg('you', 'build module export_report'), msg('claude', 'Module export_report was built. Check DOC-002.')] },
    { key: 'b', title: 'Module export_report and PDF DOC-002', messages: [msg('you', 'hi')] },
    { key: 'c', title: 'acme/billing', messages: [msg('claude', 'export denied'), msg('you', 'report another day')] },
    { key: 'd', title: 'empty', messages: [] },
  ];
  const r = s.searchEntries(entries, 'export_report');
  assert.deepEqual(r.map((x) => x.key), ['a', 'b']);
  assert.equal(r[0].count, 2);
  assert.equal(r[0].hits[0].role, 'claude');
  assert.deepEqual(r[1].hits, []);
  // Words match anywhere in a word: export_report holds both; c has them in different messages (session match, no snippet).
  const spread = s.searchEntries(entries, 'export report');
  assert.deepEqual(spread.map((x) => x.key), ['a', 'b', 'c']);
  assert.deepEqual(spread[2].hits, []);
  assert.deepEqual(s.searchEntries(entries, 'EXPORT_REPORT doc-002').map((x) => x.key), ['a', 'b']);
  assert.deepEqual(s.searchEntries(entries, 'nomatch'), []);
  assert.deepEqual(s.searchEntries(entries, '   '), []);
  assert.deepEqual(s.searchEntries([], 'x'), []);
});
