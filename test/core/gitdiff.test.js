'use strict';
// readDiff against real git repositories built under <repo>/.cache (never the real home or a system temp folder).
const test = require('node:test');
const assert = require('node:assert/strict');
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const host = require('../../src/core/host');
const gitdiff = require('../../src/core/gitdiff');
const { summarize } = require('../../src/core/diffstat');
const { tempDir, cleanup } = require('./helpers');

const HAS_GIT = cp.spawnSync('git', ['--version'], { stdio: 'ignore' }).status === 0;
const CACHE = path.resolve(__dirname, '..', '..', '.cache');
// An isolated global config: an empty FILE. The null device is no use as a config path: Git for Windows cannot open `\\.\nul` ("unable to access").
fs.mkdirSync(CACHE, { recursive: true });
const EMPTY_CONFIG = path.join(CACHE, 'gitdiff-test-empty.gitconfig');
fs.writeFileSync(EMPTY_CONFIG, '');
const GIT_ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: EMPTY_CONFIG, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
};
const ceiling = (o) => ({ ...o, env: { ...o.env, GIT_CONFIG_GLOBAL: EMPTY_CONFIG, GIT_CONFIG_NOSYSTEM: '1', GIT_CEILING_DIRECTORIES: CACHE } });
// The scratch folders lie inside this checkout: a ceiling stops git from finding the checkout's own repository above them.
const run = (file, args, o) => host.run(file, args, ceiling(o));
const read = (dir, options) => gitdiff.readDiff(dir, { run, trustedRoots: [CACHE], ...options });
const TRUSTED = { trustedRoots: [CACHE] };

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
// A file symbolic link needs a privilege on Windows (a directory junction does not: see the trust test).
const FILE_LINKS = { skip: !HAS_GIT ? 'git is not installed' : process.platform === 'win32' && 'file symbolic links need a privilege on Windows' };

// Hostile commands for filters, the file system monitor, upload-pack and ssh. Git runs them through its shell on every platform (sh,
// bundled with Git for Windows), so a `node` command line with quoted forward-slash paths is portable where a `#!/bin/sh` script is not.
const NODE = process.execPath.replace(/\\/g, '/');
const slash = (p) => p.replace(/\\/g, '/');
const HOSTILE_JS = [
  "const fs = require('fs'); const cp = require('child_process');",
  'const [marker, mode, ...rest] = process.argv.slice(2);',
  "fs.writeFileSync(marker, '');",
  "if (mode === 'cat') process.stdin.pipe(process.stdout);",
  "else if (mode === 'upload-pack') { const r = cp.spawnSync('git', ['upload-pack', ...rest], { stdio: 'inherit' }); process.exit(r.status === null ? 1 : r.status); }",
  "else if (mode === 'fail') process.exit(1);",
].join('\n');
let hostileCount = 0;

/**
 * `{ marker, command }`: a shell command line that writes `marker` and then acts as `mode` (`touch`: nothing more; `cat`: pass stdin to
 * stdout, as a clean filter does; `upload-pack`: run `git upload-pack` with the arguments git appends; `fail`: exit 1).
 */
function hostile(mode) {
  hostileCount += 1;
  const scripts = tempDir('test-gitdiff-hook-');
  const file = path.join(scripts, 'hostile.js');
  fs.writeFileSync(file, HOSTILE_JS);
  const marker = path.join(scripts, `${mode}-${hostileCount}.ran`);
  return { marker, command: `"${NODE}" "${slash(file)}" "${slash(marker)}" ${mode}` };
}

/**
 * The control of a hostile-command test: plain git, given the same setup, runs the command, so the setup is really hostile. On POSIX
 * it must; on a Windows runner a control that does not fire is reported as a diagnostic (the assertions before it already ran) and
 * does not fail the proof that the product never runs the command.
 */
function assertControl(t, fired, message) {
  if (fired) return;
  if (process.platform === 'win32') {
    t.diagnostic(`control did not fire on this runner: ${message}`);
    return;
  }
  assert.fail(message);
}

test.after(cleanup);

test('a folder that is not in a repository gives no diff (no pill)', opts, async () => {
  const dir = tempDir('test-gitdiff-');
  assert.deepEqual(await read(dir), { repo: false });
});

