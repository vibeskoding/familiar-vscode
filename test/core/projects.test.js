'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const projects = require('../../src/core/projects');
const host = require('../../src/core/host');
const model = require('../../src/core/model');
const h = require('./helpers');

test.after(h.cleanup);

const T0 = Date.UTC(2026, 11, 19, 3, 0, 0);
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const custom = (t) => ({ type: 'custom-title', customTitle: t, sessionId: 'x' });
const ai = (t) => ({ type: 'ai-title', aiTitle: t, sessionId: 'x' });
const first = (cwd, text, extra) => h.user(text, { cwd, ...extra });

/** A fake config folder and a helper that writes `<uuid>.jsonl` for a working folder. */
function fixture() {
  const cfg = h.tempDir();
  const write = (cwd, n, lines, mtime = T0) => {
    const file = path.join(cfg, 'projects', model.encodeProjectDir(cwd), `${uuid(n)}.jsonl`);
    h.writeJsonl(file, lines, mtime);
    return file;
  };
  return { cfg, write, src: () => new projects.ProjectsSource({ configDir: cfg }) };
}

const repo = path.join(h.REPO, 'work', 'repo');

test('titlesFromChunk: last of each kind, cut first line tolerated, boundaries', () => {
  const lines = [JSON.stringify(custom('first')), JSON.stringify(ai('a1')), JSON.stringify(h.user('x')), JSON.stringify(custom('second')), JSON.stringify(ai('a2'))];
  assert.deepEqual(projects.titlesFromChunk(lines.join('\n')), { customTitle: 'second', aiTitle: 'a2' });
  assert.deepEqual(projects.titlesFromChunk(lines.slice(0, 2).join('\n')), { customTitle: 'first', aiTitle: 'a1' });
  assert.deepEqual(projects.titlesFromChunk(JSON.stringify(ai('only'))), { customTitle: undefined, aiTitle: 'only' });
  assert.deepEqual(projects.titlesFromChunk(''), { customTitle: undefined, aiTitle: undefined });
  assert.deepEqual(projects.titlesFromChunk(undefined), { customTitle: undefined, aiTitle: undefined });
  const whole = JSON.stringify(custom('日本語 ü 😀'));
  assert.equal(projects.titlesFromChunk(whole).customTitle, '日本語 ü 😀', 'chunk starts exactly at the line start');
  assert.equal(projects.titlesFromChunk(whole.slice(1)).customTitle, undefined, 'one byte into the line: a cut first line is skipped');
  assert.equal(projects.titlesFromChunk(`${whole.slice(10)}\n${JSON.stringify(ai('kept'))}`).aiTitle, 'kept');
  assert.equal(projects.titlesFromChunk(JSON.stringify({ type: 'user', message: { content: 'the word "custom-title" and "ai-title"' } })).customTitle, undefined, 'mentions in text are not records');
  assert.equal(projects.titlesFromChunk('{"type":"custom-title","customTitle":5}').customTitle, undefined, 'wrong type of value');
  assert.equal(projects.titlesFromChunk(JSON.stringify(custom(''))).customTitle, '', 'an emptied title is the last word');
});

test('firstPromptOf: first real prompt, not meta, sidechain, command or reminder echoes', () => {
  const chunk = [
    JSON.stringify({ type: 'last-prompt' }),
    JSON.stringify(h.user('<command-name>/clear</command-name>')),
    JSON.stringify(h.user('<local-command-stdout>ok</local-command-stdout>')),
    JSON.stringify(h.user('<system-reminder>be nice</system-reminder>')),
    JSON.stringify(h.user('meta text', { isMeta: true })),
    JSON.stringify(h.user('side text', { isSidechain: true })),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'out' }] } }),
    JSON.stringify(h.assistant('assistant first')),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: 'Report 日本語 😀' }] } }),
    JSON.stringify(h.user('second prompt')),
  ].join('\n');
  assert.equal(projects.firstPromptOf(chunk), 'Report 日本語 😀');
  assert.equal(projects.firstPromptOf(''), '');
  assert.equal(projects.firstPromptOf(undefined), '');
  assert.equal(projects.firstPromptOf(JSON.stringify(h.assistant('nope'))), '');
  assert.equal(projects.firstPromptOf(`{"type":"user","mess\n${JSON.stringify(h.user('ok'))}`), 'ok', 'a damaged line is skipped');
  assert.equal(projects.firstPromptOf(JSON.stringify(h.user('p'.repeat(5000)))).length, 2000, 'long prompts are clipped');
});

