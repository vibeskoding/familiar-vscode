'use strict';
// The sessions Familiar starts or wakes get a removed login's names empty in their settings file, except a name their folder's settings or the
// environment still holds, and lose it once the name is back. Scratch files and a fake CLI only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempDir, cleanup } = require('../core/helpers');
const { emptyableNames, emptyEnv, settingsFlag } = require('../../src/core/login-override');
const { LoginOverride } = require('../../src/vscode/login-override');
const { TRUSTED, OUTSIDE, WINDOW_UNTRUSTED } = require('../../src/core/panel-trust');
const { activateExtension, waitFor } = require('./harness');
const { setup } = require('./panel-fixture');

test.after(cleanup);

const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const put = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
};
const TOKEN = 'ANTHROPIC_AUTH_TOKEN';
const ADDRESS = 'ANTHROPIC_BASE_URL';
const BOTH = { [TOKEN]: '', [ADDRESS]: '' };
const HOOKS = { hooks: { Stop: [] } };
const SID = '11111111-1111-4111-8111-111111111111';
/** Settings that set `names`, with made-up values. */
const holding = (...names) => ({ env: Object.fromEntries(names.map((name) => [name, 'made-up'])) });
/** chmod takes nothing away from Windows or from root. */
const NO_PERMISSIONS = process.platform === 'win32' || (typeof process.getuid === 'function' && process.getuid() === 0);

/** A LoginOverride on scratch folders with one approval hook file; the test changes what was removed, what the environment holds and the jobs. */
function world() {
  const root = tempDir('test-override-');
  const w = {
    own: path.join(root, 'login-settings'), settings: path.join(root, 'settings'), project: path.join(root, 'project'), other: path.join(root, 'other'),
    managed: path.join(root, 'managed'), removed: [TOKEN, ADDRESS], env: {}, jobOf: {}, records: {}, lines: [], looks: 0, warnings: 0, trust: {},
  };
  w.hook = path.join(w.settings, 'draft1.json');
  put(w.hook, HOOKS);
  for (const dir of [w.project, w.other]) fs.mkdirSync(dir);
  w.override = new LoginOverride({
    login: { removedNow: async () => { w.looks += 1; return w.removed; }, removedSince: () => w.noted || w.removed },
    own: w.own, cards: () => w.settings,
    jobs: { of: async (sessionId) => w.jobOf[sessionId], record: async (jobId) => w.records[jobId] },
    env: () => w.env, log: (line) => w.lines.push(line), warn: () => { w.warnings += 1; }, trust: (cwd) => w.trust[cwd] || TRUSTED,
    places: { managedDir: w.managed, home: path.join(root, 'home') },
  });
  /** Start a new session in `cwd`; the file it was given, or undefined. */
  w.start = async (cwd = w.project) => settingsFlag(await w.override.prepare(['--bg'], cwd));
  return w;
}

test('only removed names that nothing passed on holds are emptied, never the config folder', () => {
  const removed = [ADDRESS, TOKEN, 'ANTHROPIC_CONFIG_DIR'];
  assert.deepEqual(emptyEnv(emptyableNames(removed, {})), BOTH);
  assert.deepEqual(emptyableNames(removed, { [TOKEN]: 'made-up', UNRELATED: 'x' }), [ADDRESS]);
  assert.equal(emptyEnv(emptyableNames(removed, { [TOKEN]: '', [ADDRESS]: 'made-up' })), undefined);
  assert.equal(emptyEnv([]), undefined);
});

test('with nothing to empty a call keeps its arguments and no file is touched', async () => {
  const w = world();
  for (const nothing of [() => { w.removed = []; }, () => { w.removed = [TOKEN]; w.env = { [TOKEN]: 'made-up' }; }]) {
    nothing();
    for (const args of [['--bg'], ['respawn', 'aa000001'], ['--resume', SID, '--bg', '--', '/rename a']]) assert.equal(await w.override.prepare(args, w.project), args);
  }
  assert.deepEqual([read(w.hook), fs.existsSync(w.own)], [HOOKS, false]);
});

