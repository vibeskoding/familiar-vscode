'use strict';
// The host side of file links (docs/chat-panel/design/file-links.md): a path the page sends as written is resolved against the session folder,
// symlinks are followed, and a file, a folder, a missing path and a refused form each do their one thing. The page sends strings only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup, sid } = require('./panel-fixture');
const { waitFor } = require('./harness');
const { Transcript } = require('../core/transcript-fixture');
const { tempDir, cleanup } = require('../core/helpers');
const protocol = require('../../src/core/panel-protocol');

test.after(cleanup);

/** A project folder `root/proj` with `src/a.js`, a nested folder and a symlink that leaves it, a home folder `root/home`, and a panel whose session runs in `proj`. */
async function world({ cwd = 'proj' } = {}) {
  const root = fs.realpathSync(tempDir('test-files-'));
  const proj = path.join(root, 'proj');
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(proj, 'src', 'deep'), { recursive: true });
  fs.mkdirSync(path.join(home, 'notes'), { recursive: true });
  fs.mkdirSync(path.join(root, 'outside'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'src', 'a.js'), 'a\n');
  fs.writeFileSync(path.join(proj, 'src', 'deep', 'b.js'), 'b\n');
  fs.writeFileSync(path.join(home, 'notes', 'n.md'), 'n\n');
  fs.writeFileSync(path.join(root, 'outside', 'secret.txt'), 's\n');
  fs.symlinkSync(path.join(root, 'outside'), path.join(proj, 'link'));
  const t = setup({ fake: { folders: [proj] } });
  const files = [];
  const dirs = [];
  t.panels.transcripts.open.file = async (file, line, col) => { files.push([file, line, col]); };
  t.panels.transcripts.open.dir = async (dir) => { dirs.push(dir); };
  t.panels.transcripts.home = () => home;
  const panel = await t.open(1, { cwd: path.join(root, cwd) });
  const open = (p, extra = {}) => panel.send({ v: 1, type: 'file.open', path: p, ...extra });
  return { t, panel, root, proj, home, files, dirs, open };
}

test('file.paths: the page is told the session folder and the home when it is ready', async () => {
  const w = await world();
  try {
    await waitFor(() => w.panel.got('file.paths').length, 'file.paths');
    assert.deepEqual([w.panel.got('file.paths')[0].cwd, w.panel.got('file.paths')[0].home], [w.proj, w.home]);
  } finally {
    w.t.cleanup();
  }
});

test('file.open: a relative path resolves against the session folder, with the line and column', async () => {
  const w = await world();
  try {
    w.open('src/a.js', { line: 12, col: 5 });
    await waitFor(() => w.files.length, 'the open');
    assert.deepEqual(w.files, [[path.join(w.proj, 'src', 'a.js'), 12, 5]]);
  } finally {
    w.t.cleanup();
  }
});

test('file.open: the session folder, not the workspace folder, is the base (a nested session folder)', async () => {
  const w = await world({ cwd: 'proj/src' });
  try {
    w.open('deep/b.js');
    await waitFor(() => w.files.length, 'the open');
    assert.deepEqual(w.files.map((f) => f[0]), [path.join(w.proj, 'src', 'deep', 'b.js')]);
    w.open('../src/a.js');
    await waitFor(() => w.files.length === 2, 'the second open');
    assert.equal(w.files[1][0], path.join(w.proj, 'src', 'a.js'), 'dot-dot is normalised');
  } finally {
    w.t.cleanup();
  }
});

test('file.open: a session folder outside every workspace folder still resolves against itself', async () => {
  const w = await world({ cwd: 'outside' });
  try {
    w.open('secret.txt');
    await waitFor(() => w.files.length, 'the open');
    assert.equal(w.files[0][0], path.join(w.root, 'outside', 'secret.txt'));
  } finally {
    w.t.cleanup();
  }
});