test('list: sessions under the roots with title, first prompt, activity, cwd, end state and file', async () => {
  const f = fixture();
  const sub = path.join(repo, 'pkg', 'api');
  const file = f.write(repo, 1, [first(repo, 'Fix the login bug\nsecond line'), h.assistant('Done.')], T0);
  f.write(sub, 2, [first(sub, 'Add endpoint'), h.assistant('ok'), ai('Endpoint work')], T0 + 1000);
  f.write(path.join(h.REPO, 'work', 'repo2'), 3, [first(path.join(h.REPO, 'work', 'repo2'), 'Sibling with a shared prefix')], T0);
  f.write(path.join(h.REPO, 'elsewhere'), 4, [first(path.join(h.REPO, 'elsewhere'), 'Unrelated')], T0);
  const rows = await f.src().list([repo]);
  assert.deepEqual(rows.map((r) => r.sessionId).sort(), [uuid(1), uuid(2)]);
  const r1 = rows.find((r) => r.sessionId === uuid(1));
  assert.deepEqual(r1, { sessionId: uuid(1), title: 'Fix the login bug', firstPrompt: 'Fix the login bug', lastActivity: T0, cwd: repo, endState: 'done', forkedFrom: [], file });
  const r2 = rows.find((r) => r.sessionId === uuid(2));
  assert.equal(r2.title, 'Endpoint work');
  assert.equal(r2.cwd, sub);
  assert.equal(r2.lastActivity, T0 + 1000);
  const onlySub = await f.src().list([sub]);
  assert.deepEqual(onlySub.map((r) => r.sessionId), [uuid(2)]);
  const both = await f.src().list([repo, path.join(h.REPO, 'elsewhere')]);
  assert.equal(both.length, 3);
});

test('list: title precedence custom > ai > first prompt; last record of each kind wins; end states', async () => {
  const f = fixture();
  f.write(repo, 1, [first(repo, 'prompt one'), ai('ai old'), h.assistant('x'), custom('mine old'), ai('ai new'), custom('mine new')]);
  f.write(repo, 2, [first(repo, 'prompt two'), ai('ai only')]);
  f.write(repo, 3, [first(repo, '<command-name>/x</command-name>'), first(repo, 'real prompt', { isMeta: false })]);
  f.write(repo, 4, [first(repo, 'asks'), { type: 'assistant', cwd: repo, message: { role: 'assistant', content: [{ type: 'tool_use', name: 'AskUserQuestion', input: {} }] } }]);
  f.write(repo, 5, [first(repo, 'unanswered')]);
  const rows = await f.src().list([repo]);
  const by = (n) => rows.find((r) => r.sessionId === uuid(n));
  assert.equal(by(1).title, 'mine new');
  assert.equal(by(2).title, 'ai only');
  assert.equal(by(3).title, 'real prompt');
  assert.equal(by(1).endState, 'done');
  assert.equal(by(4).endState, 'waiting');
  assert.equal(by(5).endState, 'failed');
  assert.equal(by(2).endState, 'failed', 'a user prompt without a reply');
});

test('list: Unicode folders and titles; a title with control characters is shown as one clean line', async () => {
  const f = fixture();
  const uni = path.join(h.REPO, 'work', 'ü-日本語-😀');
  f.write(uni, 1, [first(uni, 'Report café 日本語 😀'), custom('名前 \u001b[31m evil\n\u202etitle')]);
  const rows = await f.src().list([uni]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].cwd, uni);
  assert.equal(rows[0].title, '名前 [31m evil title');
});