test('a background start carries the empty names before its prompt, in the file of its folder or the one it names; other calls are left alone', async () => {
  const w = world();
  const args = await w.override.prepare(['--resume', SID, '--bg', '--', '--settings /cd'], w.project);
  const file = args[4];
  assert.deepEqual(args, ['--resume', SID, '--bg', '--settings', file, '--', '--settings /cd']);
  assert.equal(path.dirname(file), w.own);
  assert.deepEqual(read(file), { env: BOTH });
  assert.equal(await w.start(), file, 'one file per folder');
  assert.notEqual(await w.start(w.other), file);
  const given = ['--bg', '--settings', w.hook];
  assert.equal(await w.override.prepare(given, w.project), given);
  assert.deepEqual(read(w.hook), { ...HOOKS, env: BOTH }, 'the hooks stay');
  const before = w.looks;
  for (const other of [['rm', 'aa000001'], ['stop', 'aa000001'], ['agents', '--json']]) assert.equal(await w.override.prepare(other, w.project), other);
  assert.equal(w.looks, before, 'a call that starts nothing is not looked at');
});

test('a name the folder\'s own or the managed settings hold is not emptied there, and is taken out of a file that had it', async () => {
  for (const place of ['.claude/settings.json', '.claude/settings.local.json']) {
    const w = world();
    await w.override.prepare(['--bg', '--settings', w.hook], w.project);
    put(path.join(w.project, place), holding(TOKEN));
    await w.override.prepare(['--bg', '--settings', w.hook], w.project);
    assert.deepEqual(read(w.hook).env, { [ADDRESS]: '' }, place);
    assert.deepEqual(read(await w.start()).env, { [ADDRESS]: '' }, place);
    assert.deepEqual(read(await w.start(w.other)).env, BOTH, `${place}: another folder`);
  }
  const managed = world();
  put(path.join(managed.managed, 'managed-settings.json'), holding(TOKEN, ADDRESS));
  assert.equal(await managed.start(), undefined);
  put(path.join(managed.managed, 'managed-settings.json'), { env: { UNRELATED: '1' } });
  assert.deepEqual(read(await managed.start()).env, BOTH);
});

test('only a text that is not empty, in a folder that is trusted, holds a name', async () => {
  const w = world();
  const settings = path.join(w.project, '.claude', 'settings.json');
  for (const value of [null, '', 0, false, {}]) {
    put(settings, { env: { [TOKEN]: value, [ADDRESS]: 'https://made-up.invalid' } });
    assert.deepEqual(read(await w.start()).env, { [TOKEN]: '' }, JSON.stringify(value));
  }
  put(settings, holding(TOKEN, ADDRESS));
  assert.equal(await w.start(), undefined);
  w.trust = { [w.project]: WINDOW_UNTRUSTED };
  assert.deepEqual(read(await w.start()).env, BOTH);
  put(path.join(w.managed, 'managed-settings.json'), { env: { [TOKEN]: '' } });
  assert.deepEqual(read(await w.start()).env, BOTH, 'an empty managed value holds nothing either');
});

// A session takes the address from the settings of its folder. Without the token that goes with it, the login stored on this computer would go there.
test('a folder that is not open in the window counts only with a secret of its own, in any of its files', async () => {
  const w = world();
  const settings = path.join(w.project, '.claude', 'settings.json');
  w.trust = { [w.project]: OUTSIDE };
  for (const token of [undefined, null, '']) {
    put(settings, { env: { [ADDRESS]: 'https://made-up.invalid', [TOKEN]: token } });
    assert.deepEqual(read(await w.start()).env, BOTH, `an address with ${token} as its token`);
  }
  put(settings, holding(TOKEN));
  assert.deepEqual(read(await w.start()).env, { [ADDRESS]: '' });
  const other = 'AWS_BEARER_TOKEN_BEDROCK';
  w.removed = [TOKEN, ADDRESS, other];
  put(settings, holding(ADDRESS, other));
  assert.deepEqual(read(await w.start()).env, BOTH, 'the secret of another provider is kept, and brings no address with it');
  w.removed = [TOKEN, ADDRESS];
  put(settings, holding(ADDRESS));
  put(path.join(w.project, '.claude', 'settings.local.json'), holding(TOKEN));
  assert.equal(await w.start(), undefined, 'both stay');
  put(settings, holding(ADDRESS, TOKEN));
  for (const token of ['', null]) {
    put(path.join(w.project, '.claude', 'settings.local.json'), { env: { [TOKEN]: token } });
    assert.deepEqual(read(await w.start()).env, BOTH, `the local file takes the token away with ${token}, and the address must not stay`);
  }
});

