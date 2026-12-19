'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { mapCwd, rewriteLine, moveSession } = require('../../src/core/move');
const trash = require('../../src/core/trash');
const model = require('../../src/core/model');
const h = require('./helpers');

test.after(h.cleanup);

const SID = '0b3f1c52-8d4e-4a67-9c21-5e7a1d9f3b48';
const OLD_TIME = new Date(Date.UTC(2026, 10, 2, 3, 4, 5));
const FROM = path.join(h.REPO, 'work', 'repo');
const TO = path.join(h.REPO, 'work', 'target');
const never = () => false;
const win = path.win32;

const buf = (text) => Buffer.from(text, 'utf8');
const rewrite = (text, from = '/w/repo', to = '/w/other', p = path.posix) => rewriteLine(buf(text), from, to, p);

/** Every file below `dir` as `relative path -> content`, sorted by path. */
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p).split(path.sep).join('/')] = fs.readFileSync(p).toString('latin1');
    }
  };
  walk(dir);
  return out;
}

/** A config folder with the session's transcript and side folder under the project folder of FROM. */
function fixture({ lines, side = true, raw } = {}) {
  const cfg = h.tempDir();
  const enc = model.encodeProjectDir(FROM);
  const dir = path.join(cfg, 'projects', enc);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${SID}.jsonl`);
  fs.writeFileSync(file, raw !== undefined ? raw : lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n', { mode: 0o600 });
  fs.utimesSync(file, OLD_TIME, OLD_TIME);
  if (side) {
    fs.mkdirSync(path.join(dir, SID, 'subagents'), { recursive: true });
    fs.mkdirSync(path.join(dir, SID, 'tool-results'), { recursive: true });
    fs.writeFileSync(path.join(dir, SID, 'subagents', 'a.jsonl'), '{"sub":"agent"}\n');
    fs.writeFileSync(path.join(dir, SID, 'tool-results', 'r.txt'), '0123456789');
  }
  const target = path.join(cfg, 'projects', model.encodeProjectDir(TO));
  return { cfg, enc, dir, file, target, newFile: path.join(target, `${SID}.jsonl`) };
}

const run = (f, extra = {}) => moveSession({ configDir: f.cfg, sessionId: SID, from: FROM, to: TO, isRunning: never, title: 'Fix the login bug', ...extra });

const RECORDS = [
  { type: 'summary', summary: 'no folder here' },
  { type: 'user', cwd: FROM, message: { role: 'user', content: 'hello' } },
  { type: 'assistant', cwd: path.join(FROM, 'src', 'deep'), message: { role: 'assistant', content: [{ type: 'text', text: 'hi' }] } },
  { type: 'user', cwd: `${FROM}2`, message: { role: 'user', content: 'a sibling folder with the same prefix' } },
  { type: 'user', cwd: path.join(h.REPO, 'elsewhere'), message: { role: 'user', content: 'another folder' } },
];

// ---------- mapCwd ----------

test('mapCwd: equal and below the source map to the target; siblings, parents and look-alikes do not', () => {
  const m = (value, p = path.posix) => mapCwd(value, '/w/repo', '/w/target', p);
  assert.equal(m('/w/repo'), '/w/target');
  assert.equal(m('/w/repo/'), '/w/target', 'a trailing separator is the same folder');
  assert.equal(m('/w/repo/src'), '/w/target');
  assert.equal(m('/w/repo/src/deep/er'), '/w/target');
  assert.equal(m('/w/repo2'), '/w/repo2', 'same prefix, different folder');
  assert.equal(m('/w/repo-old/x'), '/w/repo-old/x');
  assert.equal(m('/w'), '/w', 'the parent stays');
  assert.equal(m('/w/repo/../repo2'), '/w/repo/../repo2', 'a dot-dot escape is not below the source');
  assert.equal(m('/w/Repo'), '/w/Repo', 'POSIX paths are case-sensitive');
  assert.equal(m('src/deep'), 'src/deep', 'a relative value is left alone');
  assert.equal(m(''), '');
  for (const v of [undefined, null, 5, true, {}, ['/w/repo']]) assert.equal(m(v), v, `${JSON.stringify(v)} is not a path`);
});

test('mapCwd: Unicode folders', () => {
  assert.equal(mapCwd('/w/répo/日本', '/w/répo', '/w/目標 🚀', path.posix), '/w/目標 🚀');
  assert.equal(mapCwd('/w/répo2', '/w/répo', '/w/x', path.posix), '/w/répo2');
});

test('mapCwd: Windows paths (path.win32), either separator, any letter case', () => {
  const m = (value) => mapCwd(value, 'C:\\w\\repo', 'D:\\target', win);
  assert.equal(m('C:\\w\\repo'), 'D:\\target');
  assert.equal(m('C:\\w\\repo\\src'), 'D:\\target');
  assert.equal(m('c:\\W\\REPO\\Src'), 'D:\\target', 'Windows folders compare without case');
  assert.equal(m('C:/w/repo/src'), 'D:\\target', 'forward slashes are the same folder');
  assert.equal(m('C:\\w\\repo2'), 'C:\\w\\repo2');
  assert.equal(m('D:\\w\\repo'), 'D:\\w\\repo', 'another drive');
  assert.equal(m('\\w\\repo'), '\\w\\repo', 'a rooted path without a drive is not absolute');
});

// ---------- rewriteLine ----------

test('rewriteLine: only the bytes of the top-level cwd change', () => {
  const line = '{"type":"user","message":{"content":"caf\\u00e9 \\"cwd\\":\\"/w/repo\\""},"n":1.0,"big":12345678901234567890,"cwd":"/w/repo","tail":[1, 2]}';
  const out = rewrite(line).toString('utf8');
  assert.equal(out, line.replace('"cwd":"/w/repo"', '"cwd":"/w/other"'));
});

test('rewriteLine: a line without a cwd, or with a nested one only, is returned as the very same Buffer', () => {
  for (const text of ['{"type":"summary","summary":"x"}', '{"a":{"cwd":"/w/repo"},"b":1}', '{"a":[{"cwd":"/w/repo"}]}', '{"text":"\\"cwd\\":\\"/w/repo\\""}']) {
    const line = buf(text);
    assert.equal(rewriteLine(line, '/w/repo', '/w/other', path.posix), line, text);
  }
});

test('rewriteLine: a nested cwd stays, whichever side of the top-level key it is on', () => {
  assert.equal(rewrite('{"cwd":"/w/repo","x":{"cwd":"/w/repo"}}').toString(), '{"cwd":"/w/other","x":{"cwd":"/w/repo"}}');
  assert.equal(rewrite('{"x":{"cwd":"/w/repo"},"y":["cwd","/w/repo"],"cwd":"/w/repo/sub"}').toString(), '{"x":{"cwd":"/w/repo"},"y":["cwd","/w/repo"],"cwd":"/w/other"}');
});

test('rewriteLine: spacing, an escaped key name and duplicate keys follow JSON.parse (the last one wins)', () => {
  assert.equal(rewrite('{ "cwd" : "/w/repo" }').toString(), '{ "cwd" : "/w/other" }');
  assert.equal(rewrite('{"cwd":"/elsewhere","c\\u0077d":"/w/repo"}').toString(), '{"cwd":"/elsewhere","c\\u0077d":"/w/other"}');
  assert.equal(rewrite('{"cwd":"/elsewhere","cwd":"/w/repo"}').toString(), '{"cwd":"/elsewhere","cwd":"/w/other"}');
  const keep = buf('{"cwd":"/w/repo","cwd":"/elsewhere"}');
  assert.equal(rewriteLine(keep, '/w/repo', '/w/other', path.posix), keep, 'the last value is outside the source');
});

test('rewriteLine: a value that is not a string, a line that is not JSON and a non-object are copied as they are', () => {
  for (const text of ['{"cwd":5}', '{"cwd":null}', '{"cwd":["/w/repo"]}', '{"cwd":"/w/repo"', '{"cwd":"/w/repo"}}', 'not json "cwd"', '["cwd"]', '"cwd"', '', '{"cwd":"/w/repo","x":}']) {
    const line = buf(text);
    assert.equal(rewriteLine(line, '/w/repo', '/w/other', path.posix), line, text);
  }
});

test('rewriteLine: a carriage return before the line break is kept; Unicode and Windows targets are escaped as JSON', () => {
  assert.equal(rewrite('{"cwd":"/w/repo"}\r').toString(), '{"cwd":"/w/other"}\r');
  const out = rewrite('{"cwd":"/w/répo/日本"}', '/w/répo', '/w/目標 🚀/"q"').toString();
  assert.equal(JSON.parse(out).cwd, '/w/目標 🚀/"q"');
  const winOut = rewriteLine(buf('{"cwd":"C:\\\\w\\\\repo\\\\sub"}'), 'C:\\w\\repo', 'D:\\target dir', win).toString();
  assert.equal(winOut, '{"cwd":"D:\\\\target dir"}');
  assert.equal(JSON.parse(winOut).cwd, 'D:\\target dir');
});

// ---------- moveSession ----------

test('moveSession: the copy has every cwd mapped, the side folder, the original times and mode; the originals are in the trash', async () => {
  const f = fixture({ lines: [...RECORDS, '{"cwd":"/broken', '{"cwd":5}'] });
  const before = fs.statSync(f.file);
  const wholeRead = () => { throw new Error('the transcript must be streamed, not read whole'); };
  const fsImpl = { ...fs, readFile: wholeRead, readFileSync: wholeRead, promises: { ...fs.promises, readFile: wholeRead } };
  const done = await run(f, { fsImpl, now: Date.UTC(2026, 11, 19, 3, 54, 7) });
  const copied = fs.readFileSync(f.newFile, 'utf8').split('\n');
  assert.equal(copied.pop(), '', 'the final line break is kept');
  assert.deepEqual(copied.map((l) => { try { return JSON.parse(l).cwd; } catch { return 'malformed'; } }),
    [undefined, TO, TO, `${FROM}2`, path.join(h.REPO, 'elsewhere'), 'malformed', 5]);
  assert.equal(copied[0], JSON.stringify(RECORDS[0]), 'a record without cwd is byte for byte the same');
  assert.equal(copied[5], '{"cwd":"/broken', 'a malformed line is copied verbatim');
  assert.deepEqual([done.lines, done.rewritten, done.sideFolder, done.target], [7, 2, true, f.newFile]);
  assert.equal(fs.statSync(f.newFile).mtimeMs, before.mtimeMs, 'last activity does not move');
  if (process.platform !== 'win32') assert.equal(fs.statSync(f.newFile).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(path.join(f.target, SID, 'subagents', 'a.jsonl'), 'utf8'), '{"sub":"agent"}\n');
  assert.equal(fs.readFileSync(path.join(f.target, SID, 'tool-results', 'r.txt'), 'utf8'), '0123456789');
  assert.equal(fs.existsSync(f.file), false, 'the original transcript left its folder');
  assert.equal(fs.existsSync(path.join(f.dir, SID)), false, 'and so did its side folder');
  assert.equal(fs.existsSync(`${f.newFile}.tmp`), false, 'no temporary file stays');
  const [entry] = await trash.listTrash({ configDir: f.cfg });
  assert.deepEqual([entry.sessionId, entry.cwd, entry.title, entry.dir], [SID, FROM, 'Fix the login bug', done.trashDir]);
  assert.deepEqual(entry.items.map((i) => i.kind), ['transcript', 'sessionDir']);
  assert.equal(fs.readFileSync(path.join(done.trashDir, 'projects', f.enc, `${SID}.jsonl`), 'utf8').split('\n')[1], JSON.stringify(RECORDS[1]), 'the trashed original is untouched');
});

test('moveSession: Restore Deleted Session brings the original back next to the new copy', async () => {
  const f = fixture({ lines: RECORDS });
  const original = fs.readFileSync(f.file);
  await run(f);
  const [entry] = await trash.listTrash({ configDir: f.cfg });
  await trash.restore(entry, { configDir: f.cfg });
  assert.deepEqual(fs.readFileSync(f.file), original);
  assert.equal(fs.existsSync(f.newFile), true);
});

test('moveSession: a session without a side folder moves only its transcript', async () => {
  const f = fixture({ lines: RECORDS, side: false });
  const done = await run(f);
  assert.equal(done.sideFolder, false);
  assert.equal(fs.existsSync(path.join(f.target, SID)), false);
  const [entry] = await trash.listTrash({ configDir: f.cfg });
  assert.deepEqual(entry.items.map((i) => i.kind), ['transcript']);
});

test('moveSession: records across read chunks, a line over 1 MiB, CRLF and a missing final line break all survive', async () => {
  const many = Array.from({ length: 4000 }, (_, i) => JSON.stringify({ type: 'user', n: i, cwd: i % 2 ? FROM : path.join(FROM, 'sub'), pad: 'é'.repeat(i % 97) }));
  const huge = JSON.stringify({ type: 'user', blob: 'x'.repeat(3 * 1024 * 1024), cwd: FROM });
  const raw = `${many.join('\n')}\n${huge}\r\n${JSON.stringify({ cwd: FROM, last: true })}`;
  const f = fixture({ raw, side: false });
  const done = await run(f);
  const lines = fs.readFileSync(f.newFile, 'utf8').split('\n');
  assert.equal(lines.length, 4002, 'no line was dropped, however long');
  assert.equal(done.lines, 4002);
  assert.equal(done.rewritten, 4002);
  assert.ok(lines.slice(0, 4000).every((l, i) => JSON.parse(l).cwd === TO && JSON.parse(l).n === i));
  assert.equal(lines[4000], huge.replace(JSON.stringify(FROM), JSON.stringify(TO)) + '\r');
  assert.equal(lines[4001], JSON.stringify({ cwd: TO, last: true }), 'no line break was added after the last line');
});

test('moveSession: an empty transcript moves too', async () => {
  const f = fixture({ raw: '', side: false });
  const done = await run(f);
  assert.deepEqual([done.lines, done.rewritten, fs.statSync(f.newFile).size], [0, 0, 0]);
});

test('moveSession: a transcript that is not UTF-8 text outside the changed cwd keeps its other bytes', async () => {
  const f = fixture({ raw: '', side: false });
  const bytes = Buffer.concat([Buffer.from('{"cwd":"'), Buffer.from(FROM), Buffer.from('","raw":"'), Buffer.from([0x41, 0x42]), Buffer.from('"}\n'), Buffer.from([0xff, 0xfe, 0x0a])]);
  fs.writeFileSync(f.file, bytes);
  await run(f);
  const out = fs.readFileSync(f.newFile);
  assert.deepEqual(out.subarray(out.length - 3), Buffer.from([0xff, 0xfe, 0x0a]), 'a line that is not text is copied byte for byte');
});

test('moveSession: the target already has the transcript -> EEXIST and nothing changed', async () => {
  const f = fixture({ lines: RECORDS });
  fs.mkdirSync(f.target, { recursive: true });
  fs.writeFileSync(f.newFile, 'already here\n');
  const before = snapshot(f.cfg);
  await assert.rejects(() => run(f), { code: 'EEXIST' });
  assert.deepEqual(snapshot(f.cfg), before);
  assert.equal(fs.existsSync(path.join(f.cfg, 'trash')), false);
});

test('moveSession: the target already has the side folder, or a leftover temporary file -> EEXIST and nothing changed', async () => {
  const f = fixture({ lines: RECORDS });
  fs.mkdirSync(path.join(f.target, SID), { recursive: true });
  fs.writeFileSync(path.join(f.target, SID, 'mine.txt'), 'mine');
  let before = snapshot(f.cfg);
  await assert.rejects(() => run(f), { code: 'EEXIST' });
  assert.deepEqual(snapshot(f.cfg), before);
  fs.rmSync(path.join(f.target, SID), { recursive: true });
  fs.writeFileSync(`${f.newFile}.tmp`, 'a leftover of another run');
  before = snapshot(f.cfg);
  await assert.rejects(() => run(f), { code: 'EEXIST' });
  assert.deepEqual(snapshot(f.cfg), before, 'a file this call did not create is never removed');
});

test('moveSession: a running session is refused before anything is written, and again right before the originals move', async () => {
  const f = fixture({ lines: RECORDS });
  const before = snapshot(f.cfg);
  await assert.rejects(() => run(f, { isRunning: () => true }), { code: 'ERUNNING' });
  assert.deepEqual(snapshot(f.cfg), before);
  assert.equal(fs.existsSync(f.target), false, 'not even the target folder was created');
  const answers = [false, true];
  await assert.rejects(() => run(f, { isRunning: async () => answers.shift() }), { code: 'ERUNNING' });
  assert.deepEqual(snapshot(f.cfg), before, 'it started running meanwhile: the new copy is removed, the originals stay');
  assert.equal(fs.existsSync(path.join(f.cfg, 'trash')), false);
});

test('moveSession: a failing side-folder copy removes every new file and leaves the originals', async () => {
  const f = fixture({ lines: RECORDS });
  const before = snapshot(f.cfg);
  let copied = 0;
  const cp = async (...args) => {
    copied += 1;
    if (copied > 1) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    return fs.promises.cp(...args);
  };
  const fsImpl = { ...fs, promises: { ...fs.promises, cp } };
  await assert.rejects(() => run(f, { fsImpl }), { code: 'ENOSPC' });
  assert.equal(copied, 2, 'the second entry failed after the first was copied');
  assert.deepEqual(snapshot(f.cfg), before);
  assert.equal(fs.existsSync(path.join(f.target, SID)), false, 'the half-copied side folder is gone');
  assert.equal(fs.existsSync(f.newFile), false);
});

test('moveSession: a failing read removes the temporary file it created', async () => {
  const f = fixture({ lines: RECORDS });
  const before = snapshot(f.cfg);
  const fsImpl = { ...fs, createReadStream: () => fs.createReadStream(path.join(f.cfg, 'no-such-file')) };
  await assert.rejects(() => run(f, { fsImpl }), { code: 'ENOENT' });
  assert.deepEqual(snapshot(f.cfg), before);
});

test('moveSession: the transcript is not where the source folder says -> ENOENT', async () => {
  const f = fixture({ lines: RECORDS });
  await assert.rejects(() => moveSession({ configDir: f.cfg, sessionId: SID, from: path.join(h.REPO, 'work', 'nowhere'), to: TO, isRunning: never }), { code: 'ENOENT' });
});

test('moveSession: two folders that share one project folder, and bad arguments, are refused', async () => {
  const f = fixture({ lines: RECORDS });
  const args = { configDir: f.cfg, sessionId: SID, from: FROM, to: TO, isRunning: never };
  await assert.rejects(() => moveSession({ ...args, to: FROM }), { code: 'ESAME' });
  await assert.rejects(() => moveSession({ ...args, to: path.join(h.REPO, 'work.repo') }), { code: 'ESAME' }, 'every non-alphanumeric character encodes to a dash');
  await assert.rejects(() => moveSession({ ...args, sessionId: '../x' }), /valid session id/);
  await assert.rejects(() => moveSession({ ...args, from: 'relative/dir' }), /absolute/);
  await assert.rejects(() => moveSession({ ...args, to: undefined }), /absolute/);
  await assert.rejects(() => moveSession({ ...args, configDir: 'cfg' }), /absolute/);
  await assert.rejects(() => moveSession({ ...args, isRunning: undefined }), TypeError);
  assert.equal(fs.existsSync(f.newFile), false);
});

test('moveSession: a target project folder that is a link out of the config folder is refused', { skip: process.platform === 'win32' }, async () => {
  const f = fixture({ lines: RECORDS });
  const outside = h.tempDir();
  fs.symlinkSync(outside, f.target, 'dir');
  await assert.rejects(() => run(f), { code: 'EOUTSIDE' });
  assert.deepEqual(fs.readdirSync(outside), [], 'nothing was written outside');
  assert.equal(fs.existsSync(f.file), true, 'the original stays');
});
