'use strict';
// readDiff against real git repositories built under <repo>/.cache (never the real home or a system temp folder).
const test = require('node:test');
const assert = require('node:assert/strict');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const host = require('../../src/core/host');
const gitdiff = require('../../src/core/gitdiff');
const { summarize } = require('../../src/core/diffstat');
const { tempDir, cleanup } = require('./helpers');

const HAS_GIT = cp.spawnSync('git', ['--version'], { stdio: 'ignore' }).status === 0;
const CACHE = path.resolve(__dirname, '..', '..', '.cache');
const GIT_ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
};
const ceiling = (o) => ({ ...o, env: { ...o.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_CEILING_DIRECTORIES: CACHE } });
// The scratch folders lie inside this checkout: a ceiling stops git from finding the checkout's own repository above them.
const run = (file, args, o) => host.run(file, args, ceiling(o));
const read = (dir, options) => gitdiff.readDiff(dir, { run, ...options });

const git = (cwd, ...args) => cp.execFileSync('git', args, { cwd, env: { ...GIT_ENV, GIT_CEILING_DIRECTORIES: CACHE }, stdio: 'pipe' });
const write = (dir, name, content) => {
  fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  fs.writeFileSync(path.join(dir, name), content);
};
function repo(files = {}, { commit = true } = {}) {
  const dir = tempDir('test-gitdiff-');
  git(dir, 'init', '-q');
  for (const [name, content] of Object.entries(files)) write(dir, name, content);
  if (commit) {
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'init');
  }
  return dir;
}
const byPath = (result) => Object.fromEntries(result.entries.map((e) => [e.path, e]));
const opts = { skip: !HAS_GIT && 'git is not installed' };
// Scripts as filters and hooks need a POSIX shell.
const POSIX = { skip: process.platform === 'win32' || !HAS_GIT };

test.after(cleanup);

test('a folder that is not in a repository gives no diff (no pill)', opts, async () => {
  const dir = tempDir('test-gitdiff-');
  assert.deepEqual(await read(dir), { repo: false });
});

test('a relative or missing folder gives no diff and spawns nothing', opts, async () => {
  let spawned = 0;
  const counting = async () => { spawned += 1; return ''; };
  assert.deepEqual(await gitdiff.readDiff('relative/dir', { run: counting }), { repo: false });
  assert.equal(spawned, 0);
  assert.deepEqual(await read(path.join(tempDir('test-gitdiff-'), 'missing')), { repo: false });
});

test('git missing, or an exit code of 128 (not a repository, an unsafe owner), means no pill; any other failure rejects so the caller keeps its figures', async () => {
  const failing = (code) => async () => { throw Object.assign(new Error('x'), { code }); };
  const here = path.resolve(__dirname);
  assert.deepEqual(await gitdiff.readDiff(here, { run: failing('ENOENT') }), { repo: false });
  assert.deepEqual(await gitdiff.readDiff(here, { run: failing(128) }), { repo: false });
  await assert.rejects(gitdiff.readDiff(here, { run: failing('ETIMEDOUT') }), { code: 'ETIMEDOUT' });
  await assert.rejects(gitdiff.readDiff(here, { run: failing(2) }), { code: 2 });
});

test('a clean repository has no changed file', opts, async () => {
  const dir = repo({ 'a.txt': 'a\n' });
  const out = await read(dir);
  assert.equal(out.repo, true);
  assert.deepEqual(out.entries, []);
});

test('tracked changes count added and removed lines against the last commit, staged or not', opts, async () => {
  const dir = repo({ 'a.txt': 'a\nb\nc\n', 'b.txt': '1\n2\n' });
  write(dir, 'a.txt', 'a\nB\nc\nd\n');
  write(dir, 'b.txt', '1\n');
  git(dir, 'add', 'b.txt');
  const out = await read(dir);
  assert.deepEqual(summarize(out.entries), { files: 2, added: 2, removed: 2 });
  assert.deepEqual([byPath(out)['a.txt'].added, byPath(out)['a.txt'].removed], [2, 1]);
  assert.deepEqual([byPath(out)['b.txt'].added, byPath(out)['b.txt'].removed], [0, 1]);
});

