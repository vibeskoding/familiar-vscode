'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const host = require('../../src/core/host');
const h = require('./helpers');

test.after(h.cleanup);

const px = path.posix;
const w = path.win32;
/** A `/proc/<pid>/stat` line with `comm`, parent `ppid` and start time `start` (field 22). */
const statLine = (pid, comm, ppid, start) => `${pid} (${comm}) S ${ppid} ${pid} ${ppid} 34816 ${pid} 4194304 12000 0 0 0 100 20 0 0 20 0 11 0 ${start} 1234567 890 18446744073709551615`;

test('configDir: CLAUDE_CONFIG_DIR when absolute, else <home>/.claude', () => {
  const abs = path.join(h.REPO, 'custom-claude');
  assert.equal(host.configDir({ env: { CLAUDE_CONFIG_DIR: abs }, home: '/h' }), abs);
  assert.equal(host.configDir({ env: { CLAUDE_CONFIG_DIR: `  ${abs}  ` }, home: '/h' }), abs);
  assert.equal(host.configDir({ env: {}, home: '/h' }), path.join('/h', '.claude'));
  assert.equal(host.configDir({ env: { CLAUDE_CONFIG_DIR: '' }, home: '/h' }), path.join('/h', '.claude'));
  assert.equal(host.configDir({ env: { CLAUDE_CONFIG_DIR: 'relative/dir' }, home: '/h' }), path.join('/h', '.claude'), 'a relative folder is ignored');
  assert.equal(host.configDir({ env: { CLAUDE_CONFIG_DIR: 'x\0y' }, home: '/h' }), path.join('/h', '.claude'));
  assert.equal(host.configDir({ env: {}, home: '/ü/日本語' }), path.join('/ü/日本語', '.claude'));
});

test('resolveProgram: setting, local bin, PATH, bare name; Windows prefers .exe over .cmd', () => {
  const none = () => false;
  assert.equal(host.resolveProgram('  /opt/claude  ', 'claude', { platform: 'linux', home: '/h', exists: none }), '/opt/claude');
  assert.equal(host.resolveProgram('   ', 'claude', { platform: 'linux', home: '/h', exists: none, env: {} }), 'claude');
  assert.equal(host.resolveProgram(undefined, 'claude', { platform: 'linux', home: '/h', exists: (f) => f === '/h/.local/bin/claude', env: {} }), '/h/.local/bin/claude');
  assert.equal(host.resolveProgram('', 'claude', { platform: 'linux', home: '/h', exists: none, env: {} }), 'claude');
  const both = (f) => f === 'C:\\Users\\x\\.local\\bin\\claude.exe' || f === 'C:\\Users\\x\\.local\\bin\\claude.cmd';
  assert.equal(host.resolveProgram('', 'claude', { platform: 'win32', home: 'C:\\Users\\x', exists: both, env: {} }), 'C:\\Users\\x\\.local\\bin\\claude.exe');
  const onlyCmd = (f) => f === 'C:\\Users\\x\\.local\\bin\\claude.cmd';
  assert.equal(host.resolveProgram('', 'claude', { platform: 'win32', home: 'C:\\Users\\x', exists: onlyCmd, env: {} }), 'C:\\Users\\x\\.local\\bin\\claude.cmd');
  assert.equal(host.resolveProgram('', 'claude', { platform: 'win32', home: 'C:\\Users\\x', exists: none, env: {} }), 'claude');
});

test('existsWithin: a file that is there, one that is not, and a path that never answers (a dead share) is "no" after the limit, not a wait', async () => {
  const here = path.join(h.REPO, 'package.json');
  assert.equal(await host.existsWithin(here), true);
  assert.equal(await host.existsWithin(path.join(h.REPO, 'no-such-file')), false);
  const started = Date.now();
  assert.equal(await host.existsWithin('/dead/share/claude', { access: () => new Promise(() => {}), timeoutMs: 30 }), false);
  assert.ok(Date.now() - started < 1000);
  assert.equal(await host.existsWithin('/x', { access: () => { throw new Error('sync throw'); } }), false);
});

test('resolveProgramAsync: the same order as resolveProgram (setting, local bin, PATH, bare name), and a dead PATH entry is skipped after its limit', async () => {
  const only = (...files) => async (f) => { if (!files.includes(f)) throw new Error('ENOENT'); };
  const opts = { platform: 'linux', home: '/h', env: {} };
  assert.equal(await host.resolveProgramAsync('  /opt/claude  ', 'claude', { ...opts, access: only() }), '/opt/claude');
  assert.equal(await host.resolveProgramAsync('', 'claude', { ...opts, access: only() }), 'claude');
  assert.equal(await host.resolveProgramAsync(undefined, 'claude', { ...opts, access: only('/h/.local/bin/claude', '/usr/bin/claude') }), '/h/.local/bin/claude');
  const env = { PATH: ['', '.', '/dead/share', '/usr/bin'].join(':') };
  const dead = async (f) => (f.startsWith('/dead/') ? new Promise(() => {}) : only('/usr/bin/claude')(f));
  assert.equal(await host.resolveProgramAsync(undefined, 'claude', { ...opts, env, access: dead, timeoutMs: 20 }), '/usr/bin/claude');
  const both = only('C:\\Users\\x\\.local\\bin\\claude.exe', 'C:\\Users\\x\\.local\\bin\\claude.cmd');
  assert.equal(await host.resolveProgramAsync('', 'claude', { platform: 'win32', home: 'C:\\Users\\x', env: {}, access: both }), 'C:\\Users\\x\\.local\\bin\\claude.exe');
  assert.equal(await host.resolveProgramAsync('', 'claude', { platform: 'win32', home: 'C:\\Users\\x', env: { Path: 'relative;..' }, access: only() }), 'claude', 'relative entries are never searched');
});