test('list: 0-byte, non-UUID, memory, session folders and unreadable names are ignored', async () => {
  const f = fixture();
  const dir = path.join(f.cfg, 'projects', model.encodeProjectDir(repo));
  f.write(repo, 1, [first(repo, 'ok')]);
  f.write(repo, 2, []);
  fs.writeFileSync(path.join(dir, `${uuid(2)}.jsonl`), '');
  fs.writeFileSync(path.join(dir, 'notes.jsonl'), `${JSON.stringify(first(repo, 'not a uuid'))}\n`);
  fs.writeFileSync(path.join(dir, `${uuid(3)}.jsonl.bak`), `${JSON.stringify(first(repo, 'bak'))}\n`);
  fs.mkdirSync(path.join(dir, 'memory'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'memory', 'MEMORY.md'), 'x');
  fs.mkdirSync(path.join(dir, uuid(1), 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(dir, uuid(1), 'subagents', `${uuid(9)}.jsonl`), `${JSON.stringify(first(repo, 'subagent'))}\n`);
  fs.mkdirSync(path.join(dir, `${uuid(4)}.jsonl`));
  const rows = await f.src().list([repo]);
  assert.deepEqual(rows.map((r) => r.sessionId), [uuid(1)]);
  assert.deepEqual(await f.src().list([]), []);
  assert.deepEqual(await f.src().list(undefined), []);
  assert.deepEqual(await f.src().list(['relative/dir', '']), []);
  assert.deepEqual(await new projects.ProjectsSource({ configDir: path.join(f.cfg, 'missing') }).list([repo]), []);
});

test('list: two folders that encode to the same project name are told apart by their recorded cwd', async () => {
  const f = fixture();
  const dashed = path.join(h.REPO, 'work', 'a-b');
  const nested = path.join(h.REPO, 'work', 'a', 'b');
  assert.equal(model.encodeProjectDir(dashed), model.encodeProjectDir(nested), 'the encoding is lossy');
  f.write(dashed, 1, [first(dashed, 'dashed')]);
  f.write(nested, 2, [first(nested, 'nested')]);
  assert.deepEqual((await f.src().list([nested])).map((r) => [r.sessionId, r.cwd]), [[uuid(2), nested]]);
  assert.deepEqual((await f.src().list([dashed])).map((r) => [r.sessionId, r.cwd]), [[uuid(1), dashed]]);
  assert.equal((await f.src().list([dashed, nested])).length, 2);
});

test('list: the same session id in two folders yields the most recent one', async () => {
  const f = fixture();
  const other = path.join(repo, 'sub');
  f.write(repo, 1, [first(repo, 'older copy')], T0);
  f.write(other, 1, [first(other, 'newer copy')], T0 + 5000);
  const rows = await f.src().list([repo]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].firstPrompt, 'newer copy');
});

test('list: prompt and folder beyond the 64 KiB head are found by streaming on', async () => {
  const f = fixture();
  const pad = { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'z'.repeat(70000) }] } };
  f.write(repo, 1, [{ cwd: repo, ...pad }, h.user('prompt after the head', { cwd: repo })]);
  f.write(repo, 2, [pad, h.user('folder and prompt after the head', { cwd: repo })]);
  f.write(repo, 3, [pad, h.assistant('no prompt anywhere'), { type: 'last-prompt', cwd: repo }]);
  const rows = await f.src().list([repo]);
  const by = (n) => rows.find((r) => r.sessionId === uuid(n));
  assert.equal(by(1).firstPrompt, 'prompt after the head');
  assert.equal(by(2).firstPrompt, 'folder and prompt after the head');
  assert.equal(by(3).firstPrompt, '');
  assert.equal(by(3).title, '');
});

/** The sizes of the byte ranges read from transcripts while `fn` runs. */
async function rangesRead(fn) {
  const original = host.readRange;
  const sizes = [];
  host.readRange = async (file, start, end) => {
    sizes.push(Math.min(end, fs.statSync(file).size) - Math.max(0, start));
    return original(file, start, end);
  };
  try {
    await fn();
  } finally {
    host.readRange = original;
  }
  return sizes;
}

test('M4: the 256 KiB tail is enough when it holds a turn; the 4 MiB tail is read only when it holds none', async () => {
  const f = fixture();
  const filler = (n) => Array.from({ length: n }, () => h.assistant('f'.repeat(1000)));
  const noise = (n) => Array.from({ length: n }, (_, i) => ({ type: 'last-prompt', n: i, pad: 'p'.repeat(900) }));
  const file1 = f.write(repo, 1, [first(repo, 'p'), custom('old but custom'), ...filler(400), h.assistant('end')]);
  const file2 = f.write(repo, 2, [first(repo, 'p2'), custom('buried custom'), h.assistant('answer'), ...noise(400)]);
  f.write(repo, 3, [first(repo, 'p3'), ...filler(10), ai('near the end')]);
  const src = f.src();
  let rows;
  const read = await rangesRead(async () => { rows = await src.list([repo]); });
  const by = (n) => rows.find((r) => r.sessionId === uuid(n));
  assert.equal(fs.statSync(file1).size > 262144, true);
  assert.equal(fs.statSync(file2).size > 262144, true);
  assert.equal(by(1).title, 'p', 'a title before the last 256 KiB is not looked for when the end state is known: the first prompt is the title');
  assert.equal(by(1).endState, 'done');
  assert.equal(by(2).title, 'buried custom', 'no turn in the last 256 KiB: the 4 MiB window finds the turn and the title');
  assert.equal(by(2).endState, 'done');
  assert.equal(by(3).title, 'near the end');
  assert.ok(read.filter((n) => n > 262144).length === 1, `exactly one wide read (file 2), sizes: ${read.join(',')}`);
  assert.ok(Math.max(...read.filter((n) => n <= 262144)) <= 262144);
});