test('untracked files that are not ignored count their lines as added; ignored files never count', opts, async () => {
  const dir = repo({ '.gitignore': 'ignored.log\nbuild/\n', 'a.txt': 'a\n' });
  write(dir, 'new1.txt', 'one\ntwo\n');
  write(dir, 'new2.txt', 'one\ntwo\nthree');
  write(dir, 'empty.txt', '');
  write(dir, 'ignored.log', 'x\ny\n');
  write(dir, 'build/out.js', 'x\n');
  const out = await read(dir);
  const files = byPath(out);
  assert.deepEqual(Object.keys(files).sort(), ['empty.txt', 'new1.txt', 'new2.txt']);
  assert.equal(files['new1.txt'].added, 2);
  assert.equal(files['new2.txt'].added, 3, 'a last line without a line feed counts');
  assert.equal(files['empty.txt'].added, 0);
  assert.ok(Object.values(files).every((e) => e.untracked && e.status === 'A' && e.removed === 0));
});

test('binary files count as changed files but count no lines, tracked or untracked', opts, async () => {
  const dir = repo({ 'bin.dat': Buffer.from([0, 1, 2]) });
  write(dir, 'bin.dat', Buffer.from([0, 1, 2, 3, 10, 10]));
  write(dir, 'new.bin', Buffer.from([65, 10, 0, 66, 10]));
  const out = await read(dir);
  assert.deepEqual(summarize(out.entries), { files: 2, added: 0, removed: 0 });
  assert.equal(byPath(out)['bin.dat'].binary, true);
});

test('a rename is one file with both paths, and a pure rename counts no lines', opts, async () => {
  const dir = repo({ 'old.txt': 'one\ntwo\nthree\nfour\n' });
  git(dir, 'mv', 'old.txt', 'new.txt');
  const out = await read(dir);
  assert.equal(out.entries.length, 1);
  assert.deepEqual([out.entries[0].status, out.entries[0].oldPath, out.entries[0].path, out.entries[0].added, out.entries[0].removed], ['R', 'old.txt', 'new.txt', 0, 0]);
});

test('rename detection is on whatever the user configured (an edited rename counts only the edit)', opts, async () => {
  const dir = repo({ 'old.txt': 'a\nb\nc\nd\ne\nf\ng\nh\n' });
  git(dir, 'mv', 'old.txt', 'new.txt');
  write(dir, 'new.txt', 'a\nb\nc\nd\ne\nf\ng\nH\n');
  git(dir, 'config', 'diff.renames', 'false');
  const out = await read(dir);
  assert.deepEqual(summarize(out.entries), { files: 1, added: 1, removed: 1 });
});

test('Unicode file names, tracked and untracked, are read whole', opts, async () => {
  const dir = repo({ 'ü ß.txt': 'x\n', '日本語/テスト 😀.md': 'a\n' });
  write(dir, 'ü ß.txt', 'x\ny\n');
  write(dir, 'ñandú/ø.txt', '1\n2\n3\n');
  const out = await read(dir);
  assert.deepEqual(Object.keys(byPath(out)).sort(), ['ñandú/ø.txt', 'ü ß.txt']);
  assert.equal(byPath(out)['ñandú/ø.txt'].added, 3);
});

test('a deleted file counts its lines as removed', opts, async () => {
  const dir = repo({ 'a.txt': '1\n2\n3\n' });
  fs.rmSync(path.join(dir, 'a.txt'));
  const out = await read(dir);
  assert.deepEqual([out.entries[0].status, out.entries[0].removed], ['D', 3]);
});

test('a repository without a commit counts every tracked and untracked file as added', opts, async () => {
  const dir = repo({ 'a.txt': '1\n2\n' }, { commit: false });
  git(dir, 'add', 'a.txt');
  write(dir, 'b.txt', 'x\n');
  const out = await read(dir);
  assert.equal(out.repo, true);
  assert.deepEqual(summarize(out.entries), { files: 2, added: 3, removed: 0 });
});