test('resolveOnPathAsync (audit B5/B6, spawnPlan): finds a bare name without a synchronous call, skips a dead entry after its limit, remembers the answer, and keeps relative entries out', async () => {
  host.forgetPathAnswers();
  const calls = [];
  const access = async (f) => {
    calls.push(f);
    if (f.startsWith('/dead/')) return new Promise(() => {});
    if (f !== '/usr/bin/claude') throw new Error('ENOENT');
  };
  const env = { PATH: ['', '.', 'rel', '/dead/share', '/usr/bin'].join(':') };
  const opts = { platform: 'linux', env, access, timeoutMs: 20 };
  assert.equal(await host.resolveOnPathAsync('claude', opts), '/usr/bin/claude');
  const first = calls.length;
  assert.deepEqual(calls.filter((c) => !c.startsWith('/dead/') && c !== '/usr/bin/claude'), [], 'relative entries are never asked');
  assert.equal(await host.resolveOnPathAsync('claude', opts), '/usr/bin/claude');
  assert.equal(calls.length, first, 'the second lookup is answered from memory');
  assert.equal(await host.resolveOnPathAsync('nothere', opts), undefined);
  const sync = [];
  assert.equal(await host.resolveOnPathAsync('claude', { platform: 'linux', env, exists: (f) => { sync.push(f); return f === '/usr/bin/claude'; } }), '/usr/bin/claude', 'a synchronous seam is honoured and not cached');
  assert.ok(sync.length > 0);
  host.forgetPathAnswers();
});

test('spawnPlan with a bare name makes no synchronous disk call, and the second spawn does not look again', async () => {
  host.forgetPathAnswers();
  const dir = h.tempDir('test-spawnplan-');
  // Windows looks a bare name up as <name>.exe first; other platforms use the name as it is.
  const program = path.join(dir, process.platform === 'win32' ? 'fakeprog.exe' : 'fakeprog');
  fs.writeFileSync(program, '#!/bin/sh\n');
  const names = ['existsSync', 'statSync', 'lstatSync', 'accessSync'];
  const originals = names.map((n) => fs[n]);
  const seen = [];
  names.forEach((n, i) => { fs[n] = (...args) => { seen.push(n); return originals[i](...args); }; });
  let plan;
  let again;
  try {
    plan = await host.spawnPlan('fakeprog', ['x'], { platform: process.platform, env: { PATH: `${path.join(dir, 'missing')}${path.delimiter}${dir}` } });
    again = await host.spawnPlan('fakeprog', ['y'], { platform: process.platform, env: { PATH: `${path.join(dir, 'missing')}${path.delimiter}${dir}` } });
  } finally {
    names.forEach((n, i) => { fs[n] = originals[i]; });
  }
  assert.equal(plan.file, program);
  assert.deepEqual(again.args, ['y']);
  assert.deepEqual(seen, []);
  await assert.rejects(host.spawnPlan('no-such-program-x', [], { env: { PATH: dir } }), (e) => e.code === 'ENOENT');
  host.forgetPathAnswers();
});

test('isDirectoryWithin: a folder, a file, a missing path, and a stat that never answers (a dead share) is "no" after the limit', async () => {
  assert.equal(await host.isDirectoryWithin(h.REPO), true);
  assert.equal(await host.isDirectoryWithin(path.join(h.REPO, 'package.json')), false);
  assert.equal(await host.isDirectoryWithin(path.join(h.REPO, 'no-such-folder')), false);
  const original = fs.promises.stat;
  fs.promises.stat = () => new Promise(() => {});
  try {
    const started = Date.now();
    assert.equal(await host.isDirectoryWithin('/dead/share', 30), false);
    assert.ok(Date.now() - started < 1000);
  } finally {
    fs.promises.stat = original;
  }
});

test('resolveOnPath: absolute PATH entries only, never the working directory', () => {
  const exists = (f) => ['/usr/bin/claude', 'claude', './claude', '/rel/claude'].includes(f);
  const env = { PATH: ['', '.', 'rel', '/nonexistent', '/usr/bin'].join(':') };
  assert.equal(host.resolveOnPath('claude', { platform: 'linux', env, exists }), '/usr/bin/claude');
  assert.equal(host.resolveOnPath('claude', { platform: 'linux', env: { PATH: '.:rel:' }, exists }), undefined, 'relative entries are skipped');
  assert.equal(host.resolveOnPath('claude', { platform: 'linux', env: {}, exists }), undefined);
  const winExists = (f) => f === 'D:\\tools\\claude.cmd' || f === 'C:\\bin\\claude.exe';
  assert.equal(host.resolveOnPath('claude', { platform: 'win32', env: { Path: '.;C:\\bin;D:\\tools' }, exists: winExists }), 'C:\\bin\\claude.exe');
  assert.equal(host.resolveOnPath('claude', { platform: 'win32', env: { Path: 'D:\\tools;C:\\bin' }, exists: winExists }), 'D:\\tools\\claude.cmd', 'first folder wins');
  assert.equal(host.resolveOnPath('claude', { platform: 'win32', env: { Path: '.;tools' }, exists: () => true }), undefined);
});

const NPM_SHIM = [
  '@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', '',
  'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"', ')', '',
  'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*',
].join('\r\n');

