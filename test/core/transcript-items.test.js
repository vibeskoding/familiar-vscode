'use strict';
const test = require('node:test');
const { planKey } = require('../../src/core/plan-review');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { TranscriptSession, resolveTranscript, estimateHeight, MAX_WINDOW, MAX_PARSED_PROMPT_BYTES } = require('../../src/core/transcript-session');
const { RENDER_CAP } = require('../../src/core/transcript-index');
const { MAX_FIELD, failure } = require('../../src/core/transcript-items');
const { summarize } = require('../../src/core/tool-summary');
const { copy } = require('../../src/core/panel-copy');
const { Transcript, SESSION } = require('./transcript-fixture');
const { tempDir, cleanup } = require('./helpers');

/** Longer than the 200,000 characters that were once the cut. */
const LONG_TEXT = 200005;

test.after(cleanup);

/** The session folder and a path below it, as this platform writes them (`shown` is relative to the folder). */
const REPO = path.resolve('/w/repo');
const inRepo = (...parts) => path.join(REPO, ...parts);

async function sessionOf(t, cwd = REPO) {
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
  assert.deepEqual([u.k, u.text, u.images], ['user', 'look', 1]);
  assert.equal(typeof u.ts, 'number');
  assert.deepEqual([a.k, a.md, a.last, a.id], ['assistant', '**done**', 2, reply]);
});

test('a long text is sent whole, and Copy gets all of it (no cut, owner rule)', async () => {
  const long = 'é'.repeat(LONG_TEXT);
  const t = new Transcript();
  t.user('q');
  t.text(long);
  const { s } = await sessionOf(t);
  const a = (await all(s))[1];
  assert.deepEqual([a.md === long, a.cut], [true, undefined]);
  assert.equal(await s.textOf(1), long);
  assert.equal(await s.textOf(0), 'q');
});

test('tools: rows by kind with file, range, counts, body and state (read, edit with patch, write, command, search, fetch, agent, message)', async () => {
  const t = new Transcript();
  t.user('go');
  const r = t.tool('Read', { file_path: inRepo('src', 'a.js'), offset: 10, limit: 5 });
  t.result(r.id, 'x');
  const e = t.tool('Edit', { file_path: inRepo('src', 'a.js'), old_string: 'a', new_string: 'b' });
  t.result(e.id, 'ok', { extra: { toolUseResult: { structuredPatch: [{ oldStart: 4, newStart: 4, lines: [' c', '-a', '+b', ' d'] }] } } });
  const w = t.tool('Write', { file_path: inRepo('n.txt'), content: 'l1\nl2\n' });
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
  assert.deepEqual(rows[0].file, { name: 'a.js', path: inRepo('src', 'a.js'), shown: path.join('src', 'a.js') });
  assert.deepEqual(rows[0].range, { from: 10, to: 14 });
  assert.equal(rows[0].body, undefined, 'a read row has no body');
  assert.deepEqual([rows[1].add, rows[1].del, rows[1].open, rows[1].body.rows[1].n], [1, 1, true, 5]);
  assert.deepEqual([rows[2].add, rows[2].body.rows.length], [2, 2]);
  assert.deepEqual([rows[3].desc, rows[3].lines, rows[3].body.cmd, rows[3].body.out, rows[3].open], ['Run tests', 2, 'npm test', 'ok\n1 passing\n', false]);
  assert.equal(rows[4].lines, 3);
  assert.equal(rows[5].desc, 'https://example.test/x');
  assert.deepEqual([rows[6].desc, rows[6].tally], ['explore: Find it', { tokens: 221700, tools: 4, ms: 10000 }]);
  assert.deepEqual([rows[7].body, rows[7].queued], [{ t: 'msg', to: 'reviewer', text: 'Please look', textCut: false, reply: 'queued' }, true]);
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
  assert.equal(await s.resultOf(0, 0), 'go', 'a user entry answers with its whole text (Show the full message)');
});

test('failure: a hook refusal is blocked with the hook text and event, a declined call is stopped, any other error is failed', () => {
  assert.deepEqual(failure('PreToolUse:Bash hook blocking error from command: "check.sh": No force push'), { state: 'blocked', event: 'PreToolUse:Bash', text: 'No force push' });
  assert.deepEqual(failure('[Request interrupted by user for tool use]'), { state: 'stopped' });
  assert.deepEqual(failure("The user doesn't want to proceed with this tool use."), { state: 'stopped', rejected: true });
  for (const words of ["The user doesn't want to proceed with this tool use.", "doesn't want to proceed", 'The user rejected the request', 'The change was rejected by the user']) {
    assert.deepEqual(failure(`Exit code 1\n${words}`), { state: 'failed' }, `a command that ran and printed: ${words}`);
  }
  for (const words of ['The user rejected the request', 'The change was rejected by the user']) assert.deepEqual(failure(words), { state: 'failed' }, `not the CLI's sentence: ${words}`);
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
  assert.deepEqual([rows[0].state, rows[0].hook, rows[0].open], ['blocked', { event: 'PreToolUse:Bash', text: 'Not allowed', cut: false }, true]);
  assert.deepEqual([rows[1].state, rows[1].open], ['failed', false]);
});

