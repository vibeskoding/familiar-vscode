'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ContinuationFinder, compactHeadOf, opensCompacted, holdsRecord } = require('../../src/core/continuation');
const { markRewound } = require('../../src/core/projects');
const model = require('../../src/core/model');

const ROOT = path.join(__dirname, '..', '..', '.cache', 'test-continuation');
const B = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const boundary = (uuid, parentUuid = null) => JSON.stringify({ parentUuid, type: 'system', subtype: 'compact_boundary', uuid });

function write(name, lines) {
  fs.mkdirSync(ROOT, { recursive: true });
  const file = path.join(ROOT, name);
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  return { file, size: fs.statSync(file).size };
}

test('compactHeadOf finds the first parentless compact boundary, ignores others and junk', () => {
  assert.equal(compactHeadOf([JSON.stringify({ type: 'custom-title' }), boundary(B)].join('\n')), B);
  assert.equal(compactHeadOf(boundary(B, 'aaaa')), undefined);
  assert.equal(compactHeadOf('{"subtype":"compact_boundary", broken'), undefined);
  assert.equal(compactHeadOf(boundary('not-a-uuid')), undefined);
  assert.equal(compactHeadOf(''), undefined);
  assert.equal(compactHeadOf(undefined), undefined);
});

test('holdsRecord finds a record across chunk edges and misses an absent one', async () => {
  const pad = 'x'.repeat(1024 * 1024 - 10);
  const { file, size } = write('edge.jsonl', [JSON.stringify({ pad }), boundary(B), JSON.stringify({ pad })]);
  assert.equal(await holdsRecord(file, size, B), true);
  assert.equal(await holdsRecord(file, size, OTHER), false);
});

test('link: the old row of a continued conversation is marked superseded; look-alikes are not', async () => {
  const old = { ...write('old.jsonl', [JSON.stringify({ type: 'user' }), boundary(B)]), sessionId: 'old', cwd: '/w', title: 'dev/x', lastActivity: 1 };
  const other = { ...write('other.jsonl', [boundary(OTHER)]), sessionId: 'other', cwd: '/w', title: 'dev/x', lastActivity: 2 };
  const elsewhere = { ...write('else.jsonl', [boundary(B)]), sessionId: 'else', cwd: '/elsewhere', title: 'dev/x', lastActivity: 1 };
  const child = { ...write('new.jsonl', [boundary(B)]), sessionId: 'new', cwd: '/w', title: 'dev/x', lastActivity: 5, compactHead: B };
  const finder = new ContinuationFinder();
  const rows = markRewound(await finder.link([old, other, elsewhere, child]));
  const by = new Map(rows.map((r) => [r.sessionId, r]));
  assert.equal(by.get('new').continuedFrom, 'old');
  assert.equal(by.get('old').rewoundTo, 'new');
  assert.equal(by.get('old').continued, true);
  assert.equal(by.get('other').rewoundTo, undefined);
  assert.equal(by.get('else').rewoundTo, undefined);
  assert.equal(model.stateOf(by.get('old')), 'rewound');
  assert.equal(model.stateWord(by.get('old')), 'continued');
  // Cached: a second look gives the same answer without the files.
  assert.equal((await finder.link([old, other, elsewhere, child])).find((r) => r.sessionId === 'new').continuedFrom, 'old');
});

test('opensCompacted: true only when the compaction comes before the first message', () => {
  const message = (type) => JSON.stringify({ type, uuid: OTHER, message: { content: 'x' } });
  assert.equal(opensCompacted([JSON.stringify({ type: 'custom-title' }), boundary(B), message('user')].join('\n')), true);
  assert.equal(opensCompacted(boundary(B)), true);
  for (const type of ['user', 'assistant']) assert.equal(opensCompacted([message(type), boundary(B)].join('\n')), false, type);
  for (const head of [boundary(B, 'aaaa'), message('user'), '{"subtype":"compact_boundary", broken', '', undefined]) assert.equal(opensCompacted(head), false, String(head));
});

test('link: two forks of one compacted chat are twins; the chat itself, compacted on the way, is still the old one of a continuation', async () => {
  const twin = (name, lastActivity) => ({ ...write(`${name}.jsonl`, [boundary(B)]), sessionId: name, cwd: '/w', title: 'Fork of T', lastActivity, compactHead: B, opensCompacted: true });
  const chat = { ...write('chat.jsonl', [JSON.stringify({ type: 'user' }), boundary(B)]), sessionId: 'chat', cwd: '/w', title: 'T', lastActivity: 1, compactHead: B, opensCompacted: false };
  const next = { ...twin('next', 9), title: 'T' };
  const rows = markRewound(await new ContinuationFinder().link([chat, twin('one', 3), twin('two', 5), next]));
  assert.deepEqual(rows.map((r) => [r.sessionId, r.continuedFrom, r.rewoundTo]), [['chat', undefined, 'next'], ['one', undefined, undefined], ['two', undefined, undefined], ['next', 'chat', undefined]]);
});

test('link: no link when the old row is newer, named differently, or the record is missing', async () => {
  const old = { ...write('old2.jsonl', [boundary(B)]), sessionId: 'old', cwd: '/w', title: 'a', lastActivity: 9 };
  const child = { ...write('new2.jsonl', [boundary(B)]), sessionId: 'new', cwd: '/w', title: 'a', lastActivity: 5, compactHead: B };
  assert.equal((await new ContinuationFinder().link([old, child]))[1].continuedFrom, undefined);
  const renamed = { ...old, title: 'b', lastActivity: 1 };
  assert.equal((await new ContinuationFinder().link([renamed, child]))[1].continuedFrom, undefined);
  const missing = { ...old, lastActivity: 1, file: path.join(ROOT, 'gone.jsonl') };
  assert.equal((await new ContinuationFinder().link([missing, child]))[1].continuedFrom, undefined);
});

test('stateOf: a superseded job record is grey unless it is still running', () => {
  const sup = { kind: 'background', sessionId: 'old', state: 'stopped', rewoundTo: 'new', continued: true };
  assert.equal(model.stateOf(sup), 'rewound');
  assert.equal(model.stateOf({ ...sup, pid: 4 }), 'stopped');
  assert.equal(model.stateOf({ ...sup, state: 'working' }), 'working');
  assert.equal(model.stateOf({ ...sup, status: 'waiting' }), 'waiting');
  assert.equal(model.stateOf({ kind: 'background', state: 'stopped', rewoundTo: 'new' }), 'stopped');
  assert.match(model.tooltipRows(sup).rows[0][1], /^Archived: continued in a newer chat after compaction \(new\)$/);
});