test('in a folder below a repository the local file of its root counts too', { skip: process.platform === 'win32' }, async () => {
  const w = world();
  const below = path.join(w.project, 'below');
  fs.mkdirSync(path.join(w.project, '.git'), { recursive: true });
  fs.mkdirSync(below);
  put(path.join(w.project, '.claude', 'settings.local.json'), holding(TOKEN));
  assert.deepEqual(read(await w.start(below)).env, { [ADDRESS]: '' });
});

test('a name the environment passed on still carries is the user\'s choice and stays', async () => {
  const w = world();
  w.env = { [TOKEN]: 'made-up' };
  assert.deepEqual(read(await w.start()).env, { [ADDRESS]: '' });
  w.env = {};
  assert.deepEqual(read(await w.start()).env, BOTH);
});

test('a settings file that cannot be read holds nothing it is not known to hold, and the start goes on', async () => {
  const w = world();
  put(path.join(w.project, '.claude', 'settings.json'), '{ not json');
  fs.mkdirSync(path.join(w.project, '.claude', 'settings.local.json'));
  assert.deepEqual(read(await w.start()).env, BOTH);
  assert.deepEqual(w.lines, []);
});

test('without a folder a name is only taken out, never put in', async () => {
  const w = world();
  w.removed = [TOKEN];
  const file = await w.start();
  w.removed = [TOKEN, ADDRESS];
  await w.override.apply();
  assert.deepEqual([read(file), read(w.hook)], [{ env: { [TOKEN]: '' } }, HOOKS]);
  w.env = { [TOKEN]: 'made-up' };
  await w.override.apply();
  assert.deepEqual(read(file), {});
  assert.deepEqual(fs.readdirSync(w.own), [path.basename(file)], 'no draft file is left');
});

test('a wake does not wait for a look at the settings', async () => {
  const w = world();
  w.records = { aa000001: { cwd: w.project, respawnFlags: ['--settings', w.hook] } };
  for (const verb of ['respawn', 'attach']) await w.override.prepare([verb, 'aa000001'], w.project);
  assert.equal(w.looks, 0);
  assert.deepEqual(read(w.hook).env, BOTH);
});

test('a start takes the names from the settings as they are now, before the watch noted them', async () => {
  const w = world();
  w.noted = [];
  assert.deepEqual(read(await w.start()).env, BOTH);
});

test('a name that is back is taken out by a wake also before the change was told', async () => {
  const w = world();
  w.records = { aa000001: { cwd: w.project, respawnFlags: ['--settings', w.hook] } };
  await w.override.apply();
  await w.override.prepare(['--bg', '--settings', w.hook], w.project);
  w.removed = [];
  await w.override.prepare(['respawn', 'aa000001'], w.project);
  assert.deepEqual(read(w.hook), HOOKS);
});

test('a name put in while the files are gone through is known to stand in one', async () => {
  const w = world();
  w.records = { aa000001: { cwd: w.project, respawnFlags: ['--settings', w.hook] } };
  w.removed = [];
  const applied = w.override.apply();
  w.removed = [TOKEN];
  await Promise.all([applied, w.override.prepare(['--bg', '--settings', w.hook], w.project)]);
  w.removed = [];
  await w.override.prepare(['respawn', 'aa000001'], w.project);
  assert.deepEqual(read(w.hook), HOOKS);
});