test('shimEntry reads the JS entry of an npm shim and nothing else', () => {
  assert.equal(host.shimEntry(NPM_SHIM), 'node_modules\\@anthropic-ai\\claude-code\\cli.js');
  assert.equal(host.shimEntry('"%dp0%\\bin\\cli.mjs" %*'), 'bin\\cli.mjs');
  assert.equal(host.shimEntry('"%dp0%\\..\\..\\evil.js" %*'), undefined, 'no traversal');
  assert.equal(host.shimEntry('"%dp0%\\x\\run.exe" %*'), 'x\\run.exe', 'a native entry is accepted (m14)');
  assert.equal(host.shimEntry('"%dp0%\\x\\run.bat" %*'), undefined);
  assert.equal(host.shimEntry('echo hi'), undefined);
  assert.equal(host.shimEntry(undefined), undefined);
});

test('spawnPlan: absolute programs only, bare names from PATH or refused', async () => {
  const exists = (f) => f === '/usr/bin/claude';
  const env = { PATH: '.:/usr/bin' };
  assert.deepEqual(await host.spawnPlan('claude', ['a'], { platform: 'linux', env, exists }), { file: '/usr/bin/claude', args: ['a'], options: {} });
  assert.deepEqual(await host.spawnPlan('/opt/x/claude', [], { platform: 'linux', env, exists }), { file: '/opt/x/claude', args: [], options: {} });
  await assert.rejects(host.spawnPlan('missing', [], { platform: 'linux', env, exists }), { code: 'ENOENT' });
  await assert.rejects(host.spawnPlan('./claude', [], { platform: 'linux', env, exists }), { code: 'ENOENT' }, 'a relative path is not an absolute program');
  await assert.rejects(host.spawnPlan('', [], { platform: 'linux', env, exists }), { code: 'EINVAL' });
  await assert.rejects(host.spawnPlan('/bin/x\0y', [], { platform: 'linux', env, exists }), { code: 'EINVAL' });
  await assert.rejects(host.spawnPlan('/bin/x', ['a\0b'], { platform: 'linux', env, exists }), { code: 'EINVAL' });
  await assert.rejects(host.spawnPlan('/bin/x', [5], { platform: 'linux', env, exists }), { code: 'EINVAL' });
});

test('spawnPlan on Windows: .exe as is; .cmd shim becomes node + entry with the arguments untouched; unresolvable shims and .bat are refused', async () => {
  const shim = 'C:\\Users\\x\\AppData\\Roaming\\npm\\claude.cmd';
  const entry = 'C:\\Users\\x\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js';
  const nasty = ['--', '& calc', '%PATH%', '^', '"quoted"', '!x!', 'line1\r\nline2', '| del *', '<in >out'];
  const withNodeNext = { platform: 'win32', env: { Path: '' }, exists: (f) => f === 'C:\\Users\\x\\AppData\\Roaming\\npm\\node.exe', readFile: async () => Buffer.from(NPM_SHIM) };
  const plan = await host.spawnPlan(shim, nasty, withNodeNext);
  assert.deepEqual(plan, { file: 'C:\\Users\\x\\AppData\\Roaming\\npm\\node.exe', args: [entry, ...nasty], options: {} });
  assert.ok(!/cmd\.exe$/i.test(plan.file), 'cmd.exe is never involved');
  const withNodeOnPath = { platform: 'win32', env: { Path: 'C:\\node' }, exists: (f) => f === 'C:\\node\\node.exe', readFile: async () => Buffer.from(NPM_SHIM) };
  assert.equal((await host.spawnPlan(shim, [], withNodeOnPath)).file, 'C:\\node\\node.exe');
  const exe = 'C:\\Users\\x\\.local\\bin\\claude.exe';
  assert.deepEqual(await host.spawnPlan(exe, ['a'], { platform: 'win32', env: {}, exists: () => true }), { file: exe, args: ['a'], options: {} });
  const noEntry = { platform: 'win32', env: { Path: 'C:\\node' }, exists: () => true, readFile: async () => Buffer.from('@echo hi & calc') };
  await assert.rejects(host.spawnPlan(shim, ['x'], noEntry), { code: 'ESHIM' });
  const noNode = { platform: 'win32', env: { Path: '' }, exists: () => false, readFile: async () => Buffer.from(NPM_SHIM) };
  await assert.rejects(host.spawnPlan(shim, [], noNode), { code: 'ESHIM' });
  const unreadable = { platform: 'win32', env: {}, exists: () => true, readFile: async () => { throw new Error('EACCES'); } };
  await assert.rejects(host.spawnPlan(shim, [], unreadable), { code: 'ESHIM' });
  await assert.rejects(host.spawnPlan('C:\\x\\run.bat', [], { platform: 'win32', env: {}, exists: () => true }), { code: 'ESHIM' });
  await assert.rejects(host.spawnPlan('C:\\x\\RUN.CMD', [], { ...noEntry }), { code: 'ESHIM' }, 'extension match is case-insensitive');
});

test('spawnPlan on Windows: a shim that points at a native .exe runs that file directly', async () => {
  const shim = 'C:\\Users\\x\\AppData\\Roaming\\npm\\claude.cmd';
  const text = '@ECHO off\r\n"%dp0%\\node_modules\\@x\\claude\\bin\\claude.exe"   %*';
  const opts = { platform: 'win32', env: { Path: '' }, exists: () => false, readFile: async () => Buffer.from(text) };
  assert.deepEqual(await host.spawnPlan(shim, ['--bg', '--', '& calc'], opts), {
    file: 'C:\\Users\\x\\AppData\\Roaming\\npm\\node_modules\\@x\\claude\\bin\\claude.exe', args: ['--bg', '--', '& calc'], options: {},
  });
  assert.equal(host.shimEntry('"%dp0%\\..\\evil.exe" %*'), undefined);
});