test('M4: file scans run at most 8 at a time across all project folders', async () => {
  const f = fixture();
  const folders = ['a', 'b', 'c'].map((n) => path.join(repo, n));
  folders.forEach((cwd, k) => { for (let i = 1; i <= 20; i += 1) f.write(cwd, k * 100 + i, [first(cwd, `p${k}-${i}`)]); });
  const original = host.readHead;
  let running = 0;
  let peak = 0;
  host.readHead = async (...args) => {
    running += 1;
    peak = Math.max(peak, running);
    await new Promise((r) => setTimeout(r, 2));
    try {
      return await original(...args);
    } finally {
      running -= 1;
    }
  };
  let rows;
  try {
    rows = await f.src().list([repo]);
  } finally {
    host.readHead = original;
  }
  assert.equal(rows.length, 60);
  assert.ok(peak > 1 && peak <= 8, `peak ${peak}`);
});

test('the listing has no cap unless a test sets one: every transcript is listed', () => {
  assert.equal(new projects.ProjectsSource({ configDir: '/nonexistent' }).maxFiles, Infinity);
});

test('L-7: the test seam maxFiles keeps the newest transcripts; rows keep a one-line prompt of at most 200 characters', async () => {
  const f = fixture();
  const folders = ['a', 'b', 'c'].map((n) => path.join(repo, n));
  folders.forEach((cwd, k) => { for (let i = 1; i <= 60; i += 1) f.write(cwd, k * 100 + i, [first(cwd, `p${k}-${i}`)], T0 + (i * 3 + k) * 1000); });
  const rows = await new projects.ProjectsSource({ configDir: f.cfg, maxFiles: 100 }).list([repo]);
  assert.equal(rows.length, 100);
  const times = rows.map((r) => r.lastActivity).sort((x, y) => y - x);
  assert.equal(times[0], T0 + (60 * 3 + 2) * 1000);
  assert.equal(times[99], T0 + 83 * 1000, 'only the newest 100 of 180 are listed');
  assert.equal((await new projects.ProjectsSource({ configDir: f.cfg, maxFiles: 180 }).list([repo])).length, 180);
  const g = fixture();
  g.write(repo, 1, [first(repo, `${'long line '.repeat(100)}\nsecond line`)]);
  const row = (await g.src().list([repo]))[0];
  assert.ok(row.firstPrompt.length <= 200 && !row.firstPrompt.includes('\n') && row.firstPrompt.startsWith('long line'));
  assert.ok(row.title.length <= 200);
});

test('B1: sessions whose recorded cwd differs from the root only in case are listed on case-insensitive systems (Windows, macOS)', async () => {
  const f = fixture();
  const lower = path.join(h.REPO, 'work', 'repo');
  const upper = path.join(h.REPO, 'WORK', 'Repo');
  f.write(lower, 1, [first(lower, 'recorded in lower case')]);
  f.write(path.join(lower, 'Sub'), 2, [first(path.join(lower, 'Sub'), 'sub folder')]);
  f.write(path.join(h.REPO, 'work', 'repo2'), 3, [first(path.join(h.REPO, 'work', 'repo2'), 'prefix sibling')]);
  const insensitive = new projects.ProjectsSource({ configDir: f.cfg, platform: 'darwin' });
  const rows = await insensitive.list([upper]);
  assert.deepEqual(rows.map((r) => r.sessionId).sort(), [uuid(1), uuid(2)], 'p2 is still not under p');
  assert.equal(rows.find((r) => r.sessionId === uuid(1)).cwd, lower, 'the row keeps the recorded case');
  assert.equal((await new projects.ProjectsSource({ configDir: f.cfg, platform: 'win32' }).list([upper])).length, 2);
  assert.deepEqual(await new projects.ProjectsSource({ configDir: f.cfg, platform: 'linux' }).list([upper]), [], 'case-sensitive file systems keep exact matching');
  const reverse = fixture();
  reverse.write(upper, 1, [first(upper, 'recorded in upper case')]);
  assert.equal((await new projects.ProjectsSource({ configDir: reverse.cfg, platform: 'darwin' }).list([lower])).length, 1);
});

