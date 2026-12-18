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
  assert.equal(host.shimEntry('"%dp0%\\x\\run.exe" %*'), undefined);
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

test('ProcessTable on macOS: one ps per refresh, concurrent calls share it', async () => {
  const ps = '  1  0 Sat Dec 19 09:00:01 2026 /sbin/launchd\n  501 1 Fri Dec  4 10:00:00 2026 Electron --type=extensionHost\n  777 501 Sat Dec 19 09:30:00 2026 claude x\n  888 1 Sat Dec 19 09:31:00 2026 other\n';
  let calls = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const runner = async (file, args) => {
    calls += 1;
    assert.equal(file, '/bin/ps');
    assert.deepEqual(args, ['-A', '-o', 'pid=,ppid=,lstart=,command=']);
    await gate;
    return ps;
  };
  const table = new host.ProcessTable({ platform: 'darwin', runner });
  const a = table.snapshot([777]);
  const b = table.snapshot([888, 999]);
  release();
  const [sa, sb] = await Promise.all([a, b]);
  assert.equal(calls, 1, 'concurrent snapshots share one ps');
  assert.deepEqual([...sa.keys()].sort((x, y) => x - y), [501, 777]);
  assert.equal(sa.get(777).startKey, 'Sat Dec 19 09:30:00 2026');
  assert.deepEqual([...sb.keys()].sort((x, y) => x - y), [1, 888]);
  await table.snapshot([777]);
  assert.equal(calls, 2, 'a later call refreshes again');
});

test('ProcessTable on Windows: one fixed PowerShell command per refresh; failures do not stick', async () => {
  const json = '[{"ProcessId":10,"ParentProcessId":4,"CreationDate":"\\/Date(1)\\/","CommandLine":null},{"ProcessId":4,"ParentProcessId":0,"CreationDate":"\\/Date(0)\\/","CommandLine":"Code.exe --type=extensionHost"}]';
  const seen = [];
  let fail = true;
  const runner = async (file, args, opts) => {
    seen.push({ file, args, opts });
    if (fail) { fail = false; throw new Error('powershell failed'); }
    return json;
  };
  const table = new host.ProcessTable({ platform: 'win32', runner });
  await assert.rejects(table.snapshot([10]), /powershell failed/);
  const snap = await table.snapshot([10, 12345]);
  assert.deepEqual([...snap.keys()].sort((a, b) => a - b), [4, 10]);
  assert.equal(snap.get(10).command, '');
  assert.equal(snap.get(4).command, 'Code.exe --type=extensionHost');
  const { file, args, opts } = seen[1];
  assert.ok(w.isAbsolute(file) && /System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i.test(file), file);
  assert.deepEqual(args.slice(0, 3), ['-NoProfile', '-NonInteractive', '-Command']);
  assert.equal(args[3], 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CreationDate,CommandLine | ConvertTo-Json -Compress');
  assert.equal(opts.timeoutMs, 10000);
  assert.ok(opts.maxBuffer > 0);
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
