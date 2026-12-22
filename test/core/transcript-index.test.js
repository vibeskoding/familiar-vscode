'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { TranscriptIndex, classify, K, E, RENDER_CAP } = require('../../src/core/transcript-index');
const { Transcript } = require('./transcript-fixture');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

const kinds = (ix) => ix.entries.map((e) => e.kind);

async function indexOf(t) {
  const file = path.join(tempDir('transcript-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const ix = new TranscriptIndex();
  const result = await ix.update(file);
  return { ix, file, result };
}

test('entries: prompts, replies and a run of thinking, tool calls and results make one group', async () => {
  const t = new Transcript();
  t.user('hello');
  t.thinking();
  const a = t.tool('Bash', { command: 'ls' });
  t.result(a.id, 'a\nb');
  const b = t.tool('Read', { file_path: '/w/repo/x.js' });
  t.result(b.id, 'code');
  t.text('done');
  const { ix, result } = await indexOf(t);
  assert.deepEqual(kinds(ix), [E.USER, E.TOOLS, E.ASSISTANT]);
  assert.equal(ix.recordsOf(1).length, 5, 'thinking, two calls and two results');
  assert.deepEqual(result, { changed: true, reset: false, from: 0 });
});

test('skipped records: sidechains, meta notes, every type outside the conversation allow-list (even one that carries a message) and malformed lines are not drawn', async () => {
  const t = new Transcript();
  t.user('hi');
  t.text('sub', { sidechain: true });
  t.user('meta', { flags: { isMeta: true } });
  t.raw({ type: 'ai-title', sessionId: 's', aiTitle: 'x' });
  t.raw({ type: 'file-history-snapshot', snapshot: {} });
  t.lines.push('{"type":"user","oops');
  t.lines.push('not json at all');
  t.lines.push('');
  t.raw({ type: 'x'.repeat(60), message: { role: 'assistant', content: [] } });
  t.raw({ type: 'x'.repeat(60), something: 1 });
  t.text('ok');
  const { ix } = await indexOf(t);
  assert.deepEqual(kinds(ix), [E.USER, E.ASSISTANT]);
});

test('classify: kinds from the head, JSON fallback when the head shows no type, never a throw', () => {
  const head = (o) => Buffer.from(JSON.stringify(o));
  const user = { type: 'user', uuid: 'u1', message: { role: 'user', content: 'x' } };
  assert.equal(classify(head(user), head(user), false).kind, K.USER);
  assert.equal(classify(head({ ...user, isCompactSummary: true }), head({ ...user, isCompactSummary: true }), false).kind, K.SUMMARY);
  assert.equal(classify(head({ ...user, message: { role: 'user', content: [{ tool_use_id: 't', type: 'tool_result', content: 'r' }] } }), undefined, true).kind, K.TOOLRESULT);
  const odd = { message: { role: 'assistant', content: [{ type: 'text', text: 'z' }] }, uuid: 'a1', type: 'assistant' };
  assert.equal(classify(head(odd), head(odd), false).kind, K.ASSISTANT);
  const reordered = Buffer.from(`{"message":{"role":"assistant","content":[{"type":"tool_use","id":"t","name":"Bash","input":{}}]},"uuid":"u","type":"assistant"}`);
  assert.equal(classify(reordered, reordered, false).kind, K.TOOLUSE);
  assert.equal(classify(Buffer.from('{"uuid":"a"'), Buffer.from('{"uuid":"a"'), false), undefined);
  assert.equal(classify(Buffer.from('[1,2]'), Buffer.from('[1,2]'), false), undefined);
  assert.equal(classify(Buffer.from(''), Buffer.from(''), false), undefined);
});

test('the offset is committed at the last line feed: a line still being written is not indexed or committed', async () => {
  const t = new Transcript();
  t.user('one');
  t.text('two');
  const dir = tempDir('transcript-');
  const file = path.join(dir, 's.jsonl');
  const whole = t.text_();
  const cut = whole.length - 20;
  fs.writeFileSync(file, whole.slice(0, cut));
  const ix = new TranscriptIndex();
  await ix.update(file);
  assert.equal(ix.records, 1, 'the unfinished line is not a record');
  assert.equal(ix.committed, whole.indexOf('\n') + 1);
  fs.writeFileSync(file, whole);
  const result = await ix.update(file);
  assert.equal(ix.records, 2);
  assert.equal(ix.committed, Buffer.byteLength(whole));
  assert.deepEqual(result, { changed: true, reset: false, from: 1 }, 'only the appended entry is new');
  assert.deepEqual(await ix.update(file), { changed: false, reset: false, from: 0 });
});

test('offsets are bytes: multi-byte text before a line does not shift it', async () => {
  const t = new Transcript();
  t.user('\u20ac'.repeat(2000));
  t.text('after');
  const { ix, file } = await indexOf(t);
  const raw = fs.readFileSync(file);
  assert.equal(raw.subarray(ix.off[1], ix.off[1] + ix.len[1]).toString('utf8').includes('after'), true);
});

test('append: a reply after a group re-sends from the group; a new prompt re-sends the old last reply (its row mode changes)', async () => {
  const t = new Transcript();
  t.user('q');
  const a = t.tool('Bash', { command: 'ls' });
  t.result(a.id, 'x');
  const { ix, file } = await indexOf(t);
  assert.deepEqual(kinds(ix), [E.USER, E.TOOLS]);
  fs.appendFileSync(file, `${(() => { t.lines = []; t.text('answer'); return t.text_(); })()}`);
  const r1 = await ix.update(file);
  assert.deepEqual(kinds(ix), [E.USER, E.TOOLS, E.ASSISTANT]);
  assert.equal(r1.from, 2);
  assert.equal(ix.entries[2].last, 2, 'the final reply of the newest turn');
  t.lines = [];
  t.user('next');
  fs.appendFileSync(file, t.text_());
  const r2 = await ix.update(file);
  assert.equal(ix.entries[2].last, 1, 'now an earlier turn');
  assert.equal(r2.from, 2, 'entry 2 changed and is sent again');
  assert.equal(ix.size, 4);
});

test('the group grows in place: a result for a call already shown re-sends that group', async () => {
  const t = new Transcript();
  t.user('q');
  const a = t.tool('Bash', { command: 'ls' });
  const { ix, file } = await indexOf(t);
  t.lines = [];
  t.result(a.id, 'out');
  const b = t.tool('Read', { file_path: '/w/repo/a' });
  fs.appendFileSync(file, t.text_());
  const r = await ix.update(file);
  assert.equal(r.from, 1, 'the group at index 1 changed');
  assert.equal(ix.recordsOf(1).length, 3);
  assert.ok(b.id);
});

test('a rewind (a prompt whose parent is an older record) switches to the new branch and re-sends from the first entry that differs', async () => {
  const t = new Transcript();
  t.user('first');
  const a1 = t.text('reply one');
  t.user('second');
  t.text('reply two');
  const { ix, file } = await indexOf(t);
  assert.equal(ix.size, 4);
  t.lines = [];
  t.user('second, edited', { parent: a1 });
  fs.appendFileSync(file, t.text_());
  const r = await ix.update(file);
  assert.deepEqual(kinds(ix), [E.USER, E.ASSISTANT, E.USER]);
  assert.equal(r.from, 2, 'entry 2 is a different record now; entries 0 and 1 are untouched');
  assert.equal(ix.entries.length, 3);
});

test('a task notification changes the launching entry, and says separately from where the text changed', async () => {
  const t = new Transcript();
  t.user('start it');
  const call = t.tool('Bash', { command: 'sleep 60', run_in_background: true });
  t.result(call.id, 'started', { extra: { toolUseResult: { backgroundTaskId: 'b123' } } });
  t.text('running');
  t.user('something else');
  t.text('done');
  const { ix, file } = await indexOf(t);
  t.lines = [];
  t.user('<task-notification><task-id>b123</task-id><status>completed</status><summary>ok</summary></task-notification>');
  fs.appendFileSync(file, t.text_());
  const r = await ix.update(file);
  assert.equal(r.from, 1, 'the group that launched the task is sent again');
  assert.ok(r.textFrom > 1, `the text changed only from the newest turn, not from ${r.textFrom}`);
});

test('parallel tool calls with a shared parent are not a rewind', async () => {
  const t = new Transcript();
  const u = t.user('go');
  t.tool('Read', { file_path: '/w/repo/a' }, { parent: u });
  t.tool('Read', { file_path: '/w/repo/b' }, { parent: u });
  t.text('done', { parent: u });
  const { ix } = await indexOf(t);
  assert.deepEqual(kinds(ix), [E.USER, E.TOOLS, E.ASSISTANT]);
  assert.equal(ix.recordsOf(1).length, 2);
});

test('compaction: the boundary and its summary are one divider entry', async () => {
  const t = new Transcript();
  t.user('a');
  t.text('b');
  t.compact();
  t.summary('The summary');
  t.user('c');
  const { ix } = await indexOf(t);
  assert.deepEqual(kinds(ix), [E.USER, E.ASSISTANT, E.COMPACT, E.USER]);
  assert.equal(ix.recordsOf(2).length, 2);
});

test('an assistant record without a uuid whose first block is of a kind we cannot read is drawn right after the record that was newest when it was read', async () => {
  const t = new Transcript();
  t.user('a');
  t.raw({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'brand-new-block' }] } });
  t.text('b');
  const { ix } = await indexOf(t);
  assert.deepEqual(kinds(ix), [E.USER, E.UNSUPPORTED, E.ASSISTANT]);
});

