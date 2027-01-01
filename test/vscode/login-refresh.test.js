'use strict';
// After a removed login, the first background session Familiar starts restarts the background service first; a fake CLI, never a real one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const host = require('../../src/core/host');
const { tempDir, cleanup } = require('../core/helpers');
const { createFake, installFake } = require('./fake-vscode');
const { activateExtension, waitFor } = require('./harness');

test.after(cleanup);

const STOP = ['daemon', 'stop', '--any', '--keep-workers'];
const NEW = ['--bg'];
/** The fake CLI: logs its arguments; `daemon stop` fails or hangs while the file `mode` says so; `rows` is its listing. */
const FAKE = `const fs = require('fs');
const path = require('path');
const args = process.argv.slice(2);
fs.appendFileSync(path.join(__dirname, 'calls.jsonl'), JSON.stringify(args) + '\\n');
const mode = fs.existsSync(path.join(__dirname, 'mode')) ? fs.readFileSync(path.join(__dirname, 'mode'), 'utf8') : '';
if (args[0] === 'daemon' && mode === 'fail') { process.stderr.write('could not be verified as the daemon'); process.exit(1); }
if (args[0] === 'daemon' && mode === 'hang') setTimeout(() => {}, 60000);
else if (args[0] === 'agents') process.stdout.write(mode.startsWith('[') ? mode : '[]');
else if (args[0] === '--version') process.stdout.write('2.1.357 (Claude Code)');
else process.stdout.write('backgrounded · 1a2b3c4d');
`;

function fakeCli() {
  const dir = tempDir('test-refresh-cli-');
  const script = path.join(dir, 'claude.js');
  fs.writeFileSync(script, `#!${process.execPath}\n${FAKE}`, { mode: 0o755 });
  const log = path.join(dir, 'calls.jsonl');
  return {
    script,
    mode: (value) => fs.writeFileSync(path.join(dir, 'mode'), value),
    calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []),
  };
}

/** A ServiceRefresh on the fake CLI; `removed` is the time of the last removal, changed by the test. */
function world({ removed = 100, choose, timeoutMs } = {}) {
  const fake = createFake({ answers: choose ? [choose] : [] });
  const hook = installFake(fake);
  delete require.cache[require.resolve('../../src/vscode/notify')];
  delete require.cache[require.resolve('../../src/vscode/login-refresh')];
  const { ServiceRefresh } = require('../../src/vscode/login-refresh');
  const cli = fakeCli();
  const kept = new Map();
  const w = { fake, hook, cli, removed, checks: 0 };
  w.refresh = new ServiceRefresh({
    login: () => ({ check: async () => { w.checks += 1; }, latestRemoval: () => w.removed }),
    memento: { get: (key) => kept.get(key), update: async (key, value) => { kept.set(key, value); } },
    claudePath: () => cli.script,
    run: (file, args, options) => host.run(process.execPath, [file, ...args], options),
    ...(timeoutMs ? { timeoutMs } : {}),
  });
  return w;
}

test('only a background start after a removal restarts the service, once for starts made together and once per removal', async () => {
  const w = world({ removed: 0 });
  try {
    await w.refresh.beforeStart(NEW);
    await w.refresh.beforeStart(['stop', 'aa000001']);
    assert.deepEqual(w.cli.calls(), [], 'nothing was removed');
    w.removed = 100;
    await w.refresh.beforeStart(['rm', 'aa000001']);
    await w.refresh.beforeStart(['-p', '--resume', 'x', '--fork-session']);
    assert.deepEqual([w.cli.calls(), w.checks], [[], 1], 'neither starts a background session');
    await Promise.all([w.refresh.beforeStart(NEW), w.refresh.beforeStart(['--resume', 'x', '--bg'])]);
    await w.refresh.beforeStart(NEW);
    assert.deepEqual(w.cli.calls(), [STOP]);
    w.removed = 200;
    await w.refresh.beforeStart(NEW);
    assert.deepEqual(w.cli.calls(), [STOP, STOP], 'another removal');
  } finally {
    w.hook.uninstall();
  }
});

test('a restart that fails or takes too long starts nothing, says why with the command to copy, and is tried again', async () => {
  for (const [mode, timeoutMs, why] of [['fail', undefined, 'could not be verified'], ['hang', 300, '']]) {
    const w = world({ choose: 'Copy Command', timeoutMs });
    try {
      w.cli.mode(mode);
      await assert.rejects(w.refresh.beforeStart(NEW), /the background service was not restarted/, mode);
      const [note] = w.fake.state.messages.filter((m) => m.level === 'error');
      assert.ok(note.message.startsWith('Nothing was started') && note.message.includes('claude daemon stop --any --keep-workers') && note.message.includes(why), note.message);
      await waitFor(() => w.fake.state.clipboard.includes('claude daemon stop --any --keep-workers'), 'the command on the clipboard');
      w.cli.mode('');
      await w.refresh.beforeStart(NEW);
      assert.deepEqual(w.cli.calls(), [STOP, STOP]);
    } finally {
      w.hook.uninstall();
    }
  }
});

test('after a start that failed, a restart of one idle session brings the service back; without one the command is said', async () => {
  const row = (id, status) => ({ id, status, kind: 'background', pid: 7 });
  const cases = [
    [[row('aa000001', 'busy'), row('aa000002', 'idle')], [['respawn', 'aa000002']], 0],
    [[row('aa000001', 'busy')], [], 1],
    [[{ id: 'aa000003', kind: 'background', state: 'done' }], [], 0],
  ];
  for (const [rows, respawns, notes] of cases) {
    const w = world({ choose: 'Copy Command' });
    try {
      w.cli.mode(JSON.stringify(rows));
      assert.equal(await w.refresh.beforeStart(NEW), true);
      await w.refresh.bringBack();
      assert.deepEqual(w.cli.calls().filter((args) => args[0] === 'respawn'), respawns);
      assert.equal(w.fake.state.messages.filter((m) => m.level === 'error').length, notes);
      if (notes) await waitFor(() => w.fake.state.clipboard.includes('claude agents'), 'the command on the clipboard');
      assert.equal(await w.refresh.beforeStart(NEW), false, 'no second restart for the same removal');
    } finally {
      w.hook.uninstall();
    }
  }
});

// A script as the CLI needs a shebang, which Windows does not run.
test('New Session after a removed login restarts the service before `--bg`', { skip: process.platform === 'win32' }, async () => {
  const cli = fakeCli();
  const folder = tempDir('test-refresh-folder-');
  const run = activateExtension({
    folders: [folder], settings: { 'familiar.claudePath': cli.script, 'familiar.officialPanel.enabled': false },
    globalState: { 'familiar.loginNames': { names: [], removed: { ANTHROPIC_AUTH_TOKEN: 1 }, mark: 'made-up' } },
  });
  try {
    await run.fake.vscode.commands.executeCommand('familiar.newSession');
    await waitFor(() => cli.calls().some((args) => args[0] === '--bg'), 'the background start');
    const order = cli.calls().filter((args) => args[0] === 'daemon' || args[0] === '--bg').map((args) => args.join(' '));
    assert.deepEqual(order.slice(0, 2), [STOP.join(' '), '--bg']);
  } finally {
    run.cleanup();
  }
});
