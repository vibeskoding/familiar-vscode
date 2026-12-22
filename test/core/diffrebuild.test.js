'use strict';
// Before and after text rebuilt from a session's tool calls: the edge cases of the rules, and the limits that keep an untrusted
// transcript from using unbounded time or memory.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const rb = require('../../src/core/diffrebuild');
const { cleanup, tempDir } = require('../core/helpers');

test.after(cleanup);

const CWD = path.resolve('work-diffs');
const call = (id, name, input) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
const edit = (id, file, o, n, extra = {}) => call(id, 'Edit', { file_path: file, old_string: o, new_string: n, ...extra });
const write = (id, file, content) => call(id, 'Write', { file_path: file, content });
const result = (id, extra = {}, top = {}) => JSON.stringify({ type: 'user', ...top, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok', ...extra }] } });
const planOf = (lines, roots = [CWD]) => rb.plan(rb.collect(lines), { cwd: CWD, roots });
const F = path.join(CWD, 'a.txt');

// ---------- one edit ----------

test('applyEdit: unique match, replace_all, no match, ambiguous match, empty old text, and `$` in the new text is literal', () => {
  assert.equal(rb.applyEdit('a b c', { o: 'b', n: 'X', all: false }), 'a X c');
  assert.equal(rb.applyEdit('b b b', { o: 'b', n: 'X', all: true }), 'X X X');
  assert.equal(rb.applyEdit('a b c', { o: 'z', n: 'X', all: false }), undefined);
  assert.equal(rb.applyEdit('b b', { o: 'b', n: 'X', all: false }), undefined, 'two matches without replace_all');
  assert.equal(rb.applyEdit('', { o: '', n: 'new', all: false }), 'new', 'an empty old text creates content in an empty file');
  assert.equal(rb.applyEdit('x', { o: '', n: 'new', all: false }), undefined);
  assert.equal(rb.applyEdit('a b', { o: 'b', n: '$& $1 $$', all: false }), 'a $& $1 $$');
  assert.equal(rb.applyEdit('b b', { o: 'b', n: '$&', all: true }), '$& $&');
});

test('undoEdit: puts the old text back, refuses an empty or ambiguous new text', () => {
  assert.equal(rb.undoEdit('a X c', { o: 'b', n: 'X', all: false }), 'a b c');
  assert.equal(rb.undoEdit('X X', { o: 'b', n: 'X', all: true }), 'b b');
  assert.equal(rb.undoEdit('a c', { o: 'b', n: '', all: false }), undefined, 'a deletion has no place to put the text back');
  assert.equal(rb.undoEdit('X X', { o: 'b', n: 'X', all: false }), undefined);
  assert.equal(rb.undoEdit('a c', { o: 'b', n: 'X', all: false }), undefined);
});

// ---------- reading the calls ----------

test('opsOfRecord: Edit, MultiEdit and Write; other tools, missing strings, long ids and NUL paths are skipped', () => {
  const rec = (blocks) => ({ message: { content: blocks } });
  const ok = rb.opsOfRecord(rec([
    { type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: 'a', old_string: 'x\r\ny', new_string: 'z', replace_all: true } },
    { type: 'tool_use', id: 't2', name: 'MultiEdit', input: { file_path: 'a', edits: [{ old_string: 'p', new_string: 'q' }, { old_string: 'r', new_string: 's' }] } },
    { type: 'tool_use', id: 't3', name: 'Write', input: { file_path: 'b', content: 'l1\r\nl2' } },
  ]));
  assert.deepEqual(ok.map((o) => [o.id, o.tool]), [['t1', 'Edit'], ['t2', 'MultiEdit'], ['t3', 'Write']]);
  assert.deepEqual(ok[0].edits, [{ o: 'x\ny', n: 'z', all: true }], 'CRLF is read as LF');
  assert.equal(ok[2].content, 'l1\nl2');
  const bad = rb.opsOfRecord(rec([
    { type: 'tool_use', id: 't', name: 'Read', input: { file_path: 'a' } },
    { type: 'tool_use', id: 't', name: 'Edit', input: { file_path: 'a', old_string: 'x' } },
    { type: 'tool_use', id: 'i'.repeat(81), name: 'Write', input: { file_path: 'a', content: '' } },
    { type: 'tool_use', id: 't', name: 'Write', input: { file_path: 'a\0b', content: '' } },
    { type: 'tool_use', id: 't', name: 'MultiEdit', input: { file_path: 'a', edits: [] } },
    { type: 'tool_use', id: 't', name: 'MultiEdit', input: { file_path: 'a', edits: [{ old_string: 'p' }] } },
    { type: 'text', text: 'hi' }, null, 7,
  ]));
  assert.deepEqual(bad, []);
  assert.deepEqual(rb.opsOfRecord(null), []);
  assert.deepEqual(rb.opsOfRecord({ message: 'x' }), []);
});

test('collect: ignores lines that are not JSON, counts failed and created results, never throws on a hostile line', () => {
  const lines = ['not json "tool_use"', '{"tool_use": ', edit('t1', 'a.txt', 'a', 'b'), result('t1', { is_error: true }), write('t2', 'n.txt', 'x'),
    result('t2', {}, { toolUseResult: { type: 'create' } }), '', '[]', 'null "tool_result"'];
  const scan = rb.collect(lines);
  assert.deepEqual(scan.ops.map((o) => o.id), ['t1', 't2']);
  assert.deepEqual([...scan.failed], ['t1']);
  assert.deepEqual([...scan.created], ['t2']);
});

test('plan: failed calls are left out, relative paths read against the folder, a repeated id counts once, `inside` follows the roots', () => {
  const lines = [edit('t1', 'a.txt', 'a', 'b'), result('t1', { is_error: true }), edit('t2', 'a.txt', 'a', 'c'), edit('t2', 'a.txt', 'dup', 'dup'),
    edit('t3', path.join(path.dirname(CWD), 'elsewhere', 'z.txt'), 'a', 'b'), edit('t4', '../up.txt', 'a', 'b')];
  const planned = planOf(lines);
  assert.deepEqual([...planned.byId.keys()], ['t2', 't3', 't4']);
  const group = planned.files.get(F);
  assert.equal(group.ops.length, 1);
  assert.equal(group.inside, true);
  assert.equal(planned.files.get(path.join(path.dirname(CWD), 'elsewhere', 'z.txt')).inside, false);
  assert.equal(planned.files.get(path.join(path.dirname(CWD), 'up.txt')).inside, false, '.. out of the folder is outside');
});

// ---------- rebuilding ----------

const diff = (planned, id, disk) => rb.diffOfCall(planned, id, { readDisk: async () => disk });

test('a new file: Write that created it starts from empty; a Write that replaced one has no known before and opens as a snippet', async () => {
  const created = planOf([write('t1', 'n.txt', 'one\ntwo'), result('t1', {}, { toolUseResult: { type: 'create' } })]);
  assert.deepEqual(await diff(created, 't1'), { file: path.join(CWD, 'n.txt'), before: '', after: 'one\ntwo', mode: 'full', cut: false });
  const updated = planOf([write('t1', 'n.txt', 'one'), result('t1', {}, { toolUseResult: { type: 'update' } })]);
  const d = await diff(updated, 't1');
  assert.equal(d.mode, 'snippet');
  assert.deepEqual([d.before, d.after], ['', 'one']);
});

test('edits after a Write are applied to the known content, in order, whatever the disk holds', async () => {
  const planned = planOf([
    write('t1', 'a.txt', 'alpha\nbeta\ngamma\n'), result('t1', {}, { toolUseResult: { type: 'create' } }),
    edit('t2', 'a.txt', 'beta', 'BETA'),
    call('t3', 'MultiEdit', { file_path: 'a.txt', edits: [{ old_string: 'alpha', new_string: 'A' }, { old_string: 'A\nBETA', new_string: 'A+B' }] }),
  ]);
  const one = await diff(planned, 't2', 'unrelated disk text');
  assert.deepEqual([one.before, one.after, one.mode], ['alpha\nbeta\ngamma\n', 'alpha\nBETA\ngamma\n', 'full']);
  const multi = await diff(planned, 't3', undefined);
  assert.deepEqual([multi.before, multi.after], ['alpha\nBETA\ngamma\n', 'A+B\ngamma\n'], 'the second edit of a MultiEdit sees the first');
  const whole = await rb.diffOfFile(planned.files.get(F), { readDisk: async () => undefined });
  assert.deepEqual([whole.before, whole.after], ['', 'A+B\ngamma\n']);
});

test('replace_all on the rebuilt content, and a call whose text is not found opens as a snippet', async () => {
  const planned = planOf([
    write('t1', 'a.txt', 'x x x'), result('t1', {}, { toolUseResult: { type: 'create' } }),
    edit('t2', 'a.txt', 'x', 'y', { replace_all: true }), edit('t3', 'a.txt', 'missing', 'z'),
  ]);
  assert.equal((await diff(planned, 't2')).after, 'y y y');
  const bad = await diff(planned, 't3');
  assert.deepEqual([bad.mode, bad.before, bad.after], ['snippet', 'missing', 'z']);
});

test('first call is an edit: the disk text with the calls undone is the start, trusted only when applying them gives the disk text back', async () => {
  const planned = planOf([edit('t1', 'a.txt', 'one', 'ONE'), edit('t2', 'a.txt', 'two', 'TWO')]);
  const disk = 'ONE\nTWO\nthree\n';
  const first = await diff(planned, 't1', disk);
  assert.deepEqual([first.before, first.after, first.mode], ['one\ntwo\nthree\n', 'ONE\ntwo\nthree\n', 'full']);
  const second = await diff(planned, 't2', disk);
  assert.deepEqual([second.before, second.after], ['ONE\ntwo\nthree\n', disk]);
  const net = await rb.diffOfFile(planned.files.get(F), { readDisk: async () => disk });
  assert.deepEqual([net.before, net.after, net.mode], ['one\ntwo\nthree\n', disk, 'full']);
});

test('disk text that does not match (edited after the session), is missing or not read: a snippet, labelled by its mode', async () => {
  const planned = planOf([edit('t1', 'a.txt', 'one', 'ONE')]);
  for (const disk of ['no match here', undefined, 'ONE ONE']) {
    const d = await diff(planned, 't1', disk);
    assert.deepEqual([d.mode, d.before, d.after], ['snippet', 'one', 'ONE'], String(disk));
  }
});

test('the disk is read only for a file inside the roots, and only when the first call is an edit', async () => {
  const reads = [];
  const readDisk = async (file) => { reads.push(file); return 'ONE'; };
  const inside = planOf([edit('t1', 'a.txt', 'one', 'ONE')]);
  assert.equal((await rb.diffOfCall(inside, 't1', { readDisk })).mode, 'full');
  const outsidePath = path.join(path.dirname(CWD), 'elsewhere', 'a.txt');
  const outside = planOf([edit('t2', outsidePath, 'one', 'ONE')]);
  assert.equal((await rb.diffOfCall(outside, 't2', { readDisk })).mode, 'snippet');
  const viaWrite = planOf([write('t3', 'w.txt', 'a'), result('t3', {}, { toolUseResult: { type: 'create' } })]);
  await rb.diffOfCall(viaWrite, 't3', { readDisk });
  assert.deepEqual(reads, [F], 'one read: the inside file; none for the outside file or for a Write');
});

test('CRLF on disk and in the strings matches; the result is shown with LF', async () => {
  const planned = planOf([edit('t1', 'a.txt', 'a\r\nb', 'a\r\nB')]);
  const d = await diff(planned, 't1', 'a\nB\nc\n');
  assert.deepEqual([d.before, d.after, d.mode], ['a\nb\nc\n', 'a\nB\nc\n', 'full']);
});

test('Unicode: astral characters, combining marks and emoji are matched by code unit, never split', async () => {
  const planned = planOf([
    write('t1', 'u.txt', 'caf\u00e9 \ud83d\ude00 e\u0301\n'), result('t1', {}, { toolUseResult: { type: 'create' } }),
    edit('t2', 'u.txt', '\ud83d\ude00', '\ud83d\ude80 \u65e5\u672c'),
  ]);
  const d = await diff(planned, 't2');
  assert.equal(d.after, 'caf\u00e9 \ud83d\ude80 \u65e5\u672c e\u0301\n');
  assert.equal(d.before, 'caf\u00e9 \ud83d\ude00 e\u0301\n');
});

test('an unknown id, and a call after the per-file chain limit, open as nothing and as a snippet', async () => {
  const lines = [write('w', 'a.txt', 'x0'), result('w', {}, { toolUseResult: { type: 'create' } })];
  for (let i = 0; i < rb.MAX_OPS_PER_FILE + 1; i += 1) lines.push(edit(`e${i}`, 'a.txt', `x${i}`, `x${i + 1}`));
  const planned = planOf(lines);
  assert.equal(await diff(planned, 'nope'), undefined);
  const inChain = await diff(planned, 'e10');
  assert.deepEqual([inChain.mode, inChain.before, inChain.after], ['full', 'x10', 'x11']);
  const beyond = await diff(planned, `e${rb.MAX_OPS_PER_FILE}`);
  assert.deepEqual([beyond.mode, beyond.before], ['snippet', `x${rb.MAX_OPS_PER_FILE}`]);
  const net = await rb.diffOfFile(planned.files.get(F), {});
  assert.equal(net.mode, 'snippet', 'the whole-session diff needs every call');
});

// ---------- limits ----------

test('a huge Write: over the character cap one side is refused and the snippet is cut; at the cap exactly it is rebuilt (limit and limit + 1)', async () => {
  const at = 'a'.repeat(rb.MAX_CONTENT_CHARS);
  const over = `${at}b`;
  const planned = planOf([write('t1', 'a.txt', at), result('t1', {}, { toolUseResult: { type: 'create' } }), write('t2', 'b.txt', over), result('t2', {}, { toolUseResult: { type: 'create' } })]);
  const ok = await diff(planned, 't1');
  assert.deepEqual([ok.mode, ok.after.length], ['full', rb.MAX_CONTENT_CHARS]);
  const big = await diff(planned, 't2');
  assert.equal(big.mode, 'snippet');
  assert.equal(big.after.length, rb.MAX_CONTENT_CHARS);
  assert.equal(big.cut, true);
});

test('a disk file over the cap is not read into the anchor', async () => {
  const dir = tempDir('test-diffrebuild-');
  const file = path.join(dir, 'big.txt');
  fs.writeFileSync(file, 'x'.repeat(rb.MAX_CONTENT_CHARS * 4 + 1));
  assert.equal(await rb.readInside(file, [dir]), undefined);
  fs.writeFileSync(file, 'ok\r\nline');
  assert.equal(await rb.readInside(file, [dir]), 'ok\nline');
});

test('readInside: refuses a file outside the roots, a missing file, a directory and a symbolic link that leads out', async () => {
  const dir = tempDir('test-diffrebuild-');
  const out = tempDir('test-diffrebuild-out-');
  fs.writeFileSync(path.join(out, 'secret.txt'), 'secret');
  fs.mkdirSync(path.join(dir, 'sub'));
  fs.symlinkSync(path.join(out, 'secret.txt'), path.join(dir, 'link.txt'));
  fs.symlinkSync(out, path.join(dir, 'linkdir'));
  assert.equal(await rb.readInside(path.join(out, 'secret.txt'), [dir]), undefined, 'outside the roots');
  assert.equal(await rb.readInside(path.join(dir, 'missing.txt'), [dir]), undefined);
  assert.equal(await rb.readInside(path.join(dir, 'sub'), [dir]), undefined, 'a directory');
  assert.equal(await rb.readInside(path.join(dir, 'link.txt'), [dir]), undefined, 'a link out of the roots');
  assert.equal(await rb.readInside(path.join(dir, 'linkdir', 'secret.txt'), [dir]), undefined, 'through a folder link');
  assert.equal(await rb.readInside(path.join(out, 'secret.txt'), [out]), 'secret');
});

test('collect: calls over the count limit are dropped, the retained-text budget turns a call into a cut snippet', () => {
  const many = [];
  for (let i = 0; i < rb.MAX_OPS + 3; i += 1) many.push(edit(`t${i}`, 'a.txt', 'a', 'b'));
  const scan = rb.collect(many);
  assert.equal(scan.ops.length, rb.MAX_OPS);
  assert.equal(scan.truncated, true);
  const c = new rb.Collector();
  const chunk = 'z'.repeat(rb.MAX_CONTENT_CHARS);
  const n = Math.floor(rb.MAX_RETAINED_CHARS / rb.MAX_CONTENT_CHARS);
  for (let i = 0; i < n + 1; i += 1) c.add(write(`w${i}`, `f${i}.txt`, chunk));
  const result2 = c.result();
  assert.equal(result2.ops.length, n + 1);
  assert.equal(result2.ops[n].dropped, true);
  assert.equal(result2.ops[n].content, '');
  assert.equal(rb.snippetOf(result2.ops[n]).cut, true);
});

// ---------- the transcript file ----------

test('scanTranscript: streams the file, skips a record over the size cap and keeps the lines around it, reads a last line without a newline', async () => {
  const dir = tempDir('test-diffrebuild-');
  const file = path.join(dir, 'session.jsonl');
  const huge = JSON.stringify({ type: 'user', message: { content: 'tool_use '.concat('q'.repeat(rb.MAX_RECORD_BYTES + 10)) } });
  fs.writeFileSync(file, [edit('t1', 'a.txt', 'a', 'b'), huge, edit('t2', 'a.txt', 'c', 'd')].join('\n'));
  const scan = await rb.scanTranscript(file);
  assert.deepEqual(scan.ops.map((o) => o.id), ['t1', 't2']);
  assert.deepEqual((await rb.scanTranscript(path.join(dir, 'missing.jsonl'))).ops, []);
});

test('scanTranscript: a record split across read chunks and a multi-byte character on a chunk edge are read whole', async () => {
  const dir = tempDir('test-diffrebuild-');
  const file = path.join(dir, 'session.jsonl');
  const text = '\u65e5'.repeat(100000);
  fs.writeFileSync(file, `${write('t1', 'a.txt', text)}\n${edit('t2', 'a.txt', '\u{1f600}', 'x')}\n`);
  const scan = await rb.scanTranscript(file);
  assert.equal(scan.ops[0].content, text);
  assert.equal(scan.ops[1].edits[0].o, '\u{1f600}');
});

test('scanTranscript: an aborted signal stops the read', async () => {
  const dir = tempDir('test-diffrebuild-');
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file, `${edit('t1', 'a.txt', 'a', 'b')}\n`);
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual((await rb.scanTranscript(file, { signal: controller.signal })).ops, []);
});