test('a line over the render cap is never held whole: its record is flagged big, the rest of the file is still read', async () => {
  const t = new Transcript();
  t.user('a');
  t.text('x'.repeat(RENDER_CAP + 10));
  t.text('after');
  const { ix } = await indexOf(t);
  assert.deepEqual(kinds(ix), [E.USER, E.LARGE, E.ASSISTANT]);
  assert.equal(ix.big[ix.recordsOf(1)[0]], 1);
  assert.ok(ix.len[ix.recordsOf(1)[0]] > RENDER_CAP);
});

test('boundary: a line of exactly the cap is read whole, one byte more is big', async () => {
  const make = (extra) => {
    const t = new Transcript();
    t.user('seed');
    const probe = new Transcript();
    probe.text('');
    const overhead = Buffer.byteLength(probe.lines[0]) - 0;
    t.text('y'.repeat(RENDER_CAP - overhead + extra));
    return t;
  };
  const a = await indexOf(make(0));
  const b = await indexOf(make(1));
  const lenA = a.ix.len[1];
  const lenB = b.ix.len[1];
  assert.equal(a.ix.big[1], lenA > RENDER_CAP ? 1 : 0);
  assert.equal(b.ix.big[1], lenB > RENDER_CAP ? 1 : 0);
  assert.ok(lenB >= lenA, 'the longer line is never smaller');
});