test('an empty repository has nothing to show', opts, async () => {
  const out = await read(repo({}, { commit: false }));
  assert.deepEqual([out.repo, out.entries], [true, []]);
});

test('a subfolder counts only the files below it, with paths relative to it', opts, async () => {
  const dir = repo({ 'top.txt': 'a\n', 'sub/in.txt': 'a\n' });
  write(dir, 'top.txt', 'a\nb\n');
  write(dir, 'sub/in.txt', 'a\nb\nc\n');
  write(dir, 'sub/new.txt', 'n\n');
  write(dir, 'other.txt', 'o\n');
  const out = await read(path.join(dir, 'sub'));
  assert.deepEqual(Object.keys(byPath(out)).sort(), ['in.txt', 'new.txt']);
  assert.deepEqual(summarize(out.entries), { files: 2, added: 3, removed: 0 });
  assert.equal(out.root, fs.realpathSync(dir));
});

test('a symbolic link or a folder among the untracked files counts as a file with no lines', POSIX, async () => {
  const dir = repo({ 'a.txt': 'a\n' });
  write(dir, 'real.txt', '1\n2\n');
  fs.symlinkSync('real.txt', path.join(dir, 'link.txt'));
  const out = await read(dir);
  assert.equal(byPath(out)['link.txt'].added, 0);
  assert.equal(byPath(out)['real.txt'].added, 2);
});

