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
  assert.deepEqual(await diff(created, 't1'), { file: path.join(CWD, 'n.txt'), before: '', after: 'one\ntwo', mode: 'full' });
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
  const whole = await rb.diffOfFile(planned, planned.files.get(F), { readDisk: async () => undefined });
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
  const net = await rb.diffOfFile(planned, planned.files.get(F), { readDisk: async () => disk });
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

test('an unknown id opens nothing; a long chain of edits on one file rebuilds every call and the whole session, with no limit on the count', async () => {
  const calls = 400;
  const lines = [write('w', 'a.txt', 'x0'), result('w', {}, { toolUseResult: { type: 'create' } })];
  for (let i = 0; i < calls; i += 1) lines.push(edit(`e${i}`, 'a.txt', `x${i}`, `x${i + 1}`));
  const planned = planOf(lines);
  assert.equal(await diff(planned, 'nope'), undefined);
  for (const i of [0, 10, 199, 200, calls - 1]) {
    const d = await diff(planned, `e${i}`);
    assert.deepEqual([d.mode, d.before, d.after], ['full', `x${i}`, `x${i + 1}`], `call ${i}`);
  }
  const net = await rb.diffOfFile(planned, planned.files.get(F), {});
  assert.deepEqual([net.mode, net.before, net.after], ['full', '', `x${calls}`]);
});

test('a long session: thousands of calls and files are all listed and each opens, nothing is dropped', async () => {
  const lines = [];
  const files = 2500;
  for (let i = 0; i < files; i += 1) lines.push(edit(`t${i}`, `f${i}.txt`, 'a', 'b'));
  for (let i = 0; i < 3000; i += 1) lines.push(edit(`m${i}`, 'many.txt', `v${i}`, `v${i + 1}`));
  const planned = planOf(lines);
  assert.equal(rb.listFiles(planned).length, files + 1);
  assert.equal(planned.byId.size, files + 3000);
  const d = await diff(planned, `t${files - 1}`, 'b');
  assert.deepEqual([d.mode, d.before, d.after], ['full', 'a', 'b']);
  const last = await diff(planned, 'm2999', 'v3000');
  assert.deepEqual([last.mode, last.before, last.after], ['full', 'v2999', 'v3000']);
});

// ---------- limits ----------

test('a file over a million characters is rebuilt whole: a Write of 3 MB and an edit in it', async () => {
  const big = `${'a'.repeat(3000000)}needle${'b'.repeat(10)}`;
  const planned = planOf([write('t1', 'a.txt', big), result('t1', {}, { toolUseResult: { type: 'create' } }), edit('t2', 'a.txt', 'needle', 'NEEDLE')]);
  const d = await diff(planned, 't2');
  assert.equal(d.mode, 'full');
  assert.equal(d.before.length, big.length);
  assert.equal(d.after, big.replace('needle', 'NEEDLE'));
});

test('memory safeguard: replace_all of one character by a thousand, on 1 MB, is refused before it allocates and opens as a snippet', async () => {
  const lines = [write('t1', 'a.txt', 'a'.repeat(1000000)), result('t1', {}, { toolUseResult: { type: 'create' } }), edit('t2', 'a.txt', 'a', 'b'.repeat(1000), { replace_all: true })];
  const planned = planOf(lines);
  const t0 = Date.now();
  const d = await diff(planned, 't2');
  assert.equal(d.mode, 'snippet');
  assert.deepEqual([d.before, d.after.length], ['a', 1000]);
  assert.ok(Date.now() - t0 < 2000, 'refused by arithmetic, not after building a billion characters');
  assert.equal(rb.applyEdit('a'.repeat(1000000), { o: 'a', n: 'b'.repeat(1000), all: true }), undefined);
  assert.equal(rb.undoEdit('b'.repeat(1000000), { o: 'a'.repeat(1000), n: 'b', all: true }), undefined, 'undo is guarded too');
  assert.equal(rb.applyEdit('a'.repeat(1000), { o: 'a', n: 'bb', all: true }).length, 2000, 'a result under the cap still applies');
  const edge = rb.MAX_STATE_CHARS;
  assert.equal(rb.applyEdit('a'.repeat(10), { o: 'a', n: 'b'.repeat(Math.floor(edge / 10) + 1), all: true }), undefined, 'one over the cap');
});