test('a failed Edit, Write or Read gives its reason and no figures; a declined Edit keeps its proposal without figures; a good one is unchanged', async () => {
  const t = new Transcript();
  t.user('go');
  const edit = { file_path: '/w/repo/a.js', old_string: 'a', new_string: 'b\nc' };
  const calls = [['Edit', edit, '<tool_use_error>String to replace not found in file.</tool_use_error>'], ['Write', { file_path: '/w/repo/b.js', content: 'x\ny' }, 'EACCES: permission denied'], ['Read', { file_path: '/w/repo/no.js' }, 'File does not exist.'], ['Read', { file_path: '/w/repo/no.js' }, '']];
  for (const [name, input, why] of calls) t.result(t.tool(name, input).id, why, { isError: true });
  t.result(t.tool('Edit', edit).id, "The user doesn't want to proceed with this tool use.", { isError: true });
  t.result(t.tool('Edit', edit).id, 'The file has been updated.');
  const { s } = await sessionOf(t);
  const rows = (await all(s))[1].rows;
  assert.deepEqual(rows.slice(0, 3).map((r) => [r.state, r.body, r.open, r.add, r.del]), ['String to replace not found in file.', 'EACCES: permission denied', 'File does not exist.'].map((out) => ['failed', { t: 'out', out, outCut: false }, true, undefined, undefined]));
  assert.deepEqual([rows[3].state, rows[3].body], ['failed', undefined], 'no reason, nothing to open');
  assert.deepEqual([rows[4].state, rows[4].rejected, rows[4].body.t, rows[4].add, rows[4].del], ['stopped', true, 'diff', undefined, undefined]);
  assert.deepEqual([rows[5].state, rows[5].body.t, rows[5].add, rows[5].del], ['done', 'diff', 2, 1]);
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
  assert.ok(Number.isFinite(c1.ts) && c1.ts > 0, 'the boundary record time travels with the item for the divider label');
});

test('an unsupported record and a large item are rows; the rest of the transcript still draws', async () => {
  const t = new Transcript();
  t.user('a');
  t.raw({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'brand-new-block' }] } });
  t.text('x'.repeat(MAX_PARSED_PROMPT_BYTES));
  t.text('after');
  const { s } = await sessionOf(t);
  const items = await all(s);
  assert.deepEqual(items.map((i) => i.k), ['user', 'unsupported', 'large', 'assistant']);
  assert.equal(items[1].type, 'assistant');
  assert.ok(items[2].size > MAX_PARSED_PROMPT_BYTES);
  assert.equal(s.isLarge(2), true);
  assert.equal((await s.locationOf(2)).line, 3, 'Open: the line of the large record in the session file');
});

test('an API error record is an error row', async () => {
  const t = new Transcript();
  t.user('a');
  t.add('assistant', { message: { role: 'assistant', content: [{ type: 'text', text: 'API Error: 529 overloaded' }] } }, { flags: { isApiErrorMessage: true } });
  const { s } = await sessionOf(t);
  assert.deepEqual((await all(s))[1], { i: 1, id: s.index.idOf(1), from: s.index.idOf(1), k: 'error', text: 'API Error: 529 overloaded' });
});