test('list: cached by (mtime, size); a changed mtime re-reads; a shrunk file is read afresh', async () => {
  const f = fixture();
  const file = f.write(repo, 1, [first(repo, 'p'), custom('AAAA')], T0);
  const src = f.src();
  assert.equal((await src.list([repo]))[0].title, 'AAAA');
  fs.writeFileSync(file, `${JSON.stringify(first(repo, 'p'))}\n${JSON.stringify(custom('BBBB'))}\n`);
  fs.utimesSync(file, T0 / 1000, T0 / 1000);
  assert.equal((await src.list([repo]))[0].title, 'AAAA', 'same mtime and size: served from the cache');
  fs.utimesSync(file, (T0 + 5000) / 1000, (T0 + 5000) / 1000);
  const again = (await src.list([repo]))[0];
  assert.equal(again.title, 'BBBB', 'new mtime: re-read');
  assert.equal(again.lastActivity, T0 + 5000);
  fs.writeFileSync(file, `${JSON.stringify(first(repo, 'p'))}\n${JSON.stringify(custom('C'))}\n`);
  fs.utimesSync(file, (T0 + 9000) / 1000, (T0 + 9000) / 1000);
  assert.equal((await src.list([repo]))[0].title, 'C', 'a smaller file is not an append');
});

test('list: a file that only grew is scanned from the appended bytes only', async () => {
  const f = fixture();
  const file = f.write(repo, 1, [first(repo, 'p'), custom('AAAA'), h.assistant('hi')], T0);
  const src = f.src();
  assert.equal((await src.list([repo]))[0].title, 'AAAA');
  assert.equal((await src.list([repo]))[0].endState, 'done');
  const ino = fs.statSync(file).ino;
  // Rewrite the old bytes in place (same length, same inode) ...
  const fd = fs.openSync(file, 'r+');
  const text = fs.readFileSync(file, 'utf8');
  fs.writeSync(fd, text.replace('AAAA', 'BBBB'), 0);
  fs.closeSync(fd);
  // ... and append a newer title and a turn that did not finish.
  fs.appendFileSync(file, `${JSON.stringify(ai('appended ai'))}\n${JSON.stringify(first(repo, 'next question'))}\n`);
  fs.utimesSync(file, (T0 + 1000) / 1000, (T0 + 1000) / 1000);
  assert.equal(fs.statSync(file).ino, ino);
  const grown = (await src.list([repo]))[0];
  assert.equal(grown.title, 'AAAA', 'the changed old bytes were not re-read: custom title still the cached one');
  assert.equal(grown.endState, 'failed', 'the appended user turn without a reply');
  assert.equal(grown.lastActivity, T0 + 1000);
  assert.equal((await f.src().list([repo]))[0].title, 'BBBB', 'a fresh source reads everything');
});

test('list: appended lines are picked up even when the previous read ended in a half-written line', async () => {
  const f = fixture();
  const file = f.write(repo, 1, [first(repo, 'p')], T0);
  fs.appendFileSync(file, '{"type":"custom-title","customTitle":"Ne');
  fs.utimesSync(file, T0 / 1000, T0 / 1000);
  const src = f.src();
  assert.equal((await src.list([repo]))[0].title, 'p');
  fs.appendFileSync(file, 'w name","sessionId":"x"}\n');
  fs.utimesSync(file, (T0 + 1000) / 1000, (T0 + 1000) / 1000);
  assert.equal((await src.list([repo]))[0].title, 'New name');
});

test('list: a missing prompt is found in appended bytes; new and deleted files show up; caches are pruned', async () => {
  const f = fixture();
  const file = f.write(repo, 1, [{ type: 'last-prompt', cwd: repo }], T0);
  const src = f.src();
  assert.equal((await src.list([repo]))[0].firstPrompt, '');
  fs.appendFileSync(file, `${JSON.stringify(first(repo, 'finally a prompt'))}\n`);
  fs.utimesSync(file, (T0 + 1000) / 1000, (T0 + 1000) / 1000);
  assert.equal((await src.list([repo]))[0].title, 'finally a prompt');
  const second = f.write(repo, 2, [first(repo, 'second')], T0 + 2000);
  assert.equal((await src.list([repo])).length, 2, 'a new file in an already listed folder');
  fs.rmSync(second);
  assert.deepEqual((await src.list([repo])).map((r) => r.sessionId), [uuid(1)]);
  assert.equal(src.files.size, 1, 'the deleted file left the cache');
  await src.list([path.join(h.REPO, 'nowhere')]);
  assert.equal(src.files.size, 0, 'files of folders no longer listed are forgotten');
  assert.equal(src.dirs.size, 0);
});

