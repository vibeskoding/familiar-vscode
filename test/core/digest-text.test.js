'use strict';
// The only builders of sent and inserted text (spec 5.4, 5.5, 9.4) and the row the page draws from an index row. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { answerText, undoText, stripUnsafe, quoteForComposer } = require('../../src/core/digest-text');
const { wireRow } = require('../../src/core/digest-wire');
const { DigestIndex } = require('../../src/core/digest-index');
const { validateBlock } = require('../../src/core/digest-schema');

const question = (options, extra = {}) => ({ kind: 'question', id: 'O-4', text: 'Allow?', options: options.map((label) => ({ label, safe: !/[\u0000-\u001f\u202e\u200b]/.test(label) })), ...extra });

test('answerText is {id}: {label} byte for byte, whatever the label holds that is safe', () => {
  for (const label of ['yes', 'yes ', ' yes', 'a  b', '\u05e9\u05dc\u05d5\u05dd', 'e\u0301', '\ud83d\udc4d ok', '<b>x</b>', '`x`', '/compact', 'O-4: no']) {
    const item = question([label]);
    assert.equal(answerText(item, 0), `O-4: ${label}`, JSON.stringify(label));
  }
});

test('answerText refuses what is not a clickable option', () => {
  const item = question(['yes', 'a\u202eb', 'a\u200bb', 'a\nb']);
  assert.equal(answerText(item, 0), 'O-4: yes');
  for (const bad of [1, 2, 3, 4, -1, 1.5, NaN, '0', undefined, null]) assert.equal(answerText(item, bad), undefined, String(bad));
  assert.equal(answerText({ ...item, id: 'a b' }, 0), undefined);
  assert.equal(answerText({ ...item, id: '\u202e' }, 0), undefined);
  assert.equal(answerText({ kind: 'decision', n: 1 }, 0), undefined);
  assert.equal(answerText(undefined, 0), undefined);
  assert.equal(answerText(question(['  ']), 0), undefined);
});

test('undoText is digits only and refuses what is not an undoable decision', () => {
  assert.equal(undoText({ kind: 'decision', n: 7, undoable: true }), 'undo #7');
  assert.equal(undoText({ kind: 'decision', n: 9007199254740991 }), 'undo #9007199254740991');
  for (const bad of [{ kind: 'decision', n: 0 }, { kind: 'decision', n: -1 }, { kind: 'decision', n: 1.5 }, { kind: 'decision', n: '7' }, { kind: 'decision', n: 7, undoable: false }, { kind: 'question', n: 7 }, null]) assert.equal(undoText(bad), undefined);
});

test('the composer quote removes controls and keeps the lines as quote lines', () => {
  assert.equal(quoteForComposer({ kind: 'question', id: 'O-4', text: 'Allow?\r\nsecond\u202e line\t\n\nlast' }), '> Allow?\n> second line\n>\n> last\nO-4: ');
  assert.equal(quoteForComposer({ kind: 'question', id: 'O-4', text: 'a\u2028b\u200bc\u0007d' }), '> a\n> bcd\nO-4: ');
  assert.equal(quoteForComposer({ kind: 'question', id: 'bad id', text: 'x' }), undefined);
  assert.equal(quoteForComposer({ kind: 'decision', n: 1, text: 'x' }), undefined);
  assert.equal(stripUnsafe(undefined), '');
});

test('the quote of any question never holds a character that is not allowed', () => {
  let s = 5;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const alphabet = ['a', ' ', '\n', '\r', '\t', '\u202e', '\u200b', '\u0007', '\u2028', '\ue000', '\ud83d\ude00', '\u{e0041}', '\u061c', '\u2066', '\u00ad', '>'];
  for (let round = 0; round < 2000; round += 1) {
    const text = Array.from({ length: 1 + Math.floor(rand() * 30) }, () => alphabet[Math.floor(rand() * alphabet.length)]).join('');
    const quote = quoteForComposer({ kind: 'question', id: 'Q', text });
    assert.ok(!/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]/.test(quote), JSON.stringify(text));
    assert.ok(quote.endsWith('\nQ: '));
  }
});