test('listFiles: one entry per file in order of first change, A for a created file and M otherwise', () => {
  const planned = planOf([
    edit('t1', 'm.txt', 'a', 'b'), write('t2', 'n.txt', 'x'), result('t2', {}, { toolUseResult: { type: 'create' } }), edit('t3', 'm.txt', 'b', 'c'),
    write('t4', 'o.txt', 'y'), result('t4', {}, { toolUseResult: { type: 'update' } }),
  ]);
  assert.deepEqual(rb.listFiles(planned).map((f) => [f.name, f.status, f.calls, f.id, f.lastId]), [
    ['m.txt', 'M', 2, 't1', 't3'], ['n.txt', 'A', 1, 't2', 't2'], ['o.txt', 'M', 1, 't4', 't4'],
  ]);
});

test('complexity guard: 150 chained edits on a 100 KB file rebuild in well under a second', async () => {
  const base = `start\n${'line\n'.repeat(20000)}`;
  const lines = [write('w', 'a.txt', base), result('w', {}, { toolUseResult: { type: 'create' } })];
  for (let i = 0; i < 150; i += 1) lines.push(edit(`e${i}`, 'a.txt', i === 0 ? 'start' : `<${i - 1}>`, `<${i}>`));
  const planned = planOf(lines);
  const t0 = Date.now();
  const d = await diff(planned, 'e149');
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(d.mode, 'full');
});