test('list: concurrent calls with the same roots share one run', async () => {
  const f = fixture();
  f.write(repo, 1, [first(repo, 'p')]);
  const src = f.src();
  const a = src.list([repo]);
  const b = src.list([repo]);
  assert.equal(a, b);
  assert.equal((await a).length, 1);
  const [c, d] = [src.list([repo, repo]), src.list([repo])];
  assert.notEqual(c, d, 'other roots, other run');
  await Promise.all([c, d]);
});

test('list: thousands of transcripts, bounded concurrency, no spread of the big array', async () => {
  const f = fixture();
  const dir = path.join(f.cfg, 'projects', model.encodeProjectDir(repo));
  fs.mkdirSync(dir, { recursive: true });
  const line = `${JSON.stringify(first(repo, 'bulk'))}\n`;
  for (let i = 1; i <= 1500; i += 1) fs.writeFileSync(path.join(dir, `${uuid(i)}.jsonl`), line);
  const rows = await f.src().list([repo]);
  assert.equal(rows.length, 1500);
  assert.ok(rows.every((r) => r.title === 'bulk' && r.cwd === repo));
});

const forkRec = (cwd, parent, extra = {}) => ({ type: 'attachment', cwd, forkedFrom: { sessionId: parent, messageUuid: '11111111-1111-4111-8111-111111111111' }, ...extra });
const interrupt = (cwd) => ({ type: 'user', cwd, message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } });
const MORE = 60000;

test('B2 forkParentsIn: ids from records that carry forkedFrom, distinct, ordered, capped; invalid ids, itself and mentions in text ignored', () => {
  const line = (id) => JSON.stringify(forkRec('/w', id));
  assert.deepEqual(projects.forkParentsIn([line(uuid(1)), line(uuid(1)), line(uuid(2))].join('\n'), uuid(9)), [uuid(1), uuid(2)]);
  assert.deepEqual(projects.forkParentsIn(line(uuid(9)), uuid(9)), [], 'pointing at itself');
  assert.deepEqual(projects.forkParentsIn(line('not-a-uuid'), uuid(9)), [], 'invalid id');
  assert.deepEqual(projects.forkParentsIn(line('../../etc/passwd'), uuid(9)), [], 'path-like id');
  assert.deepEqual(projects.forkParentsIn(JSON.stringify({ type: 'attachment', forkedFrom: 'x' }), uuid(9)), []);
  assert.deepEqual(projects.forkParentsIn(JSON.stringify({ type: 'attachment', forkedFrom: null }), uuid(9)), []);
  assert.deepEqual(projects.forkParentsIn(JSON.stringify({ type: 'attachment', forkedFrom: { sessionId: 5 } }), uuid(9)), []);
  assert.deepEqual(projects.forkParentsIn(JSON.stringify(h.user(`text with "forkedFrom":{"sessionId":"${uuid(1)}"}`)), uuid(9)), [], 'quoted in a prompt');
  assert.deepEqual(projects.forkParentsIn(`${line(uuid(1)).slice(5)}\n${line(uuid(2))}`, uuid(9)), [uuid(2)], 'a cut line is skipped');
  assert.deepEqual(projects.forkParentsIn('', uuid(9)), []);
  assert.deepEqual(projects.forkParentsIn(undefined, uuid(9)), []);
  const many = Array.from({ length: 20 }, (_, i) => line(uuid(100 + i))).join('\n');
  assert.equal(projects.forkParentsIn(many, uuid(9)).length, 8, 'at most 8 parents');
});

test('B2 markRewound: the original gets the newest newer fork; absent, older, self, cyclic and unknown parents change nothing', () => {
  const row = (n, lastActivity, forkedFrom = []) => ({ sessionId: uuid(n), lastActivity, forkedFrom });
  const rew = (rows) => Object.fromEntries(projects.markRewound(rows).filter((r) => r.rewoundTo).map((r) => [r.sessionId, r.rewoundTo]));
  assert.deepEqual(rew([row(1, 10), row(2, 20, [uuid(1)])]), { [uuid(1)]: uuid(2) }, 'present original');
  assert.deepEqual(rew([row(2, 20, [uuid(1)])]), {}, 'original absent');
  assert.deepEqual(rew([row(1, 10), row(2, 20, [uuid(1)]), row(3, 30, [uuid(1)])]), { [uuid(1)]: uuid(3) }, 'several forks: the newest');
  assert.deepEqual(rew([row(1, 10), row(2, 20, [uuid(1)]), row(3, 30, [uuid(2)])]), { [uuid(1)]: uuid(2), [uuid(2)]: uuid(3) }, 'a fork of a fork');
  assert.deepEqual(rew([row(1, 10), row(2, 20, [uuid(1)]), row(3, 30, [uuid(2), uuid(1)])]), { [uuid(1)]: uuid(3), [uuid(2)]: uuid(3) }, 'a fork of a fork that names both ancestors');
  assert.deepEqual(rew([row(1, 10, [uuid(1)])]), {}, 'a chat forked from itself');
  assert.deepEqual(rew([row(1, 30), row(2, 20, [uuid(1)])]), {}, 'the original was used after the fork');
  assert.deepEqual(rew([row(1, 20), row(2, 20, [uuid(1)])]), {}, 'same time is not newer');
  assert.deepEqual(rew([row(1, 10, [uuid(2)]), row(2, 20, [uuid(1)])]), { [uuid(1)]: uuid(2) }, 'a cycle marks at most the older side');
  assert.deepEqual(rew([row(1, 10), row(2, 20, [uuid(7)])]), {}, 'unknown parent');
  assert.deepEqual(projects.markRewound([{ sessionId: uuid(1), lastActivity: 1 }]), [{ sessionId: uuid(1), lastActivity: 1 }], 'rows without forkedFrom pass through');
  assert.deepEqual(projects.markRewound([]), []);
});