test('a stop marker is an interrupted item; the same words inside a longer prompt, or with an image, stay a prompt', async () => {
  const t = new Transcript();
  t.user('a');
  t.user('[Request interrupted by user]');
  t.user('[Request interrupted by user for tool use]');
  t.user('[Request interrupted by user] and then what');
  t.user('Why does it say [Request interrupted by user]?');
  const { s } = await sessionOf(t);
  const items = await all(s);
  assert.deepEqual(items.map((i) => i.k), ['user', 'interrupted', 'interrupted', 'user', 'user']);
  assert.equal(items[1].text, undefined);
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
  assert.equal(estimateHeight('compact', 0, 1), 40);
  // A tool group: its header and one row per call pair, on the 24 row pitch.
  assert.equal(estimateHeight('tools', 0, 4) - estimateHeight('tools', 0, 2), 24);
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

test('setFile restarts the index; the same file keeps it; it waits for a window in flight (TL F-6)', async () => {
  const t = new Transcript();
  t.user('a');
  const { s, file } = await sessionOf(t);
  const epoch = s.epoch;
  await s.setFile(file);
  assert.equal(s.epoch, epoch);
  const pending = s.window(0, 1);
  const moved = s.setFile(`${file}.other`);
  assert.equal((await pending).items.length, 1, 'the window already asked for is answered from the old index');
  await moved;
  assert.equal(s.epoch, epoch + 1);
  assert.equal(s.size, 0);
});

// ---------- fix round ----------

const { MAX_ENTRY_RECORDS, MAX_STUBS, MAX_FIELD: FIELD } = require('../../src/core/transcript-items');
const { LARGE_PAGE_BYTES } = require('../../src/core/transcript-session');

test('shell mode: a command and its output are one user-initiated item, stdout and stderr kept apart, the command exact, nothing from a model tool call', async () => {
  const t = new Transcript();
  t.user('before');
  t.add('user', { message: { role: 'user', content: '<bash-input> ls -la</bash-input>' }, promptId: 'p1', rowSource: 'local' });
  t.add('user', { message: { role: 'user', content: '<bash-stdout>total 0\nfile\n</bash-stdout><bash-stderr>warn: x\n</bash-stderr>' }, promptId: 'p1', rowSource: 'local' });
  t.text('the model answers');
  const { s } = await sessionOf(t);
  const items = await all(s);
  assert.deepEqual(items.map((i) => i.k), ['user', 'shell', 'assistant']);
  const shell = items[1];
  assert.deepEqual([shell.command, shell.stdout, shell.stderr, shell.stdoutLines, shell.stderrLines, shell.pending], [' ls -la', 'total 0\nfile\n', 'warn: x\n', 2, 1, false]);
  assert.equal('rows' in shell, false, 'not a tool group');
  assert.equal(await s.resultOf(1, 0), 'total 0\nfile\n');
  assert.equal(await s.resultOf(1, 1), 'warn: x\n');
  assert.equal(await s.resultOf(1, 2), '');
});

test('shell mode: a command that did not run has its reason as the output, and no message of its own', async () => {
  const refused = 'Command failed: Working directory "/w/gone" no longer exists, so this command was not run.';
  const t = new Transcript();
  t.add('user', { message: { role: 'user', content: '<bash-input>make</bash-input>' }, promptId: 'p1', rowSource: 'local' });
  t.add('user', { message: { role: 'user', content: `<bash-stderr>${refused}</bash-stderr>` }, promptId: 'p1', rowSource: 'local' });
  const items = await all((await sessionOf(t)).s);
  assert.deepEqual(items.map((i) => [i.k, i.command, i.stdout, i.stderr, i.pending]), [['shell', 'make', '', refused, false]]);
});

test('shell mode: records of different commands are not paired, a command still running is pending, an empty part stays empty', async () => {
  const t = new Transcript();
  t.add('user', { message: { role: 'user', content: '<bash-input>one</bash-input>' }, promptId: 'a' });
  t.add('user', { message: { role: 'user', content: '<bash-stdout>out</bash-stdout><bash-stderr></bash-stderr>' }, promptId: 'b' });
  t.add('user', { message: { role: 'user', content: '<bash-input>two</bash-input>' }, promptId: 'c' });
  const { s } = await sessionOf(t);
  const items = await all(s);
  assert.deepEqual(items.map((i) => [i.k, i.pending, i.command, i.stdout]), [['shell', true, 'one', ''], ['shell', false, '', 'out'], ['shell', true, 'two', '']]);
  assert.equal(items[1].stderr, '');
});

test('shell mode: escapes and bidi characters in the command and the output are visible tokens, markup stays text, long output is cut with the full text on request', async () => {
  const t = new Transcript();
  t.add('user', { message: { role: 'user', content: '<bash-input>echo \u202eevil</bash-input>' } });
  t.add('user', { message: { role: 'user', content: `<bash-stdout>\u001b[31m<img src=x onerror=alert(1)>\u001b[0m${'o'.repeat(FIELD + 10)}</bash-stdout><bash-stderr></bash-stderr>` } });
  const { s } = await sessionOf(t);
  const [shell] = await all(s);
  assert.equal(shell.command, 'echo <U+202E>evil');
  assert.ok(shell.stdout.startsWith('<U+001B>[31m<img src=x onerror=alert(1)><U+001B>[0m'), 'visible escapes, markup as text');
  assert.equal(shell.stdoutCut, true);
  assert.ok(shell.stdout.length <= FIELD);
  assert.ok((await s.resultOf(0, 0)).length > FIELD);
  assert.doesNotMatch(await s.resultOf(0, 0), /\u001b/);
});

test('a user message that only looks like shell mode (extra text, a tag inside) stays an ordinary prompt', async () => {
  const t = new Transcript();
  t.user('<bash-input>ls</bash-input> and more');
  t.user('<bash-input><bash-input>ls</bash-input></bash-input>');
  const { s } = await sessionOf(t);
  assert.deepEqual((await all(s)).map((i) => i.k), ['user', 'user']);
});

test('appsec F-6: file names, paths, descriptions, commands, output, hook text and diff lines show bidi and control characters as tokens; the real path still opens', async () => {
  const t = new Transcript();
  t.user('go');
  const r = t.tool('Read', { file_path: inRepo('report\u202Efdp.exe') });
  t.result(r.id, 'x');
  const b = t.tool('Bash', { command: 'echo \u202e\u2066hi\u001b[1m', description: 'say \u200bhi' });
  t.result(b.id, 'out \u001b[31mred\u202e');
  const e = t.tool('Edit', { file_path: inRepo('a.js'), old_string: 'a\u202eb', new_string: 'c' });
  t.result(e.id, 'ok');
  const { s } = await sessionOf(t);
  const rows = (await all(s))[1].rows;
  assert.deepEqual([rows[0].file.name, rows[0].file.path, rows[0].file.shown], ['report<U+202E>fdp.exe', inRepo('report<U+202E>fdp.exe'), 'report<U+202E>fdp.exe']);
  assert.equal(rows[1].desc, 'say <U+200B>hi');
  assert.equal(rows[1].body.cmd, 'echo <U+202E><U+2066>hi<U+001B>[1m');
  assert.equal(rows[1].body.out, 'out <U+001B>[31mred<U+202E>');
  assert.equal(rows[2].body.rows[0].text, 'a<U+202E>b');
  assert.doesNotMatch(JSON.stringify(rows), /[\u202e\u2066\u200b\u001b]/);
  assert.deepEqual(await s.fileOf(1, 0), { path: inRepo('report\u202Efdp.exe'), line: undefined }, 'the click opens the real file; the real path never goes to the page');
  assert.equal(JSON.stringify(rows[0].file).includes('raw'), false);
});

test('TL F-2: a group of 5,000 calls parses only its first records, the rest are stubs from the index, and the message stays small', async () => {
  const t = new Transcript();
  t.user('go');
  for (let i = 0; i < 5000; i += 1) {
    const c = t.tool(i % 2 ? 'Read' : 'Bash', i % 2 ? { file_path: `/w/repo/f${i % 40}.js` } : { command: `ls ${i}` });
    t.result(c.id, 'r'.repeat(200));
  }
  const { s } = await sessionOf(t);
  const [, group] = (await s.window(0, 2)).items;
  assert.equal(group.k, 'tools');
  const full = group.rows.filter((r) => !r.stub);
  assert.ok(full.length <= MAX_ENTRY_RECORDS / 2 + 1);
  assert.equal(group.rows.length, MAX_STUBS + full.length, 'stubs are capped');
  assert.equal(group.more, 5000 - full.length - MAX_STUBS);
  assert.ok(JSON.stringify(group).length < 600000, `message ${JSON.stringify(group).length} bytes`);
  const stub = group.rows.find((r) => r.stub && r.kind === 'read');
  assert.match(stub.file.path, /^\/w\/repo\/f\d+\.js$/);
  assert.ok(group.rows.every((r) => r.state !== 'pending'), 'a cut-off call is not shown as running');
});

test('TL F-4: the working line stays on while the newest records are ones the index skips', async () => {
  const t = new Transcript();
  t.user('go');
  t.add('attachment', { attachment: {} });
  t.add('progress', { data: {} });
  const { s } = await sessionOf(t);
  assert.equal(s.turnState().open, true);
  const done = new Transcript();
  done.user('q');
  done.text('a');
  done.add('system', { subtype: 'turn_duration', content: 'x' });
  assert.equal((await sessionOf(done)).s.turnState().open, false);
  const shell = new Transcript();
  shell.add('user', { message: { role: 'user', content: '<bash-input>ls</bash-input>' } });
  shell.add('user', { message: { role: 'user', content: '<bash-stdout>x</bash-stdout><bash-stderr></bash-stderr>' } });
  assert.equal((await sessionOf(shell)).s.turnState().open, false, 'a finished shell command is not a turn in progress');
});

test('Open locates the record in the session file by line; it never reads the record into memory', async () => {
  const t = new Transcript();
  t.user('a');
  t.text('x'.repeat(RENDER_CAP + 10));
  t.text('after');
  const { s, file } = await sessionOf(t);
  assert.deepEqual(await s.locationOf(1), { file, line: 2 });
  assert.deepEqual(await s.locationOf(2), { file, line: 3 });
  assert.equal(await s.locationOf(7), undefined, 'no such entry');
  fs.rmSync(file);
  assert.equal(await s.locationOf(1), undefined, 'a missing file gives nothing, no throw');
});

test('a large record is drawn in pages that join to the whole record, on character boundaries, and never refused', async () => {
  const t = new Transcript();
  t.user('a');
  t.text('é\u{1F600}x'.repeat(Math.ceil(MAX_PARSED_PROMPT_BYTES / 7) + 1));
  const { s, file } = await sessionOf(t);
  const [, large] = (await s.window(0, 2)).items;
  assert.equal(large.k, 'large');
  assert.ok(Number.isInteger(large.rec));
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const whole = lines[1];
  let from = 0;
  let joined = '';
  let pages = 0;
  while (from !== undefined) {
    const page = await s.largePage(1, large.rec, from);
    assert.ok(page.text.length > 0 && Buffer.byteLength(page.text) <= LARGE_PAGE_BYTES, 'a page fits its budget');
    assert.ok(!page.text.includes('\ufffd'), 'no character is split');
    joined += page.text;
    from = page.next;
    pages += 1;
  }
  assert.equal(joined, whole);
  assert.ok(pages > 10, `${pages} pages`);
  assert.equal(await s.largePage(1, large.rec + 1000, 0), undefined, 'a record of another entry is not served');
  assert.equal(await s.largePage(0, large.rec, 0), undefined, 'a record that is not of that entry');
});

test('a tool row shows the braille blank in the input and keeps it in the output; a tool name with escapes is shown', async () => {
  const t = new Transcript();
  t.user('go');
  const b = t.tool('Bash', { command: 'ls\u2800-a', description: 'list\u2800' });
  t.result(b.id, '\u2800\u28ff');
  const m = t.tool('mcp__s__\u001b[8m\u202erun', { 'q\u2800': 'a\u2800' });
  t.result(m.id, 'ok');
  const { s } = await sessionOf(t);
  const [, group] = (await s.window(0, 2)).items;
  const [run, other] = group.rows;
  assert.deepEqual([run.desc, run.body.cmd, run.body.out], ['list<U+2800>', 'ls<U+2800>-a', '\u2800\u28ff']);
  assert.equal(other.desc, 'mcp__s__<U+001B>[8m<U+202E>run');
  assert.deepEqual(other.body.rows, [{ k: 'q<U+2800>', v: 'a<U+2800>' }]);
});

test('the pages of a large record show hidden characters: a huge tool input cannot reorder or hide its words', async () => {
  const t = new Transcript();
  t.user('a');
  t.text(`rm\u202e\u200b\u{E0041} ${'x'.repeat(MAX_PARSED_PROMPT_BYTES)}`);
  const { s } = await sessionOf(t);
  const [, large] = (await s.window(0, 2)).items;
  const page = await s.largePage(1, large.rec, 0);
  assert.ok(page.text.includes('rm<U+202E><U+200B><U+E0041> xxx'), page.text.slice(0, 300));
});

test('a tool result over the render cap keeps its row with a record the page can read in pages', async () => {
  const t = new Transcript();
  t.user('go');
  const c = t.tool('Bash', { command: 'cat big' });
  t.result(c.id, 'z'.repeat(RENDER_CAP + 50));
  const { s } = await sessionOf(t);
  const [, group] = (await s.window(0, 2)).items;
  const row = group.rows.find((r) => r.big);
  assert.ok(row && Number.isInteger(row.bigRec), 'the row names its record');
  const page = await s.largePage(1, row.bigRec, 0);
  assert.ok(page.text.includes('zzzz') && page.total > RENDER_CAP && page.next !== undefined);
});

test('a 200 MB record: pages and Open stay O(page) in memory, every page is right (multi-byte characters on the boundaries), a cut-short or missing file does not throw', { timeout: 120000 }, async () => {
  const MARK = '@@BIG@@';
  const t = new Transcript();
  t.user('q');
  t.text(MARK);
  t.text('after');
  const [head, tail] = t.text_().split(MARK);
  const dir = tempDir('transcript-');
  const file = path.join(dir, `${SESSION}.jsonl`);
  const UNIT = 'a\u00e9\u20ac\u{1F600}';
  const unitBytes = Buffer.byteLength(UNIT);
  const chunk = Buffer.from(UNIT.repeat(Math.floor((4 * 1024 * 1024) / unitBytes)));
  const BODY_BYTES = 200 * 1024 * 1024;
  const fd = fs.openSync(file, 'w');
  try {
    fs.writeSync(fd, head);
    for (let written = 0; written < BODY_BYTES; written += chunk.length) fs.writeSync(fd, chunk);
    fs.writeSync(fd, tail);
  } finally {
    fs.closeSync(fd);
  }
  const sizes = [];
  const s = new TranscriptSession({ file, cwd: '/w/repo', alloc: (n) => { sizes.push(n); return Buffer.alloc(n); } });
  await s.refresh();
  const [, large, after] = (await s.window(0, 3)).items;
  assert.equal(large.k, 'large');
  assert.ok(large.size > BODY_BYTES);
  assert.notEqual(after.k, 'large');
  assert.deepEqual(await s.locationOf(2), { file, line: 3 }, 'Open: the line after the 200 MB record');
  assert.ok(Math.max(...sizes) <= 1024 * 1024, `the largest buffer for Open is ${Math.max(...sizes)} bytes`);
  sizes.length = 0;

  const reader = fs.openSync(file, 'r');
  const recordStart = Buffer.byteLength(head.slice(0, head.lastIndexOf('\n') + 1));
  try {
    let from = 0;
    let pages = 0;
    while (from !== undefined) {
      const page = await s.largePage(1, large.rec, from);
      const bytes = Buffer.byteLength(page.text);
      assert.ok(bytes > 0 && bytes <= LARGE_PAGE_BYTES);
      assert.ok(!page.text.includes('\ufffd'), `page at ${from} splits no character`);
      if (pages % 700 === 0 || page.next === undefined) {
        const check = Buffer.alloc(bytes);
        fs.readSync(reader, check, 0, bytes, recordStart + from);
        assert.equal(page.text, check.toString('utf8'), `page at ${from} is the bytes of the file`);
      }
      assert.ok(page.next === undefined || page.next === from + bytes, 'the next page starts where this one ends');
      from = page.next;
      pages += 1;
    }
    assert.ok(pages > 3000, `${pages} pages for 200 MB`);
  } finally {
    fs.closeSync(reader);
  }
  assert.ok(Math.max(...sizes) <= LARGE_PAGE_BYTES, `the largest buffer for a page is ${Math.max(...sizes)} bytes: a page, never the record`);

  fs.truncateSync(file, recordStart + 5 * LARGE_PAGE_BYTES + 10);
  const cut = await s.largePage(1, large.rec, 5 * LARGE_PAGE_BYTES);
  assert.ok(cut.text.length > 0 && Buffer.byteLength(cut.text) <= 10, 'a record cut short while it is read gives what exists');
  assert.equal((await s.largePage(1, large.rec, 100 * LARGE_PAGE_BYTES)).text, '', 'past the end of what exists: empty, no throw');
  fs.rmSync(file);
  assert.equal(await s.largePage(1, large.rec, 0), undefined, 'a missing file gives nothing, no throw');
});

test('a reply over the record render cap is still a message; only one over the parse bound is a large item', async () => {
  const t = new Transcript();
  t.user('q');
  t.text('y'.repeat(RENDER_CAP + 5));
  t.text('z'.repeat(MAX_PARSED_PROMPT_BYTES));
  t.text('small');
  const { s } = await sessionOf(t);
  const items = (await s.window(0, 4)).items;
  assert.deepEqual(items.map((i) => i.k), ['user', 'assistant', 'large', 'assistant']);
  assert.equal(items[1].md.length, RENDER_CAP + 5);
  assert.equal((await s.textOf(1)).length, RENDER_CAP + 5);
  assert.ok(items[2].size > MAX_PARSED_PROMPT_BYTES);
});

test('appsec F-9: a project folder that is a link to somewhere else is not followed when the file is looked up by session id', async () => {
  const config = tempDir('transcript-');
  const outside = path.join(tempDir('transcript-'), 'elsewhere');
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, `${SESSION}.jsonl`), '');
  const projects = path.join(config, 'projects');
  fs.mkdirSync(projects, { recursive: true });
  try {
    fs.symlinkSync(outside, path.join(projects, '-linked'), 'dir');
  } catch {
    return; // a platform without symbolic links for this account
  }
  assert.equal(await resolveTranscript(SESSION, { configDir: config }), undefined);
  const real = path.join(projects, '-real', `${SESSION}.jsonl`);
  fs.mkdirSync(path.dirname(real), { recursive: true });
  fs.writeFileSync(real, '');
  assert.equal(await resolveTranscript(SESSION, { configDir: config }), real);
});