test('memory safeguard: when the second edit of a MultiEdit would pass the cap, the call opens as a snippet and nothing is built', async () => {
  const planned = planOf([
    write('t1', 'a.txt', `${'a'.repeat(1000000)}END`), result('t1', {}, { toolUseResult: { type: 'create' } }),
    call('t2', 'MultiEdit', { file_path: 'a.txt', edits: [{ old_string: 'END', new_string: 'end' }, { old_string: 'a', new_string: 'b'.repeat(1000), replace_all: true }] }),
  ]);
  const d = await diff(planned, 't2');
  assert.deepEqual([d.mode, d.before, d.after.length], ['snippet', 'END\na', 'end'.length + 1 + 1000]);
});

test('readInside: a file over the read size is not read whole (limit and limit + 1)', async () => {
  const dir = tempDir('test-diffrebuild-');
  const file = path.join(dir, 'big.txt');
  fs.writeFileSync(file, 'x'.repeat(100));
  assert.equal((await rb.readInside(file, [dir], { maxBytes: 100 })).length, 100);
  assert.equal(await rb.readInside(file, [dir], { maxBytes: 99 }), undefined);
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

// ---------- the transcript file ----------

test('scanTranscript: a record over the size safeguard is skipped and the lines around it are kept (limit and limit + 1); a last line without a newline is read', async () => {
  const dir = tempDir('test-diffrebuild-');
  const file = path.join(dir, 'session.jsonl');
  const filler = (n) => JSON.stringify({ type: 'user', message: { content: `tool_use ${'q'.repeat(n)}` } });
  const small = edit('t1', 'a.txt', 'a', 'b');
  const last = edit('t3', 'a.txt', 'c', 'd');
  fs.writeFileSync(file, [small, filler(5000), edit('t2', 'a.txt', 'x', 'y'), last].join('\n'));
  assert.deepEqual((await rb.scanTranscript(file, { maxRecordBytes: 1000 })).ops.map((o) => o.id), ['t1', 't2', 't3'], 'a long line without a call costs nothing');
  const hugeCall = edit('h', 'a.txt', 'a', 'b'.repeat(2000));
  fs.writeFileSync(file, [small, hugeCall, last].join('\n'));
  const exact = Buffer.byteLength(hugeCall);
  assert.deepEqual((await rb.scanTranscript(file, { maxRecordBytes: exact })).ops.map((o) => o.id), ['t1', 'h', 't3'], 'at the limit the call is read');
  assert.deepEqual((await rb.scanTranscript(file, { maxRecordBytes: exact - 1 })).ops.map((o) => o.id), ['t1', 't3'], 'one over: the call line is skipped');
  assert.deepEqual((await rb.scanTranscript(file)).ops.map((o) => o.id), ['t1', 'h', 't3'], 'and read with the default');
  assert.deepEqual((await rb.scanTranscript(path.join(dir, 'missing.jsonl'))).ops, []);
});

test('scanTranscript: a call keeps its position, so its text is read again later; a record split across read chunks and a multi-byte character on a chunk edge are whole', async () => {
  const dir = tempDir('test-diffrebuild-');
  const file = path.join(dir, 'session.jsonl');
  const text = '\u65e5'.repeat(100000);
  fs.writeFileSync(file, `${write('t1', 'a.txt', text)}\n${edit('t2', 'a.txt', '\u{1f600}', 'x')}\n`);
  const scan = await rb.scanTranscript(file);
  assert.deepEqual(Object.keys(scan.ops[0]).sort(), ['add', 'del', 'file', 'id', 'len', 'off', 'tool'], 'no text is kept per call, only the counts');
  const planned = rb.plan(scan, { cwd: CWD, roots: [CWD] });
  assert.equal((await rb.diffOfCall(planned, 't1')).after, text);
  const loaded = await rb.loadOps(planned, planned.files.get(F));
  assert.equal(loaded[1].edits[0].o, '\u{1f600}');
  fs.writeFileSync(file, 'rewritten\n');
  assert.equal(await rb.diffOfCall(planned, 't1'), undefined, 'a transcript that no longer holds the call opens nothing');
});

test('scanTranscript: an aborted signal stops the read', async () => {
  const dir = tempDir('test-diffrebuild-');
  const file = path.join(dir, 'session.jsonl');
  fs.writeFileSync(file, `${edit('t1', 'a.txt', 'a', 'b')}\n`);
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual((await rb.scanTranscript(file, { signal: controller.signal })).ops, []);
});

/** Bytes read from files while `task` runs. */
async function bytesRead(task) {
  const real = fs.promises.open;
  let total = 0;
  fs.promises.open = async (...args) => {
    const handle = await real(...args);
    const read = handle.read.bind(handle);
    handle.read = async (...rest) => {
      const got = await read(...rest);
      total += got.bytesRead;
      return got;
    };
    return handle;
  };
  try {
    await task();
  } finally {
    fs.promises.open = real;
  }
  return total;
}

test('EditScan: a transcript that grew costs what was added, and gives what a whole scan gives', async () => {
  const file = path.join(tempDir('test-diffrebuild-'), 'session.jsonl');
  fs.writeFileSync(file, `${write('t0', 'a.txt', 'x'.repeat(2000000))}\n`);
  const scan = new rb.EditScan(file);
  await scan.read();
  for (let n = 1; n <= 5; n += 1) {
    const added = `${edit(`t${n}`, 'a.txt', 'a', '\u65e5\n')}\n${result(`t${n}`, n === 3 ? { is_error: true } : {})}\n`;
    fs.appendFileSync(file, added);
    let got;
    const cost = await bytesRead(async () => { got = await scan.read(); });
    assert.ok(cost < Buffer.byteLength(added) + 1024, `${cost} bytes for ${added.length} added`);
    const whole = await rb.scanTranscript(file);
    assert.deepEqual([got.ops, got.failed, got.created], [whole.ops, whole.failed, whole.created]);
  }
  assert.ok(await bytesRead(() => scan.read()) < 1024, 'nothing added, nothing read');
});

test('EditScan: a record still being written waits for its end, a last record without a line break counts, and a rewrite or a lost file starts over', async () => {
  const file = path.join(tempDir('test-diffrebuild-'), 'session.jsonl');
  const ids = async (scan) => (await scan.read()).ops.map((o) => o.id);
  const [one, two] = [edit('t1', 'a.txt', 'a', 'b'), edit('t2', 'a.txt', 'b', 'c')];
  fs.writeFileSync(file, `${one}\n${two.slice(0, 40)}`);
  const scan = new rb.EditScan(file);
  assert.deepEqual(await ids(scan), ['t1']);
  fs.appendFileSync(file, two.slice(40));
  assert.deepEqual(await ids(scan), ['t1', 't2'], 'whole, with no line break yet');
  fs.appendFileSync(file, `\n${edit('t3', 'a.txt', 'c', 'd')}\n`);
  assert.deepEqual(await ids(scan), ['t1', 't2', 't3'], 'and counted once');
  assert.deepEqual((await Promise.all([ids(scan), ids(scan)])), [['t1', 't2', 't3'], ['t1', 't2', 't3']], 'two reads at once');
  fs.writeFileSync(file, `${edit('n1', 'a.txt', 'a', 'b')}\n`);
  assert.deepEqual(await ids(scan), ['n1'], 'shorter');
  fs.writeFileSync(file, `${edit('m1', 'a.txt', 'a', 'b')}\n${two}\n`);
  assert.deepEqual(await ids(scan), ['m1', 't2'], 'longer, with another beginning');
  fs.unlinkSync(file);
  assert.deepEqual(await ids(scan), []);
  fs.writeFileSync(file, '');
  assert.deepEqual(await ids(scan), []);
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

test('a long replace_all rebuild gives the event loop turns, so the extension host is not held for its whole length', async () => {
  const lines = [write('w', F, 'x'.repeat(100000))];
  for (let i = 0; i < 100; i += 1) lines.push(edit(`e${i}`, F, i % 2 ? 'y' : 'x', i % 2 ? 'x' : 'y', { replace_all: true }));
  const planned = planOf(lines);
  let turns = 0;
  let done = false;
  const tick = () => {
    if (done) return;
    turns += 1;
    setImmediate(tick);
  };
  setImmediate(tick);
  const d = await rb.diffOfCall(planned, 'e99').finally(() => { done = true; });
  assert.ok(turns >= 3, `event loop turns during the rebuild: ${turns}`);
  assert.equal(d.mode, 'full', 'nothing is cut short');
  assert.equal(d.after, 'x'.repeat(100000));
});

test('a long rebuild stops when its signal is aborted and gives no diff', async () => {
  const lines = [write('w', F, 'x'.repeat(100000))];
  for (let i = 0; i < 100; i += 1) lines.push(edit(`e${i}`, F, i % 2 ? 'y' : 'x', i % 2 ? 'x' : 'y', { replace_all: true }));
  const planned = planOf(lines);
  const stop = new AbortController();
  setImmediate(() => stop.abort());
  assert.equal(await rb.diffOfCall(planned, 'e99', { signal: stop.signal }), undefined);
  assert.equal(await rb.diffOfFile(planned, planned.files.values().next().value, { signal: AbortSignal.abort() }), undefined);
});

// ---------- the figures of the header pill ----------

const op = (file, o, n) => ({ id: 'x', tool: 'Edit', file, edits: [{ o, n, all: false }] });

test('countsOfCall: a Write adds every line; an edit counts what changed after the shared first and last lines are left out', () => {
  assert.deepEqual(rb.countsOfCall({ id: 'w', tool: 'Write', file: F, content: 'a\nb\nc\n' }), { add: 3, del: 0 });
  assert.deepEqual(rb.countsOfCall({ id: 'w', tool: 'Write', file: F, content: '' }), { add: 0, del: 0 }, 'an empty file has no line');
  assert.deepEqual(rb.countsOfCall({ id: 'w', tool: 'Write', file: F, content: 'no break' }), { add: 1, del: 0 });
  assert.deepEqual(rb.countsOfCall(op(F, 'a', 'b')), { add: 1, del: 1 });
  assert.deepEqual(rb.countsOfCall(op(F, 'ctx\nold\nend', 'ctx\nnew1\nnew2\nend')), { add: 2, del: 1 }, 'the context lines are not counted');
  assert.deepEqual(rb.countsOfCall(op(F, 'same\n', 'same\n')), { add: 0, del: 0 }, 'an edit that changes nothing');
  assert.deepEqual(rb.countsOfCall(op(F, 'gone', '')), { add: 0, del: 1 });
  assert.deepEqual(rb.countsOfCall(op(F, '', 'new\nlines')), { add: 2, del: 0 });
  assert.deepEqual(rb.countsOfCall(op(F, 'a\r\nb', 'a\r\nc')), { add: 1, del: 1 }, 'CRLF and LF read alike');
  assert.deepEqual(rb.countsOfCall(op(F, 'ünï\nçode', 'ünï\n日本')), { add: 1, del: 1 }, 'Unicode lines');
  assert.deepEqual(rb.countsOfCall({ id: 'm', tool: 'MultiEdit', file: F, edits: [{ o: 'a', n: 'b', all: false }, { o: 'c', n: 'd\ne', all: true }] }), { add: 3, del: 2 });
});

test('summary and listFiles: per-file figures sum to the pill; failed calls and an empty plan count nothing', () => {
  const lines = [
    write('w1', F, 'one\ntwo\nthree\n'), result('w1', {}, { toolUseResult: { type: 'create' } }),
    edit('e1', F, 'two', 'TWO\nTWO2'),
    edit('e2', path.join(CWD, 'b.txt'), 'x\ny', 'x\nz'),
    edit('bad', path.join(CWD, 'c.txt'), 'q', 'r'), result('bad', { is_error: true }),
  ];
  const planned = planOf(lines);
  const files = rb.listFiles(planned);
  assert.deepEqual(files.map((f) => [f.name, f.added, f.removed]), [['a.txt', 5, 1], ['b.txt', 1, 1]]);
  assert.deepEqual(rb.summary(planned), { files: 2, added: 6, removed: 2 });
  assert.deepEqual(rb.summary(planOf([])), { files: 0, added: 0, removed: 0 });
  assert.equal(rb.summary(planned).added, files.reduce((n, f) => n + f.added, 0));
});

test('summary: a session of thousands of calls is counted in one pass over the records, nothing dropped (limit and limit + 1 around 1,000 files)', () => {
  for (const files of [999, 1000, 1001]) {
    const lines = Array.from({ length: files }, (_, i) => edit(`t${i}`, `f${i}.txt`, 'a', 'b\nc'));
    assert.deepEqual(rb.summary(planOf(lines)), { files, added: 2 * files, removed: files }, String(files));
  }
});
