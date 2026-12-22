'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { TranscriptSession, resolveTranscript, estimateHeight, MAX_WINDOW } = require('../../src/core/transcript-session');
const { RENDER_CAP } = require('../../src/core/transcript-index');
const { MAX_TEXT, MAX_FIELD, failure } = require('../../src/core/transcript-items');
const { Transcript, SESSION } = require('./transcript-fixture');
const { tempDir, cleanup } = require('./helpers');

test.after(cleanup);

async function sessionOf(t, cwd = '/w/repo') {
  const dir = tempDir('transcript-');
  const file = path.join(dir, `${SESSION}.jsonl`);
  fs.writeFileSync(file, t.text_());
  const s = new TranscriptSession({ file, cwd });
  await s.refresh();
  return { s, file, dir };
}

const all = async (s) => (await s.window(0, s.size)).items;

test('user and assistant items: text, image count, time, bookmark id and the reply flag', async () => {
  const t = new Transcript();
  t.add('user', { message: { role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image', source: { type: 'base64', data: 'AAAA' } }] } });
  const reply = t.text('**done**');
  const { s } = await sessionOf(t);
  const [u, a] = await all(s);
  assert.deepEqual([u.k, u.text, u.images, u.cut], ['user', 'look', 1, false]);
  assert.equal(typeof u.ts, 'number');
  assert.deepEqual([a.k, a.md, a.last, a.id], ['assistant', '**done**', 2, reply]);
});

test('a text over the cap is cut and flagged; Copy still gets all of it', async () => {
  const t = new Transcript();
  t.user('q');
  t.text('é'.repeat(MAX_TEXT + 5));
  const { s } = await sessionOf(t);
  const a = (await all(s))[1];
  assert.equal(a.cut, true);
  assert.equal(a.md.length, MAX_TEXT);
  assert.equal((await s.textOf(1)).length, MAX_TEXT + 5);
  assert.equal(await s.textOf(0), 'q');
});

test('tools: rows by kind with file, range, counts, body and state (read, edit with patch, write, command, search, fetch, agent, message)', async () => {
  const t = new Transcript();
  t.user('go');
  const r = t.tool('Read', { file_path: '/w/repo/src/a.js', offset: 10, limit: 5 });
  t.result(r.id, 'x');
  const e = t.tool('Edit', { file_path: '/w/repo/src/a.js', old_string: 'a', new_string: 'b' });
  t.result(e.id, 'ok', { extra: { toolUseResult: { structuredPatch: [{ oldStart: 4, newStart: 4, lines: [' c', '-a', '+b', ' d'] }] } } });
  const w = t.tool('Write', { file_path: '/w/repo/n.txt', content: 'l1\nl2\n' });
  t.result(w.id, 'ok');
  const b = t.tool('Bash', { command: 'npm test', description: 'Run tests' });
  t.result(b.id, 'ok\n1 passing\n');
  const g = t.tool('Grep', { pattern: 'foo', path: 'src' });
  t.result(g.id, 'a\nb\nc');
  const f = t.tool('WebFetch', { url: 'https://example.test/x' });
  t.result(f.id, 'page');
  const ag = t.tool('Task', { subagent_type: 'explore', description: 'Find it', prompt: 'p' });
  t.result(ag.id, 'done', { extra: { toolUseResult: { totalTokens: 221700, totalToolUseCount: 4, totalDurationMs: 10000 } } });
  const m = t.tool('SendMessage', { to: 'reviewer', summary: 'Hello', message: 'Please look' });
  t.result(m.id, 'queued');
  const { s } = await sessionOf(t);
  const rows = (await all(s))[1].rows;
  assert.deepEqual(rows.map((x) => x.kind), ['read', 'edit', 'write', 'run', 'search', 'fetch', 'agent', 'message']);
  assert.deepEqual(rows[0].file, { name: 'a.js', path: '/w/repo/src/a.js', shown: 'src/a.js' });
  assert.deepEqual(rows[0].range, { from: 10, to: 14 });
  assert.equal(rows[0].body, undefined, 'a read row has no body');
  assert.deepEqual([rows[1].add, rows[1].del, rows[1].open, rows[1].body.rows[1].n], [1, 1, true, 5]);
  assert.deepEqual([rows[2].add, rows[2].body.rows.length], [2, 2]);
  assert.deepEqual([rows[3].desc, rows[3].lines, rows[3].body.cmd, rows[3].body.out, rows[3].open], ['Run tests', 2, 'npm test', 'ok\n1 passing\n', false]);
  assert.equal(rows[4].lines, 3);
  assert.equal(rows[5].desc, 'https://example.test/x');
  assert.deepEqual([rows[6].desc, rows[6].tally], ['explore: Find it', { tokens: 221700, tools: 4, ms: 10000 }]);
  assert.deepEqual([rows[7].body, rows[7].queued], [{ t: 'msg', to: 'reviewer', text: 'Please look' }, true]);
});

test('a call without a result is pending; a long command and output are cut and the full output is a request', async () => {
  const t = new Transcript();
  t.user('go');
  const b = t.tool('Bash', { command: 'c'.repeat(MAX_FIELD + 1) });
  t.result(b.id, 'o'.repeat(MAX_FIELD + 10));
  t.tool('Bash', { command: 'sleep 9' });
  const { s } = await sessionOf(t);
  const rows = (await all(s))[1].rows;
  assert.deepEqual([rows[0].body.cmdCut, rows[0].body.outCut, rows[0].body.out.length], [true, true, MAX_FIELD]);
  assert.equal(rows[1].state, 'pending');
  assert.equal((await s.resultOf(1, 0)).length, MAX_FIELD + 10);
  assert.equal(await s.resultOf(1, 1), undefined);
  assert.equal(await s.resultOf(0, 0), undefined, 'a user entry has no result');
});

test('failure: a hook refusal is blocked with the hook text and event, a declined call is stopped, any other error is failed', () => {
  assert.deepEqual(failure('PreToolUse:Bash hook blocking error from command: "check.sh": No force push'), { state: 'blocked', event: 'PreToolUse:Bash', text: 'No force push' });
  assert.deepEqual(failure('[Request interrupted by user for tool use]'), { state: 'stopped' });
  assert.deepEqual(failure("The user doesn't want to proceed with this tool use."), { state: 'stopped' });
  assert.deepEqual(failure('command not found'), { state: 'failed' });
  assert.deepEqual(failure(''), { state: 'failed' });
});

test('a blocked command shows the hook text and starts open; a failed one does not', async () => {
  const t = new Transcript();
  t.user('go');
  const b = t.tool('Bash', { command: 'git push -f' });
  t.result(b.id, 'PreToolUse:Bash hook blocking error from command: "x": Not allowed', { isError: true });
  const c = t.tool('Bash', { command: 'false' });
  t.result(c.id, 'exit 1', { isError: true });
  const { s } = await sessionOf(t);
  const rows = (await all(s))[1].rows;
  assert.deepEqual([rows[0].state, rows[0].hook, rows[0].open], ['blocked', { event: 'PreToolUse:Bash', text: 'Not allowed' }, true]);
  assert.deepEqual([rows[1].state, rows[1].open], ['failed', false]);
});

test('thinking rows carry the time to the next record when it is known and plausible', async () => {
  const t = new Transcript();
  t.user('go');
  t.thinking('plan');
  const b = t.tool('Bash', { command: 'ls' });
  t.result(b.id, 'x');
  const { s } = await sessionOf(t);
  const rows = (await all(s))[1].rows;
  assert.deepEqual([rows[0].kind, rows[0].ms], ['think', 1000]);
});

test('compaction: figures, auto flag and the summary text; unknown figures are left out', async () => {
  const t = new Transcript();
  t.user('a');
  t.compact({ trigger: 'auto', pre: 168000, post: 21000 });
  t.summary('Summary text');
  t.compact({ trigger: 'manual', pre: 5 });
  const { s } = await sessionOf(t);
  const [, c1, c2] = await all(s);
  assert.deepEqual([c1.k, c1.auto, c1.before, c1.after, c1.summary], ['compact', true, 168000, 21000, 'Summary text']);
  assert.deepEqual([c2.auto, c2.before, c2.after, c2.summary], [false, 5, undefined, '']);
});

test('an unsupported record and a large item are rows; the rest of the transcript still draws', async () => {
  const t = new Transcript();
  t.user('a');
  t.raw({ type: 'future-thing', n: 1 });
  t.text('x'.repeat(RENDER_CAP + 1));
  t.text('after');
  const { s } = await sessionOf(t);
  const items = await all(s);
  assert.deepEqual(items.map((i) => i.k), ['user', 'unsupported', 'large', 'assistant']);
  assert.equal(items[1].type, 'future-thing');
  assert.ok(items[2].size > RENDER_CAP);
  assert.equal(s.isLarge(2), true);
  assert.equal((await s.rawOf(2)).length > RENDER_CAP, true);
});

test('an API error record is an error row', async () => {
  const t = new Transcript();
  t.user('a');
  t.add('assistant', { message: { role: 'assistant', content: [{ type: 'text', text: 'API Error: 529 overloaded' }] } }, { flags: { isApiErrorMessage: true } });
  const { s } = await sessionOf(t);
  assert.deepEqual((await all(s))[1], { i: 1, id: s.index.idOf(1), k: 'error', text: 'API Error: 529 overloaded' });
});

test('window: at most MAX_WINDOW items, clamped to the list, and a start past the end is empty', async () => {
  const t = new Transcript();
  for (let i = 0; i < MAX_WINDOW + 5; i += 1) t.user(`m${i}`);
  const { s } = await sessionOf(t);
  assert.equal((await s.window(0, 1000)).items.length, MAX_WINDOW);
  const tail = await s.window(MAX_WINDOW, 1000);
  assert.deepEqual([tail.from, tail.items.length, tail.items[0].text], [MAX_WINDOW, 5, `m${MAX_WINDOW}`]);
  assert.equal((await s.window(1e6, 2e6)).items.length, 0);
  assert.equal((await s.window(-5, 2)).items.length, 2);
});

test('estimates: one positive whole number per entry, and a long reply is taller than a short one', async () => {
  const t = new Transcript();
  t.user('q');
  t.text('short');
  t.text('long '.repeat(2000));
  const { s } = await sessionOf(t);
  const est = s.estimates();
  assert.equal(est.length, 3);
  assert.ok(est.every((n) => Number.isInteger(n) && n > 0));
  assert.ok(est[2] > est[1]);
  assert.equal(s.estimates(2).length, 1);
  assert.equal(estimateHeight('compact', 0, 1), 56);
});

test('fileOf gives the path and the first line of a read row; turnState reports an unanswered prompt', async () => {
  const t = new Transcript();
  t.user('go');
  const r = t.tool('Read', { file_path: '/w/repo/a.js', offset: 7 });
  t.result(r.id, 'x');
  const { s } = await sessionOf(t);
  assert.deepEqual(await s.fileOf(1, 0), { path: '/w/repo/a.js', line: 7 });
  assert.equal(await s.fileOf(0, 0), undefined);
  assert.equal(s.turnState().open, true);
  const done = new Transcript();
  done.user('q');
  done.text('a');
  const { s: s2 } = await sessionOf(done);
  assert.equal(s2.turnState().open, false);
  assert.equal(typeof s2.turnState().since, 'number');
});

test('resolveTranscript: the hint first, then a search of the project folders by session id; a bad id or folder gives undefined', async () => {
  const config = tempDir('transcript-');
  const old = path.join(config, 'projects', '-w-old', `${SESSION}.jsonl`);
  fs.mkdirSync(path.dirname(old), { recursive: true });
  fs.writeFileSync(old, '');
  assert.equal(await resolveTranscript(SESSION, { configDir: config, hint: old }), old);
  const moved = path.join(config, 'projects', '-w-new', `${SESSION}.jsonl`);
  fs.mkdirSync(path.dirname(moved), { recursive: true });
  fs.renameSync(old, moved);
  assert.equal(await resolveTranscript(SESSION, { configDir: config, hint: old }), moved);
  assert.equal(await resolveTranscript('not-an-id', { configDir: config }), undefined);
  assert.equal(await resolveTranscript(SESSION, { configDir: path.join(config, 'none') }), undefined);
  assert.equal(await resolveTranscript(SESSION, { configDir: 'relative' }), undefined);
  assert.equal(await resolveTranscript(SESSION, { configDir: config, hint: path.join(config, 'x.jsonl') }), moved, 'a hint with another name is ignored');
});

test('setFile restarts the index; the same file keeps it', async () => {
  const t = new Transcript();
  t.user('a');
  const { s, file } = await sessionOf(t);
  const epoch = s.epoch;
  s.setFile(file);
  assert.equal(s.epoch, epoch);
  s.setFile(`${file}.other`);
  assert.equal(s.epoch, epoch + 1);
  assert.equal(s.size, 0);
});