test('file.open: an absolute path opens as it is, and ~ resolves against the home', async () => {
  const w = await world();
  try {
    w.open(path.join(w.proj, 'src', 'a.js'));
    w.open('~/notes/n.md');
    await waitFor(() => w.files.length === 2, 'both opens');
    assert.deepEqual(w.files.map((f) => f[0]).sort(), [path.join(w.home, 'notes', 'n.md'), path.join(w.proj, 'src', 'a.js')].sort());
  } finally {
    w.t.cleanup();
  }
});

test('file.open: a symlink that leaves the project opens its target', async () => {
  const w = await world();
  try {
    w.open('link/secret.txt');
    await waitFor(() => w.files.length, 'the open');
    assert.equal(w.files[0][0], path.join(w.root, 'outside', 'secret.txt'));
  } finally {
    w.t.cleanup();
  }
});

test('file.open: a folder is revealed, never opened as a file', async () => {
  const w = await world();
  try {
    w.open('src/');
    await waitFor(() => w.dirs.length, 'the reveal');
    assert.deepEqual([w.dirs, w.files], [[path.join(w.proj, 'src')], []]);
  } finally {
    w.t.cleanup();
  }
});

test('file.open: a path that is not there gives a "not found" notice and opens nothing', async () => {
  const w = await world();
  try {
    w.open('src/missing.js');
    await waitFor(() => w.panel.got('file.notice').length, 'the notice');
    assert.deepEqual([w.panel.got('file.notice')[0].kind, w.panel.got('file.notice')[0].path], ['missing', 'src/missing.js']);
    assert.deepEqual([w.files, w.dirs], [[], []]);
  } finally {
    w.t.cleanup();
  }
});