test('a wake waits until a name that is back is out of its file, and reads no file once none is left behind', async () => {
  const w = world();
  const reads = [];
  w.records = new Proxy({ aa000001: { cwd: w.project, respawnFlags: ['--settings', w.hook] } }, { get: (jobs, id) => { reads.push(id); return jobs[id]; } });
  await w.override.prepare(['--bg', '--settings', w.hook], w.project);
  w.removed = [];
  const applied = w.override.apply();
  await w.override.prepare(['respawn', 'aa000001'], w.project);
  assert.deepEqual(read(w.hook), HOOKS, 'the file is free of the names when the job wakes');
  await applied;
  assert.deepEqual(reads, ['aa000001']);
  await w.override.prepare(['respawn', 'aa000001'], w.project);
  assert.deepEqual(reads, ['aa000001'], 'nothing is left behind: no record is read');
});

test('a name that is back and could not be taken out is tried again by the wake, and told when that fails too', { skip: NO_PERMISSIONS }, async () => {
  const w = world();
  w.records = { aa000001: { cwd: w.project, respawnFlags: ['--settings', w.hook] } };
  await w.override.prepare(['--bg', '--settings', w.hook], w.project);
  w.removed = [];
  fs.chmodSync(w.hook, 0o000);
  try {
    await w.override.apply();
    await w.override.prepare(['attach', 'aa000001'], w.project);
    assert.equal(w.warnings, 1);
  } finally {
    fs.chmodSync(w.hook, 0o600);
  }
  await w.override.prepare(['attach', 'aa000001'], w.project);
  assert.deepEqual([read(w.hook), w.warnings], [HOOKS, 1]);
});

test('a respawn or attach brings the job\'s own file up to the names of its folder and keeps its arguments', async () => {
  for (const verb of ['respawn', 'attach']) {
    const w = world();
    const mine = path.join(w.project, 'mine.json');
    put(mine, HOOKS);
    put(path.join(w.project, '.claude', 'settings.json'), holding(ADDRESS));
    w.records = { aa000001: { cwd: w.project, respawnFlags: ['--settings', w.hook] }, bb000002: { respawnFlags: [`--settings=${mine}`] }, cc000003: {} };
    for (const id of ['aa000001', 'bb000002', 'cc000003', 'dd000004']) {
      const args = [verb, id];
      assert.equal(await w.override.prepare(args, w.other), args);
    }
    assert.deepEqual(read(w.hook), { ...HOOKS, env: { [TOKEN]: '' } }, verb);
    assert.deepEqual([read(mine), fs.existsSync(w.own)], [HOOKS, false], 'a file that is not Familiar\'s is left alone');
  }
});

test('a resume of a recorded job gets no new argument, which would make a copy, and its file is brought up to date', async () => {
  const w = world();
  w.jobOf = { [SID]: 'aa000001' };
  w.records = { aa000001: { cwd: w.project, respawnFlags: ['--settings', w.hook] } };
  const args = ['--resume', SID, '--bg', '--', '/rename a'];
  assert.equal(await w.override.prepare(args, w.project), args);
  assert.deepEqual([read(w.hook).env, fs.existsSync(w.own)], [BOTH, false]);
});

test('a file that cannot be written stops no start and keeps no other file from being written', { skip: NO_PERMISSIONS }, async () => {
  const w = world();
  const second = path.join(w.settings, 'draft2.json');
  await w.override.prepare(['--bg', '--settings', w.hook], w.project);
  put(second, { ...HOOKS, env: BOTH });
  fs.chmodSync(w.hook, 0o000);
  try {
    const given = ['--bg', '--settings', w.hook];
    assert.equal(await w.override.prepare(given, w.project), given);
    w.removed = [];
    await w.override.apply();
    assert.deepEqual(read(second), HOOKS);
    assert.equal(w.lines.length, 2);
    assert.match(w.lines[0], /could not be written \(EACCES\)/);
    assert.equal(w.warnings, 1, 'the start that could not be covered is told; taking a name out is not a session using the old login');
  } finally {
    fs.chmodSync(w.hook, 0o600);
  }
});

test('where the folder of Familiar\'s own files cannot be written, a start keeps its arguments', { skip: NO_PERMISSIONS }, async () => {
  const w = world();
  fs.mkdirSync(w.own, { mode: 0o500 });
  try {
    const args = ['--bg'];
    assert.equal(await w.override.prepare(args, w.project), args);
    assert.equal(await w.override.prepare(args, w.project), args);
    assert.deepEqual([w.lines.length, w.warnings], [2, 2], 'each start is told');
  } finally {
    fs.chmodSync(w.own, 0o700);
  }
});

