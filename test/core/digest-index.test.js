'use strict';
// The session digest (spec 4, 6.3, 6.4): revisions, supersede, answer detection, order and cost. Synthetic transcripts only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DigestIndex, IdTrie, undoNumber } = require('../../src/core/digest-index');

const block = (items) => `Reply.\n\n\`\`\`familiar-digest\n${JSON.stringify({ v: 1, items })}\n\`\`\`\n`;
const q = (id, options = ['yes', 'no'], extra = {}) => ({ kind: 'question', id, text: `Question ${id}?`, options: options.map((label) => ({ label })), ...extra });
const d = (n, extra = {}) => ({ kind: 'decision', n, text: `Decision ${n}`, ...extra });
let clock = 0;
const reply = (ix, id, items) => ix.addAssistant({ id, at: (clock += 1000), text: block(items) });
const user = (ix, id, text, own = false) => ix.addUser({ id, at: (clock += 1000), text, own });
const stateOf = (ix, key) => (ix.row(key) || {}).state;

test('a question waits until a prompt starting with its id answers it', () => {
  const ix = new DigestIndex();
  reply(ix, 'a1', [q('O-4')]);
  assert.equal(stateOf(ix, 'q:O-4'), 'open');
  assert.deepEqual(ix.counts(), { waiting: 1, decided: 0 });
  const rev = user(ix, 'u1', 'O-4: yes', true);
  assert.ok(rev);
  assert.equal(stateOf(ix, 'q:O-4'), 'answered');
  assert.equal(ix.row('q:O-4').answer.option, 0);
  assert.equal(ix.row('q:O-4').answer.custom, false);
  assert.deepEqual(ix.counts(), { waiting: 0, decided: 0 });
});

test('a prompt this panel did not send gives answered elsewhere', () => {
  const ix = new DigestIndex();
  reply(ix, 'a1', [q('O-4')]);
  user(ix, 'u1', 'O-4: no', false);
  assert.equal(stateOf(ix, 'q:O-4'), 'elsewhere');
  assert.equal(ix.row('q:O-4').answer.option, 1);
});

test('answer forms: custom text, spaces around the colon, leading blanks, and what does not answer', () => {
  const cases = [
    ['O-4:custom', 'answered', true], ['O-4 : x', 'answered', true], ['  \n O-4: yes', 'answered', false], ['O-4:yes', 'answered', false],
    ['o-4: yes', 'open'], ['O-44: yes', 'open'], ['O-4 yes', 'open'], ['x O-4: yes', 'open'], ['O-: yes', 'open'], ['', 'open'], ['O-4', 'open'],
  ];
  for (const [text, state, custom] of cases) {
    const ix = new DigestIndex();
    reply(ix, 'a1', [q('O-4')]);
    user(ix, 'u1', text, true);
    assert.equal(stateOf(ix, 'q:O-4'), state, JSON.stringify(text));
    if (state === 'answered') assert.equal(ix.row('q:O-4').answer.custom, custom, JSON.stringify(text));
  }
});

test('an id with colons and one that is the start of another', () => {
  const ix = new DigestIndex();
  reply(ix, 'a1', [q('a'), q('a:b'), q('a:b:c')]);
  user(ix, 'u1', 'a:b: yes');
  assert.equal(stateOf(ix, 'q:a:b'), 'elsewhere');
  assert.equal(stateOf(ix, 'q:a'), 'open');
  user(ix, 'u2', 'a: x');
  assert.equal(stateOf(ix, 'q:a'), 'elsewhere');
  assert.equal(stateOf(ix, 'q:a:b:c'), 'open');
});

test('a prompt answers one item at most, and an answered question is not answered twice', () => {
  const ix = new DigestIndex();
  reply(ix, 'a1', [q('A'), q('B')]);
  user(ix, 'u1', 'A: yes');
  user(ix, 'u2', 'A: no');
  assert.equal(ix.row('q:A').answer.msg, 'u1');
  assert.equal(stateOf(ix, 'q:B'), 'open');
});

test('an answer before the revision is ignored', () => {
  const ix = new DigestIndex();
  user(ix, 'u0', 'O-4: yes');
  reply(ix, 'a1', [q('O-4')]);
  assert.equal(stateOf(ix, 'q:O-4'), 'open');
});

test('undo prompts: forms, the number run, and a list answers the first only', () => {
  const cases = [['undo #3', 3], ['Undo 3', 3], ['UNDO   #3', 3], ['undo #3,#5', 3], ['undo #3 please', 3], ['undo #03', 3], ['  undo #5', 5],
    ['undo #33', undefined], ['undo #', undefined], ['undo', undefined], ['undone #3', undefined], ['undo#3', undefined], ['undo #0', undefined], ['please undo #3', undefined]];
  for (const [text, n] of cases) {
    const ix = new DigestIndex();
    reply(ix, 'a1', [d(3), d(5)]);
    const rev = user(ix, 'u1', text);
    assert.equal(rev ? rev.item.n : undefined, n, JSON.stringify(text));
    if (n) assert.equal(stateOf(ix, `d:${n}`), 'undone');
  }
  const ix = new DigestIndex();
  reply(ix, 'a1', [d(3), d(5)]);
  user(ix, 'u1', 'undo #3,#5');
  assert.equal(stateOf(ix, 'd:5'), 'open', '#5 stays open');
});