test('a minimal transcript without uuids draws its prompt and reply with their text', async () => {
  const dir = tempDir('transcript-');
  const file = path.join(dir, `${SESSION}.jsonl`);
  fs.writeFileSync(file, `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'hello' } })}\n${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'hi there' }] } })}\n`);
  const s = new TranscriptSession({ file, cwd: '/w' });
  await s.refresh();
  const items = (await s.window(0, 5)).items;
  assert.deepEqual(items.map((i) => [i.k, i.text || i.md]), [['user', 'hello'], ['assistant', 'hi there']]);
});

// ---------- nothing is out of reach (owner rule, 2026-12-22) ----------

const { TranscriptIndex: Index } = require('../../src/core/transcript-index');

test('a long group is reachable a page at a time: every one of 5,000 calls comes back, with its result, file and full command', async () => {
  const t = new Transcript();
  t.user('go');
  for (let i = 0; i < 5000; i += 1) {
    const c = i % 2 ? t.tool('Read', { file_path: `/w/repo/f${i}.js`, offset: i }) : t.tool('Bash', { command: `echo ${i} ${'x'.repeat(i === 4000 ? 5000 : 0)}` });
    t.result(c.id, `result ${i}\n${'y'.repeat(i === 4000 ? 9000 : 10)}`);
  }
  const { s } = await sessionOf(t);
  const [, group] = (await s.window(0, 2)).items;
  const rows = group.rows.filter((r) => !r.stub);
  assert.equal(group.recs, 10000);
  assert.equal(group.parsed, MAX_ENTRY_RECORDS);
  let next = group.parsed;
  while (next !== undefined) {
    const page = await s.rowsPage(1, next, next + 200);
    rows.push(...page.rows);
    next = page.next;
  }
  assert.equal(rows.length, 5000, 'every call of the group was reached');
  assert.deepEqual(rows.map((r) => r.ri), Array.from({ length: 5000 }, (_, i) => i), 'row numbers run on from page to page');
  assert.ok(rows.every((r) => r.state === 'done' || r.state === 'failed'), 'results were found, also for the last call of a page');
  assert.equal(rows[4000].body.out.startsWith('result 4000'), true);
  assert.equal(rows[3001].file.name, 'f3001.js');
  const far = await s.resultOf(1, 4000);
  assert.equal(far.length, 'result 4000\n'.length + 9000, 'the whole result of a row on a late page, uncapped');
  assert.equal((await s.resultOf(1, 4000, 'cmd')).length, 'echo 4000 '.length + 5000, 'the whole command');
  assert.deepEqual(await s.fileOf(1, 4001), { path: '/w/repo/f4001.js', line: 4001 });
  assert.deepEqual(await s.rowsPage(0, 0, 10), { rows: [], next: undefined }, 'a user entry has no rows');
});