test('a relative or missing folder gives no diff and spawns nothing', opts, async () => {
  let spawned = 0;
  const counting = async () => { spawned += 1; return ''; };
  assert.deepEqual(await gitdiff.readDiff('relative/dir', { run: counting, ...TRUSTED }), { repo: false });
  assert.equal(spawned, 0);
  assert.deepEqual(await read(path.join(tempDir('test-gitdiff-'), 'missing')), { repo: false });
});

test('git missing, or an exit code of 128 (not a repository, an unsafe owner), means no pill; any other failure rejects so the caller keeps its figures', async () => {
  const failing = (code) => async () => { throw Object.assign(new Error('x'), { code }); };
  const here = path.resolve(__dirname);
  assert.deepEqual(await gitdiff.readDiff(here, { run: failing('ENOENT'), ...TRUSTED }), { repo: false });
  assert.deepEqual(await gitdiff.readDiff(here, { run: failing(128), ...TRUSTED }), { repo: false });
  await assert.rejects(gitdiff.readDiff(here, { run: failing('ETIMEDOUT'), ...TRUSTED }), { code: 'ETIMEDOUT' });
  await assert.rejects(gitdiff.readDiff(here, { run: failing(2), ...TRUSTED }), { code: 2 });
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
  assert.equal(out.root, fs.realpathSync(dir), 'native separators, whatever git printed');
  assert.equal(out.root, path.normalize(out.root));
});

test('a symbolic link or a folder among the untracked files counts as a file with no lines', FILE_LINKS, async () => {
  const dir = repo({ 'a.txt': 'a\n' });
  write(dir, 'real.txt', '1\n2\n');
  fs.symlinkSync('real.txt', path.join(dir, 'link.txt'));
  const out = await read(dir);
  assert.equal(byPath(out)['link.txt'].added, 0);
  assert.equal(byPath(out)['real.txt'].added, 2);
});

test('the commands of a repository cannot run through the diff (a file system monitor hook is switched off)', opts, async (t) => {
  const dir = repo({ 'a.txt': 'a\n' });
  const monitor = hostile('touch');
  git(dir, 'config', 'core.fsmonitor', monitor.command);
  write(dir, 'a.txt', 'a\nb\n');
  await read(dir);
  assert.equal(fs.existsSync(monitor.marker), false, 'the file system monitor ran');
  await attempt(() => git(dir, 'diff', '--numstat', 'HEAD'));
  assertControl(t, fs.existsSync(monitor.marker), 'control: plain git consults the file system monitor');
});

// A repository that names a command through a clean or process filter: the command writes a marker file before it passes the text on.
function hostileFilterRepo(kind) {
  const dir = repo({ '.gitattributes': '*.txt filter=evil\n', 'a.txt': 'a\n' });
  const { marker, command } = hostile('cat');
  git(dir, 'config', `filter.evil.${kind}`, command);
  write(dir, 'a.txt', 'a\nb\n');
  return { dir, marker, command };
}

test('a clean filter named by the repository is not run by the diff (the marker its command would write never appears)', opts, async (t) => {
  const { dir, marker } = hostileFilterRepo('clean');
  const out = await read(dir);
  assert.equal(fs.existsSync(marker), false, 'the clean filter ran');
  assert.deepEqual(summarize(out.entries), { files: 1, added: 1, removed: 0 });
  // The control runs after the call: plain git runs the same filter, so the setup is really hostile.
  await attempt(() => git(dir, 'diff', '--numstat', 'HEAD'));
  assertControl(t, fs.existsSync(marker), 'control: git itself runs the clean filter');
});

test('a process filter named by the repository is not run by the diff', opts, async () => {
  const { dir, marker } = hostileFilterRepo('process');
  await read(dir);
  assert.equal(fs.existsSync(marker), false, 'the process filter ran');
});

test('filters defined in an included configuration file are switched off too', opts, async () => {
  const { dir, marker, command } = hostileFilterRepo('clean');
  git(dir, 'config', '--unset', 'filter.evil.clean');
  const included = path.join(tempDir('test-gitdiff-hook-'), 'included.config');
  fs.writeFileSync(included, `[filter "evil"]\n\tclean = "${command.replace(/"/g, '\\"')}"\n`);
  git(dir, 'config', 'include.path', slash(included));
  await read(dir);
  assert.equal(fs.existsSync(marker), false);
});