test('undo of a number beyond 2^53 and of one that has no decision', () => {
  const ix = new DigestIndex();
  reply(ix, 'a1', [d(3)]);
  assert.equal(user(ix, 'u1', 'undo #99999999999999999999'), undefined);
  assert.equal(user(ix, 'u2', 'undo #4'), undefined);
  assert.equal(stateOf(ix, 'd:3'), 'open');
});

test('the revision id names the reply and the content: equal items in two replies, and one item with another label, differ', () => {
  const ix = new DigestIndex();
  const a = reply(ix, 'a1', [q('X', ['yes'])])[0];
  const b = reply(ix, 'a2', [q('X', ['yes'])])[0];
  const c = reply(ix, 'a3', [q('X', ['no'])])[0];
  assert.equal(a.id.split('.')[1], b.id.split('.')[1]);
  assert.notEqual(a.id, b.id);
  assert.notEqual(b.id.split('.')[1], c.id.split('.')[1]);
});

test('the same key in a later reply supersedes an open one and the older row keeps no buttons', () => {
  const ix = new DigestIndex();
  const first = reply(ix, 'a1', [q('O-4')])[0];
  const second = reply(ix, 'a2', [q('O-4', ['x'])])[0];
  assert.equal(first.state, 'superseded');
  assert.equal(second.state, 'open');
  assert.equal(ix.row('q:O-4').msg, 'a2');
  assert.equal(ix.row('q:O-4').rev, second.id);
  assert.match(second.id, /^a2\.[0-9a-f]{16}$/);
  assert.notEqual(first.id, second.id);
  assert.deepEqual(ix.counts(), { waiting: 1, decided: 0 });
  user(ix, 'u1', 'O-4: x');
  assert.equal(first.state, 'superseded');
  assert.equal(second.state, 'elsewhere');
});

test('an answered question asked again is waiting again, and the first answer stays', () => {
  const ix = new DigestIndex();
  const first = reply(ix, 'a1', [q('O-4')])[0];
  user(ix, 'u1', 'O-4: yes', true);
  const second = reply(ix, 'a2', [q('O-4')])[0];
  assert.equal(first.state, 'answered');
  assert.equal(second.state, 'open');
  assert.deepEqual(ix.counts(), { waiting: 1, decided: 0 });
  user(ix, 'u2', 'O-4: no');
  assert.equal(second.answer.msg, 'u2');
  assert.equal(first.answer.msg, 'u1');
});

test('Seen is an overlay: a decision that is seen leaves the count and the section, and the revision keeps its state', () => {
  const ix = new DigestIndex();
  reply(ix, 'a1', [d(7), q('Q')]);
  const seen = (key, rev) => key === 'd:7' && rev === 'a1';
  assert.deepEqual(ix.counts(seen), { waiting: 1, decided: 0 });
  assert.equal(ix.row('d:7', seen).state, 'seen');
  assert.equal(ix.row('d:7', seen).section, 'earlier');
  assert.equal(ix.row('d:7').section, 'decided');
  reply(ix, 'a2', [d(7)]);
  assert.equal(ix.row('d:7', seen).state, 'open', 'a new revision is not seen');
});

test('rows come newest first, the items of one reply in block order, with sections', () => {
  const ix = new DigestIndex();
  reply(ix, 'a1', [q('A'), d(1)]);
  reply(ix, 'a2', [q('B'), d(2)]);
  user(ix, 'u1', 'A: yes');
  const rows = ix.rows();
  assert.deepEqual(rows.map((r) => r.key), ['q:B', 'd:2', 'q:A', 'd:1']);
  assert.deepEqual(rows.map((r) => r.section), ['waiting', 'decided', 'earlier', 'decided']);
});

test('the text of an answer is kept whole, and match looks without answering', () => {
  const ix = new DigestIndex();
  reply(ix, 'a1', [q('O-4'), d(3)]);
  const long = 'y'.repeat(300000);
  const hit = ix.match(`O-4: ${long}`);
  assert.equal(hit.rev.item.key, 'q:O-4');
  assert.equal(hit.shown.length, 300000);
  assert.equal(stateOf(ix, 'q:O-4'), 'open', 'match changes nothing');
  user(ix, 'u1', `O-4: ${long}`);
  assert.equal(ix.row('q:O-4').answer.text.length, 300000);
  assert.equal('cut' in ix.row('q:O-4').answer, false);
  assert.equal(ix.match('O-4: again'), undefined, 'an answered question matches nothing');
  assert.equal(ix.match('undo #3').rev.item.key, 'd:3');
  assert.equal(ix.match('hello'), undefined);
});