test('a long reply and a long prompt are whole in the window', async () => {
  const t = new Transcript();
  t.user('q');
  t.text('é'.repeat(LONG_TEXT + 1000));
  t.user('w'.repeat(LONG_TEXT + 7));
  const { s } = await sessionOf(t);
  const [, reply, prompt] = (await s.window(0, 3)).items;
  assert.deepEqual([reply.md.length, prompt.text.length], [LONG_TEXT + 1000, LONG_TEXT + 7]);
  assert.deepEqual([reply.cut, prompt.cut], [undefined, undefined]);
});

test('the index has no record cap unless a test sets one', () => {
  assert.equal(new Index().maxRecords, Infinity);
});

// ---------- the three fields that were cut for good ----------

test('the body of a message to another agent, the text of a hook and a tool description are cut in the window and whole on request', async () => {
  const t = new Transcript();
  t.user('go');
  const m = t.tool('SendMessage', { to: 'reviewer', summary: 'S'.repeat(500), message: `${'m'.repeat(FIELD)}MSG-END` });
  t.result(m.id, 'queued');
  const b = t.tool('Bash', { command: 'git push -f' });
  t.result(b.id, `PreToolUse:Bash hook blocking error from command: "x": ${'h'.repeat(FIELD)}HOOK-END`, { isError: true });
  const { s } = await sessionOf(t);
  const rows = (await all(s))[1].rows;
  assert.equal(rows[0].body.textCut, true);
  assert.equal(rows[0].descCut, true);
  assert.equal(rows[0].desc.length, 300);
  assert.equal(rows[1].hook.cut, true);
  const msg = await s.resultOf(1, 0, 'msg');
  assert.ok(msg.endsWith('MSG-END') && msg.length === FIELD + 7);
  const desc = await s.resultOf(1, 0, 'desc');
  assert.equal(desc.length, 500);
  const hook = await s.resultOf(1, 1, 'hook');
  assert.ok(hook.endsWith('HOOK-END') && hook.length === FIELD + 8);
});

