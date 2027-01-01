'use strict';
// The sessions Familiar starts get a removed login's names empty in their settings file, and lose them once the name is back. A fake CLI only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('../core/helpers');
const { emptyEnv } = require('../../src/core/login-override');
const { LoginOverride } = require('../../src/vscode/login-override');
const { activateExtension, waitFor } = require('./harness');

test.after(cleanup);

const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const HOOKS = { hooks: { Stop: [] } };

/** A LoginOverride on scratch files with one hook settings file of a session; `removed` is what the login watch says, changed by the test. */
function world() {
  const root = tempDir('test-override-');
  const folder = path.join(root, 'settings');
  fs.mkdirSync(folder);
  const hook = path.join(folder, 'draft1.json');
  fs.writeFileSync(hook, JSON.stringify(HOOKS));
  const kept = new Map();
  const w = { hook, own: path.join(root, 'login-settings.json'), removed: [], recorded: [], checks: 0 };
  w.override = new LoginOverride({
    login: { check: async () => { w.checks += 1; }, removedSince: () => w.removed },
    memento: { get: (key) => kept.get(key), update: async (key, value) => { kept.set(key, value); } },
    file: w.own, folder: () => folder, recorded: async (sessionId) => w.recorded.includes(sessionId),
  });
  return w;
}

test('only names that were removed are emptied, never with a value and never the config folder', () => {
  assert.deepEqual(emptyEnv(['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_CONFIG_DIR']), { ANTHROPIC_AUTH_TOKEN: '', ANTHROPIC_BASE_URL: '' });
  assert.equal(emptyEnv([]), undefined);
  assert.equal(emptyEnv(['ANTHROPIC_CONFIG_DIR']), undefined);
});

test('with nothing removed a call keeps its arguments and no file is touched', async () => {
  const w = world();
  for (const args of [['--bg'], ['respawn', 'aa000001'], ['stop', 'aa000001'], ['--resume', 'x', '--bg', '--', '/rename a']]) assert.equal(await w.override.prepare(args), args);
  assert.deepEqual([read(w.hook), fs.existsSync(w.own)], [HOOKS, false]);
});

test('a background start after a removal carries the empty names before its prompt, in its own settings file or the one it names', async () => {
  const w = world();
  w.removed = ['ANTHROPIC_AUTH_TOKEN'];
  const env = { ANTHROPIC_AUTH_TOKEN: '' };
  assert.deepEqual(await w.override.prepare(['--resume', 'x', '--bg', '--', '--settings /cd']), ['--resume', 'x', '--bg', '--settings', w.own, '--', '--settings /cd']);
  assert.deepEqual(read(w.own), { env });
  const given = ['--bg', '--settings', w.hook];
  assert.equal(await w.override.prepare(given), given);
  assert.deepEqual(read(w.hook), { ...HOOKS, env }, 'the hooks stay');
  const before = w.checks;
  assert.deepEqual(await w.override.prepare(['rm', 'aa000001']), ['rm', 'aa000001']);
  assert.equal(w.checks, before, 'a call that starts nothing is not looked at');
});

test('a resume of a session with a job record keeps its arguments, which would make a copy; its file is still brought up to date', async () => {
  const w = world();
  w.removed = ['ANTHROPIC_AUTH_TOKEN'];
  w.recorded = ['11111111-1111-4111-8111-111111111111'];
  const args = ['--resume', w.recorded[0], '--bg', '--', '/rename a'];
  assert.equal(await w.override.prepare(args), args);
  assert.deepEqual([read(w.hook).env, fs.existsSync(w.own)], [{ ANTHROPIC_AUTH_TOKEN: '' }, false]);
});

test('starts at the same time write one file whole', async () => {
  const w = world();
  w.removed = ['ANTHROPIC_AUTH_TOKEN'];
  await Promise.all([w.override.prepare(['--bg']), w.override.apply(), w.override.prepare(['--bg']), w.override.prepare(['--bg', '--settings', w.hook])]);
  assert.deepEqual([read(w.own), read(w.hook).env], [{ env: { ANTHROPIC_AUTH_TOKEN: '' } }, { ANTHROPIC_AUTH_TOKEN: '' }]);
  assert.deepEqual(fs.readdirSync(path.dirname(w.own)).sort(), ['login-settings.json', 'settings']);
});

test('a respawn brings the files of earlier sessions up to date, and a name that is back leaves them', async () => {
  const w = world();
  w.removed = ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL'];
  await w.override.prepare(['--bg']);
  assert.deepEqual(await w.override.prepare(['respawn', 'aa000001']), ['respawn', 'aa000001']);
  assert.deepEqual(read(w.hook).env, { ANTHROPIC_AUTH_TOKEN: '', ANTHROPIC_BASE_URL: '' });
  w.removed = ['ANTHROPIC_BASE_URL'];
  await w.override.prepare(['respawn', 'aa000001']);
  assert.deepEqual([read(w.hook).env, read(w.own).env], [{ ANTHROPIC_BASE_URL: '' }, { ANTHROPIC_BASE_URL: '' }]);
  w.removed = [];
  await w.override.apply();
  assert.deepEqual([read(w.hook), read(w.own)], [HOOKS, {}]);
  assert.deepEqual(fs.readdirSync(path.dirname(w.hook)), ['draft1.json'], 'no draft file is left');
});

/** The fake CLI: logs its arguments and, for a start, what its `--settings` file holds at that moment. */
const FAKE = `const fs = require('fs');
const path = require('path');
const args = process.argv.slice(2);
const at = args.indexOf('--settings');
fs.appendFileSync(path.join(__dirname, 'calls.jsonl'), JSON.stringify({ args, settings: at < 0 ? null : JSON.parse(fs.readFileSync(args[at + 1], 'utf8')) }) + '\\n');
if (args[0] === 'agents') process.stdout.write('[]');
else if (args[0] === '--version') process.stdout.write('2.1.357 (Claude Code)');
else process.stdout.write('backgrounded · 1a2b3c4d');
`;

// A script as the CLI needs a shebang, which Windows does not run.
test('New Session after a removed login starts the CLI with that name empty', { skip: process.platform === 'win32' }, async () => {
  const dir = tempDir('test-override-cli-');
  const script = path.join(dir, 'claude.js');
  fs.writeFileSync(script, `#!${process.execPath}\n${FAKE}`, { mode: 0o755 });
  const log = path.join(dir, 'calls.jsonl');
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);
  const run = activateExtension({
    folders: [tempDir('test-override-folder-')], settings: { 'familiar.claudePath': script, 'familiar.officialPanel.enabled': false },
    globalState: { 'familiar.loginNames': { names: [], removed: { ANTHROPIC_AUTH_TOKEN: 1 }, mark: 'made-up' } },
  });
  try {
    await run.fake.vscode.commands.executeCommand('familiar.newSession');
    const start = await waitFor(() => calls().find((call) => call.args[0] === '--bg'), 'the background start');
    assert.deepEqual(start.settings.env, { ANTHROPIC_AUTH_TOKEN: '' });
  } finally {
    run.cleanup();
  }
});