test('windowsTool points into %SystemRoot%\\System32', () => {
  assert.equal(host.windowsTool('WindowsPowerShell\\v1.0\\powershell.exe', { SystemRoot: 'D:\\Win' }), 'D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.equal(host.windowsTool('x.exe', {}), 'C:\\Windows\\System32\\x.exe');
  assert.ok(w.isAbsolute(host.windowsTool('x.exe', { windir: 'E:\\W' })));
});

const node = process.execPath;

test('run: stdout, arguments byte for byte, cwd, no shell', async () => {
  assert.equal(await host.run(node, ['-e', 'process.stdout.write("ok")']), 'ok');
  const nasty = '& calc %PATH% "q" ^ !x! $(id) `id` ü 日本語 😀';
  assert.equal(await host.run(node, ['-e', 'process.stdout.write(process.argv[1])', nasty]), nasty);
  const dir = h.tempDir();
  const out = await host.run(node, ['-e', 'process.stdout.write(process.cwd())'], { cwd: dir });
  assert.equal(fs.realpathSync(out), fs.realpathSync(dir));
});

test('run: errors carry ENOENT, ETIMEDOUT or the exit code; message is stderr only, at most 2 KB', async () => {
  await assert.rejects(host.run(path.join(h.tempDir(), 'no-such-program'), []), (e) => e.code === 'ENOENT' && host.isMissingProgram(e));
  await assert.rejects(host.run('no-such-program-familiar', []), (e) => e.code === 'ENOENT' && host.isMissingProgram(e), 'a bare name that is not on PATH never spawns');
  await assert.rejects(host.run(node, ['-e', 'console.error("boom"); process.exit(3)']), (e) => e.code === 3 && e.message === 'boom');
  await assert.rejects(host.run(node, ['-e', 'console.log("STDOUT-" + "SECRET"); process.exit(2)']), (e) => e.code === 2 && !e.message.includes('STDOUT-SECRET'));
  await assert.rejects(host.run(node, ['-e', 'console.error("x".repeat(5000)); process.exit(1)']), (e) => e.message.length === 2048);
  await assert.rejects(host.run(node, ['-e', 'process.exit(4)', 'MY-PROMPT-TEXT']), (e) => e.code === 4 && e.message === 'the program exited with code 4', 'the command line (a prompt) is not echoed');
  const started = Date.now();
  await assert.rejects(host.run(node, ['-e', 'setInterval(() => {}, 1000)'], { timeoutMs: 300 }), (e) => e.code === 'ETIMEDOUT' && !host.isMissingProgram(e));
  assert.ok(Date.now() - started < 10000, 'the child was killed at the timeout');
  await assert.rejects(host.run(node, ['-e', 'process.stdout.write("y".repeat(5000))'], { maxBuffer: 100 }), (e) => e.code !== 'ETIMEDOUT');
});

test('run: aborting `signal` kills the child at once and rejects; an already aborted signal never leaves a child running', async () => {
  const dir = h.tempDir();
  const pidFile = path.join(dir, 'pid');
  const script = 'require("fs").writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)';
  const controller = new AbortController();
  const running = host.run(node, ['-e', script, pidFile], { signal: controller.signal, timeoutMs: 30000 });
  const failed = assert.rejects(running, (e) => e.code === 'ABORT_ERR' || e.name === 'AbortError' || /abort/i.test(e.message));
  const start = Date.now();
  while (!fs.existsSync(pidFile) || !fs.readFileSync(pidFile, 'utf8')) {
    assert.ok(Date.now() - start < 10000, 'the child started');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  assert.equal(host.alive(pid), true, 'running before the abort');
  controller.abort();
  await failed;
  assert.equal(await host.waitForExit(pid, 5000), true, 'the child is gone after the abort');
  const early = new AbortController();
  early.abort();
  await assert.rejects(host.run(node, ['-e', 'setInterval(() => {}, 1000)'], { signal: early.signal, timeoutMs: 30000 }));
});

test('run: a working folder that does not exist is ENOCWD (never read as a missing program), and nothing is spawned', async () => {
  const gone = path.join(h.tempDir(), 'renamed-away');
  const marker = path.join(h.tempDir(), 'spawned');
  await assert.rejects(host.run(node, ['-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, 'x')`], { cwd: gone }), (e) => (
    e.code === 'ENOCWD' && e.folder === gone && host.isMissingFolder(e) && !host.isMissingProgram(e) && e.message.includes(gone)));
  assert.equal(fs.existsSync(marker), false, 'the program never ran');
  const file = path.join(h.tempDir(), 'a-file');
  fs.writeFileSync(file, '');
  await assert.rejects(host.run(node, ['-e', ''], { cwd: file }), { code: 'ENOCWD' }, 'a file is not a folder');
  assert.equal(await host.run(node, ['-e', 'process.stdout.write("ok")']), 'ok', 'no cwd: the call runs as before');
  assert.equal(host.isMissingFolder(Object.assign(new Error('x'), { code: 'ENOENT' })), false);
  assert.equal(await host.isDirectory(h.tempDir()), true);
  assert.equal(await host.isDirectory(gone), false);
});

test('isMissingProgram: true only for ENOENT', () => {
  assert.equal(host.isMissingProgram(Object.assign(new Error('x'), { code: 'ENOENT' })), true);
  for (const bad of [new Error('x'), Object.assign(new Error('x'), { code: 'ETIMEDOUT' }), Object.assign(new Error('x'), { code: 2 }), null, undefined, 'ENOENT']) {
    assert.equal(host.isMissingProgram(bad), false);
  }
});

test('alive and waitForExit', async () => {
  assert.equal(host.alive(process.pid), true);
  for (const bad of [0, -1, 1.5, NaN, Infinity, '12', null, undefined]) assert.equal(host.alive(bad), false, String(bad));
  const dead = cp.spawnSync(node, ['-e', '']);
  assert.equal(host.alive(dead.pid), false);
  assert.equal(await host.waitForExit(dead.pid, 200), true);
  const t0 = Date.now();
  assert.equal(await host.waitForExit(process.pid, 300), false);
  assert.ok(Date.now() - t0 >= 250);
});

test('parseProcStat: command names with spaces and parentheses; field 22 is the start key', () => {
  assert.deepEqual(host.parseProcStat(statLine(572026, '2.1.348', 572010, 8123456)), { pid: 572026, ppid: 572010, startKey: '8123456', command: '2.1.348' });
  assert.deepEqual(host.parseProcStat(statLine(42, 'a (b) c', 7, 99)), { pid: 42, ppid: 7, startKey: '99', command: 'a (b) c' });
  assert.deepEqual(host.parseProcStat(statLine(5, 'Web Content', 1, 0)), { pid: 5, ppid: 1, startKey: '0', command: 'Web Content' });
  assert.deepEqual(host.parseProcStat(`${statLine(5, 'x', 1, 7)}\n`).startKey, '7');
  for (const bad of ['', 'garbage', '5 (x) S', '5 (x) S 1 2 3', '(x) S 1 2', 'a (x) S 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22', undefined, null, 7]) {
    assert.equal(host.parseProcStat(bad), undefined, String(bad));
  }
});

test('parsePsOutput: macOS ps rows with lstart dates; other lines are skipped', () => {
  const text = [
    '    1     0 Sat Dec 19 09:00:01 2026 /sbin/launchd',
    '  501     1 Fri Dec  4 10:00:00 2026 /Applications/Visual Studio Code.app/Contents/MacOS/Electron --type=extensionHost --x=ü',
    '  777   501 Sat Dec 19 09:30:00 2026 claude --resume 0b3f1c52',
    'not a row',
    '',
  ].join('\n');
  assert.deepEqual(host.parsePsOutput(text), [
    { pid: 1, ppid: 0, startKey: 'Sat Dec 19 09:00:01 2026', command: '/sbin/launchd' },
    { pid: 501, ppid: 1, startKey: 'Fri Dec 4 10:00:00 2026', command: '/Applications/Visual Studio Code.app/Contents/MacOS/Electron --type=extensionHost --x=ü' },
    { pid: 777, ppid: 501, startKey: 'Sat Dec 19 09:30:00 2026', command: 'claude --resume 0b3f1c52' },
  ]);
  assert.deepEqual(host.parsePsOutput(''), []);
  assert.deepEqual(host.parsePsOutput(undefined), []);
});

test('parseCimJson: one object or an array, null CommandLine, both date forms, BOM, bad JSON', () => {
  const one = '{"ProcessId":10,"ParentProcessId":4,"CreationDate":"\\/Date(1766112000000)\\/","CommandLine":"C:\\\\x\\\\claude.exe --bg"}';
  assert.deepEqual(host.parseCimJson(one), [{ pid: 10, ppid: 4, startKey: '1766112000000', command: 'C:\\x\\claude.exe --bg' }]);
  const many = '[{"ProcessId":0,"ParentProcessId":0,"CreationDate":null,"CommandLine":null},{"ProcessId":11,"ParentProcessId":10,"CreationDate":"2026-12-19T03:54:00.1234567+07:00","CommandLine":"node 日本語"},{"nope":1}]';
  assert.deepEqual(host.parseCimJson(many), [
    { pid: 0, ppid: 0, startKey: '', command: '' },
    { pid: 11, ppid: 10, startKey: '2026-12-19T03:54:00.1234567+07:00', command: 'node 日本語' },
  ]);
  assert.deepEqual(host.parseCimJson(`\uFEFF${one}`).length, 1);
  assert.deepEqual(host.parseCimJson('{"ProcessId":3,"ParentProcessId":1,"CreationDate":{"value":"\\/Date(5)\\/","DisplayHint":2},"CommandLine":"a"}')[0].startKey, '5');
  assert.deepEqual(host.parseCimJson(''), []);
  assert.deepEqual(host.parseCimJson('  \n'), []);
  assert.throws(() => host.parseCimJson('{"secret": "sk-ant-abc'), (e) => !e.message.includes('sk-ant'));
});

/** A fake `fs.promises` whose /proc holds `files` (path -> text). */
const fakeProc = (files) => ({ readFile: async (f) => { if (!(f in files)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); return files[f]; } });

test('ProcessTable on Linux: requested pids and their parents from /proc, dead pids absent', async () => {
  const fsp = fakeProc({
    '/proc/100/stat': statLine(100, 'claude (x)', 50, 5000), '/proc/100/cmdline': 'claude\0--resume\0abc\0',
    '/proc/50/stat': statLine(50, 'code', 1, 4000), '/proc/50/cmdline': 'code\0--type=extensionHost\0',
    '/proc/200/stat': statLine(200, 'zombie', 1, 6000),
  });
  const runner = async () => { throw new Error('no external command on Linux'); };
  const table = new host.ProcessTable({ platform: 'linux', runner, fsp });
  const snap = await table.snapshot([100, 300, 200, 100, -5, 0, 1.5, 'x']);
  assert.deepEqual([...snap.keys()].sort((a, b) => a - b), [50, 100, 200]);
  assert.deepEqual(snap.get(100), { ppid: 50, command: 'claude --resume abc', startKey: '5000' });
  assert.equal(snap.get(50).command, 'code --type=extensionHost');
  assert.equal(snap.get(200).command, 'zombie', 'falls back to the command name without cmdline');
  assert.equal(snap.has(300), false);
  assert.equal((await table.snapshot([])).size, 0);
  assert.equal((await table.snapshot(undefined)).size, 0);
});

const PS_TEXT = [
  '  1  0 Sat Dec 19 09:00:01 2026 /sbin/launchd',
  '  501 1 Fri Dec  4 10:00:00 2026 Electron --type=extensionHost',
  '  777 501 Sat Dec 19 09:30:00 2026 claude x',
  '  888 1 Sat Dec 19 09:31:00 2026 other',
].join('\n');

/** A ProcessTable on `platform` with a recording runner; `alive` is the set of live pids, `clock.now` the time. */
function cachedTable(platform, answer, alive = new Set([1, 501, 777, 888, 10, 4, 12]), clock = { now: 1000000 }) {
  const calls = [];
  const state = { running: 0, peak: 0 };
  const runner = async (file, args, opts) => {
    calls.push({ file, args, opts });
    state.running += 1;
    state.peak = Math.max(state.peak, state.running);
    await new Promise((r) => setImmediate(r));
    state.running -= 1;
    return answer(file, args, opts);
  };
  return { table: new host.ProcessTable({ platform, runner, isAlive: (pid) => alive.has(pid), clock: () => clock.now }), calls, alive, clock, state };
}

test('ProcessTable on macOS: ps under the C locale, cached per pid, unknown pids cost one ps', async () => {
  const t = cachedTable('darwin', () => PS_TEXT);
  const snap = await t.table.snapshot([777]);
  assert.deepEqual([...snap.keys()].sort((x, y) => x - y), [501, 777], 'the pid and its parent from one ps');
  assert.equal(snap.get(777).startKey, 'Sat Dec 19 09:30:00 2026');
  assert.equal(t.calls.length, 1);
  assert.equal(t.calls[0].file, '/bin/ps');
  assert.deepEqual(t.calls[0].args, ['-A', '-o', 'pid=,ppid=,lstart=,command=']);
  assert.equal(t.calls[0].opts.env.LC_ALL, 'C');
  assert.equal(t.calls[0].opts.env.LANG, 'C');
  await t.table.snapshot([777]);
  assert.equal(t.calls.length, 1, 'known live pids cost no process');
  const more = await t.table.snapshot([777, 888]);
  assert.equal(t.calls.length, 2, 'an unknown pid costs one ps');
  assert.deepEqual([...more.keys()].sort((x, y) => x - y), [1, 501, 777, 888]);
});

test('ProcessTable: dead pids leave the cache and the answer; a pid that is not found is not asked again within 1 s', async () => {
  const t = cachedTable('darwin', () => PS_TEXT);
  await t.table.snapshot([777]);
  t.alive.delete(777);
  assert.equal((await t.table.snapshot([777])).has(777), false, 'a dead cached pid is gone');
  assert.equal(t.calls.length, 1, 'and costs no process');
  assert.equal(t.table.rows.has(777), false);
  t.alive.add(999);
  const missing = await t.table.snapshot([999]);
  assert.equal(missing.size, 0);
  assert.equal(t.calls.length, 2);
  await t.table.snapshot([999]);
  await t.table.snapshot([999]);
  assert.equal(t.calls.length, 2, 'a burst of calls for a pid the system does not know costs nothing');
  t.clock.now += 1001;
  await t.table.snapshot([999]);
  assert.equal(t.calls.length, 3, 'after the burst window it is asked again');
});

test('ProcessTable: never more than one external command at a time, concurrent calls end up sharing the answer', async () => {
  const t = cachedTable('darwin', () => PS_TEXT);
  const results = await Promise.all([t.table.snapshot([777]), t.table.snapshot([777]), t.table.snapshot([777, 888]), t.table.snapshot([888, 777])]);
  assert.equal(t.state.peak, 1);
  assert.equal(t.calls.length, 2, 'the first call fetched 777 and its parent, the call that adds 888 one more, the rest were cached');
  assert.deepEqual([...results[3].keys()].sort((x, y) => x - y), [1, 501, 777, 888]);
});

test('ProcessTable fresh: the requested pids are asked again, no parents, and the cache is refreshed', async () => {
  let text = PS_TEXT;
  const t = cachedTable('darwin', () => text);
  await t.table.snapshot([777]);
  text = PS_TEXT.replace('Sat Dec 19 09:30:00 2026 claude x', 'Sat Dec 19 10:45:00 2026 claude x');
  assert.equal((await t.table.snapshot([777])).get(777).startKey, 'Sat Dec 19 09:30:00 2026', 'cached');
  const fresh = await t.table.snapshot([777], { fresh: true });
  assert.equal(t.calls.length, 2);
  assert.equal(fresh.get(777).startKey, 'Sat Dec 19 10:45:00 2026', 'the pid was reused: the fresh answer shows the new start');
  assert.deepEqual([...fresh.keys()], [777], 'no parents');
  assert.equal((await t.table.snapshot([777])).get(777).startKey, 'Sat Dec 19 10:45:00 2026');
  text = '';
  assert.equal((await t.table.snapshot([777], { fresh: true })).size, 0, 'gone when fresh');
  assert.equal(t.table.rows.has(777), false);
});

test('ProcessTable ignores invalid pids and never builds a query from them', async () => {
  const t = cachedTable('win32', () => '');
  const bad = ['1 OR ProcessId=2', "1'; calc; '", -1, 0, 1.5, NaN, Infinity, null, undefined, {}, [1]];
  assert.equal((await t.table.snapshot(bad)).size, 0);
  assert.equal(t.calls.length, 0);
});

test('ProcessTable on Windows: one filtered CIM query for unknown pids, one more for unknown parents, then the cache', async () => {
  const rows = {
    10: '{"ProcessId":10,"ParentProcessId":4,"CreationDate":"\\/Date(1)\\/","CommandLine":null}',
    4: '{"ProcessId":4,"ParentProcessId":0,"CreationDate":"\\/Date(0)\\/","CommandLine":"Code.exe --type=extensionHost"}',
    12: '{"ProcessId":12,"ParentProcessId":4,"CreationDate":"\\/Date(2)\\/","CommandLine":"x"}',
  };
  const answer = (file, args) => {
    const ids = [...args[3].matchAll(/ProcessId=(\d+)/g)].map((m) => Number(m[1]));
    const found = ids.filter((id) => rows[id]).map((id) => rows[id]);
    return found.length === 1 ? found[0] : `[${found.join(',')}]`;
  };
  const t = cachedTable('win32', answer);
  const snap = await t.table.snapshot([10, 12345]);
  assert.deepEqual([...snap.keys()].sort((a, b) => a - b), [4, 10]);
  assert.equal(snap.get(10).command, '');
  assert.equal(snap.get(4).command, 'Code.exe --type=extensionHost');
  assert.equal(t.calls.length, 2, 'one query for 10, one for its parent 4 (12345 is not alive)');
  const { file, args, opts } = t.calls[0];
  assert.ok(w.isAbsolute(file) && /System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i.test(file), file);
  assert.deepEqual(args.slice(0, 3), ['-NoProfile', '-NonInteractive', '-Command']);
  assert.equal(args[3], "Get-CimInstance Win32_Process -Filter 'ProcessId=10' | Select-Object ProcessId,ParentProcessId,CreationDate,CommandLine | ConvertTo-Json -Compress");
  assert.equal(t.calls[1].args[3], host.cimQueryFor([4]));
  assert.equal(opts.timeoutMs, 10000);
  assert.ok(opts.maxBuffer > 0);
  await t.table.snapshot([10]);
  assert.equal(t.calls.length, 2, 'cached: no PowerShell');
  const again = await t.table.snapshot([10, 12]);
  assert.equal(t.calls.length, 3, 'only the unknown pid 12 is queried, its parent is cached');
  assert.equal(t.calls[2].args[3], host.cimQueryFor([12]));
  assert.equal(again.get(12).startKey, '2');
});

test('cimQueryFor: only integers reach the query; large sets are split into chunks of 64', async () => {
  assert.equal(host.cimQueryFor([1, 22]), "Get-CimInstance Win32_Process -Filter 'ProcessId=1 OR ProcessId=22' | Select-Object ProcessId,ParentProcessId,CreationDate,CommandLine | ConvertTo-Json -Compress");
  const alive = new Set(Array.from({ length: 150 }, (_, i) => i + 100));
  const t = cachedTable('win32', () => '', alive);
  await t.table.snapshot([...alive]);
  assert.equal(t.calls.length, 3, '150 pids: 64 + 64 + 22');
  for (const c of t.calls) assert.ok(/^Get-CimInstance Win32_Process -Filter '(ProcessId=\d+)( OR ProcessId=\d+)*' \|/.test(c.args[3]));
});

test('parsePsOutput: a localised lstart is not parsed, which is why ps runs with LC_ALL=C', () => {
  assert.deepEqual(host.parsePsOutput('  777   501 Sa. 19. Dez 09:30:00 2026 claude x'), []);
  assert.deepEqual(host.parsePsOutput('  777   501 2026年12月19日 土曜日 09:30:00 claude x'), []);
  assert.equal(host.parsePsOutput('  777   501 Sat Dec 19 09:30:00 2026 claude x').length, 1);
});

const fakeTable = (rows) => ({ snapshot: async (pids) => new Map(pids.filter((p) => rows[p]).map((p) => [p, rows[p]])) });

test('sameProcess: true only for the same pid and start key', async () => {
  const table = fakeTable({ 5000: { ppid: 1, command: 'claude', startKey: 'K1' } });
  assert.equal(await host.sameProcess(5000, 'K1', { table }), true);
  assert.equal(await host.sameProcess(5000, 'K2', { table }), false, 'pid reused');
  assert.equal(await host.sameProcess(5001, 'K1', { table }), false, 'gone');
  for (const key of ['', undefined, null, 5]) assert.equal(await host.sameProcess(5000, key, { table }), false, String(key));
  const never = { snapshot: async () => { throw new Error('must not be asked'); } };
  for (const pid of [-1, 0, 1, 1.5, NaN, '5000', process.pid, process.ppid]) assert.equal(await host.sameProcess(pid, 'K1', { table: never }), false, String(pid));
});

test('killProcess: signals only after the identity check', async () => {
  const table = fakeTable({ 5000: { ppid: 1, command: 'claude', startKey: 'K1' } });
  const sent = [];
  const kill = (pid, sig) => sent.push([pid, sig]);
  await host.killProcess(5000, 'K1', { table, kill });
  assert.deepEqual(sent, [[5000, 'SIGKILL']]);
  await assert.rejects(host.killProcess(5000, 'K2', { table, kill }), /gone or was reused/);
  await assert.rejects(host.killProcess(5001, 'K1', { table, kill }), /gone or was reused/);
  for (const pid of [-1, 0, 1, 1.5, process.pid, process.ppid]) await assert.rejects(host.killProcess(pid, 'K1', { table, kill }), /Refusing/, String(pid));
  assert.equal(sent.length, 1, 'nothing else was signalled');
});

test('real process: table finds a child with this process as parent; sameProcess and killProcess end it', { timeout: 60000 }, async (t) => {
  const child = cp.spawn(node, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  t.after(() => child.kill('SIGKILL'));
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const table = new host.ProcessTable();
  const snap = await table.snapshot([child.pid]);
  const row = snap.get(child.pid);
  assert.ok(row, 'child present in the snapshot');
  assert.equal(row.ppid, process.pid);
  assert.ok(row.startKey && row.command.length > 0);
  assert.ok(snap.has(process.pid), 'the parent is included');
  assert.equal(await host.sameProcess(child.pid, row.startKey, { table }), true);
  assert.equal(await host.sameProcess(child.pid, `${row.startKey}x`, { table }), false);
  await host.killProcess(child.pid, row.startKey, { table });
  await exited;
  assert.equal(await host.sameProcess(child.pid, row.startKey, { table }), false);
});

test('readRange, readHead and readTail: limits, boundaries and Unicode', async () => {
  const dir = h.tempDir();
  const file = path.join(dir, 'a.txt');
  fs.writeFileSync(file, 'héllo\nwörld\n日本語😀');
  const size = fs.statSync(file).size;
  assert.equal(await host.readRange(file, 0, size), 'héllo\nwörld\n日本語😀');
  assert.equal(await host.readRange(file, 0, size + 100), 'héllo\nwörld\n日本語😀', 'end beyond the size is clamped');
  assert.equal(await host.readRange(file, 0, 0), '');
  assert.equal(await host.readRange(file, 5, 5), '');
  assert.equal(await host.readRange(file, 5, 3), '');
  assert.equal(await host.readRange(file, size, size + 10), '');
  assert.equal(await host.readRange(file, -10, 5), 'héll', 'a negative start is clamped to 0');
  assert.equal(await host.readRange(file, 0, 1), 'h');
  assert.equal(await host.readRange(file, size - 1, size), '\ufffd', 'a cut multi-byte character decodes without throwing');
  assert.equal(await host.readHead(file, 6), 'héllo');
  assert.equal(await host.readHead(file), 'héllo\nwörld\n日本語😀');
  assert.equal(await host.readTail(file, size), 'héllo\nwörld\n日本語😀', 'tail exactly the file size');
  assert.equal(await host.readTail(file, size + 1), 'héllo\nwörld\n日本語😀', 'tail one byte more than the file');
  assert.ok((await host.readTail(file, size - 1)).startsWith('éllo'), 'tail one byte less drops the first byte');
  assert.equal(await host.readTail(file, 0), '');
  const empty = path.join(dir, 'empty.txt');
  fs.writeFileSync(empty, '');
  assert.equal(await host.readRange(empty, 0, 100), '');
  assert.equal(await host.readHead(empty), '');
  assert.equal(await host.readTail(empty, 100), '');
  await assert.rejects(host.readRange(path.join(dir, 'missing'), 0, 1), { code: 'ENOENT' });
});

test('isExtensionHost is re-exported', () => {
  assert.equal(host.isExtensionHost('node --type=extensionHost'), true);
  assert.equal(host.isExtensionHost('zsh'), false);
});

test('sameProcess and killProcess ask the table for a fresh answer, never a cached one (pid reuse)', async () => {
  const asked = [];
  const table = { snapshot: async (pids, opts) => { asked.push({ pids, opts }); return new Map([[5000, { ppid: 1, command: 'claude', startKey: 'K1' }]]); } };
  assert.equal(await host.sameProcess(5000, 'K1', { table }), true);
  await host.killProcess(5000, 'K1', { table, kill: () => {} });
  assert.equal(asked.length, 2);
  for (const call of asked) {
    assert.deepEqual(call.pids, [5000]);
    assert.equal(call.opts.fresh, true);
  }
});

test('R4: a reused pid gets a fresh row: a new start key replaces the cached one, rows are re-asked after 60 s, unrelated rows are forgotten', async () => {
  let ppid = 4;
  let created = '1';
  const answer = (file, args) => {
    const ids = [...args[3].matchAll(/ProcessId=(\d+)/g)].map((m) => Number(m[1]));
    const row = (id) => (id === 4242 ? { ProcessId: 4242, ParentProcessId: ppid, CreationDate: `/Date(${created})/`, CommandLine: `claude ${created}` }
      : id === 4 ? { ProcessId: 4, ParentProcessId: 0, CreationDate: '/Date(0)/', CommandLine: 'Code.exe' }
        : id === 99 ? { ProcessId: 99, ParentProcessId: 0, CreationDate: '/Date(7)/', CommandLine: 'other host' } : undefined);
    const found = ids.map(row).filter(Boolean);
    return JSON.stringify(found.length === 1 ? found[0] : found);
  };
  const t = cachedTable('win32', answer, new Set([4242, 4, 99, 777]));
  const first = await t.table.snapshot([4242]);
  assert.equal(first.get(4242).startKey, '1');
  assert.equal(first.get(4242).ppid, 4);
  const runs = t.calls.length;
  t.clock.now += 59000;
  await t.table.snapshot([4242]);
  assert.equal(t.calls.length, runs, 'within 60 s: cached');
  ppid = 99;
  created = '2';
  t.clock.now += 2000;
  const again = await t.table.snapshot([4242]);
  assert.ok(t.calls.length > runs, 'after 60 s the row is confirmed again');
  assert.equal(again.get(4242).startKey, '2', 'pid 4242 was reused: the new start key replaces the old row');
  assert.equal(again.get(4242).ppid, 99);
  assert.equal(again.get(99).command, 'other host', 'and so is its new parent');
  assert.equal(t.table.rows.has(4), false, 'the old parent is no longer related to a requested pid: forgotten');
  t.table.rows.set(777, { ppid: 1, command: 'stale', startKey: 'old' });
  t.table.confirmedAt.set(777, t.clock.now);
  await t.table.snapshot([4242]);
  assert.equal(t.table.rows.has(777), false, 'rows of pids that are not requested are dropped');
  assert.equal(t.table.confirmedAt.has(777), false);
});