test('a field that fits is not offered whole; a part the row does not have answers with nothing', async () => {
  const t = new Transcript();
  t.user('go');
  const m = t.tool('SendMessage', { to: 'a', summary: 'short', message: 'short' });
  t.result(m.id, 'ok');
  const r = t.tool('Read', { file_path: '/w/repo/a.js' });
  t.result(r.id, 'x');
  const { s } = await sessionOf(t);
  const rows = (await all(s))[1].rows;
  assert.deepEqual([rows[0].body.textCut, rows[0].descCut, rows[1].descCut], [false, undefined, undefined]);
  assert.equal(await s.resultOf(1, 1, 'hook'), undefined, 'no hook on a read');
  assert.equal(await s.resultOf(1, 1, 'msg'), '');
  assert.equal(await s.resultOf(1, 0, 'out') === undefined, false, 'the plain result still answers');
});

test('plan: an ExitPlanMode call is a plan row with its Markdown, open, and an outcome from its result; the whole text is one request away', async () => {
  const long = `# Plan\n${'- step\n'.repeat(2)}${'é'.repeat(LONG_TEXT + 5)}`;
  const t = new Transcript();
  t.user('plan it');
  const waiting = t.tool('ExitPlanMode', { plan: '# Plan\n1. one\n2. two' });
  const approved = t.tool('ExitPlanMode', { plan: 'ok' });
  t.result(approved.id, 'User has approved your plan');
  const rejected = t.tool('ExitPlanMode', { plan: 'no' });
  t.result(rejected.id, 'The user does not want to proceed', { isError: true });
  const big = t.tool('ExitPlanMode', { plan: long });
  // Outside plan mode the CLI refuses the call itself and asks nobody (docs/chat-panel/spikes/requests-by-mode.md).
  const refused = t.tool('ExitPlanMode', { plan: 'early' });
  t.result(refused.id, '<tool_use_error>You are not in plan mode. To enter plan mode, call the EnterPlanMode tool first.</tool_use_error>', { isError: true });
  assert.ok(waiting.id && big.id);
  const { s } = await sessionOf(t);
  const rows = (await all(s))[1].rows;
  assert.deepEqual(rows.map((r) => r.kind), ['plan', 'plan', 'plan', 'plan', 'plan']);
  assert.deepEqual([rows[4].outcome, rows[4].feedback], ['failed', undefined], 'not "kept planning": nobody was asked');
  assert.deepEqual([rows[0].body.t, rows[0].body.md, rows[0].open, rows[0].outcome], ['plan', '# Plan\n1. one\n2. two', true, undefined]);
  assert.deepEqual([rows[0].body.use.call, rows[0].body.use.to], [waiting.id, undefined]);
  assert.ok(rows[1].body.use.from < rows[1].body.use.to, 'the call and its result: which answer was about it');
  assert.deepEqual([rows[1].outcome, rows[2].outcome], ['approved', 'rejected']);
  assert.equal(rows[3].body.md, long, 'a long plan is whole in the window');
  assert.equal(await s.resultOf(1, 3, 'plan'), long);
});