test('file.open: "not created yet" when a Write or Edit call of the session names the file and it does not exist yet', async () => {
  const w = await world();
  try {
    const tr = new Transcript();
    tr.user('make it');
    const call = tr.tool('Edit', { file_path: path.join(w.proj, 'src', 'new.js'), old_string: 'a', new_string: 'b' });
    tr.result(call.id, 'ok');
    const file = path.join(w.t.configDir, 'projects', 'p', `${sid(1)}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, tr.text_());
    w.panel.send({ v: 1, type: 'ready' });
    await waitFor(() => w.panel.got('transcript.init').some((m) => m.status === 'ready'), 'the init');
    w.open('src/new.js');
    await waitFor(() => w.panel.got('file.notice').length, 'the notice');
    assert.equal(w.panel.got('file.notice')[0].kind, 'pending');
    w.open('src/other.js');
    await waitFor(() => w.panel.got('file.notice').length === 2, 'the second notice');
    assert.equal(w.panel.got('file.notice')[1].kind, 'missing');
  } finally {
    w.t.cleanup();
  }
});

test('file.open: network, device and control-character paths are refused and nothing opens', async () => {
  const w = await world();
  try {
    const bad = ['\\\\host\\share\\a.txt', '\\\\?\\C:\\x\\a.txt', '\\\\.\\pipe\\x', '//host/share/a.txt', 'src/a\u0000.js', 'src/a\u202e.js', 'src/a\nb.js'];
    for (const p of bad) w.open(p);
    await waitFor(() => w.panel.got('file.notice').length === bad.length, 'the notices');
    assert.deepEqual(new Set(w.panel.got('file.notice').map((m) => m.kind)), new Set(['refused']));
    assert.deepEqual([w.files, w.dirs], [[], []]);
  } finally {
    w.t.cleanup();
  }
});

test('file.open and file.stat: the host validates the type and the size of what the page sends', async () => {
  const w = await world();
  try {
    w.open(5);
    w.open({ toString: () => 'src/a.js' });
    w.open('x'.repeat(32768));
    w.open('src/a.js', { line: 'one' });
    w.open('src/a.js', { line: -1 });
    w.panel.send({ v: 1, type: 'file.stat', paths: [7] });
    w.panel.send({ v: 1, type: 'file.stat', paths: 'src/a.js' });
    await new Promise((r) => setTimeout(r, 150));
    assert.deepEqual([w.files, w.dirs, w.panel.got('file.notice'), w.panel.got('file.stat')], [[], [], [], []]);
    assert.equal(protocol.parseInbound({ v: 1, type: 'file.open', path: 'a'.repeat(32767) }).ok, true);
  } finally {
    w.t.cleanup();
  }
});

test('file.stat: exists, dir and missing; a symlink reports its target; answers are cached for a few seconds', async () => {
  const w = await world();
  try {
    let looks = 0;
    const inner = w.t.panels.transcripts.stats.look;
    w.t.panels.transcripts.stats.look = (abs) => { looks += 1; return inner(abs); };
    w.panel.send({ v: 1, type: 'file.stat', paths: ['src/a.js', 'src/', 'src/none.js', 'link/secret.txt', 'src/a.js'] });
    await waitFor(() => w.panel.got('file.stat').length === 1, 'one answer for the batch');
    const { results } = w.panel.got('file.stat')[0];
    assert.equal(results.length, 5);
    const by = (p) => results.find((m) => m.path === p);
    assert.equal(by('src/a.js').state, 'exists');
    assert.equal(by('src/').state, 'dir');
    assert.equal(by('src/none.js').state, 'missing');
    assert.deepEqual([by('link/secret.txt').state, by('link/secret.txt').real], ['exists', path.join(w.root, 'outside', 'secret.txt')]);
    assert.equal(looks, 4, 'the repeated path was served from the cache');
  } finally {
    w.t.cleanup();
  }
});

test('the default opener: a file goes through vscode.open at its line, in a column beside the chat; a folder through revealInExplorer inside the workspace, revealFileInOS outside', async () => {
  const w = await world();
  try {
    delete w.t.panels.transcripts.open.file;
    delete w.t.panels.transcripts.open.dir;
    // The test seams on the instance are replaced above; the module defaults are exercised through a fresh Transcripts.
    const { Transcripts } = require('../../src/vscode/panel-transcript');
    const posted = [];
    const fresh = new Transcripts({ post: (e, m) => posted.push(m), update() {}, rowsOf: () => [], configDir: w.t.configDir, store: { get() {}, update() {} }, home: () => w.home });
    const entry = { state: { cwd: w.proj }, ready: true };
    await fresh.openWritten(entry, 'src/a.js', 3, 2);
    await fresh.openWritten(entry, 'src/');
    await fresh.openWritten(entry, '~/notes');
    const ran = w.t.fake.state.executed.filter(([id]) => ['vscode.open', 'revealInExplorer', 'revealFileInOS'].includes(id));
    assert.deepEqual(ran.map(([id]) => id), ['vscode.open', 'revealInExplorer', 'revealFileInOS']);
    assert.equal(ran[0][2].viewColumn, -2);
    assert.equal(ran[0][2].selection.start.line, 2);
    assert.equal(ran[0][2].selection.start.character, 1);
  } finally {
    w.t.cleanup();
  }
});

test('code.open: the block text opens as an untitled document in the editor language of the fence word', async () => {
  const w = await world();
  try {
    const opened = [];
    w.t.panels.transcripts.open.code = async (text, language) => { opened.push([text, language]); };
    w.panel.send({ v: 1, type: 'code.open', text: 'echo 1\n', language: 'sh' });
    w.panel.send({ v: 1, type: 'code.open', text: 'x' });
    w.panel.send({ v: 1, type: 'code.open', text: 'x', language: 'y'.repeat(25) });
    await waitFor(() => opened.length === 2, 'two documents');
    assert.deepEqual(opened, [['echo 1\n', 'shellscript'], ['x', '']]);
  } finally {
    w.t.cleanup();
  }
});

test('file.paths: it carries the multi-cursor setting, which picks the modifier that opens a link', async () => {
  const w = await world();
  try {
    await waitFor(() => w.panel.got('file.paths').length, 'file.paths');
    assert.equal(w.panel.got('file.paths')[0].multiCursor, 'alt');
  } finally {
    w.t.cleanup();
  }
});