test('a wake that cannot be covered is told once per job, and a written file is not told', { skip: NO_PERMISSIONS }, async () => {
  const w = world();
  w.records = { aa000001: { cwd: w.project, respawnFlags: ['--settings', w.hook] } };
  await w.override.prepare(['respawn', 'aa000001'], w.project);
  assert.equal(w.warnings, 0);
  fs.chmodSync(w.hook, 0o000);
  try {
    for (let i = 0; i < 3; i += 1) await w.override.prepare(['attach', 'aa000001'], w.project);
    assert.equal(w.warnings, 1);
  } finally {
    fs.chmodSync(w.hook, 0o600);
  }
});

test('a link laid where a draft would be is not written through', { skip: process.platform === 'win32' }, async () => {
  const w = world();
  const victim = path.join(w.project, 'victim.txt');
  put(victim, 'untouched');
  fs.symlinkSync(victim, `${w.hook}.${process.pid}.tmp`);
  await w.override.prepare(['--bg', '--settings', w.hook], w.project);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'untouched');
  assert.deepEqual(read(w.hook), { ...HOOKS, env: BOTH });
});

test('starts at the same time write each file whole', async () => {
  const w = world();
  const [first, second] = await Promise.all([w.start(), w.start(), w.override.apply(), w.override.prepare(['--bg', '--settings', w.hook], w.project)]);
  assert.equal(first, second);
  assert.deepEqual([read(first), read(w.hook)], [{ env: BOTH }, { ...HOOKS, env: BOTH }]);
  assert.deepEqual([fs.readdirSync(w.own), fs.readdirSync(w.settings)], [[path.basename(first)], ['draft1.json']]);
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

test('the panel tells a folder outside the window from Restricted Mode', async () => {
  const outside = tempDir('test-override-outside-');
  put(path.join(outside, '.claude', 'settings.json'), holding(TOKEN));
  const planUsage = { onChange: () => undefined, onAccount: () => undefined, load: async () => undefined, reset: () => undefined, dispose: () => undefined, freshAccount: async () => undefined, ownerOf: async () => undefined };
  for (const [trusted, env] of [[true, { [ADDRESS]: '' }], [false, BOTH]]) {
    const run = setup({ fake: { trusted }, planUsage });
    try {
      assert.deepEqual(await run.panels.loginOverride.envFor(outside, [TOKEN, ADDRESS]), env, `trusted: ${trusted}`);
    } finally {
      run.cleanup();
    }
  }
});

// A script as the CLI needs a shebang, which Windows does not run.
test('New Session after a removed login starts the CLI with that name empty, unless the folder\'s settings hold it', { skip: process.platform === 'win32' }, async () => {
  const dir = tempDir('test-override-cli-');
  const script = path.join(dir, 'claude.js');
  fs.writeFileSync(script, `#!${process.execPath}\n${FAKE}`, { mode: 0o755 });
  const log = path.join(dir, 'calls.jsonl');
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);
  const folder = tempDir('test-override-folder-');
  put(path.join(folder, '.claude', 'settings.json'), holding(ADDRESS));
  // Made-up names: none of them is in the environment the tests run in.
  const names = ['ANTHROPIC_FOUNDRY_AUTH_TOKEN', ADDRESS];
  const run = activateExtension({
    folders: [folder], settings: { 'familiar.claudePath': script, 'familiar.officialPanel.enabled': false },
    globalState: { 'familiar.loginNames': { names: [], removed: Object.fromEntries(names.map((name) => [name, 1])), mark: 'made-up' } },
  });
  try {
    await run.fake.vscode.commands.executeCommand('familiar.newSession');
    const start = await waitFor(() => calls().find((call) => call.args[0] === '--bg'), 'the background start');
    assert.deepEqual(start.settings.env, { ANTHROPIC_FOUNDRY_AUTH_TOKEN: '' });
  } finally {
    run.cleanup();
  }
});