test('plan: an approval that ran another text shows it, marked, by the key of the plan asked about', async () => {
  const t = new Transcript();
  t.user('plan it');
  const call = t.tool('ExitPlanMode', { plan: 'asked' });
  const long = `changed\n${'é'.repeat(LONG_TEXT + 5)}`;
  t.result(call.id, 'User has approved your plan', { extra: { toolUseResult: { plan: long, planWasEdited: true } } });
  const same = t.tool('ExitPlanMode', { plan: 'kept' });
  t.result(same.id, 'User has approved your plan', { extra: { toolUseResult: { plan: 'kept' } } });
  const { s } = await sessionOf(t);
  const [edited, kept] = (await all(s))[1].rows;
  assert.deepEqual([edited.edited, edited.body.md, edited.body.use.plan], [true, long, planKey('asked')]);
  assert.deepEqual([kept.edited, kept.body.md], [undefined, 'kept']);
  assert.equal(await s.resultOf(1, 0, 'plan'), long, 'the whole text is the one that ran');
  assert.deepEqual([(await s.latestPlan()).text, await s.planEntry()], ['kept', 1]);
});

test('plan: the Markdown of a plan reaches the page as written (the verbatim renderer shows the tokens, Copy needs the characters)', async () => {
  const written = 'echo "\u0645\u06cc\u200c\u062e \u{1F468}\u200d\u{1F469}" \u202e';
  const t = new Transcript();
  t.user('plan it');
  t.tool('ExitPlanMode', { plan: written });
  const { s } = await sessionOf(t);
  assert.equal((await all(s))[1].rows[0].body.md, written);
  assert.equal(await s.resultOf(1, 0, 'plan'), written);
});

test('tool bodies: exit code and apart stderr of a command, a search and a fetch result, the key and value body of an MCP tool, the hook text of a blocked read', async () => {
  const t = new Transcript();
  t.user('go');
  const failed = t.tool('Bash', { command: 'false' });
  t.result(failed.id, 'Exit code 2\nboom', { isError: true });
  const apart = t.tool('Bash', { command: 'make' });
  t.result(apart.id, 'built\nwarn', { extra: { toolUseResult: { stdout: 'built', stderr: 'warn' } } });
  const clean = t.tool('Bash', { command: 'true' });
  t.result(clean.id, 'fine', { extra: { toolUseResult: { stdout: 'fine', stderr: '' } } });
  const g = t.tool('Glob', { pattern: '**/*.js' });
  t.result(g.id, 'a.js\nb.js');
  const empty = t.tool('Grep', { pattern: 'zzz' });
  t.result(empty.id, '');
  const w = t.tool('WebSearch', { query: 'q' });
  t.result(w.id, 'one result');
  const m = t.tool('mcp__db__query', { sql: 'select 1', limit: 5, opts: { a: [1] } });
  t.result(m.id, 'rows: 1');
  const bare = t.tool('mcp__db__ping', {});
  t.result(bare.id, '');
  const blocked = t.tool('Read', { file_path: '/w/repo/.env' });
  t.result(blocked.id, 'PreToolUse:Read hook blocking error from command: "guard.sh": no secrets', { isError: true });
  const { s } = await sessionOf(t);
  const rows = (await all(s))[1].rows;
  assert.deepEqual([rows[0].body.exit, rows[0].body.out, rows[0].body.err], [2, 'boom', undefined], 'the exit line is not part of the output');
  assert.deepEqual([rows[1].body.out, rows[1].body.err, rows[1].body.exit], ['built', 'warn', undefined]);
  assert.deepEqual([rows[2].body.out, rows[2].body.err], ['fine', undefined], 'an empty stderr draws nothing');
  assert.deepEqual([rows[3].body, rows[3].lines], [{ t: 'out', out: 'a.js\nb.js', outCut: false }, 2]);
  assert.equal(rows[4].body, undefined, 'an empty result has no body');
  assert.deepEqual(rows[5].body, { t: 'out', out: 'one result', outCut: false });
  assert.deepEqual(rows[6].body, { t: 'kv', rows: [{ k: 'sql', v: 'select 1' }, { k: 'limit', v: '5' }, { k: 'opts', v: '{"a":[1]}' }], out: 'rows: 1', outCut: false });
  assert.equal(rows[7].body, undefined, 'no input and no result: nothing to show');
  assert.deepEqual([rows[8].state, rows[8].hook.text, rows[8].open, rows[8].body], ['blocked', 'no secrets', true, undefined]);
  assert.equal(await s.resultOf(1, 0, 'out'), 'boom');
  assert.equal(await s.resultOf(1, 1, 'err'), 'warn');
});