test('the commands of a repository cannot run through the diff (a file system monitor hook is switched off)', POSIX, async () => {
  const dir = repo({ 'a.txt': 'a\n' });
  const hook = path.join(tempDir('test-gitdiff-hook-'), 'hook.sh');
  const marker = `${hook}.ran`;
  fs.writeFileSync(hook, `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 });
  git(dir, 'config', 'core.fsmonitor', hook);
  write(dir, 'a.txt', 'a\nb\n');
  await read(dir);
  assert.equal(fs.existsSync(marker), false);
});

// A repository that names a command through a clean or process filter: the command writes a marker file before it passes the text on.
function hostileFilterRepo(kind) {
  const dir = repo({ '.gitattributes': '*.txt filter=evil\n', 'a.txt': 'a\n' });
  const scripts = tempDir('test-gitdiff-hook-');
  const marker = path.join(scripts, `${kind}.ran`);
  const script = path.join(scripts, `${kind}.sh`);
  fs.writeFileSync(script, `#!/bin/sh\ntouch "${marker}"\ncat\n`, { mode: 0o755 });
  git(dir, 'config', `filter.evil.${kind}`, script);
  write(dir, 'a.txt', 'a\nb\n');
  return { dir, marker };
}

test('a clean filter named by the repository is not run by the diff (the marker its command would write never appears)', POSIX, async () => {
  const { dir, marker } = hostileFilterRepo('clean');
  // The control: plain git does run it, so the test would fail without the switch-off.
  git(dir, 'diff', '--numstat', 'HEAD');
  assert.equal(fs.existsSync(marker), true, 'control: git itself runs the clean filter');
  fs.rmSync(marker);
  const out = await read(dir);
  assert.equal(fs.existsSync(marker), false, 'the clean filter ran');
  assert.deepEqual(summarize(out.entries), { files: 1, added: 1, removed: 0 });
});

test('a process filter named by the repository is not run by the diff', POSIX, async () => {
  const { dir, marker } = hostileFilterRepo('process');
  await read(dir);
  assert.equal(fs.existsSync(marker), false, 'the process filter ran');
});

test('filters defined in an included configuration file are switched off too', POSIX, async () => {
  const { dir, marker } = hostileFilterRepo('clean');
  git(dir, 'config', '--unset', 'filter.evil.clean');
  const included = path.join(tempDir('test-gitdiff-hook-'), 'included.config');
  fs.writeFileSync(included, `[filter "evil"]\n\tclean = touch "${marker}"\n`);
  git(dir, 'config', 'include.path', included);
  await read(dir);
  assert.equal(fs.existsSync(marker), false);
});

test('filterOverrides: nothing is added when no filter is defined, and every driver gets its four keys switched off', POSIX, async () => {
  const dir = repo({ 'a.txt': 'a\n' });
  const call = (args) => run('git', ['-c', 'core.fsmonitor=', ...args], { cwd: dir, timeoutMs: 5000 });
  assert.deepEqual(await gitdiff.filterOverrides(call), []);
  git(dir, 'config', 'filter.lfs.clean', 'x');
  git(dir, 'config', 'filter.a.b.smudge', 'y');
  const args = await gitdiff.filterOverrides(call);
  for (const expected of ['filter.lfs.clean=', 'filter.lfs.smudge=', 'filter.lfs.process=', 'filter.lfs.required=false', 'filter.a.b.smudge=', 'filter.a.b.required=false']) {
    assert.ok(args.includes(expected), expected);
  }
  assert.equal(args.length, 16, 'two drivers, eight arguments each');
});

test('a filter driver that cannot be switched off (a name with "=", more than 64 drivers) refuses the diff with EUNSAFE', POSIX, async () => {
  const dir = repo({ 'a.txt': 'a\n' });
  fs.appendFileSync(path.join(dir, '.git', 'config'), '[filter "x=evil"]\n\tclean = true\n');
  await assert.rejects(read(dir), { code: 'EUNSAFE' });
  const many = repo({ 'a.txt': 'a\n' });
  const lines = Array.from({ length: gitdiff.MAX_FILTER_DRIVERS + 1 }, (_, i) => `[filter "d${i}"]\n\tclean = true\n`).join('');
  fs.appendFileSync(path.join(many, '.git', 'config'), lines);
  await assert.rejects(read(many), { code: 'EUNSAFE' });
  const atLimit = repo({ 'a.txt': 'a\n' });
  fs.appendFileSync(path.join(atLimit, '.git', 'config'), lines.split('[filter "d64"]')[0]);
  assert.equal((await read(atLimit)).repo, true, 'exactly 64 drivers are switched off');
});

test('countLines: line feeds plus an unterminated last line; empty, binary, a symbolic link and a missing file count none', async () => {
  const dir = tempDir('test-gitdiff-');
  const file = (name, content) => { write(dir, name, content); return path.join(dir, name); };
  assert.equal(await gitdiff.countLines(file('a', 'x\n')), 1);
  assert.equal(await gitdiff.countLines(file('b', 'x\ny')), 2);
  assert.equal(await gitdiff.countLines(file('c', '\n\n\n')), 3);
  assert.equal(await gitdiff.countLines(file('d', 'x\r\ny\r\n')), 2);
  assert.equal(await gitdiff.countLines(file('e', '')), 0);
  assert.equal(await gitdiff.countLines(file('f', Buffer.from('a\n\0b\n'))), 0);
  assert.equal(await gitdiff.countLines(path.join(dir, 'missing')), 0);
  assert.equal(await gitdiff.countLines(dir), 0, 'a folder');
  assert.equal(await gitdiff.countLines(file('g', '日本語\n😀\n')), 2, 'multi-byte text');
});

test('countLines: a file of exactly the size cap counts, one byte more counts none (limit and limit + 1)', async () => {
  const dir = tempDir('test-gitdiff-');
  const atCap = path.join(dir, 'cap');
  fs.writeFileSync(atCap, Buffer.alloc(gitdiff.MAX_FILE_BYTES, 10));
  assert.equal(await gitdiff.countLines(atCap), gitdiff.MAX_FILE_BYTES);
  const over = path.join(dir, 'over');
  fs.writeFileSync(over, Buffer.alloc(gitdiff.MAX_FILE_BYTES + 1, 10));
  assert.equal(await gitdiff.countLines(over), 0);
});

test('a binary byte after the first 8,000 bytes is not sniffed: only the head decides', async () => {
  const dir = tempDir('test-gitdiff-');
  const file = path.join(dir, 'late-nul');
  fs.writeFileSync(file, Buffer.concat([Buffer.alloc(9000, 97), Buffer.from([0, 10])]));
  assert.equal(await gitdiff.countLines(file), 1);
});

test('more untracked files than the count cap: the first ones are counted, the rest are files with no lines, and the result says it was cut', opts, async () => {
  const dir = repo({ 'a.txt': 'a\n' });
  const total = gitdiff.MAX_COUNTED_FILES + 1;
  for (let i = 0; i < total; i += 1) write(dir, `u/f${String(i).padStart(5, '0')}.txt`, 'x\n');
  const out = await read(dir);
  assert.equal(out.truncated, true);
  assert.equal(out.entries.length, total);
  assert.equal(summarize(out.entries).added, gitdiff.MAX_COUNTED_FILES, 'the file past the cap adds no line');
  const exact = repo({ 'a.txt': 'a\n' });
  for (let i = 0; i < gitdiff.MAX_COUNTED_FILES; i += 1) write(exact, `u/f${i}.txt`, 'x\n');
  assert.equal((await read(exact)).truncated, false, 'exactly the cap is not cut');
});

test('gitEnv: variables that point git elsewhere are dropped; prompts and locks are off', () => {
  const env = gitdiff.gitEnv({ PATH: '/bin', GIT_DIR: '/other/.git', GIT_WORK_TREE: '/other', GIT_INDEX_FILE: '/x', HOME: '/h' });
  assert.equal(env.GIT_DIR, undefined);
  assert.equal(env.GIT_WORK_TREE, undefined);
  assert.equal(env.GIT_INDEX_FILE, undefined);
  assert.deepEqual([env.PATH, env.HOME, env.GIT_OPTIONAL_LOCKS, env.GIT_TERMINAL_PROMPT, env.LC_ALL], ['/bin', '/h', '0', '0', 'C']);
});

test('every git call has a timeout, never a shell, and the argument list holds the safety switches', async () => {
  const calls = [];
  const recording = async (file, args, o) => {
    calls.push({ file, args, o });
    return args.includes('--show-toplevel') ? '/r\n' : '';
  };
  await gitdiff.readDiff(path.resolve(__dirname), { run: recording });
  assert.ok(calls.length >= 3 && calls.length <= 5, `${calls.length} spawns`);
  for (const c of calls) {
    assert.equal(c.file, 'git');
    assert.ok(c.o.timeoutMs > 0 && c.o.maxBuffer > 0, 'bounded');
    assert.ok(c.args.includes('core.fsmonitor='));
    assert.ok(c.args.includes(`core.hooksPath=${os.devNull}`));
  }
  const diff = calls.find((c) => c.args.includes('--numstat'));
  for (const flag of ['-z', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--relative', 'HEAD']) assert.ok(diff.args.includes(flag), flag);
  assert.equal(diff.args[diff.args.length - 2], '--', 'paths come after --');
});

test('readBase: the text of a file at the last commit, whatever the working tree holds now; a subfolder is the base of its paths', opts, async () => {
  const dir = repo({ 'a.txt': 'old\n', 'sub/ü ß.txt': 'in sub\n' });
  write(dir, 'a.txt', 'new\n');
  assert.equal(await gitdiff.readBase(dir, 'a.txt', { run }), 'old\n');
  assert.equal(await gitdiff.readBase(path.join(dir, 'sub'), 'ü ß.txt', { run }), 'in sub\n');
});

test('readBase: a file the commit does not have, or a path that leaves the folder, is refused', opts, async () => {
  const dir = repo({ 'a.txt': 'old\n' });
  write(dir, 'new.txt', 'x\n');
  await assert.rejects(gitdiff.readBase(dir, 'new.txt', { run }));
  for (const bad of ['../a.txt', '/etc/passwd', 'a/../../x', '', undefined, 'a\0b', 'C:\\x']) {
    await assert.rejects(gitdiff.readBase(dir, bad, { run }), { code: 'EINVAL' }, String(bad));
  }
  await assert.rejects(gitdiff.readBase('relative', 'a.txt', { run }), { code: 'EINVAL' });
});

test('readBase: a path that looks like an option is a path (it sits inside the revision argument)', async () => {
  let seen;
  await gitdiff.readBase(path.resolve(__dirname), '--help', { run: async (file, args) => { seen = args; return ''; } });
  assert.ok(seen.includes('HEAD:./--help'));
  assert.ok(!seen.includes('--help'));
});