test('wireRow: a question row carries what to show, the exact strings it sends, and why a click cannot send', () => {
  const ix = new DigestIndex();
  const block = validateBlock(JSON.stringify({ v: 1, items: [{ kind: 'question', id: 'O-4', text: 'Allow?', options: [{ label: 'yes', recommended: true }, { label: 'a\u202eb' }] }, { kind: 'decision', n: 7, text: 'D', choice: 'C', evidence: 'e' }] }));
  ix.addAssistant({ id: 'a1', at: 5, text: `\`\`\`familiar-digest\n${JSON.stringify({ v: 1, items: block.items.map((i) => (i.kind === 'question' ? { ...i, options: i.options.map((o) => ({ label: o.label, recommended: o.recommended })) } : i)) })}\n\`\`\`` });
  const q = wireRow(ix.row('q:O-4'), undefined, { ok: true });
  assert.deepEqual(q.options, [{ label: 'yes', rec: true, safe: true }, { label: 'a\u202eb', rec: false, safe: false }]);
  assert.deepEqual(q.sends, ['O-4: yes', '']);
  assert.equal(q.canSend, true);
  assert.equal(wireRow(ix.row('q:O-4'), undefined, { ok: false, why: 'waiting' }).why, 'waiting');
  assert.equal(wireRow(ix.row('q:O-4'), { state: 'sending' }, { ok: true }).state, 'sending');
  assert.equal(wireRow(ix.row('q:O-4'), { state: 'sent' }, { ok: true }).state, 'sending');
  assert.equal(wireRow(ix.row('q:O-4'), { state: 'queued' }, { ok: true }).state, 'queued');
  assert.equal(wireRow(ix.row('q:O-4'), { state: 'failed' }, { ok: true }).canSend, false);
  const d = wireRow(ix.row('d:7'), undefined, { ok: true });
  assert.deepEqual([d.undoText, d.undoable, d.choice, d.evidence, d.canSend], ['undo #7', true, 'C', 'e', false]);
  assert.equal(d.options, undefined);
});

const { needsReview, REVIEW_LABEL_CHARS } = require('../../src/core/digest-text');

test('needsReview: a long label, a mention token, a command, a shell line or a newline goes to the composer; plain labels are sent at once', () => {
  assert.equal(REVIEW_LABEL_CHARS, 200);
  for (const label of ['x'.repeat(201), 'yes @/home/u/.ssh/id_rsa', '@file', 'see @"my file"', 'a [Image #1]', '/compact', '!rm -rf', '  /help', 'two\nlines', 'yes,@file', '(@file)', '"@file"', 'ok;@dir/x']) assert.equal(needsReview(label), true, JSON.stringify(label));
  for (const label of ['yes', 'x'.repeat(200), 'a@b.com', 'user@host', 'no, thanks', '5 @ 3', 'a/b', 'wow!', 'Image #1', 'email me @']) assert.equal(needsReview(label), false, JSON.stringify(label));
  assert.equal(needsReview(undefined), false);
});

test('the id trie forgets an id once its question is answered, so memory follows the open ids', () => {
  const { IdTrie } = require('../../src/core/digest-index');
  const trie = new IdTrie();
  trie.insert('ABC');
  trie.insert('AB');
  trie.remove('ABC');
  assert.deepEqual(trie.match('AB: x', 0), { id: 'AB', after: 3 });
  assert.equal(trie.match('ABC: x', 0), undefined, 'ABC is gone and AB is not followed by a colon there');
  trie.remove('AB');
  assert.equal(trie.root.next.size, 0, 'every node was pruned');
  trie.remove('ZZ');
});

test('a very long line of "[" (agent output has no length limit) is explained quickly: the title reads only its start', () => {
  const { explainText } = require('../../src/core/digest-text');
  const started = Date.now();
  const text = explainText({ kind: 'decision', n: 7, text: '['.repeat(200000) });
  assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`);
  assert.ok(text.startsWith(`Explain decision #7 ("${'['.repeat(79)}…") in plain`), text.slice(0, 120));
});