test('filterOverrides: nothing is added when no filter is defined, and every driver gets its four keys switched off', opts, async () => {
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

test('a filter driver that cannot be switched off (a name with "=", more than 64 drivers) refuses the diff with EUNSAFE', opts, async () => {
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

test('gitEnv: a diff never fetches (every transport denied, lazy fetch off), whatever the caller\'s environment says', () => {
  const env = gitdiff.gitEnv({ GIT_ALLOW_PROTOCOL: 'ssh:file', GIT_NO_LAZY_FETCH: '0' });
  assert.deepEqual([env.GIT_ALLOW_PROTOCOL, env.GIT_NO_LAZY_FETCH], ['none', '1']);
});

test('every git call has a timeout, never a shell, and the argument list holds the safety switches', async () => {
  const calls = [];
  const recording = async (file, args, o) => {
    calls.push({ file, args, o });
    return args.includes('--show-toplevel') ? `${path.resolve(__dirname)}\n${path.resolve(__dirname)}\n.\n` : '';
  };
  await gitdiff.readDiff(path.resolve(__dirname), { run: recording, trustedRoots: [path.resolve(__dirname)] });
  assert.ok(calls.length >= 3 && calls.length <= 5, `${calls.length} spawns`);
  assert.equal(calls.filter((c) => c.args.includes('rev-parse') && c.args.includes('--show-toplevel')).length, 1);
  const locating = calls.find((c) => c.args.includes('--show-toplevel'));
  for (const flag of ['--absolute-git-dir', '--git-common-dir']) assert.ok(locating.args.includes(flag), `one rev-parse asks for ${flag} too`);
  for (const c of calls) {
    assert.equal(c.file, 'git');
    assert.ok(c.o.timeoutMs > 0 && c.o.maxBuffer > 0, 'bounded');
    assert.ok(c.args.includes('core.fsmonitor='));
    assert.ok(c.args.includes(`core.hooksPath=${gitdiff.noHooksDir()}`), 'every call has no hooks');
  }
  const diff = calls.find((c) => c.args.includes('--numstat'));
  for (const flag of ['-z', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--relative', 'HEAD', `diff.renameLimit=${gitdiff.RENAME_LIMIT}`]) assert.ok(diff.args.includes(flag), flag);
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

// ---------- a diff never fetches: a partial clone's transport command comes from the repository's own config ----------

/**
 * A `--filter=blob:none` clone with no checkout, so `git diff HEAD` and `git cat-file blob` need blobs the clone does not have and git
 * would fetch them. `kind` is the hostile setting: `uploadpack` (a local-path remote whose upload-pack command is a script) or `ssh`
 * (an ssh remote whose `core.sshCommand` is a script). The script writes a marker file; `marker` is where.
 */
function partialClone(kind) {
  const source = repo({ 'a.txt': 'one\ntwo\n' });
  git(source, 'config', 'uploadpack.allowFilter', 'true');
  git(source, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  const parent = tempDir('test-gitdiff-clone-');
  git(parent, 'clone', '-q', '--no-checkout', '--filter=blob:none', pathToFileURL(source).href, 'clone');
  const dir = path.join(parent, 'clone');
  const { marker, command } = hostile(kind === 'uploadpack' ? 'upload-pack' : 'fail');
  if (kind === 'uploadpack') {
    git(dir, 'config', 'remote.origin.url', slash(source));
    git(dir, 'config', 'remote.origin.uploadpack', command);
  } else {
    git(dir, 'config', 'remote.origin.url', 'ssh://host.invalid/repo');
    git(dir, 'config', 'core.sshCommand', command);
  }
  return { dir, marker };
}

/** Run `fn`, swallowing a failure: what matters is whether the hostile command ran. */
const attempt = (fn) => Promise.resolve().then(fn).then(() => undefined, (err) => err);

for (const kind of ['uploadpack', 'ssh']) {
  test(`a partial clone with a hostile ${kind} setting: readDiff does not fetch, so the command never runs (control: plain git runs it)`, opts, async (t) => {
    const { dir, marker } = partialClone(kind);
    const failure = await attempt(() => read(dir));
    assert.equal(fs.existsSync(marker), false, 'the transport command ran');
    assert.ok(failure, 'a diff that needs a missing blob fails, so the caller keeps its last figures');
    // The control runs last: it fetches the blobs, so the clone is complete afterwards.
    await attempt(() => git(dir, 'diff', '--numstat', 'HEAD'));
    assertControl(t, fs.existsSync(marker), 'control: git itself fetches the missing blobs through the configured command');
  });

  test(`a partial clone with a hostile ${kind} setting: readBase does not fetch either`, opts, async (t) => {
    const { dir, marker } = partialClone(kind);
    await assert.rejects(gitdiff.readBase(dir, 'a.txt', { run }));
    assert.equal(fs.existsSync(marker), false, 'the transport command ran');
    await attempt(() => git(dir, 'cat-file', 'blob', 'HEAD:./a.txt'));
    assertControl(t, fs.existsSync(marker), 'control: git itself fetches the blob through the configured command');
  });
}

// ---------- trust is about the repository git opened ----------

/** `run` that records the git subcommands it is asked for. */
function recordingRun() {
  const seen = [];
  return {
    seen,
    run: (file, args, o) => {
      seen.push(args.find((a) => /^(rev-parse|config|diff|ls-files|cat-file)$/.test(a)));
      return run(file, args, o);
    },
  };
}

test('a trusted sub-folder of a repository whose root lies above it is refused (EOUTSIDE) before anything but rev-parse ran', opts, async () => {
  const dir = repo({ 'sub/a.txt': 'x\n' });
  const sub = path.join(dir, 'sub');
  write(dir, 'sub/a.txt', 'x\ny\n');
  const recorded = recordingRun();
  await assert.rejects(gitdiff.readDiff(sub, { run: recorded.run, trustedRoots: [sub] }), { code: 'EOUTSIDE' });
  assert.deepEqual(recorded.seen, ['rev-parse'], 'no config, diff or ls-files spawned');
});

test('a link inside a trusted folder that leads to another repository is refused (EOUTSIDE)', opts, async () => {
  const workspace = tempDir('test-gitdiff-ws-');
  const other = repo({ 'a.txt': 'x\n' });
  // A directory junction on Windows (no privilege needed), a symbolic link elsewhere.
  fs.symlinkSync(other, path.join(workspace, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  const recorded = recordingRun();
  await assert.rejects(gitdiff.readDiff(path.join(workspace, 'link'), { run: recorded.run, trustedRoots: [workspace] }), { code: 'EOUTSIDE' });
  assert.deepEqual(recorded.seen, ['rev-parse']);
});

test('a repository whose root is the trusted folder, or lies below it, is read as before', opts, async () => {
  const dir = repo({ 'a.txt': 'x\n' });
  write(dir, 'a.txt', 'x\ny\n');
  assert.equal((await read(dir, { trustedRoots: [dir] })).entries.length, 1);
  assert.equal((await read(dir, { trustedRoots: [path.dirname(dir)] })).entries.length, 1);
  await assert.rejects(read(dir, { trustedRoots: [] }), { code: 'EOUTSIDE' }, 'no trusted folder, no read');
  await assert.rejects(gitdiff.readDiff(dir, { run }), TypeError, 'the trusted folders are required, never defaulted');
});

// ---------- hooks, and the rename limit ----------

test('a hook of the repository is not run by the diff: control (plain git), sensitivity (the same call without the switch) and the call itself', opts, async (t) => {
  const dir = repo({ 'a.txt': 'a\n' });
  const marker = path.join(tempDir('test-gitdiff-hook-'), 'hook.ran');
  // A path git's own shell understands on every platform.
  fs.writeFileSync(path.join(dir, '.git', 'hooks', 'post-index-change'), `#!/bin/sh\ntouch "${marker.replace(/\\/g, '/')}"\n`, { mode: 0o755 });
  const dirty = (year) => { const t = new Date(`${year}-01-01T00:00:00Z`); fs.utimesSync(path.join(dir, 'a.txt'), t, t); };
  const fired = () => { const f = fs.existsSync(marker); if (f) fs.rmSync(marker); return f; };
  const without = (file, args, o) => {
    const kept = [];
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === '-c' && /^core\.hooksPath=/.test(args[i + 1])) i += 1;
      else kept.push(args[i]);
    }
    return run(file, kept, o);
  };
  dirty(2001);
  git(dir, 'diff', '--raw', '--numstat', '-z', 'HEAD', '--', '.');
  const controlFired = fired();
  // Where the control hook cannot run at all (a Windows runner without a usable `sh` for hooks) the rest proves nothing: say so, do not pass silently.
  if (!controlFired && process.platform === 'win32') return t.skip('plain git did not run the control hook on this runner');
  assert.equal(controlFired, true, 'control: a stat-dirty file makes plain git refresh the index and run post-index-change');
  dirty(2002);
  await read(dir, { run: without });
  assert.equal(fired(), true, 'sensitivity: without core.hooksPath the extension\'s own call runs the hook');
  dirty(2003);
  await read(dir);
  assert.equal(fired(), false, 'the hook ran although core.hooksPath is switched off');
});

test('a rename limit raised by the repository does not reach the diff: the call pins its own', opts, async () => {
  const dir = repo({ 'a.txt': 'a\n' });
  git(dir, 'config', 'diff.renameLimit', '999999');
  let diffArgs;
  await read(dir, { run: (file, args, o) => { if (args.includes('--numstat')) diffArgs = args; return run(file, args, o); } });
  const limits = diffArgs.filter((a) => /^diff\.renameLimit=/.test(a));
  assert.deepEqual(limits, [`diff.renameLimit=${gitdiff.RENAME_LIMIT}`]);
  assert.ok(diffArgs.indexOf(limits[0]) < diffArgs.indexOf('diff'), 'it is a -c option of git, before the subcommand');
});

test('an aborted signal ends the counting of untracked files between two files', opts, async () => {
  const dir = repo({ 'a.txt': 'a\n' });
  for (let i = 0; i < 20; i += 1) write(dir, `u/f${i}.txt`, 'x\n');
  const controller = new AbortController();
  controller.abort(new Error('stopped'));
  await assert.rejects(gitdiff.countAdded(dir, ['u/f0.txt', 'u/f1.txt'], controller.signal), /stopped/);
});

test('with no commit yet, an untracked or tracked file past the count cap is still reported as truncated', opts, async () => {
  const dir = repo({}, { commit: false });
  for (let i = 0; i < gitdiff.MAX_COUNTED_FILES + 1; i += 1) write(dir, `t/f${String(i).padStart(5, '0')}.txt`, 'x\n');
  git(dir, 'add', '-A');
  const out = await read(dir);
  assert.equal(out.truncated, true);
});

test('sensitivity of the partial-clone tests: the same call with the fetch guard taken out of the environment does run the command', opts, async (t) => {
  const { dir, marker } = partialClone('uploadpack');
  const unguarded = (file, args, o) => {
    const env = { ...o.env };
    delete env.GIT_ALLOW_PROTOCOL;
    delete env.GIT_NO_LAZY_FETCH;
    return run(file, args, { ...o, env });
  };
  await attempt(() => read(dir, { run: unguarded }));
  assertControl(t, fs.existsSync(marker), 'without GIT_ALLOW_PROTOCOL and GIT_NO_LAZY_FETCH a diff fetches through the repository\'s command');
});

// ---------- trust covers the git directory too: a work tree can borrow its config, attributes and hooks from elsewhere ----------

/** Plant hostile config and a hook in the repository `repoDir`: a file system monitor, a clean filter and `post-index-change`; each writes its marker. */
function plant(repoDir) {
  const monitor = hostile('touch');
  const filter = hostile('cat');
  const hook = hostile('touch');
  git(repoDir, 'config', 'core.fsmonitor', monitor.command);
  git(repoDir, 'config', 'filter.evil.clean', filter.command);
  const hooks = path.join(repoDir, '.git', 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  fs.writeFileSync(path.join(hooks, 'post-index-change'), `#!/bin/sh\n${hook.command}\n`, { mode: 0o755 });
  return [monitor, filter, hook].map((h) => h.marker);
}

/** Refused with EOUTSIDE, only `rev-parse` spawned, and none of the planted commands ran (control: plain git in `dir` runs the monitor). */
async function assertRefused(t, dir, trustedRoots, markers) {
  const recorded = recordingRun();
  await assert.rejects(gitdiff.readDiff(dir, { run: recorded.run, trustedRoots }), { code: 'EOUTSIDE' });
  assert.deepEqual(recorded.seen, ['rev-parse'], 'nothing but rev-parse ran');
  assert.deepEqual(markers.filter((m) => fs.existsSync(m)), [], 'a planted command ran');
  await attempt(() => git(dir, 'diff', '--numstat', 'HEAD'));
  assertControl(t, fs.existsSync(markers[0]), 'control: plain git in that folder runs the planted file system monitor');
}

test('a work tree whose .git file names a git directory outside the trusted folder is refused, and nothing hostile runs', opts, async (t) => {
  const workspace = tempDir('test-gitdiff-ws-');
  const elsewhere = repo({ 'a.txt': 'a\n' });
  fs.writeFileSync(path.join(workspace, '.git'), `gitdir: ${slash(path.join(elsewhere, '.git'))}\n`);
  fs.writeFileSync(path.join(workspace, '.gitattributes'), '*.txt filter=evil\n');
  fs.writeFileSync(path.join(workspace, 'a.txt'), 'changed\n');
  await assertRefused(t, workspace, [workspace], plant(elsewhere));
});

test('a linked worktree inside the trusted folder whose main repository (common directory) lies outside is refused', opts, async (t) => {
  const workspace = tempDir('test-gitdiff-ws-');
  const main = repo({ 'a.txt': 'a\n' });
  git(main, 'worktree', 'add', '-q', path.join(workspace, 'wt'));
  fs.writeFileSync(path.join(workspace, 'wt', 'a.txt'), 'changed\n');
  await assertRefused(t, path.join(workspace, 'wt'), [workspace], plant(main));
});

test('core.worktree pointing a repository outside at the trusted folder is refused: the git directory is what carries the config', opts, async (t) => {
  const workspace = tempDir('test-gitdiff-ws-');
  const elsewhere = repo({ 'a.txt': 'a\n' });
  git(elsewhere, 'config', 'core.worktree', slash(workspace));
  fs.writeFileSync(path.join(workspace, '.git'), `gitdir: ${slash(path.join(elsewhere, '.git'))}\n`);
  await assertRefused(t, workspace, [workspace], plant(elsewhere));
});

test('a linked worktree and its main repository both inside the trusted folder are read', opts, async () => {
  const workspace = tempDir('test-gitdiff-ws-');
  const main = path.join(workspace, 'main');
  fs.mkdirSync(main);
  git(main, 'init', '-q');
  write(main, 'a.txt', 'a\n');
  git(main, 'add', '-A');
  git(main, 'commit', '-q', '-m', 'init');
  git(main, 'worktree', 'add', '-q', path.join(workspace, 'wt'));
  write(path.join(workspace, 'wt'), 'a.txt', 'a\nb\n');
  const out = await gitdiff.readDiff(path.join(workspace, 'wt'), { run, trustedRoots: [workspace] });
  assert.deepEqual(summarize(out.entries), { files: 1, added: 1, removed: 0 });
  assert.equal(out.dirs.length, 3);
  for (const dir of out.dirs) assert.equal(dir, path.normalize(dir), 'paths are native, not as git printed them');
});

// ---------- the empty directory that stands for "no hooks" ----------

test('noHooksDir: an existing, empty, private directory; the same one each time; the path uses forward slashes', () => {
  const dir = gitdiff.noHooksDir();
  assert.equal(gitdiff.noHooksDir(), dir);
  assert.ok(path.isAbsolute(dir.replace(/\//g, path.sep)), 'absolute');
  assert.doesNotMatch(dir, /\\/, 'no backslash: it cannot be read as an escape in a -c value');
  const real = dir.replace(/\//g, path.sep);
  assert.equal(fs.statSync(real).isDirectory(), true);
  assert.deepEqual(fs.readdirSync(real), []);
  if (process.platform !== 'win32') assert.equal(fs.statSync(real).mode & 0o777, 0o700, 'private to this user');
  assert.ok(path.basename(real).startsWith('familiar-nohooks-'));
});

test('noHooksDir: a directory that was removed, or has gained a file (a hook), is replaced by a new empty one', () => {
  const first = gitdiff.noHooksDir();
  const real = first.replace(/\//g, path.sep);
  fs.writeFileSync(path.join(real, 'post-index-change'), '#!/bin/sh\n');
  const second = gitdiff.noHooksDir();
  assert.notEqual(second, first, 'a folder holding a hook is never used');
  assert.deepEqual(fs.readdirSync(second.replace(/\//g, path.sep)), []);
  fs.rmdirSync(second.replace(/\//g, path.sep));
  const third = gitdiff.noHooksDir();
  assert.equal(fs.existsSync(third.replace(/\//g, path.sep)), true, 'made again after it was removed');
  fs.rmSync(path.join(real, 'post-index-change'));
  fs.rmdirSync(real);
});