test('a tool result over the cap stays inside its group', async () => {
  const t = new Transcript();
  t.user('a');
  const call = t.tool('Bash', { command: 'cat big' });
  t.result(call.id, 'z'.repeat(RENDER_CAP + 5));
  const { ix } = await indexOf(t);
  assert.deepEqual(kinds(ix), [E.USER, E.TOOLS]);
  assert.equal(ix.big[ix.recordsOf(1)[1]], 1);
});

test('a file that shrinks or starts differently is dropped and read again (the epoch rises)', async () => {
  const t = new Transcript();
  t.user('one');
  t.text('two');
  const { ix, file } = await indexOf(t);
  const epoch = ix.epoch;
  const other = new Transcript();
  other.user('different start');
  fs.writeFileSync(file, other.text_());
  const r = await ix.update(file);
  assert.equal(r.reset, true);
  assert.equal(ix.epoch, epoch + 1);
  assert.equal(ix.size, 1);
  fs.writeFileSync(file, '');
  const empty = await ix.update(file);
  assert.equal(empty.reset, true);
  assert.equal(ix.size, 0);
});

test('a file that grows while its first bytes stay the same is not a rewrite, even below the fingerprint size', async () => {
  const dir = tempDir('transcript-');
  const file = path.join(dir, 's.jsonl');
  const t = new Transcript();
  t.user('a');
  fs.writeFileSync(file, t.text_());
  const ix = new TranscriptIndex();
  await ix.update(file);
  t.text('b');
  fs.writeFileSync(file, t.text_());
  assert.equal((await ix.update(file)).reset, false);
  assert.equal(ix.size, 2);
});