test('a message says it follows a reply with an action row, and only then', async () => {
  const t = new Transcript();
  t.user('first');
  t.text('the final reply of its turn');
  t.user('right after a reply');
  t.text('a reply with a tool group after it');
  t.tool('Bash', { command: 'ls' });
  t.user('after a tool group');
  t.user('after another message');
  const { s: session } = await sessionOf(t);
  const { items } = await session.initPayload();
  assert.deepEqual(items.filter((i) => i.k === 'user').map((i) => Boolean(i.afterActions)), [false, true, false, false]);
  const later = await session.appendPayload(2, 1);
  assert.equal(later.items[0].afterActions, true, 'also when the reply is outside the sent window');
});

test('the protocol carries every byte position of a paged record: a record over the parse bound is far over 10 million bytes', async () => {
  const panelProtocol = require('../../src/core/panel-protocol');
  const t = new Transcript();
  t.user('a');
  t.text('x'.repeat(MAX_PARSED_PROMPT_BYTES));
  const { s } = await sessionOf(t);
  const [, large] = (await s.window(0, 2)).items;
  const from = MAX_PARSED_PROMPT_BYTES - 100;
  const page = await s.largePage(1, large.rec, from);
  const base = { epoch: 1, item: 1, rec: large.rec, from };
  assert.doesNotThrow(() => panelProtocol.message('transcript.largePage', { ...base, text: page.text, total: page.total, ...(page.next === undefined ? {} : { next: page.next }) }));
  assert.equal(panelProtocol.parseInbound({ v: panelProtocol.PROTOCOL_VERSION, type: 'transcript.large', ...base }).ok, true, 'the next page can be asked for');
});

const commandRecords = (t, name, output = 'ok') => {
  t.add('user', { isMeta: true, message: { role: 'user', content: '<local-command-caveat>Caveat.</local-command-caveat>' } });
  t.user(`<command-name>/${name}</command-name>\n<command-message>${name}</command-message>\n<command-args></command-args>`);
  t.user(`<local-command-stdout>${output}</local-command-stdout>`);
};
const turnOf = async (t) => (await sessionOf(t)).s.turnState();

test('turnState: a local command and isMeta records open no turn', async () => {
  const only = new Transcript();
  commandRecords(only, 'rename');
  commandRecords(only, 'rename');
  assert.equal((await turnOf(only)).open, false, 'a session only renamed, never prompted');
  const after = new Transcript();
  after.user('q');
  after.text('a');
  commandRecords(after, 'model');
  after.add('user', { isMeta: true, message: { role: 'user', content: '<system-reminder>r</system-reminder>' } });
  assert.equal((await turnOf(after)).open, false);
  const failed = new Transcript();
  failed.user('q');
  failed.text('a');
  failed.user('<command-name>/x</command-name>');
  failed.user('<local-command-stderr>no</local-command-stderr>');
  assert.equal((await turnOf(failed)).open, false);
});

test('turnState: a turn stays open around a local command, a prompt command and a task notification', async () => {
  const mid = new Transcript();
  mid.user('go');
  mid.tool('Read', { file_path: '/w/a' });
  commandRecords(mid, 'model');
  assert.equal((await turnOf(mid)).open, true, 'a local command in a running turn');
  const skill = new Transcript();
  skill.user('q');
  skill.text('a');
  skill.user('<command-message>commit</command-message>\n<command-name>/commit</command-name>');
  skill.add('user', { isMeta: true, message: { role: 'user', content: 'expanded prompt' } });
  assert.equal((await turnOf(skill)).open, true, 'a command with no output yet starts a model turn');
  const note = new Transcript();
  note.user('q');
  note.text('a');
  note.user('<task-notification><task-id>b1</task-id><status>completed</status></task-notification>');
  assert.equal((await turnOf(note)).open, true);
});

test('a command that ran and failed counts as failed, whatever it printed about a user who rejected something', async () => {
  const t = new Transcript();
  t.user('go');
  t.result(t.tool('Bash', { command: 'npm test' }).id, 'Exit code 1\nthe request was rejected by the user', { isError: true });
  const { s } = await sessionOf(t);
  const [, group] = await all(s);
  assert.equal(group.rows[0].state, 'failed');
  assert.equal(group.rows[0].rejected, undefined);
  const summary = summarize(group.rows, copy);
  assert.deepEqual([summary.sentence, summary.failed, summary.stopped], ['Ran a command', 1, 0]);
});
