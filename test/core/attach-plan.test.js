'use strict';
// The launch of the hidden attach terminal: on POSIX a pty of its own at the session's size, which a resize of the editor's terminal never
// reaches; the plain attach on Windows; and no way for an argument (a job id included) to be run as shell code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { attachLaunch, SCRIPT_BIN } = require('../../src/core/attach-plan');
const { cleanup, tempDir } = require('./helpers');

test.after(cleanup);

const PLAN = { file: '/opt/claude/bin/claude', args: ['attach', 'aa000001'] };
const SIZE = { cols: 160, rows: 45 };
/** The size a hidden editor terminal has. */
const EDITOR = { cols: 80, rows: 30 };
const WAIT_MS = 15000;
/** The real-pty tests use the util-linux `script` as the editor's terminal. */
const noPty = process.platform !== 'linux' || !fs.existsSync(SCRIPT_BIN);

/** Stands in for `claude attach`: notes its arguments, its terminal size, every resize, its PATH and its input; `quit` ends it. */
const CLIENT = `
const fs = require('fs');
const [file, ...args] = process.argv.slice(2);
const note = (entry) => fs.appendFileSync(file, JSON.stringify(entry) + '\\n');
const size = () => ({ cols: process.stdout.columns, rows: process.stdout.rows });
process.stdout.on('resize', () => note({ resize: size() }));
process.stdin.setRawMode(true);
process.stdin.on('data', (data) => { note({ input: data.toString('utf8') }); if (data.includes('quit')) process.exit(0); });
note({ args, size: size(), path: process.env.PATH });
`;

async function until(read) {
  const end = Date.now() + WAIT_MS;
  for (;;) {
    const value = read();
    if (value) return value;
    assert.ok(Date.now() < end, 'timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Runs the launch of CLIENT on a pty that stands for the editor's hidden terminal. */
function start(extraArgs = [], { userPath = process.env.PATH } = {}) {
  const dir = tempDir('test-attach-plan-');
  const client = path.join(dir, 'client.js');
  const log = path.join(dir, 'log');
  const ttyFile = path.join(dir, 'tty');
  fs.writeFileSync(client, CLIENT);
  fs.writeFileSync(log, '');
  const launch = attachLaunch({ file: process.execPath, args: [client, log, ...extraArgs] }, SIZE, { platform: 'linux' });
  const editor = spawn(SCRIPT_BIN, ['-qfec', `tty > "$TTY_FILE"; PATH=/usr/bin:/bin stty cols ${EDITOR.cols} rows ${EDITOR.rows}; exec /bin/sh -c "$LAUNCH"`, '/dev/null'], {
    env: { ...process.env, ...launch.env, PATH: userPath, SHELL: '/bin/sh', LAUNCH: launch.args[1], TTY_FILE: ttyFile },
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  const exited = new Promise((resolve) => editor.on('exit', resolve));
  const entries = () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { editor, exited, entries, tty: () => fs.readFileSync(ttyFile, 'utf8').trim(), dir };
}

test('the attach has the size of the session, and a resize of the editor terminal never reaches it', { skip: noPty, timeout: 30000 }, async () => {
  const run = start(['attach', 'aa000001']);
  try {
    const first = await until(() => run.entries()[0]);
    assert.deepEqual(first.size, SIZE);
    assert.deepEqual(first.args, ['attach', 'aa000001']);
    // What VS Code does when it first shows a hidden terminal.
    execFileSync('/bin/stty', ['-F', run.tty(), 'cols', '61', 'rows', '17']);
    const typed = '\u001b[200~halo dunia é 漢\nbaris dua\u001b[201~\r\u001b\u0003';
    run.editor.stdin.write(typed);
    await until(() => run.entries().map((e) => e.input || '').join('') === typed);
    run.editor.stdin.write('quit');
    await run.exited;
    assert.deepEqual(run.entries().filter((e) => e.resize), [], 'not one resize');
  } finally {
    run.editor.kill('SIGKILL');
  }
});

test('POSIX: sh makes the editor pty raw and pipes it into a new pty at the given size; the script text is a constant', () => {
  const hostile = { file: '/bin/echo; touch /tmp/p', args: ['attach', 'x; touch /tmp/p', '$(touch /tmp/p)', '`touch /tmp/p`', "'\""] };
  for (const platform of ['linux', 'darwin']) {
    const launch = attachLaunch(hostile, SIZE, { platform, exists: () => true });
    assert.equal(launch.file, '/bin/sh');
    assert.deepEqual(launch.args, attachLaunch(PLAN, { cols: 1, rows: 1 }, { platform, exists: () => true }).args);
    assert.equal(launch.env.FAMILIAR_ATTACH_INNER, 'PATH=/usr/bin:/bin stty cols 160 rows 45 && exec "$FAMILIAR_ATTACH_ARG0" "$FAMILIAR_ATTACH_ARG1" "$FAMILIAR_ATTACH_ARG2" "$FAMILIAR_ATTACH_ARG3" "$FAMILIAR_ATTACH_ARG4" "$FAMILIAR_ATTACH_ARG5"');
    assert.equal(launch.env.FAMILIAR_ATTACH_ARG3, '$(touch /tmp/p)');
  }
});

test('no attach without a usable size, without script, or on an unknown platform', () => {
  const launch = (size, over) => attachLaunch(PLAN, size, { platform: 'linux', exists: () => true, ...over });
  for (const size of [undefined, {}, { cols: 0, rows: 45 }, { cols: 160, rows: -1 }, { cols: 1.5, rows: 2 }, { cols: '160', rows: '45' }]) assert.equal(launch(size), undefined, JSON.stringify(size));
  assert.equal(launch(SIZE, { exists: () => false }), undefined);
  assert.equal(launch(SIZE, { platform: 'freebsd' }), undefined);
  assert.ok(launch({ cols: 1, rows: 1 }));
});

test('Windows: the plan is returned unchanged (no sh, no stty)', () => {
  assert.deepEqual(attachLaunch(PLAN, undefined, { platform: 'win32' }), PLAN);
});

test('a hostile argument arrives intact as one argument', { skip: noPty, timeout: 30000 }, async () => {
  const marker = path.join(tempDir('test-attach-plan-'), 'pwned');
  const hostileId = `x; touch ${marker}; $(touch ${marker})`;
  const run = start(['attach', hostileId]);
  try {
    assert.deepEqual((await until(() => run.entries()[0])).args, ['attach', hostileId]);
    assert.equal(fs.existsSync(marker), false, 'nothing in the arguments ran');
    run.editor.stdin.write('quit');
    await run.exited;
  } finally {
    run.editor.kill('SIGKILL');
  }
});

test('a planted stty earlier in PATH never runs, and the program still gets the user\'s own PATH (security review: untrusted search path)', { skip: noPty, timeout: 30000 }, async () => {
  const dir = tempDir('test-attach-plan-');
  const marker = path.join(dir, 'planted-ran');
  fs.writeFileSync(path.join(dir, 'stty'), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 });
  const userPath = `${dir}:${process.env.PATH}`;
  const run = start([], { userPath });
  try {
    assert.equal((await until(() => run.entries()[0])).path, userPath);
    assert.equal(fs.existsSync(marker), false, 'the planted stty did not run');
    run.editor.stdin.write('quit');
    await run.exited;
  } finally {
    run.editor.kill('SIGKILL');
  }
});