test('ages: the time of a reply is the epoch millisecond it carries, and a bad time is 0', () => {
  const ix = new DigestIndex();
  ix.addAssistant({ id: 'a1', at: Date.UTC(2026, 2, 8, 12), text: block([q('A')]) });
  ix.addAssistant({ id: 'a2', at: NaN, text: block([q('B')]) });
  assert.equal(ix.row('q:A').at, Date.UTC(2026, 2, 8, 12));
  assert.equal(ix.row('q:B').at, 0);
});

test('a reply with no digest changes nothing; a reply with an unreadable block leaves its note', () => {
  const ix = new DigestIndex();
  assert.deepEqual(ix.addAssistant({ id: 'a0', at: 1, text: 'plain' }), []);
  assert.equal(ix.blockOf('a0'), undefined);
  ix.addAssistant({ id: 'a1', at: 2, text: '```familiar-digest\n{"v":2,"items":[]}\n```' });
  assert.deepEqual(ix.blockOf('a1').notes, [{ status: 'version', version: 2 }]);
  assert.equal(ix.rows().length, 0);
});

test('a decision found by the list heuristic can be undone and is tagged', () => {
  const ix = new DigestIndex();
  ix.addAssistant({ id: 'a1', at: 1, text: 'Decided for you\n1. Use A\n2. Use B' });
  assert.equal(ix.row('d:1').source, 'text');
  user(ix, 'u1', 'undo #2');
  assert.equal(stateOf(ix, 'd:2'), 'undone');
  assert.deepEqual(ix.counts(), { waiting: 0, decided: 1 });
});

test('reset rebuilds from the transcript: the same feed gives the same rows', () => {
  const feed = (ix) => {
    reply(ix, 'a1', [q('A'), d(1)]);
    user(ix, 'u1', 'A: yes');
  };
  const one = new DigestIndex();
  feed(one);
  one.reset();
  assert.equal(one.rows().length, 0);
  clock = 0;
  feed(one);
  clock = 0;
  const two = new DigestIndex();
  feed(two);
  assert.equal(JSON.stringify(two.rows()), JSON.stringify(one.rows()));
});

test('the trie finds the longest id and nothing for a text that only passes through ids', () => {
  const trie = new IdTrie();
  for (const id of ['A', 'A-1', 'B']) trie.insert(id);
  assert.deepEqual(trie.match('A-1: x', 0), { id: 'A-1', after: 4 });
  assert.deepEqual(trie.match('xA: x', 1), { id: 'A', after: 3 });
  assert.equal(trie.match('A-: x', 0), undefined);
  assert.equal(trie.match('A', 0), undefined);
  assert.equal(trie.match('', 0), undefined);
  assert.equal(undoNumber('undo 12 now', 0), 12);
});

function time(fn) {
  const start = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - start) / 1e6;
}

test('one million prompts against 100 open questions stay linear', () => {
  const ix = new DigestIndex();
  const open = Array.from({ length: 100 }, (_, i) => q(`ID-${i}`));
  reply(ix, 'a1', open);
  const prompts = ['hello there', 'ID: x', 'ID-9999: x', 'please do the thing', 'undo #77777', '   ', 'ID-1x'];
  const run = (count) => time(() => {
    for (let i = 0; i < count; i += 1) ix.addUser({ id: `u${i}`, at: i, text: prompts[i % prompts.length] });
  });
  const small = Math.max(run(100000), 1);
  const big = run(1000000);
  assert.ok(ix.counts().waiting === 100);
  assert.ok(big < 3000 && big < small * 30, `${big} ms for 1,000,000 against ${small} ms for 100,000`);
});

test('a long prompt and a long id chain cost the length of the shorter one', () => {
  const ix = new DigestIndex();
  reply(ix, 'a1', [q('a'.repeat(2000)), q('b:'.repeat(1000) + 'c')]);
  const prompt = `${'a'.repeat(5000000)}: x`;
  const chain = `${'b:'.repeat(5000000)}x`;
  assert.ok(time(() => ix.addUser({ id: 'u1', at: 1, text: prompt })) < 500);
  assert.ok(time(() => ix.addUser({ id: 'u2', at: 1, text: chain })) < 500);
  assert.ok(time(() => ix.addUser({ id: 'u3', at: 1, text: ' '.repeat(5000000) + 'x' })) < 500);
  assert.ok(time(() => ix.addUser({ id: 'u4', at: 1, text: `undo ${' '.repeat(5000000)}x` })) < 500);
});

test('10,000 replies of 10 items each build and list in linear time', () => {
  const ix = new DigestIndex();
  const ms = time(() => {
    for (let r = 0; r < 10000; r += 1) ix.addAssistant({ id: `a${r}`, at: r, text: block(Array.from({ length: 10 }, (_, i) => q(`R${r}-${i}`))) });
    assert.equal(ix.rows().length, 100000);
  });
  assert.equal(ix.counts().waiting, 100000);
  assert.ok(ms < 8000, `${ms} ms`);
});