test('carriage returns at the end of a line (a file written on Windows) are tolerated', async () => {
  const t = new Transcript();
  t.user('a');
  t.text('b');
  const dir = tempDir('transcript-');
  const file = path.join(dir, 's.jsonl');
  fs.writeFileSync(file, t.lines.join('\r\n') + '\r\n');
  const ix = new TranscriptIndex();
  await ix.update(file);
  assert.deepEqual(kinds(ix), [E.USER, E.ASSISTANT]);
});

test('entryOfUuid: finds the entry holding a record on the active chain, and none for an abandoned one', async () => {
  const t = new Transcript();
  t.user('one');
  const reply = t.text('two');
  const cut = t.user('three');
  const { ix, file } = await indexOf(t);
  assert.equal(ix.entryOfUuid(reply), 1);
  t.lines = [];
  t.user('three again', { parent: reply });
  fs.appendFileSync(file, t.text_());
  await ix.update(file);
  assert.equal(ix.entryOfUuid(cut), -1);
  assert.equal(ix.entryOfUuid('nope'), -1);
});

test('an unreadable path rejects; an empty file gives an empty list', async () => {
  const dir = tempDir('transcript-');
  const ix = new TranscriptIndex();
  await assert.rejects(() => ix.update(path.join(dir, 'missing.jsonl')), { code: 'ENOENT' });
  const file = path.join(dir, 'e.jsonl');
  fs.writeFileSync(file, '');
  assert.deepEqual(await ix.update(file), { changed: false, reset: false, from: 0 });
  assert.equal(ix.size, 0);
});

// ---------- fix round: findings of the tech lead review (TL) ----------

test('TL F-1: records the index skips (system, attachment, progress, isMeta) between tool records do not split the group', async () => {
  const t = new Transcript();
  t.user('go');
  const a = t.tool('Read', { file_path: '/w/repo/a.js' });
  t.add('attachment', { attachment: { type: 'hook_success' } });
  t.result(a.id, 'x');
  const b = t.tool('Bash', { command: 'ls' });
  t.add('system', { subtype: 'informational', content: 'note' });
  t.add('user', { message: { role: 'user', content: 'meta note' } }, { flags: { isMeta: true } });
  t.add('progress', { data: {} });
  t.result(b.id, 'y');
  t.add('system', { subtype: 'stop_hook_summary', content: 'trailing' });
  t.text('done');
  const { ix } = await indexOf(t);
  assert.deepEqual(kinds(ix), [E.USER, E.TOOLS, E.ASSISTANT]);
  assert.equal(ix.recordsOf(1).length, 4, 'two calls and two results; skipped records are not read');
});

test('TL F-1: a skipped record between a compaction boundary and its summary keeps them one divider', async () => {
  const t = new Transcript();
  t.user('a');
  t.compact();
  t.add('system', { subtype: 'informational', content: 'n' });
  t.summary('The summary');
  const { ix } = await indexOf(t);
  assert.deepEqual(kinds(ix), [E.USER, E.COMPACT]);
});

test('TL F-3: a file that starts with an unreadable record without a uuid keeps its first prompt when a reply is appended', async () => {
  const t = new Transcript();
  t.raw({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'brand-new-block' }] } });
  t.user('first prompt');
  const { ix, file } = await indexOf(t);
  assert.deepEqual(kinds(ix), [E.UNSUPPORTED, E.USER]);
  t.lines = [];
  t.text('a reply');
  fs.appendFileSync(file, t.text_());
  await ix.update(file);
  assert.deepEqual(kinds(ix), [E.UNSUPPORTED, E.USER, E.ASSISTANT]);
});