test('B2 list: the original of a fork is marked rewoundTo the newer chat, keeps its interrupt end state, and is not hidden', async () => {
  const f = fixture();
  f.write(repo, 1, [first(repo, 'Original'), h.assistant('ok'), first(repo, 'again'), interrupt(repo)], T0);
  f.write(repo, 2, [forkRec(repo, uuid(1)), forkRec(repo, uuid(1), { type: 'user', message: { role: 'user', content: 'Original' } }), h.assistant('new answer', { cwd: repo })], T0 + MORE);
  f.write(repo, 3, [first(repo, 'Unrelated'), h.assistant('ok')], T0 + 2 * MORE);
  const rows = await f.src().list([repo]);
  const by = (n) => rows.find((r) => r.sessionId === uuid(n));
  assert.equal(rows.length, 3, 'nothing is hidden');
  assert.equal(by(1).rewoundTo, uuid(2));
  assert.equal(by(1).endState, 'interrupted');
  assert.equal(model.stateOf(by(1)), 'rewound');
  assert.equal(model.stateWord(by(1)), 'rewound');
  assert.deepEqual(by(2).forkedFrom, [uuid(1)]);
  assert.equal(by(2).rewoundTo, undefined);
  assert.equal(model.stateOf(by(2)), 'done');
  assert.equal(by(3).rewoundTo, undefined);
  assert.equal(model.stateOf(by(3)), 'done');
});

test('B2 list: a fork whose original is absent, an invalid parent id and a self-pointing fork mark nothing; a fork of a fork marks both', async () => {
  const f = fixture();
  f.write(repo, 2, [forkRec(repo, uuid(1)), h.assistant('x', { cwd: repo })], T0 + MORE);
  f.write(repo, 3, [forkRec(repo, 'zzz-not-an-id'), h.assistant('x', { cwd: repo })], T0 + MORE);
  f.write(repo, 4, [forkRec(repo, uuid(4)), h.assistant('x', { cwd: repo })], T0 + MORE);
  const lone = await f.src().list([repo]);
  assert.equal(lone.length, 3);
  assert.ok(lone.every((r) => r.rewoundTo === undefined));
  const g = fixture();
  g.write(repo, 1, [first(repo, 'A'), h.assistant('a')], T0);
  g.write(repo, 2, [forkRec(repo, uuid(1)), h.assistant('b', { cwd: repo })], T0 + MORE);
  g.write(repo, 3, [forkRec(repo, uuid(2)), h.assistant('c', { cwd: repo })], T0 + 2 * MORE);
  const chain = await g.src().list([repo]);
  const by = (n) => chain.find((r) => r.sessionId === uuid(n));
  assert.equal(by(1).rewoundTo, uuid(2));
  assert.equal(by(2).rewoundTo, uuid(3));
  assert.equal(by(3).rewoundTo, undefined);
});

test('B2 list: the fork mark is also found past a 64 KiB head (streamed with the prompt), cached with the file and kept while the file grows', async () => {
  const f = fixture();
  f.write(repo, 1, [first(repo, 'Original'), h.assistant('ok')], T0);
  const big = 'x'.repeat(70000);
  f.write(repo, 2, [{ type: 'attachment', cwd: repo, note: big }, forkRec(repo, uuid(1)), first(repo, 'late prompt'), h.assistant('x', { cwd: repo })], T0 + MORE);
  const src = f.src();
  const rows = await src.list([repo]);
  const fork = rows.find((r) => r.sessionId === uuid(2));
  assert.deepEqual(fork.forkedFrom, [uuid(1)]);
  assert.equal(fork.firstPrompt, 'late prompt');
  assert.equal(rows.find((r) => r.sessionId === uuid(1)).rewoundTo, uuid(2));
  const file3 = f.write(repo, 3, [forkRec(repo, uuid(1)), first(repo, 'p'), h.assistant('x', { cwd: repo })], T0 + 2 * MORE);
  const again = await src.list([repo]);
  assert.equal(again.find((r) => r.sessionId === uuid(1)).rewoundTo, uuid(3));
  const entry = src.files.get(file3);
  fs.appendFileSync(file3, `${JSON.stringify(h.assistant('more', { cwd: repo }))}\n`);
  fs.utimesSync(file3, (T0 + 3 * MORE) / 1000, (T0 + 3 * MORE) / 1000);
  const grown = await src.list([repo]);
  assert.deepEqual(src.files.get(file3).forkedFrom, entry.forkedFrom, 'kept while the file grows');
  assert.equal(grown.find((r) => r.sessionId === uuid(1)).rewoundTo, uuid(3));
});

test('a listing of more than one chunk of rows gives every row once, in the same order cold and warm, with turns of the event loop between chunks', async () => {
  const { write, src } = fixture();
  const total = 620;
  for (let n = 1; n <= total; n += 1) write(repo, n, [first(repo, `prompt ${n}`), h.assistant(`reply ${n}`)], T0 + n * 1000);
  const source = src();
  const cold = await source.list([repo]);
  assert.equal(cold.length, total);
  assert.equal(new Set(cold.map((r) => r.sessionId)).size, total);
  let turns = 0;
  let spinning = true;
  const spin = () => { turns += 1; if (spinning) setImmediate(spin); };
  setImmediate(spin);
  // The row pass of a warm listing has nothing to wait for; the turns of the loop that pass between its first and its last row
  // can only come from the yields between chunks.
  const marks = [];
  const entryFor = source.entryFor.bind(source);
  source.entryFor = (...args) => { marks.push(turns); return entryFor(...args); };
  const warm = await source.list([repo]);
  spinning = false;
  assert.deepEqual(warm, cold, 'the warm listing is the cold one, in the same order');
  assert.equal(marks.length, total);
  assert.ok(marks[total - 1] - marks[0] >= 2, `620 rows are 3 chunks: the loop ran ${marks[total - 1] - marks[0]} times between the first and the last row`);
  assert.deepEqual(cold.map((r) => r.firstPrompt), cold.map((r) => `prompt ${Number(r.sessionId.slice(-12))}`));
  assert.deepEqual(await new projects.ProjectsSource({ configDir: h.tempDir() }).list([repo]), []);
});

test('listAll: the sessions of every folder, whether or not it lies under an open folder; the roots filter of list is unchanged', async () => {
  const { write, src } = fixture();
  const elsewhere = path.join(h.REPO, 'work', 'elsewhere');
  write(repo, 1, [first(repo, 'in repo')]);
  write(elsewhere, 2, [first(elsewhere, 'in another folder')]);
  const source = src();
  assert.deepEqual((await source.list([repo])).map((r) => r.sessionId), [uuid(1)]);
  assert.deepEqual((await src().listAll()).map((r) => r.sessionId).sort(), [uuid(1), uuid(2)]);
});

test('listAll: a transcript without a working folder, a non-transcript name and an empty config folder give no row and no error', async () => {
  const { cfg, write, src } = fixture();
  assert.deepEqual(await src().listAll(), [], 'no projects folder at all');
  write(repo, 3, [{ type: 'summary' }]);
  fs.writeFileSync(path.join(cfg, 'projects', model.encodeProjectDir(repo), 'notes.txt'), 'x');
  assert.deepEqual(await src().listAll(), []);
});

test('listAll: bounded by maxFiles, newest first, and concurrent calls share one run', async () => {
  const { write, src } = fixture();
  for (let n = 1; n <= 5; n += 1) write(repo, n, [first(repo, `s${n}`)], T0 + n * 1000);
  const small = new projects.ProjectsSource({ configDir: src().configDir, maxFiles: 3 });
  assert.deepEqual((await small.listAll()).map((r) => r.sessionId).sort(), [uuid(3), uuid(4), uuid(5)], 'the newest three');
  const source = src();
  const [a, b] = await Promise.all([source.listAll(), source.listAll()]);
  assert.equal(a, b, 'the same run');
});