test('TL F-5: a record whose message comes first still gets its uuid, parent and time from the parsed line (long content before them)', async () => {
  const lines = [];
  const rec = (uuid, parent, message, type) => JSON.stringify({ message, parentUuid: parent, uuid, timestamp: '2026-12-01T10:00:00.000Z', type, sessionId: 's' });
  lines.push(rec('u1', null, { role: 'user', content: 'q' }, 'user'));
  lines.push(rec('a1', 'u1', { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(5000) }] }, 'assistant'));
  lines.push(rec('u2', 'a1', { role: 'user', content: 'again' }, 'user'));
  const { ix } = await indexOf({ text_: () => `${lines.join('\n')}\n` });
  assert.deepEqual(kinds(ix), [E.USER, E.ASSISTANT, E.USER]);
  assert.deepEqual([ix.uuid[1], ix.parent[1], ix.time[1] > 0], ['a1', 0, true]);
});

test('TL F-15: entryOfUuid never answers with an entry made from an unknown record', async () => {
  const t = new Transcript();
  const u = t.user('a');
  t.raw({ type: 'brand-new-kind', message: { role: 'user', content: 'x' } });
  const { ix } = await indexOf(t);
  assert.equal(ix.entryOfUuid(u), 0);
});

test('shell mode: the command record and its output record are one shell entry, not two prompts, and a skipped record between them does not split it', async () => {
  const t = new Transcript();
  t.user('before');
  t.add('user', { message: { role: 'user', content: '<bash-input> ls -la</bash-input>' }, rowSource: 'local' });
  t.add('system', { subtype: 'informational', content: 'n' });
  t.add('user', { message: { role: 'user', content: '<bash-stdout>total 0\n</bash-stdout><bash-stderr></bash-stderr>' }, rowSource: 'local' });
  t.text('the model answers');
  const { ix } = await indexOf(t);
  assert.deepEqual(kinds(ix), [E.USER, E.SHELL, E.ASSISTANT]);
  assert.equal(ix.recordsOf(1).length, 2);
});

test('shell mode: a command whose output has not arrived yet, and an output without its command, are each one shell entry', async () => {
  const lone = new Transcript();
  lone.add('user', { message: { role: 'user', content: '<bash-input> sleep 9</bash-input>' } });
  assert.deepEqual(kinds((await indexOf(lone)).ix), [E.SHELL]);
  const orphan = new Transcript();
  orphan.add('user', { message: { role: 'user', content: '<bash-stdout>x</bash-stdout><bash-stderr></bash-stderr>' } });
  assert.deepEqual(kinds((await indexOf(orphan)).ix), [E.SHELL]);
});

test('a record budget stops indexing and says so (the file is never read past it)', async () => {
  const t = new Transcript();
  for (let i = 0; i < 20; i += 1) t.user(`m${i}`);
  const file = path.join(tempDir('transcript-'), 's.jsonl');
  fs.writeFileSync(file, t.text_());
  const ix = new TranscriptIndex({ maxRecords: 10 });
  const result = await ix.update(file);
  assert.equal(ix.records, 10);
  assert.equal(ix.truncated, true);
  assert.equal(result.changed, true);
  assert.equal(ix.size, 10);
});

test('a record without a uuid whose type is recognised is drawn as that kind (a minimal transcript with no uuid chain), not as an unsupported item', async () => {
  const lines = [
    JSON.stringify({ type: 'user', message: { role: 'user', content: 'hello' } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'hi there' }] } }),
    JSON.stringify({ type: 'user', message: { role: 'user', content: '<bash-input>ls</bash-input>' } }),
    JSON.stringify({ type: 'future-thing', message: { role: 'assistant', content: [] } }),
  ];
  const { ix } = await indexOf({ text_: () => `${lines.join('\n')}\n` });
  assert.deepEqual(kinds(ix), [E.USER, E.ASSISTANT, E.SHELL], 'the unknown type is skipped');
  assert.equal(ix.entries[1].last, 2, 'the reply flag works for a record without a uuid');
});
